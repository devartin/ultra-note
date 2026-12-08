/**
 * Date mentions as words: how a page shows one ("Thu, Dec 3, 3 PM", "Tomorrow") and the same reading for the plain
 * text a page leaves elsewhere (backlink snippets). Light on purpose (no editor code), so panels outside the editor can
 * use it without loading the editor.
 */
import { format as dfmt, isSameDay } from 'date-fns';
import type { DateValue } from '@/backend/types';
import { formatDate, formatDayLabel, formatTime, toDate } from '@/lib/dates';

/**
 * A date mention as written in a page: "Today", "Tomorrow", "Yesterday" stay relative; any other day keeps its date
 * ("Thu, Dec 3, 3 PM", not "Thursday 3 PM", ED-29), so the text still reads right next week.
 */
export function mentionDateText(d: DateValue): string {
  const day = (v: string) => {
    const label = formatDayLabel(v);
    if (label === 'Today' || label === 'Tomorrow' || label === 'Yesterday') return label;
    const x = toDate(v);
    return `${dfmt(x, 'EEE')}, ${formatDate(x)}`;
  };
  const one = (v: string) => (d.time ? `${day(v)}, ${formatTime(v)}` : day(v));
  if (!d.end) return one(d.start);
  const sameDay = d.time && isSameDay(toDate(d.start), toDate(d.end));
  return `${one(d.start)} → ${sameDay ? formatTime(d.end) : one(d.end)}`;
}

/** An ISO date as a mention stores it: `2026-12-05`, `2026-12-05T15:00`, `2026-12-05T15:00:00.000Z`. */
const ISO = String.raw`\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?`;
const FULL_ISO = new RegExp(`^${ISO}$`);

/**
 * A date mention in plain document text: "@" and its ISO start, and for a range "→" and its end, as the backends
 * write it (Rust `push_inline_text`): `@2026-12-05`, `@2026-12-05T15:00`, `@2027-03-08→2027-03-10`. A snippet may cut
 * the end short (`@2027-03-08→2027-0…`).
 */
const DATE_MENTION = new RegExp(String.raw`(^|[^\w.@])@(${ISO})(?:→(${ISO}|[\dT:+-]*))?(?![\w:-])`, 'g');

const validDate = (v: string) => !Number.isNaN(toDate(v).getTime());

/**
 * Backlink snippet text with its date mentions read the way the page shows them ("See @Plan at Sat, Dec 5, 3 PM",
 * "from Mon, Mar 8, 2027 → Wed, Mar 10, 2027").
 */
export function readableSnippet(snippet: string): string {
  if (!snippet.includes('@')) return snippet;
  return snippet.replace(DATE_MENTION, (whole, before: string, start: string, end: string | undefined) => {
    if (!validDate(start)) return whole;
    const time = start.includes('T');
    if (end === undefined) return before + mentionDateText({ start, time });
    // The whole range, or (cut by the snippet) its start and the arrow, so the "…" after it reads on.
    if (FULL_ISO.test(end) && validDate(end)) return before + mentionDateText({ start, end, time });
    return `${before}${mentionDateText({ start, time })} →`;
  });
}
