/**
 * The rules of the Habits app without its screens: what counts as done, how a check-in changes a habit's day and the
 * counts, how a schedule, an amount and a streak are said, and a habit as its edit form holds it. Pure (habits.test.ts).
 * The figures themselves (due, week, streaks) come from `habits_view`; a check-in only keeps them right until the
 * refresh that follows brings the same ones.
 */
import type { CellValue, HabitLogStatus, HabitScheduleKey, HabitsView, HabitTimeKey, HabitTypeKey, HabitView, Id, RowDTO } from "@/backend/types";
import { keyOf, optionFor, read, write } from "./cells";
import type { AppDb } from "./data";

export type HabitEntry = HabitView["today"];

/** Checked in, fully or in part: what keeps a streak alive. */
export const checkedIn = (e: HabitEntry): boolean => e?.status === "done" || e?.status === "partial";
/** Partly done is on the way, not done. */
export const isDone = (e: HabitEntry): boolean => e?.status === "done";
export const isRest = (e: HabitEntry): boolean => e?.status === "skipped" || e?.status === "frozen";
/** A habit counted in an amount (steps, minutes, glasses). */
export const wantsAmount = (h: Pick<HabitView, "type">): boolean => h.type !== "yes_no" && h.type !== "avoid";

/** What logging `value` makes of the day: done from the target on, partly done before it. */
export const statusFor = (h: Pick<HabitView, "target">, value: number): HabitLogStatus => (h.target && value < h.target ? "partial" : "done");

/** `h` with today's check-in replaced, and what depends on it (this week's count, whether it is still due). */
export function withEntry(h: HabitView, entry: HabitEntry): HabitView {
  const weekDone = Math.max(0, h.weekDone + Number(checkedIn(entry)) - Number(checkedIn(h.today)));
  // A rest day hides that the habit is scheduled today; taking the rest back shows it again.
  const scheduled = h.due || isRest(h.today) || h.schedule === "x_per_week";
  const due = scheduled && !isRest(entry) && (h.schedule !== "x_per_week" || checkedIn(entry) || weekDone < h.perWeek);
  return { ...h, today: entry, weekDone, due };
}

/** `v` with habit `id` changed by `fn`, and the header's counts in step. */
export function patchHabit(v: HabitsView, id: Id, fn: (h: HabitView) => HabitView): HabitsView {
  const habits = v.habits.map((h) => (h.id === id ? fn(h) : h));
  return { ...v, habits, due: habits.filter((h) => h.due).length, done: habits.filter((h) => h.due && isDone(h.today)).length };
}

/** Heat codes (`habits_view`) → what the day was. 6: a day before the habit started. */
export const HEAT_STATUS: Record<number, HabitLogStatus | undefined> = { 2: "skipped", 3: "frozen", 4: "partial", 5: "done" };

/** The heat codes as marks (charts/WeekMarks): done, partly, missed, or not expected (off, skipped, before it began). */
const MARK: Readonly<Record<number, number | null>> = { 1: 0, 4: 0.5, 5: 1 };
/** The last `n` days as marks, today last and as it stands on screen (a tick shows at once). */
export function marksOf(h: Pick<HabitView, "heat" | "today">, n = 7): (number | null)[] {
  const past = h.heat.slice(-n, -1).map((c) => MARK[c] ?? null);
  return [...past, isDone(h.today) ? 1 : checkedIn(h.today) ? 0.5 : isRest(h.today) || !h.heat[h.heat.length - 1] ? null : 0];
}

/** Yesterday as the check-in list shows it (the amount and row id are read when it is changed); null without one. */
export function yesterdayEntry(h: HabitView): HabitEntry {
  const status = HEAT_STATUS[h.heat[h.heat.length - 2] ?? 6];
  return status ? { rowId: "", status, value: null } : null;
}
/** Whether yesterday can be checked in: scheduled then (a weekly target takes any day), and the habit had started. */
export function couldYesterday(h: HabitView): boolean {
  const code = h.heat[h.heat.length - 2] ?? 6;
  return code !== 6 && (code !== 0 || h.schedule === "x_per_week");
}

// ───────────────────────────────────────────────────────────────────────────── words

export const TIMES = ["morning", "afternoon", "evening", "anytime"] as const satisfies readonly HabitTimeKey[];
export const TIME_LABEL: Record<HabitTimeKey, string> = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", anytime: "Anytime" };
export const TYPE_LABEL: Record<HabitTypeKey, string> = { yes_no: "Yes or no", count: "A count", duration: "Time spent", quantity: "An amount", avoid: "Something to avoid" };

export const scheduleLabel = (h: Pick<HabitView, "schedule" | "perWeek" | "everyN">): string =>
  h.schedule === "x_per_week" ? (h.perWeek === 1 ? "Once a week" : `${h.perWeek} times a week`) : h.schedule === "weekdays" ? "Weekdays" : h.schedule === "every_n_days" ? `Every ${h.everyN ?? 2} days` : "Every day";

