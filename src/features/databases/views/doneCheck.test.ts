import { describe, expect, test } from 'vitest';
import type { CellValue, Property, RowDTO } from '@/backend/types';
import { doneCells, doneTarget, isDone } from './doneCheck';

const prop = (id: string, name: string, type: Property['type'], extra: Partial<Property> = {}): Property => ({ id, name, type, config: {}, hidden: false, sortKey: id, ...extra });
const row = (values: Record<string, CellValue>): RowDTO => ({ id: 'r', values, createdAt: 0, updatedAt: 0 }) as unknown as RowDTO;

// The Rust Life OS Tasks database: Status (role task.status), a hidden Done flag (task.done) and a visible "Top 3".
const status = prop('st', 'Status', 'status', {
  role: 'task.status',
  config: { options: [{ id: 'inbox', name: 'Inbox', color: 'gray', group: 'todo' }, { id: 'next', name: 'Next', color: 'blue', group: 'todo' }, { id: 'done', name: 'Done', color: 'green', group: 'complete' }] },
});
const flag = prop('df', 'Done', 'checkbox', { role: 'task.done', hidden: true });
const top3 = prop('t3', 'Top 3', 'checkbox', { role: 'task.top3' });

describe('the card task check (VIS-05/10)', () => {
  test('"Top 3" is never the task check: the Done flag and Status are', () => {
    const t = doneTarget([status, flag, top3], [status, top3]);
    expect(t?.flag?.id).toBe('df');
    expect(t?.status?.id).toBe('st');
  });

  test('ticking completes the task: the flag and the status move together; unticking reopens to Next', () => {
    const t = doneTarget([status, flag, top3], [top3])!;
    expect(doneCells(t, true)).toEqual({ df: { t: 'check', v: true }, st: { t: 'status', v: 'done' } });
    expect(doneCells(t, false)).toEqual({ df: { t: 'check', v: false }, st: { t: 'status', v: 'next' } });
  });

  test('a card reads done from its flag or its status (dragged to Done before the upkeep ticks the flag)', () => {
    const t = doneTarget([status, flag], [])!;
    expect(isDone(row({ df: { t: 'check', v: true }, st: { t: 'status', v: 'next' } }), t)).toBe(true);
    expect(isDone(row({ df: { t: 'check', v: false }, st: { t: 'status', v: 'done' } }), t)).toBe(true);
    expect(isDone(row({ df: { t: 'check', v: false }, st: { t: 'status', v: 'inbox' } }), t)).toBe(false);
  });

  test('the browser demo (Status only) completes through the status', () => {
    const t = doneTarget([status, top3], [top3])!;
    expect(t.flag).toBeUndefined();
    expect(doneCells(t, true)).toEqual({ st: { t: 'status', v: 'done' } });
  });

  test('a plain database: only a visible checkbox named Done or Completed qualifies', () => {
    const reviewed = prop('rv', 'Reviewed', 'checkbox');
    const shipped = prop('sh', 'Shipped', 'checkbox');
    expect(doneTarget([reviewed, shipped], [reviewed, shipped])).toBeNull();
    const completed = prop('cp', 'Completed', 'checkbox');
    expect(doneTarget([reviewed, completed], [reviewed, completed])?.flag?.id).toBe('cp');
    // hidden in this view: no check
    expect(doneTarget([reviewed, completed], [reviewed])).toBeNull();
  });

  test('a status without a complete group is not a task status', () => {
    const plain = prop('s2', 'Stage', 'select', { role: 'task.status', config: { options: [{ id: 'a', name: 'Idea', color: 'gray' }] } });
    expect(doneTarget([plain], [plain])).toBeNull();
  });
});
