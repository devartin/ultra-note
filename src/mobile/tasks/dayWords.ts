/**
 * A day in as few words as a phone row has room for. On its own, without the Tasks app's rules (`lifeapps/tasks.ts`),
 * because those bring the date parser with them and the capture sheet must not wait for it.
 */
import { clockText } from '@/features/calendar/clock';
import { dayText } from '@/lib/dates';

const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();

/** Whole days from `a` to `b` ("YYYY-MM-DD"). */
export const daysBetween = (a: string, b: string): number => Math.round((noon(b) - noon(a)) / 86_400_000);

/** "Today", "Tomorrow", "Yesterday", "Fri, Nov 27", with the year when it is another one. */
export function dayLabel(day: string, today: string): string {
  const d = daysBetween(today, day);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  const year = day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' as const };
  return dayText(`${day}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric', ...year });
}

/** "Tomorrow 3:00 PM"; `at` is an ISO time, or null for all day. */
export const dayWords = (day: string, at: string | null, today: string): string => (at ? `${dayLabel(day, today)} ${clockText(at)}` : dayLabel(day, today));

/** "5 days late", and for one day the word people use. */
export function lateWords(day: string, today: string): string {
  const n = daysBetween(day, today);
  return n === 1 ? 'Yesterday' : `${n} days late`;
}