const amount = (n: number, unit: string) => `${n.toLocaleString()} ${unit}`.trim();
/** What was logged, in the target's own steps: "9 glasses", never "9.1"; a finer target keeps its decimals. */
const logged = (v: number, target: number) => (Number.isInteger(target) && v >= 1 ? Math.round(v) : Math.round(v * 10) / 10);

/** The line under a habit's name: what was logged of the target, that the day is skipped, this week's count, or the cue. */
export function habitLine(h: HabitView, entry: HabitEntry): string {
  if (isRest(entry)) return "Skipped";
  const parts: string[] = [];
  if (wantsAmount(h)) {
    const v = checkedIn(entry) ? (entry?.value ?? null) : null;
    // Past the goal the goal says nothing any more: "11 min", not "11 of 10 min".
    if (v !== null) parts.push(h.target && v < h.target ? `${logged(v, h.target).toLocaleString()} of ${amount(h.target, h.unit)}` : amount(h.target ? logged(v, h.target) : v, h.unit));
    else if (h.target) parts.push(amount(h.target, h.unit));
  }
  if (h.schedule === "x_per_week") parts.push(`${h.weekDone} of ${h.perWeek} this week`);
  if (!parts.length && h.cue) parts.push(h.cue);
  return parts.join(" · ");
}

export type Grace = HabitsView["grace"];

/** What a streak counts: days for a daily habit, weeks for a weekly target, else the scheduled days in a row. */
export function streakText(h: Pick<HabitView, "streak" | "schedule">): string {
  if (!h.streak) return "No streak";
  return h.schedule === "x_per_week" ? "-week streak" : h.schedule === "daily" ? "-day streak" : " in a row";
}

/** "147 days", "12 weeks", "8 in a row": a streak in a column of its own. */
export function streakWords(n: number, schedule: HabitView["schedule"]): string {
  if (!n) return "None yet";
  const unit = schedule === "x_per_week" ? "week" : schedule === "daily" ? "day" : null;
  return unit ? `${n.toLocaleString()} ${unit}${n === 1 ? "" : "s"}` : `${n.toLocaleString()} in a row`;
}
/** Streaks compared in days: a week counts seven. */
export const streakDays = (h: Pick<HabitView, "streak" | "schedule">): number => h.streak * (h.schedule === "x_per_week" ? 7 : 1);

/** Why a streak stands or starts over, by the rule chosen in setup. */
export function graceText(grace: Grace, weekly = false): string {
  const [one, two] = weekly ? ["week", "weeks"] : ["day", "days"];
  if (grace === "strict") return `Any missed ${one} starts a streak over.`;
  if (grace === "skip_days") return weekly ? "A week you skip doesn’t break a streak." : "Days you skip don’t break a streak; a missed day does.";
  return `One missed ${one} is forgiven. Two missed ${two} in a row start a streak over.`;
}

/** The tooltip word of day `i` of the heatmap. */
export function dayWord(h: HabitView, i: number, grace: Grace): string {
  const code = h.heat[i] ?? 0;
  if (code === 6) return "Before you started";
  if (code === 0) return "Not scheduled";
  if (code !== 1) return { 2: "Skipped", 3: "Skipped", 4: "Partly done", 5: "Done" }[code] ?? "Missed";
  if (i === h.heat.length - 1) return "Not checked in yet";
  if (grace !== "never_miss_twice" || h.schedule === "x_per_week") return "Missed";
  // The nearest scheduled days around it: a miss between two that were kept did not break the streak.
  const near = (step: 1 | -1) => {
    let j = i + step;
    while (h.heat[j] === 0) j += step;
    return h.heat[j];
  };
  const kept = (c: number | undefined) => c !== undefined && c !== 1 && c !== 6;
  return kept(near(-1)) && kept(near(1)) ? "Missed, streak kept" : "Missed";
}

/** Days since the habit started, today included, as far as the heatmap goes. */
export const ageInDays = (h: HabitView): number => h.heat.filter((c) => c !== 6).length;

// ───────────────────────────────────────────────────────────────────────────── a habit as its form holds it

export interface HabitForm {
  name: string;
  type: HabitTypeKey;
  schedule: HabitScheduleKey;
  perWeek: number;
  everyN: number;
  target: number | null;
  unit: string;
  time: HabitTimeKey;
  cue: string;
}

export const NEW_HABIT: HabitForm = { name: "", type: "yes_no", schedule: "daily", perWeek: 3, everyN: 2, target: null, unit: "", time: "anytime", cue: "" };

const TYPE_KEYS = ["yes_no", "count", "duration", "quantity", "avoid"] as const satisfies readonly HabitTypeKey[];
const SCHEDULE_KEYS = ["daily", "x_per_week", "weekdays", "every_n_days"] as const satisfies readonly HabitScheduleKey[];

