/**
 * Home data (docs/design/ALMANAC.md §5): today's events, tasks due or overdue, unchecked to-dos from today's note,
 * habits and Money's one-line glance. Every source is read through existing commands; a source that is still loading
 * returns `null` (never placeholder content) and an absent app returns `undefined`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api, listen } from "@/backend";
import type { CalendarEvent, CellValue, DbSchema, FinanceGlance, HabitView, Id, PageGetResult, PageMeta, TipTapDoc, TipTapNode } from "@/backend/types";
import { firstReadKey, takeFirstRead } from "@/app/firstReads";
import { ROUTE_READY_EVENT } from "@/app/routeReady";
import { preloadRoute } from "@/app/routes";
import { dayText, zonedDay } from "@/lib/dates";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { notify } from "@/stores/toasts";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import { localDay, optionFor, write } from "@/features/lifeapps/cells";
import { useDbEvents, useInstanceDbIds } from "@/features/lifeapps/data";
import { useHabitsView } from "@/features/lifeapps/views";
import { eventsDbOf, sourceKey, tintOf } from "@/features/calendar/prefs";
import { habitDone } from "./doneMarks";
import { dayAfter } from "./hours";
import { CALENDAR_PREFS, HABIT_DAYS, readCalendarPrefs, todayNoteIn, type CalendarPrefs } from "./prime";
import { ticked } from "./tick";

export function useAppInstance(appId: string) {
  return useWorkspace((s) => s.lifeapps.find((i) => i.appId === appId && !i.detached));
}

/**
 * Runs `fn` now and again (debounced) after a database change that can move what it reads: never for `dependent`
 * events (a relation fan-out: the database's own rows did not change), for revisions already seen (3c perf M3:
 * one Money edit used to send 27 events in 3 waves and Home refetched on each) or for databases `reads` rules out.
 */
