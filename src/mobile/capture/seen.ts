/**
 * A clear day somewhere in a task that keeps its words ("Dentist on Friday at 3 with Jonas"). Only a day at the end is
 * taken by itself (`plainTask` in search/capture.ts); one in the middle is offered, so it is never missed in silence.
 */
import { CLEAR_DATE, regionDayFirst } from '@/features/search/capture';
import { parseNatural } from '@/lib/nlp';

/** "the 1st", "on the 22nd". */
const DAY_NUMBER = /\bthe\s+\d{1,2}(?:st|nd|rd|th)\b/i;

export function seenDay(text: string, now: Date = new Date()): { due: Date; hasTime: boolean } | null {
  const r = parseNatural(text, now, { dayFirst: regionDayFirst() });
  const day = r.spans.find((s) => s.kind === 'date');
  if (!r.start || !day || r.recurrence) return null;
  const words = text.slice(day.index, day.index + day.length);
  return CLEAR_DATE.test(words) || DAY_NUMBER.test(words) ? { due: r.start, hasTime: r.hasTime } : null;
}
