/**
 * The two things the frame says about the day (ALMANAC §4): what an app needs from you ("2 late" beside Tasks,
 * "12 to review" beside Money), and the next event today at the right of the top bar. Nothing else counts as news, so
 * an app with nothing for you shows nothing.
 *
 * Never part of the first paint: three small reads that Rust answers from its views, asked together once the first
 * route has settled and the page is idle (`startNeeds`, from Shell), and again only after a change to a database they
 * read, or when a new day starts. No clock ticks: one timeout, to the start of the next event or to midnight.
 */
import { create } from "zustand";
import { ROUTE_READY_EVENT } from "@/app/routeReady";
import { api, listen } from "@/backend";
import type { CalendarEvent, Id } from "@/backend/types";
import { zonedDay } from "@/lib/dates";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { sourceKey } from "@/features/calendar/prefs";
import { readCalendarPrefs } from "@/features/home/prime";
import { useNav } from "@/stores/nav";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";

interface NeedsState {
  /** App id → the few words its row shows. */
  apps: Readonly<Record<string, string>>;
  /** Today's timed events, by start. */
  events: readonly CalendarEvent[];
  /** The moment `next` was worked out for (moves on at each event's start). */
  now: number;
}

const NOTHING: NeedsState = { apps: {}, events: [], now: 0 };

export const useNeeds = create<NeedsState>()(() => NOTHING);

type Part = "tasks" | "money" | "calendar";
const ALL: readonly Part[] = ["tasks", "money", "calendar"];

const instanceOf = (appId: string): Id | undefined => useWorkspace.getState().lifeapps.find((i) => i.appId === appId && !i.detached)?.id;

const setApp = (appId: string, words: string | null) =>
  useNeeds.setState((s) => {
    if ((s.apps[appId] ?? null) === words) return s;
    const { [appId]: _old, ...rest } = s.apps;
    return { apps: words ? { ...rest, [appId]: words } : rest };
  });

/**
 * Timed events of the day that belong on the calendar proper: not the tasks an app lists (they are on Home and in
 * Tasks), not rows of a database in another workspace, and not calendars switched off in the Calendar (`hidden`, by
 * its `sourceKey`).
 */
