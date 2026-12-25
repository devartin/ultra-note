/** How often a reminder comes back: the choices of "Remind me", as the rules both backends read (remindRules.test.ts). */
import type { ReminderRepeat } from "@/backend/types";

export type RepeatKey = "never" | "day" | "weekdays" | "week" | "month";
export const REPEATS: { value: RepeatKey; label: string }[] = [
  { value: "never", label: "Never" },
  { value: "day", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "week", label: "Every week" },
  { value: "month", label: "Every month" },
];

const CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEKDAYS = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
const pad = (n: number) => String(n).padStart(2, "0");

/** A moment on the clock of `zone` (none: this computer's), as if that clock were this one's. */
function onClock(d: Date, zone?: string): Date {
  if (!zone) return new Date(d);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(d).map((x) => [x.type, Number(x.value)]));
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute);
}
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** The 29th, 30th and 31st fall on the last day of a shorter month; no month is left out. */
const monthly = (day: number) => (day <= 28 ? `FREQ=MONTHLY;BYMONTHDAY=${day}` : day === 31 ? "FREQ=MONTHLY;BYMONTHDAY=-1" : `FREQ=MONTHLY;BYMONTHDAY=${day === 29 ? "28,29" : "28,29,30"};BYSETPOS=-1`);

/**
 * A choice as a rule from `at` on, with its first time (weekdays: never a Saturday); null for "never". The rule is written
 * on the clock of `zone`, the time zone of Settings, which is how the backend reads it.
 */
export function repeatFrom(key: RepeatKey, at: Date, zone?: string): { at: Date; repeat: ReminderRepeat } | null {
  if (key === "never") return null;
  const when = new Date(at);
  if (key === "weekdays") while ([0, 6].includes(onClock(when, zone).getDay())) when.setDate(when.getDate() + 1);
  const first = onClock(when, zone);
  const rrule = key === "day" ? "FREQ=DAILY" : key === "weekdays" ? WEEKDAYS : key === "week" ? `FREQ=WEEKLY;BYDAY=${CODES[first.getDay()]}` : monthly(first.getDate());
  return { at: when, repeat: { rrule, dtstart: stamp(first) } };
}

/** The clock time of a rule (`HH:MM`) on this computer's clock. */
export function clockOf(r: ReminderRepeat, zone?: string): string {
  const there = new Date(r.dtstart);
  if (!zone) return r.dtstart.slice(11, 16);
  // How far that clock is from this one at that moment.
  const here = new Date(there.getTime() - (onClock(there, zone).getTime() - there.getTime()));
  return stamp(here).slice(11, 16);
}

/** The choice a stored rule is. */
export function repeatKeyOf(r: ReminderRepeat | undefined): RepeatKey {
  if (!r) return "never";
  if (r.rrule === WEEKDAYS) return "weekdays";
  return /FREQ=MONTHLY/.test(r.rrule) ? "month" : /FREQ=WEEKLY/.test(r.rrule) ? "week" : "day";
}

/** "Every day", "Weekdays". */
export const repeatLabel = (r: ReminderRepeat): string => REPEATS.find((x) => x.value === repeatKeyOf(r))?.label ?? "Repeats";

/** The next `HH:MM` from now on, today or tomorrow. */
export function nextClock(time: string, now: Date = new Date()): Date {
  const [h, m] = time.split(":").map(Number);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (at <= now) at.setDate(at.getDate() + 1);
  return at;
}
