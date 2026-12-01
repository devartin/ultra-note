/**
 * Home data (PROGRAMME-v3 K4 "Home = the day"): today's events, Life OS tasks due or overdue, unchecked to-dos from
 * today's note, the habits count and Money's one-line glance. Every source is read through existing commands; a
 * source that is still loading returns `null` (never placeholder content) and an absent app returns `undefined`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api, listen } from "@/backend";
import type { CalendarEvent, FinanceGlance, Id, PageMeta, TipTapDoc, TipTapNode } from "@/backend/types";
import { ROUTE_READY_EVENT } from "@/app/routeReady";
import { preloadRoute } from "@/app/routes";
import { zonedDay } from "@/lib/dates";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { localDay } from "@/features/lifeapps/cells";
import { useAppDatabases, useDbEvents, useInstanceDbIds } from "@/features/lifeapps/data";
import { dueOn, useHabitData } from "@/features/lifeapps/habitData";

export function useAppInstance(appId: string) {
  return useWorkspace((s) => s.lifeapps.find((i) => i.appId === appId && !i.detached));
}

/**
 * Runs `fn` now and again (debounced) after a database change that can move what it reads: never for `dependent`
 * events (a relation fan-out: the database's own rows did not change) or for revisions already seen (3c perf M3:
 * one Money edit used to send 27 events in 3 waves and Home refetched on each).
 */
