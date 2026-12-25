/** A date being changed on the phone: the parts the native pickers speak, and back. Pure. */
import { addDays, differenceInCalendarDays, format } from 'date-fns';
import type { DateValue } from '@/backend/types';
import { parseDateString } from '@/features/databases/engine/values';

/** Day "YYYY-MM-DD" and time "HH:MM"; "" for none. */
export interface DateDraft {
  day: string;
  time: string;
  endDay: string;
  endTime: string;
}

const part = (s: string | undefined, pattern: string): string => {
  const t = parseDateString(s);
  return t === null ? '' : format(new Date(t), pattern);
};

export function toDraft(v: DateValue | null): DateDraft {
  const time = !!v?.time;
  return { day: part(v?.start, 'yyyy-MM-dd'), time: time ? part(v?.start, 'HH:mm') : '', endDay: part(v?.end, 'yyyy-MM-dd'), endTime: time ? part(v?.end, 'HH:mm') : '' };
}

const at = (day: string, time: string): Date => new Date(`${day}T${time}`);

/** Null without a day. A range that ends before it starts is `'order'`. */
export function fromDraft(d: DateDraft): DateValue | null | 'order' {
  if (!d.day) return null;
  if (!d.time) {
    if (!d.endDay || d.endDay === d.day) return { start: d.day, time: false };
    return d.endDay < d.day ? 'order' : { start: d.day, end: d.endDay, time: false };
  }
  const start = at(d.day, d.time);
  const value: DateValue = { start: start.toISOString(), time: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  if (!d.endDay) return value;
  const end = at(d.endDay, d.endTime || d.time);
  if (end < start) return 'order';
  return end.getTime() === start.getTime() ? value : { ...value, end: end.toISOString() };
}

/** The same thing on another day: it keeps its time and its length. */
export function moveToDay(v: DateValue | null, day: string): DateValue {
  const d = toDraft(v);
  if (!d.day) return { start: day, time: false };
  const by = differenceInCalendarDays(at(day, '00:00'), at(d.day, '00:00'));
  const endDay = d.endDay ? format(addDays(at(d.endDay, '00:00'), by), 'yyyy-MM-dd') : '';
  const out = fromDraft({ ...d, day, endDay });
  return out === null || out === 'order' ? { start: day, time: false } : out;
}
