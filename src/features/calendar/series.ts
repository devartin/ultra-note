/**
 * Events of your own that repeat. One row holds the whole series: its date is the first time, its Repeat column the rule,
 * and "Skipped days" the days that were taken out (deleted, or changed into an event of their own). Both backends draw the
 * other days from that (Rust `series_days`, the mock's `seriesDays`); nothing is copied.
 */
import { REPEATS, repeatFrom, repeatKeyOf } from "./remindRules";

export type EventRepeat = "never" | "day" | "weekdays" | "week" | "2weeks" | "month" | "year" | "other";
/** `other`: a rule made elsewhere, which this form can't show; it is kept as it is. */
export const EVENT_REPEATS: { value: EventRepeat; label: string }[] = [
  ...REPEATS.slice(0, 4),
  { value: "2weeks", label: "Every two weeks" },
  ...REPEATS.slice(4),
  { value: "year", label: "Every year" },
];

/** What an edit or a deletion is for. */
export type Scope = "one" | "later" | "all";

const UNTIL = /;?UNTIL=(\d{4})(\d{2})(\d{2})[^;]*/i;
const noon = (day: string) => new Date(`${day}T12:00:00`);
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The rule without its end, and the last day it can fall on. */
export function splitUntil(rrule: string): { rule: string; until: string } {
  const m = UNTIL.exec(rrule);
  return m ? { rule: rrule.replace(UNTIL, "").replace(/^;/, ""), until: `${m[1]}-${m[2]}-${m[3]}` } : { rule: rrule, until: "" };
}
export const withUntil = (rule: string, until: string) => (until ? `${rule};UNTIL=${until.replace(/-/g, "")}` : rule);

/** The rule of a choice for a series that starts on `day`; `kept` is the rule it had ("other" keeps it). */
export function ruleOf(repeat: EventRepeat, day: string, until: string, kept = ""): string | null {
  if (repeat === "never") return null;
  if (repeat === "other") return withUntil(splitUntil(kept).rule, until);
  const week = repeatFrom("week", noon(day))?.repeat.rrule ?? "";
  if (repeat === "2weeks") return withUntil(week.replace("FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=2"), until);
  // February 29 is the last day of February in the years without one.
  if (repeat === "year") return withUntil(day.endsWith("-02-29") ? "FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=-1" : "FREQ=YEARLY", until);
  return withUntil(repeatFrom(repeat, noon(day))?.repeat.rrule ?? "FREQ=DAILY", until);
}

/** The choice and the end a stored rule stands for. */
export function repeatOf(rrule: string, day: string): { repeat: EventRepeat; until: string } {
  const { rule, until } = splitUntil(rrule);
  const choice = EVENT_REPEATS.find((r) => r.value !== "never" && ruleOf(r.value, day, "") === rule)?.value;
  // "FREQ=WEEKLY" from a file or the table says the same as with its day.
  const plain = /^FREQ=(DAILY|WEEKLY|MONTHLY)$/.test(rule) ? repeatKeyOf({ rrule: rule, dtstart: day }) : undefined;
  return { repeat: choice ?? plain ?? "other", until };
}

/** The first day a series really falls on: "weekdays" never starts on a Saturday. */
export function firstDay(repeat: EventRepeat, day: string): string {
  if (repeat !== "weekdays") return day;
  const at = repeatFrom("weekdays", noon(day))?.at;
  return at ? isoOf(at) : day;
}

/** "2026-12-25, 2027-01-01" */
export const readSkipped = (text: string): string[] => [...new Set(text.match(/\d{4}-\d{2}-\d{2}/g) ?? [])].sort();
export const writeSkipped = (days: readonly string[]): string => [...new Set(days)].sort().join(", ");
