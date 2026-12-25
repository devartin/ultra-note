/**
 * Home's first-frame reads, asked ahead by `enterShell` (src/app/firstReads.ts, r5-perf-unlock): the Getting started
 * state (three kv reads, then the tour page), today's events (in the evening tomorrow's too), Tasks' and Habits' views of today, Money's glance and
 * today's note. Home's hooks ask the same questions under the same keys and take these answers; anything they do not
 * take is simply asked again by them. Kept small (no React, no feature code): it is part of the boot chunk; Money's
 * code is only asked for here (a dynamic import), never bundled with it.
 */
import { api } from "@/backend";
import type { Id, PageMeta } from "@/backend/types";
import type { CalPrefs } from "@/features/calendar/prefs";
import { firstReadKey, primeFirstRead } from "@/app/firstReads";
import { zonedDay } from "@/lib/dates";
import { mark } from "@/lib/perf";
import { keepCalendarTables, useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { HOME_KEYS, tickedOnPage } from "./checklist";
import { dayAfter, EVENING_HOUR } from "./hours";

/** Home's own kv namespace (Start here, the checklist, hidden blocks, today's ticks). */
export const HOME_NS = "ui.home" as const;

/** What the Getting started block is made from (firstRun.tsx `useFirstRun`). */
export interface FirstRunReads {
  onboarding: Record<string, unknown>;
  home: Record<string, unknown>;
  got: Record<string, unknown>;
  /** Items whose to-do is ticked on the Getting Started page. */
  onPage: Set<string>;
}

export async function readFirstRun(): Promise<FirstRunReads> {
  const [onboarding, home, got] = await Promise.all([
    api.kv.getMany({ ns: "ui.onboarding", keys: ["completedAt", "plan"] }),
    api.kv.getMany({ ns: HOME_NS, keys: ["startHere", "checklist", "hidden", "recentOpen", "done"] }),
    api.kv.getMany({ ns: "ui.gettingStarted", keys: [...HOME_KEYS, "tour"] }),
  ]);
  return { onboarding, home, got, onPage: await tickedOnPage(got.tour ?? null) };
}

/**
 * What the Calendar remembers that Home follows (calendar/prefs.ts `CalPrefs`): the databases your own events are in,
 * the calendars you switched off and the colours you gave them, by "source:id".
 */
export type CalendarPrefs = Pick<CalPrefs, "eventsDb" | "eventsDbs" | "hidden" | "colors">;

/** The days of a habit's week marks (SideBlocks.tsx), asked with its first read. */
export const HABIT_DAYS = 7;

/** Home's own first-read key for them (src/app/firstReads.ts). */
export const CALENDAR_PREFS = "home:calendar-prefs";

export async function readCalendarPrefs(): Promise<CalendarPrefs> {
  const v = await api.kv.get({ ns: "ui.calendar", key: "prefs" }).catch(() => null);
  const prefs = v && typeof v === "object" ? (v as CalendarPrefs) : {};
  keepCalendarTables(prefs);
  return prefs;
}

/** The title both backends give today's note ("Thursday, Nov 26, 2026", en-US), under the "Journal" page. */
export function dailyNoteTitle(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = dt.toLocaleDateString("en-US", { weekday: "long" });
  const short = dt.toLocaleDateString("en-US", { month: "short" });
  return `${wd}, ${short} ${d}, ${y}`;
}

const NOTE_FOLDER = "Journal";

/** Today's note among `pages`, if it already exists. */
export function todayNoteIn(pages: ReadonlyMap<Id, PageMeta>, today: string): PageMeta | null {
  const title = dailyNoteTitle(today);
  for (const p of pages.values()) {
    if (p.deletedAt || p.kind !== "doc" || !p.parentId || p.title !== title) continue;
    if (pages.get(p.parentId)?.title === NOTE_FOLDER) return p;
  }
  return null;
}

/**
 * Ask Getting started's reads now: Home's longest chain (three kv reads, then the tour page). They read neither the
 * settings nor the workspace, so `enterShell` asks them first, alongside those, and the whole chain is answered
 * before the shell's first render instead of its second hop waiting behind Home's first frames.
 */
export function primeFirstRun(): Promise<unknown> {
  return primeFirstRead(firstReadKey.firstRun(), readFirstRun);
}

/**
 * Ask the rest of Home's first-frame reads now (the workspace is open, settings are loaded: "today" is in their time
 * zone); `firstRun` is Getting started's answer when `primeFirstRun` already asked it. Marks `emp:home:reads` once
 * every one has its answer (perf.mjs reports it in the unlock → Home breakdown).
 */
export function primeHome(firstRun: Promise<unknown> = primeFirstRun()): void {
  const today = zonedDay();
  const apps = useWorkspace.getState().lifeapps;
  const app = (appId: string) => apps.find((a) => a.appId === appId && !a.detached)?.id;
  const answers: Promise<unknown>[] = [firstRun];
  const ask = <T>(key: string, read: () => Promise<T>) => answers.push(primeFirstRead(key, read));
  ask(firstReadKey.events(today), () => api.calendar.events({ from: today, to: today }));
  ask(CALENDAR_PREFS, readCalendarPrefs);
  if (new Date().getHours() >= EVENING_HOUR) {
    const next = dayAfter(today);
    ask(firstReadKey.events(next), () => api.calendar.events({ from: next, to: next }));
  }
  const tasks = app("life-os");
  if (tasks) ask(firstReadKey.lifeosToday(tasks, today), () => api.lifeos.today({ instanceId: tasks, today }));
  const habits = app("habits");
  if (habits) ask(firstReadKey.habitsView(habits, today, HABIT_DAYS), () => api.habits.view({ instanceId: habits, today, heatDays: HABIT_DAYS }));
  const note = todayNoteIn(useTree.getState().byId, today);
  if (note) ask(firstReadKey.page(note.id), () => api.page.get({ id: note.id }));
  const money = app("money-hq");
  if (money) {
    ask(firstReadKey.glance(money), () => api.finance.glance({ instanceId: money, fresh: false }));
    // Money's code too (its hub with the Overview), fetched while the shell renders, so Home can ask the Overview's
    // first-frame reads as it mounts (data.ts useMoneyGlance) and a visit right after Home finds them answered.
    void import("@/features/finance/MoneyHQ/Overview").catch(() => undefined);
  }
  void Promise.allSettled(answers).then(() => mark("home:reads"));
}
