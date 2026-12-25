/**
 * Date helpers (date-fns v4). Display-oriented; Rust owns recurrence and authoritative parsing.
 */
import {
  addDays, differenceInCalendarDays, format as fmt, formatDistanceToNowStrict, getDaysInMonth, isSameDay, isToday, isTomorrow,
  isValid, isYesterday, parseISO, startOfDay, startOfMonth, startOfWeek,
} from "date-fns";

export type DateFormatStyle = "full" | "mdy" | "dmy" | "ymd";

/** Mirrors §11.2 DateValue. */
export interface DateValue {
  start: string;
  end?: string;
  time: boolean;
  tz?: string;
}

let dateStyle: DateFormatStyle = "full";
let clock: 12 | 24 = 12;
let weekStart: 0 | 1 | 6 = 1;
/** Settings › General › Time zone (null: this computer's). "Today" follows it, as Rust's does. */
let timeZone: string | null = null;
/** The language for spelled-out dates: English as written in the chosen region ("en-GB": "Tuesday 1 December"). */
let wordsLocale: string | undefined;
let dayParts: Intl.DateTimeFormat | null = null;

/** `locale`: the region's locale from Settings ("de-DE"); `timeZone`: an IANA zone ("Asia/Tokyo"). */
export function setDatePrefs(p: { dateFormat?: DateFormatStyle; clock?: 12 | 24; weekStart?: 0 | 1 | 6; timeZone?: string | null; locale?: string }): void {
  if (p.dateFormat) dateStyle = p.dateFormat;
  if (p.clock) clock = p.clock;
  if (p.weekStart !== undefined) weekStart = p.weekStart;
  if (p.timeZone !== undefined && p.timeZone !== timeZone) {
    timeZone = null;
    dayParts = null;
    if (p.timeZone) {
      try {
        dayParts = new Intl.DateTimeFormat("en-US", { timeZone: p.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
        timeZone = p.timeZone;
      } catch {
        /* unknown zone: this computer's */
      }
    }
  }
  if (p.locale !== undefined) {
    const region = /^[a-z]{2,3}[-_]([A-Z]{2}|\d{3})\b/i.exec(p.locale)?.[1]?.toUpperCase();
    wordsLocale = region ? `en-${region}` : undefined;
  }
}
let zoneMoves = 0;
const zoneWatchers = new Set<() => void>();
/** The saved time zone is another one now, here and in the backend: "today" may be another day (settings/timezone.ts). */
export function zoneMoved(): void {
  zoneMoves++;
  zoneWatchers.forEach((f) => f());
}
/** For the screens' frame: a screen opened before the zone moved is built anew, so every date on it moves at once. */
export const zoneStore = {
  subscribe: (f: () => void) => {
    zoneWatchers.add(f);
    return () => void zoneWatchers.delete(f);
  },
  read: () => zoneMoves,
};

export function getWeekStart(): 0 | 1 | 6 {
  return weekStart;
}

export function toDate(v: Date | string | number): Date {
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v);
  // 'YYYY-MM-DD' must be local midnight, not UTC.
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return parseISO(v);
}

/**
 * 'YYYY-MM-DD'. With no argument: today in the time zone chosen in Settings (as Rust's "today"); with a date: its
 * local calendar day (dates built from local fields, such as a calendar grid's days).
 */
export function isoDay(d?: Date | number): string {
  if (d === undefined) return zonedDay();
  const x = typeof d === "number" ? new Date(d) : d;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

/** The calendar day ('YYYY-MM-DD') of the instant `at` in the time zone chosen in Settings (this computer's if none). */
export function zonedDay(at: Date | number = Date.now()): string {
  const t = typeof at === "number" ? new Date(at) : at;
  if (dayParts) {
    try {
      const parts = dayParts.formatToParts(t);
      const get = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
      const y = get("year");
      if (y) return `${y}-${get("month")}-${get("day")}`;
    } catch {
      /* fall through */
    }
  }
  return isoDay(t);
}

/** A day spelled out the way the chosen region writes it: "Tuesday, December 1" (US), "Tuesday 1 December" (UK). */
export function formatLongDay(day: string, opts: { year?: boolean } = {}): string {
  const d = toDate(day);
  if (!isValid(d)) return "—";
  const o: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric", ...(opts.year ? { year: "numeric" } : {}) };
  return d.toLocaleDateString(wordsLocale ?? "en-US", o);
}

/**
 * Month and weekday names in the app's own language (English as the chosen region writes it), whatever language the
 * computer uses: `toLocaleDateString(undefined, …)` put "Dezember" into English sentences.
 */
export function dayText(v: Date | string | number, opts: Intl.DateTimeFormatOptions): string {
  const d = toDate(v);
  if (!isValid(d)) return "—";
  return d.toLocaleDateString(wordsLocale ?? "en-US", opts);
}

/** The locale of those names, for a chart library that writes its own dates. */
export const wordsTag = (): string => wordsLocale ?? "en-US";

export function formatDate(v: Date | string | number, style: DateFormatStyle = dateStyle): string {
  const d = toDate(v);
  if (!isValid(d)) return "—";
  switch (style) {
    case "mdy": return fmt(d, "MM/dd/yyyy");
    case "dmy": return fmt(d, "dd/MM/yyyy");
    case "ymd": return fmt(d, "yyyy-MM-dd");
    default: return fmt(d, d.getFullYear() === new Date().getFullYear() ? "MMM d" : "MMM d, yyyy");
  }
}

export function formatTime(v: Date | string | number): string {
  const d = toDate(v);
  if (!isValid(d)) return "—";
  return clock === 24 ? fmt(d, "HH:mm") : fmt(d, d.getMinutes() === 0 ? "h a" : "h:mm a");
}

export function formatDateTime(v: Date | string | number): string {
  return `${formatDate(v)} ${formatTime(v)}`;
}

/** "Today", "Tomorrow", "Yesterday", weekday within ±6 days, else formatDate. */
export function formatDayLabel(v: Date | string | number, now: Date = new Date()): string {
  const d = toDate(v);
  if (!isValid(d)) return "—";
  if (isToday(d)) return "Today";
  if (isTomorrow(d)) return "Tomorrow";
  if (isYesterday(d)) return "Yesterday";
  const diff = differenceInCalendarDays(d, now);
  if (diff > 0 && diff < 7) return fmt(d, "EEEE");
  if (diff < 0 && diff > -7) return "Last " + fmt(d, "EEEE");
  return formatDate(d);
}

export function formatDateValue(v: DateValue): string {
  const start = v.time ? `${formatDayLabel(v.start)} ${formatTime(v.start)}` : formatDayLabel(v.start);
  if (!v.end) return start;
  const end = v.time ? (isSameDay(toDate(v.start), toDate(v.end)) ? formatTime(v.end) : `${formatDayLabel(v.end)} ${formatTime(v.end)}`) : formatDayLabel(v.end);
  return `${start} → ${end}`;
}

/** "just now", "2m ago", "3h ago", "Mar 4". */
export function formatRelative(v: Date | string | number, now: number = Date.now()): string {
  const d = toDate(v);
  const ms = now - d.getTime();
  if (ms < 45_000 && ms > -45_000) return "just now";
  if (ms > 0 && ms < 86_400_000 * 7) {
    const s = formatDistanceToNowStrict(d, { roundingMethod: "floor" });
    const [n, unit] = s.split(" ");
    const short = unit.startsWith("second") ? "s" : unit.startsWith("minute") ? "m" : unit.startsWith("hour") ? "h" : "d";
    return `${n}${short} ago`;
  }
  return formatDate(d);
}

/** Fraction of the month elapsed (budget pace marker, §5.10). */
export function monthProgress(now: Date = new Date()): number {
  return now.getDate() / getDaysInMonth(now);
}

export function daysInMonth(d: Date = new Date()): number {
  return getDaysInMonth(d);
}

/** 6×7 grid of days for a month view starting on the configured week start. */
export function monthGrid(month: Date, ws: 0 | 1 | 6 = weekStart): Date[] {
  const first = startOfWeek(startOfMonth(month), { weekStartsOn: ws });
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

export { startOfDay, isSameDay, isToday };
