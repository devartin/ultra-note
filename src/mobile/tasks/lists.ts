/**
 * Which tasks a list shows and what its rows say. Due is the phone's own: every open task with a day, soonest first, so
 * the sentence under the title never counts something this screen cannot show. The others are the desktop's lists.
 */
import type { DbQueryOverride, Id, LifeOsList, LifeOsToday, RowDTO } from '@/backend/types';
import { clockText } from '@/features/calendar/clock';
import { dayOf, optionFor, read } from '@/features/lifeapps/cells';
import type { AppDb } from '@/features/lifeapps/data';
import { LANES, laneLabel, laneQuery, listQuery, type StatusKey } from '@/features/lifeapps/tasks';
import { isDone, whenOf } from './actions';
import { dayLabel, lateWords } from './dayWords';

export type ListKey = 'due' | StatusKey | `list:${Id}`;
const MORE = ['scheduled', 'waiting', 'someday', 'done'] as const;

export const isListKey = (v: unknown): v is ListKey => typeof v === 'string' && (v === 'due' || v.startsWith('list:') || (v !== 'today' && LANES.some((l) => l.key === v)));

/** Where a link leads: `tasks:waiting`, `waiting`, `list:<id>`; `today` is Due. Null for the list used last. */
export function keyOfTab(tab: string | undefined): ListKey | null {
  if (!tab) return null;
  const key = tab.startsWith('tasks:') ? tab.slice(6) : tab;
  if (key === 'today') return 'due';
  return isListKey(key) ? key : null;
}

export const nameOf = (key: ListKey, lists: readonly LifeOsList[] | null): string =>
  key === 'due' ? 'Due' : key.startsWith('list:') ? (lists?.find((l) => l.id === key.slice(5))?.name || 'List') : laneLabel(key as StatusKey);

/** Lists that are not one of the three keys beside "More". */
export const isMore = (key: ListKey): boolean => key !== 'due' && key !== 'inbox' && key !== 'next';

export function queryOf(db: AppDb | undefined, key: ListKey, today: string): DbQueryOverride | null {
  if (key.startsWith('list:')) return listQuery(db, key.slice(5), false);
  if (key !== 'due') return laneQuery(db, key as StatusKey, today);
  const status = db?.p('task.status');
  const done = optionFor(status, 'done');
  const by = [db?.p('task.due'), db?.p('task.scheduled')].filter((p) => !!p);
  if (!status || !by.length) return null;
  return {
    filter: { and: [...(done ? [{ prop: status.id, op: 'neq' as const, value: done }] : []), { or: by.map((p) => ({ prop: p.id, op: 'not_empty' as const })) }] },
    sorts: [...by.map((p) => ({ prop: p.id, dir: 'asc' as const })), { prop: '$created', dir: 'desc' }],
  };
}

/** The most open tasks with a day that are put in order here. */
export const ORDERED = 500;

/**
 * Due, soonest first by the one day each row shows (`whenOf`: due, else planned), its hours before the rest of the day.
 * The query can sort by one column and then the other, which leaves everything that is only planned at the end.
 */
export function soonestFirst(rows: readonly RowDTO[], db: AppDb): number[] {
  const at = rows.map((r) => {
    const when = whenOf(r, db);
    const day = dayOf(when) ?? '9999';
    return when?.time ? `${day} ${String(Date.parse(when.start)).padStart(15, '0')}` : `${day}~`;
  });
  return rows.map((_, i) => i).sort((a, b) => (at[a] < at[b] ? -1 : at[a] > at[b] ? 1 : a - b));
}

/** The lists behind "More": the rest of the statuses with how many are in them, then your own. */
export function moreLists(view: LifeOsToday | null, lists: readonly LifeOsList[] | null): { key: ListKey; label: string; count: number }[] {
  return [
    ...MORE.map((k) => ({ key: k as ListKey, label: laneLabel(k), count: k === 'done' ? 0 : (view?.byStatus[k] ?? 0) })),
    ...(lists ?? []).filter((l) => !(l.total > 0 && l.done === l.total)).map((l) => ({ key: `list:${l.id}` as ListKey, label: l.name || 'Untitled', count: l.total - l.done })),
  ];
}

/** The day at the right of a row, and whether it is late. */
export function rowWhen(row: RowDTO, db: AppDb, today: string): { text: string; late: boolean } | null {
  if (isDone(row, db)) {
    const day = dayOf(read.date(row, db.p('task.completed')));
    return day ? { text: dayLabel(day, today), late: false } : null;
  }
  const when = whenOf(row, db);
  const day = dayOf(when);
  if (!when || !day) return null;
  if (day < today) return { text: lateWords(day, today), late: true };
  if (when.time) return { text: day === today ? clockText(when.start) : `${dayLabel(day, today)}, ${clockText(when.start)}`, late: false };
  return { text: dayLabel(day, today), late: false };
}

/** What an empty list says. */
export function emptyOf(key: ListKey): { title: string; body: string } {
  if (key === 'due') return { title: 'Nothing with a date', body: 'Tasks with a day show up here, the soonest first.' };
  if (key === 'inbox') return { title: 'Your Inbox is empty', body: 'New tasks land here until you sort them.' };
  if (key === 'done') return { title: 'Nothing done yet', body: 'Tasks you tick go here, the newest first.' };
  if (key.startsWith('list:')) return { title: 'No open tasks in this list', body: 'Open a task and choose this list to add it.' };
  return { title: `Nothing in ${laneLabel(key as StatusKey)}`, body: LANES.find((l) => l.key === key)?.about ?? '' };
}

/** "2 late, 3 due today"; nothing when there is nothing to say. */
export function summary(v: LifeOsToday | null): string {
  if (!v) return '';
  return [v.overdue ? `${v.overdue} late` : '', v.dueToday ? `${v.dueToday} due today` : ''].filter(Boolean).join(', ');
}