export function timedEvents(list: readonly CalendarEvent[], pages: ReadonlyMap<Id, { appInstanceId?: Id }>, hidden: readonly string[] = []): CalendarEvent[] {
  return list
    .filter((e) => {
      if (e.allDay || hidden.includes(sourceKey(e))) return false;
      if (e.source !== "db") return true;
      const db = pages.get(e.calendarId);
      return !!db && !db.appInstanceId;
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** The first event that has not started at `now`. */
export function nextEvent(events: readonly CalendarEvent[], now: number): CalendarEvent | null {
  return events.find((e) => Date.parse(e.start) > now) ?? null;
}

export const selectNextEvent = (s: NeedsState): CalendarEvent | null => nextEvent(s.events, s.now);

async function readTasks(today: string): Promise<void> {
  const id = instanceOf("life-os");
  const late = id ? (await api.lifeos.today({ instanceId: id, today })).overdue : 0;
  setApp("life-os", late > 0 ? `${late} late` : null);
}

/** Resolves to whether the answer was older than the data (then it is asked once more, freshly, later). */
async function readMoney(fresh: boolean): Promise<boolean> {
  const id = instanceOf("money-hq");
  if (!id) {
    setApp("money-hq", null);
    return false;
  }
  const g = await api.finance.glance({ instanceId: id, fresh });
  if (g.stale && !fresh) return true;
  setApp("money-hq", g.toReview > 0 ? `${g.toReview} to ${g.reviewKind === "review" ? "review" : "categorize"}` : null);
  return false;
}

async function readCalendar(today: string): Promise<void> {
  const [list, prefs] = await Promise.all([api.calendar.events({ from: today, to: today }), readCalendarPrefs()]);
  useNeeds.setState({ events: timedEvents(list, useTree.getState().byId, prefs.hidden), now: Date.now() });
}

/** Which part a change to `databaseId` can move, if any. */
function partsFor(databaseId: Id): readonly Part[] {
  const owner = useTree.getState().byId.get(databaseId)?.appInstanceId;
  if (!owner) return ["calendar"];
  if (owner === instanceOf("life-os")) return ["tasks"];
  if (owner === instanceOf("money-hq")) return ["money"];
  return [];
}

const localMidnight = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};

/** Start reading (after the first route settled); returns a cleanup. */
export function startNeeds(): () => void {
  let live = true;
  let started = false;
  let idle = 0;
  let wait: ReturnType<typeof setTimeout> | undefined;
  let clock: ReturnType<typeof setTimeout> | undefined;
  let day = "";
  let fresh = false;
  const due = new Set<Part>(ALL);

  const tick = () => {
    clearTimeout(clock);
    const now = Date.now();
    const next = nextEvent(useNeeds.getState().events, now);
    const at = Math.min(next ? Date.parse(next.start) : Infinity, localMidnight(now));
    clock = setTimeout(() => {
      useNeeds.setState({ now: Date.now() });
      wake();
      tick();
    }, Math.min(Math.max(0, at - now) + 50, 2_147_000_000));
  };

  const run = async () => {
    if (!live || !due.size || document.visibilityState !== "visible") return;
    const parts = new Set(due);
    due.clear();
    const today = zonedDay();
    day = today;
    const askFresh = fresh;
    fresh = false;
    const quiet = <T>(p: Promise<T>) => p.catch(() => undefined);
    const [, stale] = await Promise.all([
      parts.has("tasks") ? quiet(readTasks(today)) : undefined,
      parts.has("money") ? quiet(readMoney(askFresh)) : undefined,
      parts.has("calendar") ? quiet(readCalendar(today)) : undefined,
    ]);
    if (!live) return;
    if (stale) {
      // Rust is still building Money's ledger: say nothing until it can answer for today.
      fresh = true;
      due.add("money");
      schedule(4000);
    }
    tick();
  };
  const schedule = (ms: number) => {
    if (!started || !live) return;
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (idle) cancelIdle(idle);
      idle = requestIdle(() => void run(), { timeout: 2000 });
    }, ms);
  };
  const ask = (parts: readonly Part[], ms: number) => {
    if (!parts.length) return;
    for (const p of parts) due.add(p);
    schedule(ms);
  };
  /** Back at the window, or past an event: a new day asks everything again; otherwise only the moment moves on. */
  function wake() {
    if (!started || document.visibilityState !== "visible") return;
    if (day && zonedDay() !== day) ask(ALL, 0);
    else if (due.size) schedule(0);
    const now = Date.now();
    if (nextEvent(useNeeds.getState().events, now) !== selectNextEvent(useNeeds.getState())) useNeeds.setState({ now });
  }
  const start = () => {
    if (started) return;
    started = true;
    window.removeEventListener(ROUTE_READY_EVENT, start);
    clearTimeout(cap);
    schedule(0);
  };
  window.addEventListener(ROUTE_READY_EVENT, start);
  const cap = setTimeout(start, 5000);
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  const offDb = listen("db:changed", (e) => {
    if (!e.dependent) ask(partsFor(e.databaseId), 900);
  });
  // A calendar is switched on or off on the Calendar, which says nothing about it: look again on leaving it.
  const offNav = useNav.subscribe((s, prev) => {
    if (prev.route.t === "calendar" && s.route.t !== "calendar") ask(["calendar"], 300);
  });
  const offWs = useWorkspace.subscribe((s, prev) => {
    if (s.workspace?.id !== prev.workspace?.id) useNeeds.setState(NOTHING);
    if (s.workspace?.id !== prev.workspace?.id || s.lifeapps !== prev.lifeapps) ask(ALL, 900);
  });
  return () => {
    live = false;
    window.removeEventListener(ROUTE_READY_EVENT, start);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("focus", wake);
    clearTimeout(cap);
    clearTimeout(wait);
    clearTimeout(clock);
    if (idle) cancelIdle(idle);
    offDb();
    offNav();
    offWs();
    useNeeds.setState(NOTHING);
  };
}