function useRefetch(fn: () => void, deps: unknown[], reads: (databaseId: Id) => boolean = () => true) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cb = useCallback(fn, deps);
  const readsRef = useRef(reads);
  readsRef.current = reads;
  useEffect(() => {
    cb();
    let t: ReturnType<typeof setTimeout> | null = null;
    const seen = new Map<Id, string>();
    const off = listen("db:changed", (e) => {
      if (e.dependent || !readsRef.current(e.databaseId)) return;
      const rev = `${e.dataRev}:${e.schemaRev}`;
      if (seen.get(e.databaseId) === rev) return;
      seen.set(e.databaseId, rev);
      if (t) clearTimeout(t);
      t = setTimeout(cb, 300);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [cb]);
}

/**
 * Runs `run` after Home's first `emp:route-ready` and an idle moment (or after `cap` ms), whichever comes first;
 * `atReady` runs at the route-ready itself (work that must not wait for idle, such as fetching a likely next route's
 * code).
 */
function afterFirstPaint(run: () => void, cap = 3000, atReady?: () => void): () => void {
  let idle = 0;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    window.removeEventListener(ROUTE_READY_EVENT, go);
    window.clearTimeout(timer);
    atReady?.();
    idle = requestIdle(run, { timeout: 1500 });
  };
  window.addEventListener(ROUTE_READY_EVENT, go);
  const timer = window.setTimeout(go, cap);
  return () => {
    done = true;
    window.removeEventListener(ROUTE_READY_EVENT, go);
    window.clearTimeout(timer);
    if (idle) cancelIdle(idle);
  };
}

// ───────────────────────────────────────────────────────────────────────────── agenda

/**
 * Apps whose databases put items on the calendar, through the roles Rust reads (`google.rs` ROLE_SOURCES:
 * `task.scheduled`, `task.due`, `deadline.date`; data.test.ts checks the manifests). Other apps' databases never do;
 * databases outside apps do when they have a calendar view.
 */
export const CALENDAR_APPS: ReadonlySet<string> = new Set(["life-os", "tax-organizer"]);

/** Whether a change to `databaseId` can move the calendar (unknown databases count: they may be new sources). */
export function feedsCalendar(databaseId: Id): boolean {
  const instanceId = useTree.getState().byId.get(databaseId)?.appInstanceId;
  if (!instanceId) return true;
  const app = useWorkspace.getState().lifeapps.find((i) => i.id === instanceId)?.appId;
  return app === undefined || CALENDAR_APPS.has(app);
}

/**
 * "Now" for the agenda: the page's `base` (which moves on input and at midnight), and in between it moves by itself
 * at the next start or end of a timed event, the only moments the agenda changes (the now line moves, a row becomes
 * live or past). One timeout to that moment, none when nothing is left today: no clock ticking while Home sits idle.
 */
export function useAgendaNow(base: Date, events: readonly CalendarEvent[]): Date {
  const [own, setOwn] = useState(base);
  const now = own.getTime() >= base.getTime() ? own : base;
  const t = now.getTime();
  useEffect(() => {
    const next = nextAgendaChange(events, t);
    if (next === null) return;
    const id = window.setTimeout(() => setOwn(new Date()), Math.min(Math.max(0, next - Date.now()) + 50, 2_147_000_000));
    return () => window.clearTimeout(id);
  }, [t, events]);
  return now;
}

/** The first start or end of a timed event after `t` (ms), or `null` when none is left. */
export function nextAgendaChange(events: readonly CalendarEvent[], t: number): number | null {
  let next = Infinity;
  for (const e of events) {
    if (e.allDay) continue;
    for (const x of [Date.parse(e.start), Date.parse(e.end)]) if (x > t && x < next) next = x;
  }
  return Number.isFinite(next) ? next : null;
}

/**
 * The next moment something on Home reads differently: `changesAt` (the status sentence), the next start or end of an
 * event, or the now line's next step of five minutes (about 5px), whichever comes first.
 */
const LINE_STEP_MS = 5 * 60_000;

/**
 * Home's "now": the page's `base` (which moves on input, on focus and at midnight), and in between one timeout to the
 * next moment something reads differently. A hidden window sets none; it catches up when it is shown again.
 */
export function useDayClock(base: Date, changesAt: (now: number) => number | null): number {
  const [own, setOwn] = useState(() => base.getTime());
  const now = Math.max(own, base.getTime());
  const next = changesAt(now);
  useEffect(() => {
    let id = 0;
    const arm = () => {
      window.clearTimeout(id);
      if (document.visibilityState === "hidden") return;
      const at = Math.min(next ?? Infinity, now + LINE_STEP_MS);
      // Never a sub-second timer: the idle gate counts those, and a minute's figure can wait for the next second.
      id = window.setTimeout(() => setOwn(Date.now()), Math.max(1_000, at - Date.now() + 50));
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [now, next]);
  return now;
}

/** The app a database belongs to ("life-os"), or null for one of your own; undefined when it is not in this workspace. */
function appOfDatabase(databaseId: Id): string | null | undefined {
  const page = useTree.getState().byId.get(databaseId);
  if (!page) return undefined;
  return (page.appInstanceId && useWorkspace.getState().lifeapps.find((i) => i.id === page.appInstanceId)?.appId) || null;
}

/**
 * Whether an event belongs on Home. Calendars hidden in the Calendar are hidden here too, and rows of another
 * workspace's databases never show (the calendar reads them all). An all-day item from a
 * database counts when it is one of your own events or a tax deadline; a task's due date does not (the list has the
 * task itself), and any other database's item only on the day it starts, so a project that runs for weeks is not
 * repeated every morning.
 */
export function belongsOnHome(e: CalendarEvent, today: string, prefs: CalendarPrefs, appOf: (databaseId: Id) => string | null | undefined = appOfDatabase): boolean {
  if (prefs.hidden?.includes(sourceKey(e))) return false;
  if (e.source !== "db") return true;
  const app = appOf(e.calendarId);
  if (app === undefined) return false;
  // One Events database per workspace, and only this workspace's rows got this far.
  if (!e.allDay || e.calendarId === prefs.eventsDb || Object.values(prefs.eventsDbs ?? {}).includes(e.calendarId)) return true;
  if (app === "life-os") return false;
  return app === "tax-organizer" || e.start.slice(0, 10) === today;
}

/** The calendars of public holidays Google offers ("en.usa#holiday@group.v.calendar.google.com"). */
export const isHoliday = (e: CalendarEvent): boolean => e.allDay && e.source === "google" && /#holiday@/.test(e.calendarId);

const byTime = (a: CalendarEvent, b: CalendarEvent) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start);

/** In the colour the Calendar draws them in: a calendar is one colour everywhere (LOOK.md §1). */
function inTheirColour(events: CalendarEvent[], prefs: CalendarPrefs): CalendarEvent[] {
  const own = eventsDbOf(prefs, useWorkspace.getState().workspace?.id, (id) => useTree.getState().byId.has(id));
  return events.map((e) => ({ ...e, color: tintOf(e, { colors: prefs.colors }, own) }));
}

/** Today's events: all-day first, then by start. */
export function useTodayEvents(today: string): CalendarEvent[] | null {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  useRefetch(() => {
    // The first answers may have been asked ahead, while the shell rendered (prime.ts).
    Promise.all([
      takeFirstRead<CalendarEvent[]>(firstReadKey.events(today)) ?? api.calendar.events({ from: today, to: today }),
      takeFirstRead<CalendarPrefs>(CALENDAR_PREFS) ?? readCalendarPrefs(),
    ])
      .then(([list, prefs]) => setEvents(inTheirColour(list.filter((e) => belongsOnHome(e, today, prefs)).sort(byTime), prefs)))
      .catch(() => setEvents([]));
  }, [today], feedsCalendar);
  return events;
}

/**
 * Tomorrow's first timed event, asked for only while `wanted` (the evening, once today is over) and never waited for:
 * the sentence says it when the answer is there.
 */
export function useTomorrowFirst(today: string, wanted: boolean): CalendarEvent | null {
  const [first, setFirst] = useState<{ day: string; event: CalendarEvent | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const day = dayAfter(today);
    Promise.all([takeFirstRead<CalendarEvent[]>(firstReadKey.events(day)) ?? api.calendar.events({ from: day, to: day }), readCalendarPrefs()])
      .then(([list, prefs]) => live && setFirst({ day: today, event: list.filter((e) => !e.allDay && belongsOnHome(e, day, prefs)).sort(byTime)[0] ?? null }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [today, wanted]);
  return wanted && first?.day === today ? first.event : null;
}

// ───────────────────────────────────────────────────────────────────────────── today's note

export { dailyNoteTitle } from "./prime";

/** Today's note if it already exists (Home never creates it just by being looked at). */
export function useTodayNoteMeta(today: string): PageMeta | null {
  return useTree(useShallow((s) => todayNoteIn(s.byId, today)));
}

export interface NoteTodo {
  blockId: string;
  text: string;
  checked: boolean;
}

function inlineText(n: TipTapNode | undefined): string {
  if (!n) return "";
  if (n.type === "text") return n.text ?? "";
  if (n.type === "mention") {
    const date = (n.attrs?.date as { start?: string } | undefined)?.start;
    return date ? dayText(date.slice(0, 10), { month: "short", day: "numeric" }) : "";
  }
  return (n.content ?? []).map(inlineText).join("");
}

export function todosIn(doc: TipTapDoc | null | undefined): NoteTodo[] {
  const out: NoteTodo[] = [];
  const visit = (n: TipTapNode) => {
    if (n.type === "blockContainer") {
      const c = n.content?.[0];
      if (c?.type === "todoItem") {
        const text = inlineText(c).trim();
        if (text) out.push({ blockId: String(n.attrs?.id ?? ""), text, checked: !!c.attrs?.checked });
      }
    }
    for (const k of n.content ?? []) visit(k);
  };
  for (const n of doc?.content ?? []) visit(n);
  return out;
}

/** Unchecked to-dos of today's note (read from its TipTap JSON) and a writer that ticks one in place. */
export function useNoteTodos(note: PageMeta | null) {
  const [todos, setTodos] = useState<NoteTodo[] | null>(null);
  const noteId = note?.id ?? null;
  const updatedAt = note?.updatedAt ?? 0;
  useEffect(() => {
    if (!noteId) {
      setTodos([]);
      return;
    }
    let live = true;
    (takeFirstRead<PageGetResult>(firstReadKey.page(noteId)) ?? api.page.get({ id: noteId }))
      .then((r) => live && setTodos(todosIn(r.doc)))
      .catch(() => live && setTodos([]));
    return () => {
      live = false;
    };
  }, [noteId, updatedAt]);
  const setChecked = useCallback(
    async (blockId: string, checked: boolean) => {
      if (!noteId) return;
      setTodos((list) => list?.map((t) => (t.blockId === blockId ? { ...t, checked } : t)) ?? list);
      const page = await api.page.get({ id: noteId });
      if (!page.doc) return;
      const doc = structuredClone(page.doc);
      const visit = (n: TipTapNode): boolean => {
        if (n.type === "blockContainer" && n.attrs?.id === blockId && n.content?.[0]?.type === "todoItem") {
          n.content[0].attrs = { ...n.content[0].attrs, checked };
          return true;
        }
        return (n.content ?? []).some(visit);
      };
      if (!doc.content.some(visit)) return;
      await api.page.saveDoc({ ownerId: noteId, ownerKind: "page", doc, baseRev: page.docRev });
    },
    [noteId],
  );
  return { todos, setChecked };
}

// ───────────────────────────────────────────────────────────────────────────── habits

/** Today's habits as Home shows them: the ones due, and a tick that writes the check-in. */
export interface HabitRow {
  instanceId: Id;
  /** Habits due today, in the app's order. */
  due: HabitView[];
  /** Every active habit (none yet: the app was just added). */
  total: number;
  toggle: (h: HabitView) => void;
}

/**
 * Habits' read model (`habits_view` with one week of days, computed in Rust: Home never pages the habit log) plus a tick.
 * A tick shows at once and is an ordinary row write on the log, as in the Habits app; the log's columns are asked for
 * with the first tick, not when Home opens. `undefined` without Habits, `null` while loading.
 */
export function useHabitRow(today: string, onTick?: (h: HabitView, done: boolean) => void): HabitRow | null | undefined {
  const instanceId = useAppInstance("habits")?.id;
  const { view, setView, refresh } = useHabitsView(instanceId, today, HABIT_DAYS);
  const busy = useRef(new Set<Id>());
  const log = useRef<{ id: Id; schema: Promise<DbSchema> } | null>(null);
  const logId = view?.logDatabaseId ?? null;
  const habits = useRef<readonly HabitView[]>([]);
  habits.current = view?.habits ?? [];
  /** Checks a habit in, or takes today's check-in back. Asked by undo too, so it reads the habit as it is by then. */
  const set = useCallback(
    async (h: HabitView, done: boolean) => {
      const before = (habits.current.find((x) => x.id === h.id) ?? h).today;
      // Nothing to do, or a check-in that has not come back from the store yet.
      if (!logId || busy.current.has(h.id) || (before && !before.rowId) || habitDone({ ...h, today: before }) === done) return;
      busy.current.add(h.id);
      const show = (entry: HabitView["today"]) => setView((v) => ({ ...v, habits: v.habits.map((x) => (x.id === h.id ? { ...x, today: entry } : x)) }));
      markUserEdit();
      show(done ? { rowId: before?.rowId ?? "", status: "done", value: before?.value ?? null } : null);
      onTick?.(h, done);
      try {
        if (!done && before) await api.db.rowsDelete({ ids: [before.rowId] });
        else {
          if (log.current?.id !== logId) log.current = { id: logId, schema: api.db.getSchema({ id: logId }) };
          const s = await log.current.schema;
          const by = (role: string) => s.properties.find((p) => p.id === s.database.roles?.[role]) ?? s.properties.find((p) => p.role === role);
          const status = by("log.status");
          const option = optionFor(status, "done");
          const values: Record<Id, CellValue> = { [s.database.primaryPropId]: write.text(`${h.name} · ${today}`) };
          const date = by("log.date");
          if (date) values[date.id] = write.date(today);
          const habit = by("log.habit");
          if (habit) values[habit.id] = write.rel([h.id]);
          if (status && option) values[status.id] = status.type === "status" ? write.status(option) : write.select(option);
          if (before) await api.db.rowsUpdate({ updates: [{ id: before.rowId, values }] });
          else {
            const row = await api.db.rowCreate({ databaseId: logId, values });
            show({ rowId: row.id, status: "done", value: null });
          }
        }
      } catch (e) {
        log.current = null;
        show(before);
        onTick?.(h, !done);
        notify.fromError(e, "Couldn’t save the check-in");
        refresh();
      } finally {
        busy.current.delete(h.id);
      }
    },
    [logId, today, setView, refresh, onTick],
  );
  const latest = useRef(set);
  latest.current = set;
  const toggle = useCallback((h: HabitView) => {
    if (busy.current.has(h.id) || (h.today && !h.today.rowId)) return;
    const done = !habitDone(h);
    void latest.current(h, done);
    ticked("habit", done, (v) => latest.current(h, v));
  }, []);
  return useMemo(() => {
    if (!instanceId) return undefined;
    if (!view) return null;
    // Its databases are gone: the app itself offers to bring them back.
    if (!view.habitsDatabaseId || !view.logDatabaseId) return undefined;
    return { instanceId, due: view.habits.filter((h) => h.due), total: view.habits.length, toggle };
  }, [instanceId, view, toggle]);
}

// ───────────────────────────────────────────────────────────────────────────── money

export interface MoneyGlance {
  instanceId: Id;
  currency: string;
  month: string;
  /** budget.left (> 0) or the amount over budget (< 0); null without a budget. */
  left: number | null;
  /** What went out against that budget (`left + spent` is the budget); without one, the month's spending. Null when nothing went out. */
  spent: number | null;
  /** The part of the month behind, today included, 0 to 1. */
  gone: number;
  /** Rows to review: `reviewed = false` when the template has that role, else uncategorised rows. */
  toReview: number;
  reviewLabel: "to review" | "to categorize";
  /** Days left in the month after today; 0 on its last day. */
  daysLeft: number;
  /** The 1st of next month, 'YYYY-MM-DD'. */
  until: string;
  /** Days since the last import (when the newest imported row was created, not the statement's dates). */
  importedDaysAgo: number | null;
  /** At most one alert: an over-budget category or a bill due within 3 days. */
  alert: { text: string; amount: number; tab: string } | null;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86_400_000);
}

/** What is left of the month `today` is in: the days after today, and the day the next month starts. */
export function restOfMonth(today: string): { daysLeft: number; until: string } {
  const [y, m, d] = today.split("-").map(Number);
  return { daysLeft: new Date(y, m, 0).getDate() - d, until: localDay(new Date(y, m, 1)) };
}

/** The Money ledger is warmed once per app session, after Home's first paint (see useMoneyGlance). */
let ledgerWarmed = false;

/**
 * Money's one-line glance (r2_money §2.4), computed in Rust (`finance_glance`, 3c perf M2). The first answer comes
 * from a snapshot stored with the vault, so Home's first render never builds the 20k-transaction ledger. Rust builds
 * the ledger as soon as Home settled (`app_settled`); after Home's first paint this loads Money's code and asks once
 * more with `fresh` (which waits for that build rather than starting another, and replaces a stale answer), and only
 * then prefetches the Overview's reads, so they meet a warm ledger instead of queueing behind its build. Money's own
 * database changes refresh it (fresh: the ledger updates in place). `undefined` without Money, `null` while loading.
 */
export function useMoneyGlance(today: string): MoneyGlance | null | undefined {
  const money = useAppInstance("money-hq");
  const instanceId = money?.id ?? null;
  const [state, setState] = useState<{ id: Id; g: FinanceGlance | null } | null>(null);
  const seq = useRef(0);
  /** Asks the glance; resolves to whether one is shown. */
  const load = useCallback(
    (fresh: boolean): Promise<boolean> => {
      if (!instanceId) return Promise.resolve(false);
      const n = ++seq.current;
      return ((fresh ? undefined : takeFirstRead<FinanceGlance>(firstReadKey.glance(instanceId))) ?? api.finance.glance({ instanceId, fresh }))
        .then((g) => {
          if (n === seq.current) setState((prev) => (prev?.id === instanceId && prev.g && JSON.stringify(prev.g) === JSON.stringify(g) ? prev : { id: instanceId, g }));
          return true;
        })
        .catch(() => {
          if (n === seq.current) setState((prev) => (prev?.id === instanceId && prev.g ? prev : { id: instanceId, g: null }));
          return false;
        });
    },
    [instanceId],
  );
  const glanceIn = useRef<Promise<boolean>>(Promise.resolve(false));
  useEffect(() => {
    glanceIn.current = load(false);
  }, [load, today]);
  const stale = state?.id === instanceId && !!state.g?.stale;
  // Money's code before Home settles: `emp:route-ready` comes 100–170 ms after Home's last paint and the hub's chunks
  // take ~35 ms more, so a visit right after Home met them still loading, showed the route skeleton and had React hold
  // the reveal for its ~300 ms Suspense throttle (3d M1). Then, once the glance is in, the reads behind the Overview's
  // first frame (cheap: Rust answers them from stored views or the ledger in memory), so that visit renders its numbers
  // on its first frame. A read already remembered is not asked again (finance shared/hooks). Both start as Home mounts
  // (a Home start asked for the code even earlier, while the shell rendered: prime.ts), not once the glance has
  // rendered: with Home's reads asked ahead (src/app/firstReads.ts) Home settles about a frame after its glance, and a
  // visit 150 ms after that met these reads still in flight (r5 release A/B: 106–146 → 226–371 ms).
  useEffect(() => {
    if (!instanceId) return;
    preloadRoute({ t: "app", instanceId });
    void Promise.all([import("@/features/finance/MoneyHQ/Overview"), glanceIn.current])
      .then(([m, shown]) => {
        if (shown) m.primeOverview(instanceId);
      })
      .catch(() => undefined);
  }, [instanceId]);
  useEffect(() => {
    if (!instanceId || (ledgerWarmed && !stale)) return;
    const first = !ledgerWarmed;
    return afterFirstPaint(
      () => {
        ledgerWarmed = true;
        // Money opens warm too: once the ledger is built, its Overview's reads for this month, insights included,
        // so it opens with its figures on the first frame (3c perf). A Money screen opened while these run shares
        // them (shared/hooks `prefetchRead`) rather than asking twice.
        void load(true).then(() => {
          if (!first) return;
          void import("@/features/finance/MoneyHQ/Overview")
            .then((m) => m.prefetchOverview(instanceId))
            .catch(() => undefined);
        });
      },
      3000,
      // Its code (the hub and its Overview tab) as soon as Home settled: a visit right after Home must not wait for
      // an idle moment to fetch and compile it.
      first
        ? () => {
            preloadRoute({ t: "app", instanceId });
            void import("@/features/finance/MoneyHQ/Overview").catch(() => undefined);
          }
        : undefined,
    );
  }, [instanceId, stale, load]);
  useDbEvents(
    useInstanceDbIds(instanceId),
    useCallback(() => void load(true), [load]),
    300,
  );

  return useMemo(() => {
    if (!money) return undefined;
    if (!state || state.id !== money.id) return null;
    const g = state.g;
    // The glance couldn't load: the section is left out rather than shown wrong.
    if (!g) return undefined;
    const month = dayText(today, { month: "long" });
    const { daysLeft, until } = restOfMonth(today);
    const alert: MoneyGlance["alert"] = g.alert
      ? g.alert.kind === "over"
        ? { text: g.alert.name, amount: Number(g.alert.amount), tab: "budget" }
        : { text: g.alert.name, amount: Number(g.alert.amount), tab: `bill:${g.alert.due ?? today}` }
      : null;
    return {
      instanceId: money.id,
      currency: g.currency,
      month,
      daysLeft,
      until,
      left: g.left !== undefined ? Number(g.left) : null,
      spent: g.spent !== undefined ? Number(g.spent) : null,
      gone: Number(today.slice(8, 10)) / (Number(today.slice(8, 10)) + daysLeft),
      toReview: g.toReview,
      reviewLabel: g.reviewKind === "review" ? "to review" : "to categorize",
      importedDaysAgo: g.lastImportAt !== undefined ? Math.max(0, daysBetween(zonedDay(new Date(g.lastImportAt)), today)) : null,
      alert,
    };
  }, [money, state, today]);
}

// ───────────────────────────────────────────────────────────────────────────── recents

export interface RecentPage {
  meta: PageMeta;
  /** When it was last used (ms): opened or edited, whichever is later. */
  at: number;
}

/**
 * The pages you used last (spreadsheets and databases too), most recent first, each with when it was last used: the
 * later of when it was opened (`recentAt`, kept by the backend) and when it was edited (`updatedAt`). A page opened
 * before the open time was recorded has only its edited time. Ties keep the order pages were opened in.
 */
export function useRecentPages(limit = 6): RecentPage[] {
  const recents = useWorkspace((s) => s.recents);
  const recentAt = useWorkspace((s) => s.recentAt);
  const metas = useTree(useShallow((s) => recents.map((id) => s.byId.get(id)).filter((p): p is PageMeta => !!p && !p.flags.template && !p.deletedAt)));
  return useMemo(() => recentByLastUse(metas, recentAt, limit), [metas, recentAt, limit]);
}

/** `useRecentPages`' order: `metas` in the order they were opened (newest first), `recentAt` their open times. */
export function recentByLastUse(metas: readonly PageMeta[], recentAt: Readonly<Record<string, number>>, limit: number): RecentPage[] {
  return metas
    .map((meta, i) => ({ meta, at: Math.max(recentAt[meta.id] ?? 0, meta.updatedAt), i }))
    .sort((a, b) => b.at - a.at || a.i - b.i)
    .slice(0, limit)
    .map(({ meta, at }) => ({ meta, at }));
}

export { localDay };
