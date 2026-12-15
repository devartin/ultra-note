/**
 * Times next to a day: "Tomorrow · 3:00 PM", "Fri, Dec 4 · 4:00 PM". The time always carries its minutes ("4:00 PM",
 * not "4 PM") and a middle dot keeps it apart from the day, so the two numbers never run together ("Fri, Dec 4 4 PM").
 * Calendar's reminders, the Tasks list, quick add and capture all read this way, as Home does.
 */
import { formatTime } from "@/lib/dates";

/** "3:00 PM" or "15:00" (Settings' clock), minutes always shown. */
export function clockText(v: Date | string | number): string {
  const t = formatTime(v);
  return /^\d{1,2} \S+$/.test(t) ? t.replace(" ", ":00 ") : t;
}

/** "<day> · <time>": a day label and a time, kept apart. */
export function dayAndTime(day: string, v: Date | string | number): string {
  return `${day} · ${clockText(v)}`;
}