/** A habit's row as the form (paused habits are not in `habits_view`). */
export function formOfRow(row: RowDTO, db: AppDb): HabitForm {
  const opt = <K extends string>(role: string, keys: readonly K[], fallback: K) => (keyOf(read.opt(row, db.p(role)), keys) as K | null) ?? fallback;
  return {
    name: read.text(row, db.p("habit.name")),
    type: opt("habit.type", TYPE_KEYS, "yes_no"),
    schedule: opt("habit.schedule", SCHEDULE_KEYS, "daily"),
    perWeek: read.num(row, db.p("habit.per_week")) ?? 3,
    everyN: read.num(row, db.p("habit.every_n")) ?? 2,
    target: read.num(row, db.p("habit.target")),
    unit: read.text(row, db.p("habit.unit")),
    time: opt("habit.time", TIMES, "anytime"),
    cue: read.text(row, db.p("habit.cue")),
  };
}

export const formOf = (h: HabitView): HabitForm => ({ name: h.name, type: h.type, schedule: h.schedule, perWeek: h.perWeek, everyN: h.everyN ?? 2, target: h.target, unit: h.unit, time: h.time, cue: h.cue });

/** The cells of the Habits table a form writes: a target only for a counted habit, "times a week" only for that schedule. */
export function habitCells(db: AppDb, f: HabitForm): Record<Id, CellValue | null> {
  const out: Record<Id, CellValue | null> = {};
  const set = (role: string, v: CellValue | null) => {
    const p = db.p(role);
    if (p) out[p.id] = v;
  };
  const pick = (role: string, key: string) => {
    const id = optionFor(db.p(role), key);
    if (id) set(role, write.select(id));
  };
  set("habit.name", write.text(f.name.trim()));
  pick("habit.type", f.type);
  pick("habit.schedule", f.schedule);
  set("habit.per_week", f.schedule === "x_per_week" ? write.num(Math.min(7, Math.max(1, Math.round(f.perWeek)))) : null);
  set("habit.every_n", f.schedule === "every_n_days" ? write.num(Math.max(2, Math.round(f.everyN))) : null);
  set("habit.target", wantsAmount(f) && f.target ? write.num(f.target) : null);
  set("habit.unit", wantsAmount(f) && f.unit.trim() ? write.text(f.unit.trim()) : null);
  pick("habit.time", f.time);
  set("habit.cue", f.cue.trim() ? write.text(f.cue.trim()) : null);
  return out;
}

/** The cells of a habit made now: the form's, active, starting today. */
export function newHabitCells(db: AppDb, f: HabitForm, today: string): Record<Id, CellValue> {
  const out: Record<Id, CellValue> = {};
  for (const [id, v] of Object.entries(habitCells(db, f))) if (v) out[id] = v;
  const active = db.p("habit.active");
  if (active) out[active.id] = write.check(true);
  const started = db.p("habit.started");
  if (started) out[started.id] = write.date(today);
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── the library's hints

export interface HabitHints {
  type?: HabitTypeKey;
  schedule?: HabitScheduleKey;
  perWeek?: number;
  target?: number;
  unit?: string;
}

/** What a suggestion's description says about it: "8 glasses · daily", "yes/no · 3× week", "20 min · weekdays". */
export function habitHints(description: string | undefined): HabitHints {
  if (!description) return {};
  const d = description.toLowerCase();
  const out: HabitHints = {};
  const n = /(\d+(?:\.\d+)?)\s*([a-z]+)\b/.exec(d.replace(/\d+\s*×\s*(?:a\s+)?week/, ""));
  if (d.includes("yes/no")) out.type = "yes_no";
  else if (d.includes("avoid")) out.type = "avoid";
  else if (d.includes("duration") || (n && /^(?:min|h|hours?|minutes?)$/.test(n[2]))) out.type = "duration";
  else if (d.includes("count") || (n && n[2] === "steps")) out.type = "count";
  else if (n) out.type = "quantity";
  if (n && out.type !== "yes_no" && out.type !== "avoid") {
    out.target = Number(n[1]);
    out.unit = n[2];
  }
  const times = /(\d)\s*×\s*(?:a\s+)?week/.exec(d);
  if (d.includes("weekdays")) out.schedule = "weekdays";
  else if (times) {
    out.schedule = "x_per_week";
    out.perWeek = Number(times[1]);
  } else if (d.includes("weekly")) {
    out.schedule = "x_per_week";
    out.perWeek = 1;
  } else if (d.includes("daily")) out.schedule = "daily";
  return out;
}

/** A suggestion as a new habit. */
export const formOfOption = (o: { label: string; description?: string }): HabitForm => ({ ...NEW_HABIT, name: o.label, ...habitHints(o.description) });