function useRefetch(fn: () => void, deps: unknown[]) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cb = useCallback(fn, deps);
  useEffect(() => {
    cb();
    let t: ReturnType<typeof setTimeout> | null = null;
    const seen = new Map<Id, string>();
    const off = listen("db:changed", (e) => {
      if (e.dependent) return;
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

/** Resolves after Home's first `emp:route-ready` and an idle moment (or after `cap` ms), whichever comes first. */
function afterFirstPaint(run: () => void, cap = 3000): () => void {
  let idle = 0;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    window.removeEventListener(ROUTE_READY_EVENT, go);
    window.clearTimeout(timer);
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

/** Today's events: all-day first, then by start. Task due dates (db all-day items) belong to To do, not here. */
export function useTodayEvents(today: string): CalendarEvent[] | null {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  useRefetch(() => {
    api.calendar
      .events({ from: today, to: today })
      .then((list) => {
        const own = list.filter((e) => !(e.source === "db" && e.allDay));
        own.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
        setEvents(own);
      })
      .catch(() => setEvents([]));
  }, [today]);
  return events;
}

// ───────────────────────────────────────────────────────────────────────────── today's note

/** The title both backends give today's note ("Thursday, Nov 26, 2026", en-US), under the "Journal" page. */
export function dailyNoteTitle(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = dt.toLocaleDateString("en-US", { weekday: "long" });
  const short = dt.toLocaleDateString("en-US", { month: "short" });
  return `${wd}, ${short} ${d}, ${y}`;
}

const NOTE_FOLDER = "Journal";

/** Today's note if it already exists (Home never creates it just by being looked at). */
export function useTodayNoteMeta(today: string): PageMeta | null {
  const title = useMemo(() => dailyNoteTitle(today), [today]);
  return useTree(
    useShallow((s) => {
      for (const p of s.byId.values()) {
        if (p.deletedAt || p.kind !== "doc" || !p.parentId || p.title !== title) continue;
        if (s.byId.get(p.parentId)?.title === NOTE_FOLDER) return p;
      }
      return null;
    }),
  );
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
    return date ? new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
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
    api.page
      .get({ id: noteId })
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

/**
 * "2 of 4 done" for today: habits due today (by schedule) and how many are checked in, counted from the Habits
 * databases exactly as the Habits hub counts them. `undefined` without Habits or with nothing due, `null` while loading.
 */
export function useHabitsToday(today: string): { instanceId: Id; done: number; total: number } | null | undefined {
  const habits = useAppInstance("habits");
  const { byRole, dbs } = useAppDatabases(habits?.id);
  const habitsDb = byRole("habit.name");
  const logDb = byRole("log.date");
  const { habits: list, entries, loading } = useHabitData(habitsDb, logDb);
  return useMemo(() => {
    if (!habits) return undefined;
    if (!dbs) return null;
    if (!habitsDb || !logDb) return undefined;
    if (loading) return null;
    const { due, done } = dueOn(list, entries, today);
    return due.length ? { instanceId: habits.id, done, total: due.length } : undefined;
  }, [habits, dbs, habitsDb, logDb, loading, list, entries, today]);
}

// ───────────────────────────────────────────────────────────────────────────── money

export interface MoneyGlance {
  instanceId: Id;
  currency: string;
  month: string;
  /** budget.left (> 0) or the amount over budget (< 0); null without a budget. */
  left: number | null;
  /** Rows to review: `reviewed = false` when the template has that role, else uncategorised rows. */
  toReview: number;
  reviewLabel: "to review" | "to categorise";
  /** Days since the last import (when the newest imported row was created, not the statement's dates). */
  importedDaysAgo: number | null;
  /** At most one alert: an over-budget category or a bill due within 3 days. */
  alert: { text: string; amount: number; tab: string } | null;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86_400_000);
}

/** The Money ledger is warmed once per app session, after Home's first paint (see useMoneyGlance). */
let ledgerWarmed = false;

/**
 * Money's one-line glance (r2_money §2.4), computed in Rust (`finance_glance`, 3c perf M2). The first answer comes
 * from a snapshot stored with the vault, so Home's first render never builds the 20k-transaction ledger. After
 * Home's first paint, at idle, it asks once more with `fresh` — that builds (or reuses) the ledger, so the Money
 * screens open warm, and replaces a stale answer. Money's own database changes refresh it (fresh: the ledger
 * updates in place). `undefined` without Money, `null` while loading.
 */
export function useMoneyGlance(today: string): MoneyGlance | null | undefined {
  const money = useAppInstance("money-hq");
  const instanceId = money?.id ?? null;
  const [state, setState] = useState<{ id: Id; g: FinanceGlance | null } | null>(null);
  const seq = useRef(0);
  const load = useCallback(
    (fresh: boolean) => {
      if (!instanceId) return;
      const n = ++seq.current;
      api.finance
        .glance({ instanceId, fresh })
        .then((g) => n === seq.current && setState((prev) => (prev?.id === instanceId && prev.g && JSON.stringify(prev.g) === JSON.stringify(g) ? prev : { id: instanceId, g })))
        .catch(() => n === seq.current && setState((prev) => (prev?.id === instanceId && prev.g ? prev : { id: instanceId, g: null })));
    },
    [instanceId],
  );
  useEffect(() => load(false), [load, today]);
  const stale = state?.id === instanceId && !!state.g?.stale;
  useEffect(() => {
    if (!instanceId || (ledgerWarmed && !stale)) return;
    return afterFirstPaint(() => {
      const first = !ledgerWarmed;
      ledgerWarmed = true;
      load(true);
      // Money opens warm too: its code, and the insights its Overview shows (computed once per data revision).
      if (first) {
        preloadRoute({ t: "app", instanceId });
        void api.lifeapp.insights({ instanceId }).catch(() => undefined);
      }
    });
  }, [instanceId, stale, load]);
  useDbEvents(
    useInstanceDbIds(instanceId),
    useCallback(() => load(true), [load]),
    300,
  );

  return useMemo(() => {
    if (!money) return undefined;
    if (!state || state.id !== money.id) return null;
    const g = state.g;
    // The glance couldn't load: the section is left out rather than shown wrong.
    if (!g) return undefined;
    const month = new Date(`${today}T12:00:00`).toLocaleDateString(undefined, { month: "long" });
    const alert: MoneyGlance["alert"] = g.alert
      ? g.alert.kind === "over"
        ? { text: g.alert.name, amount: Number(g.alert.amount), tab: "budget" }
        : { text: g.alert.name, amount: Number(g.alert.amount), tab: `bill:${g.alert.due ?? today}` }
      : null;
    return {
      instanceId: money.id,
      currency: g.currency,
      month,
      left: g.left !== undefined ? Number(g.left) : null,
      toReview: g.toReview,
      reviewLabel: g.reviewKind === "review" ? "to review" : "to categorise",
      importedDaysAgo: g.lastImportAt !== undefined ? Math.max(0, daysBetween(zonedDay(new Date(g.lastImportAt)), today)) : null,
      alert,
    };
  }, [money, state, today]);
}

// ───────────────────────────────────────────────────────────────────────────── recents

export function useRecentPages(limit = 6): PageMeta[] {
  const recents = useWorkspace((s) => s.recents);
  return useTree(
    useShallow((s) =>
      recents
        .map((id) => s.byId.get(id))
        .filter((p): p is PageMeta => !!p && !p.flags.template && !p.deletedAt)
        .slice(0, limit),
    ),
  );
}

export { localDay };
