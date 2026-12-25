import { describe, expect, test } from 'vitest';
import type { DbSchema, RowDTO } from '@/backend/types';
import { write } from '@/features/lifeapps/cells';
import { dbOf, doneCells, isDone } from './actions';
import { dayWords, lateWords } from './dayWords';
import { isMore, keyOfTab, moreLists, queryOf, rowWhen, soonestFirst, summary } from './lists';
import { notesDoc, readNotes } from './notes';

const opts = (keys: string[]) => ({ options: keys.map((k) => ({ id: k, name: k })) });
const db = dbOf({
  database: { id: 'tasks', title: 'Tasks', primaryPropId: 'title', roles: { 'task.status': 'status', 'task.due': 'due', 'task.scheduled': 'plan', 'task.completed': 'at' } },
  properties: [
    { id: 'title', name: 'Title', type: 'title', role: 'task.title', config: {} },
    { id: 'status', name: 'Status', type: 'status', role: 'task.status', config: opts(['inbox', 'next', 'scheduled', 'waiting', 'someday', 'done']) },
    { id: 'due', name: 'Due', type: 'date', role: 'task.due', config: {} },
    { id: 'plan', name: 'Scheduled', type: 'date', role: 'task.scheduled', config: {} },
    { id: 'at', name: 'Completed at', type: 'date', role: 'task.completed', config: {} },
  ],
} as unknown as DbSchema);
const row = (values: Record<string, unknown>) => ({ id: 'r', values: { status: write.status('next'), ...values } }) as unknown as RowDTO;
const TODAY = '2026-11-26';

describe('the day at the right of a task', () => {
  test('late is said in days, and only an open task is late', () => {
    expect(rowWhen(row({ due: write.date('2026-11-21') }), db, TODAY)).toEqual({ text: '5 days late', late: true });
    expect(rowWhen(row({ due: write.date('2026-11-25') }), db, TODAY)).toEqual({ text: 'Yesterday', late: true });
    expect(rowWhen(row({ status: write.status('done'), due: write.date('2026-11-21'), at: write.date(TODAY) }), db, TODAY)).toEqual({ text: 'Today', late: false });
  });
  test('due today and planned for an hour of today: the hour', () => {
    const at = new Date(`${TODAY}T09:30:00`).toISOString();
    expect(rowWhen(row({ due: write.date(TODAY), plan: write.date(at, undefined, true) }), db, TODAY)?.text).toBe('9:30 AM');
    expect(rowWhen(row({ due: write.date(TODAY) }), db, TODAY)?.text).toBe('Today');
    expect(rowWhen(row({}), db, TODAY)).toBeNull();
  });
  test('words for days', () => {
    expect(dayWords('2026-11-27', `2026-11-27T15:00:00`, TODAY)).toBe('Tomorrow 3:00 PM');
    expect(lateWords('2026-11-24', TODAY)).toBe('2 days late');
  });
});

describe('lists', () => {
  test('a link opens the list it names; "today" is Due', () => {
    expect(keyOfTab('tasks:waiting')).toBe('waiting');
    expect(keyOfTab('today')).toBe('due');
    expect(keyOfTab('list:abc')).toBe('list:abc');
    expect(keyOfTab('review')).toBeNull();
    expect(keyOfTab(undefined)).toBeNull();
    expect([isMore('due'), isMore('inbox'), isMore('someday'), isMore('list:x')]).toEqual([false, false, true, true]);
  });
  test('Due is every open task with a day, planned ones too', () => {
    const q = queryOf(db, 'due', TODAY);
    expect(JSON.stringify(q?.filter)).toContain('not_empty');
    expect(JSON.stringify(q?.filter)).toContain('"value":"done"');
    expect(q?.sorts?.[0]).toEqual({ prop: 'due', dir: 'asc' });
    expect(queryOf(undefined, 'due', TODAY)).toBeNull();
  });
  test('Due is in the order of the days it shows, whether due or planned', () => {
    const at = (h: string) => write.date(new Date(`${TODAY}T${h}:00`).toISOString(), undefined, true);
    const rows = [row({ due: write.date('2026-12-05') }), row({ due: write.date('2026-12-08') }), row({ plan: at('13:30') }), row({ plan: write.date('2026-11-29') }), row({ due: write.date(TODAY) }), row({ due: write.date('2026-11-21') }), row({ plan: at('09:00') })];
    expect(soonestFirst(rows, db)).toEqual([5, 6, 2, 4, 3, 0, 1]);
  });
  test('the sentence under the title counts nothing when there is nothing', () => {
    const v = { overdue: 2, dueToday: 3 } as Parameters<typeof summary>[0];
    expect(summary(v)).toBe('2 late, 3 due today');
    expect(summary({ ...v, overdue: 0, dueToday: 0 } as Parameters<typeof summary>[0])).toBe('');
  });
  test('"More" has the other statuses and your open lists', () => {
    const lists = [
      { id: 'a', name: 'Website', total: 4, done: 1 },
      { id: 'b', name: 'Old', total: 2, done: 2 },
    ] as unknown as Parameters<typeof moreLists>[1];
    expect(moreLists(null, lists).map((l) => l.label)).toEqual(['Scheduled', 'Waiting', 'Someday', 'Done', 'Website']);
  });
});

test('ticking files a task under Done with its day; taking it back puts it where it belongs', () => {
  const r = row({ due: write.date(TODAY) });
  const done = doneCells(r, db, true);
  expect(done.status).toEqual(write.status('done'));
  expect(done.at).not.toBeNull();
  const back = doneCells({ ...r, values: { ...r.values, ...done } } as RowDTO, db, false);
  expect(back).toEqual({ status: write.status('scheduled'), at: null });
  expect(doneCells(row({}), db, false).status).toEqual(write.status('inbox'));
  expect(isDone({ ...r, values: { ...r.values, status: write.status('done') } } as RowDTO, db)).toBe(true);
});

describe('notes', () => {
  test('typed lines come back as they were typed', () => {
    for (const text of ['', 'One line', 'Two\nlines', 'A gap\n\nin the middle']) expect(readNotes(notesDoc(text))).toEqual({ text, plain: true });
  });
  test('they come back from the store in one group, and can still be typed', () => {
    const doc = notesDoc('Ask about the fee\nand the card');
    expect(readNotes({ ...doc, content: [{ type: 'blockGroup', content: doc.content }] })).toEqual({ text: 'Ask about the fee\nand the card', plain: true });
  });
  test('notes with more than lines in them are not typed over', () => {
    const doc = { type: 'doc', content: [{ type: 'blockContainer', attrs: { id: 'a' }, content: [{ type: 'heading', content: [{ type: 'text', text: 'Plan' }] }] }] } as unknown as Parameters<typeof readNotes>[0];
    expect(readNotes(doc)).toEqual({ text: 'Plan', plain: false });
    const bold = { type: 'doc', content: [{ type: 'blockContainer', attrs: { id: 'a' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }] }] }] }] } as unknown as Parameters<typeof readNotes>[0];
    expect(readNotes(bold).plain).toBe(false);
  });
});
