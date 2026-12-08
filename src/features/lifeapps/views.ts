/**
 * Hooks over the Tasks and Habits read models computed in Rust (`lifeos_today`, `lifeos_lists`, `habits_view`; SPEC
 * §11.3 "Life apps", 1.0). The payloads stay small whatever the data size, so the screens and Home never page every
 * task or every habit-log row. Each hook refreshes only after `db:changed` of its app's databases.
 *
 * Home uses `useTodayTasks` (its "To do" list) and `useHabitsToday` (its habits line); the Tasks and Habits apps use the
 * rest. Writes stay ordinary row writes (`db_rows_update`, `db_row_create`, `db_rows_delete`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
// Home's first answers may have been asked ahead by enterShell (r5-perf-unlock).
import { firstReadKey, takeFirstRead } from "@/app/firstReads";
import type { CellValue, HabitsView, Id, LifeOsList, LifeOsToday, LifeOsTodo } from "@/backend/types";
import { zonedDay } from "@/lib/dates";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import { optionFor, write } from "./cells";
import { nextDayStart, useDbEvents, useInstanceDbIds, type AppDb } from "./data";

// ───────────────────────────────────────────────────────────────────────────── today

/**
 * Today ('YYYY-MM-DD' in the time zone chosen in Settings, as Rust's "today"). One timeout to the next midnight, no
 * interval: nothing wakes while the day stays the same. A machine waking from sleep re-checks when the window gets
 * focus, and a new time zone in Settings re-reads the day at once.
 */
export function useToday(): string {
  const [today, setToday] = useState(() => zonedDay());
  const zone = useSettings((s) => s.vault?.timezone ?? null);
  useEffect(() => {
    const d = zonedDay();
    if (d !== today) setToday(d);
  }, [zone, today]);
  useEffect(() => {
    const ms = Math.max(1_000, nextDayStart(today) - Date.now() + 50);
    const t = window.setTimeout(() => setToday(zonedDay()), ms);
    const wake = () => {
      const d = zonedDay();
      if (d !== today) setToday(d);
    };
    window.addEventListener("focus", wake);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("focus", wake);
    };
  }, [today]);
  return today;
}

/** Shared fetch-on-mount + refresh-on-own-database-change state for one view. */
function useView<T>(instanceId: Id | null | undefined, key: string, load: (instanceId: Id) => Promise<T>, hold?: () => number) {
  const [state, setState] = useState<{ key: string; value: T | null }>({ key: "", value: null });
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const refresh = useCallback(() => {
    if (!instanceId) return;
    const n = ++seq.current;
    loadRef
      .current(instanceId)
      .then((value) => n === seq.current && setState({ key, value }))
      .catch(() => undefined);
  }, [instanceId, key]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useDbEvents(useInstanceDbIds(instanceId ?? null), refresh, 60, hold);
  const value = state.key === key ? state.value : null;
  const set = useCallback((fn: (v: T) => T) => setState((s) => (s.key === key && s.value ? { key, value: fn(s.value) } : s)), [key]);
  return { value, refresh, set };
}

/** `lifeos_today`: Tasks counts, Home's to-dos and the Review figures. `null` while loading. */
export function useLifeOsToday(instanceId: Id | null | undefined, today: string, hold?: () => number) {
  const { value, refresh, set } = useView<LifeOsToday>(instanceId, `${instanceId}|${today}`, (id) => takeFirstRead<LifeOsToday>(firstReadKey.lifeosToday(id, today)) ?? api.lifeos.today({ instanceId: id, today }), hold);
  return { view: value, refresh, setView: set };
}

/** `lifeos_lists`: one summary per list. `null` while loading. */
export function useLifeOsLists(instanceId: Id | null | undefined) {
  const { value, refresh } = useView<LifeOsList[]>(instanceId, `${instanceId}`, (id) => api.lifeos.lists({ instanceId: id }));
  return { lists: value, refresh };
}

/** `habits_view` with a `heatDays` heatmap (0 for a count only). `null` while loading. */
export function useHabitsView(instanceId: Id | null | undefined, today: string, heatDays: number) {
  const { value, refresh, set } = useView<HabitsView>(instanceId, `${instanceId}|${today}|${heatDays}`, (id) => takeFirstRead<HabitsView>(firstReadKey.habitsView(id, today, heatDays)) ?? api.habits.view({ instanceId: id, today, heatDays }));
  return { view: value, refresh, setView: set };
}

// ───────────────────────────────────────────────────────────────────────────── task writes

/** The Tasks database schema, for writes (one `db_get_schema`, reloaded when its schema revision moves). */
export function useTasksDb(databaseId: Id | null | undefined): AppDb | undefined {
  const [db, setDb] = useState<AppDb | undefined>(undefined);
  const load = useCallback(() => {
    if (!databaseId) return;
    api.db
      .getSchema({ id: databaseId })
      .then((schema) => {
        const byRole = new Map<string, (typeof schema.properties)[number]>();
        for (const p of schema.properties) if (p.role) byRole.set(p.role, p);
        for (const [role, pid] of Object.entries(schema.database.roles ?? {})) {
          const p = schema.properties.find((x) => x.id === pid);
          if (p && !byRole.has(role)) byRole.set(role, p);
        }
        const byName = new Map(schema.properties.map((p) => [p.name, p] as const));
        setDb({ id: schema.database.id, title: schema.database.title, schema, p: (k) => byRole.get(k) ?? byName.get(k) });
      })
      .catch(() => undefined);
  }, [databaseId]);
  useEffect(() => load(), [load]);
  return databaseId && db?.id === databaseId ? db : undefined;
}

/**
 * Sets a task's list: `done` completes it (and stamps `Completed at`), anything else reopens it with that status.
 * Numbers that move with it roll (markUserEdit). The backend keeps `Done` in step and handles repeats.
 */
export async function setTaskStatus(db: AppDb, taskId: Id, statusOptionId: Id | null, done: boolean, today: string): Promise<void> {
  const status = db.p("task.status");
  if (!status) return;
  markUserEdit();
  const values: Record<Id, CellValue | null> = { [status.id]: status.type === "select" ? write.select(statusOptionId) : write.status(statusOptionId) };
  const completed = db.p("task.completed");
  if (completed) values[completed.id] = done ? write.date(today) : null;
  await api.db.rowsUpdate({ updates: [{ id: taskId, values }] });
}

/** A Home to-do: a `lifeos_today` to-do plus whether it was ticked on this screen. */
export interface TodayTask extends LifeOsTodo {
  checked: boolean;
}

/**
 * Home's "To do" from Tasks (`lifeos_today`; at most 20). Tasks ticked during this visit stay in place, struck
 * through, until the screen unmounts, and remember the list they came from so unticking puts them back. `tasks` is
 * `null` while loading and `[]` without Tasks.
 */
export function useTodayTasks(today: string): { instanceId: Id | undefined; tasks: TodayTask[] | null; total: number; toggle: (task: LifeOsTodo, done: boolean) => void } {
  const inst = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "life-os" && !i.detached));
  const instanceId = inst?.id;
  const { view } = useLifeOsToday(instanceId, today);
  const db = useTasksDb(view?.tasksDatabaseId);
  const [kept, setKept] = useState<ReadonlyMap<Id, { task: LifeOsTodo; before: string | null }>>(new Map());
  const [checked, setChecked] = useState<ReadonlyMap<Id, boolean>>(new Map());
  const toggle = useCallback(
    (task: LifeOsTodo, done: boolean) => {
      if (!db) return;
      const status = db.p("task.status");
      const before = kept.get(task.id)?.before ?? task.status;
      setKept((m) => new Map(m).set(task.id, { task, before }));
      const next = done ? optionFor(status, "done") : optionFor(status, before && before !== "done" ? before : "next");
      setTaskStatus(db, task.id, next, done, today).catch((e) => notify.fromError(e, "Couldn’t update the task"));
      setChecked((c) => new Map(c).set(task.id, done));
    },
    [db, kept, today],
  );
  const tasks = useMemo(() => {
    if (!inst) return [];
    if (!view) return null;
    const out: TodayTask[] = view.todos.map((t) => ({ ...t, checked: checked.get(t.id) ?? false }));
    for (const [id, k] of kept) if (!out.some((t) => t.id === id)) out.push({ ...k.task, checked: checked.get(id) ?? true });
    return out;
  }, [inst, view, kept, checked]);
  return { instanceId, tasks, total: view?.todosTotal ?? 0, toggle };
}

/**
 * Home's habits line: active habits due today and how many are checked in (`habits_view` with no heatmap, so the cost
 * does not depend on the log's length). `undefined` without Habits or with nothing due, `null` while loading.
 */
export function useHabitsToday(today: string): { instanceId: Id; done: number; total: number } | null | undefined {
  const inst = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "habits" && !i.detached));
  const { view } = useHabitsView(inst?.id, today, 0);
  const instanceId = inst?.id;
  const ok = !!view?.habitsDatabaseId && !!view.logDatabaseId && !!view.due;
  const done = view?.done ?? 0;
  const total = view?.due ?? 0;
  // One object per answer (Home holds the last answer while the next one loads, by identity).
  const line = useMemo(() => (instanceId && ok ? { instanceId, done, total } : undefined), [instanceId, ok, done, total]);
  if (!instanceId) return undefined;
  if (!view) return null;
  return line;
}
