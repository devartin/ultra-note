import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import { touchedReminders } from '../extensions/dateReminders';
import { schemaExtensions } from '../schema';
import { remindableDate, remindTime } from './dateReminders';

const at = (s: string) => new Date(s);

describe('when a date reminds', () => {
  test('a day reminds at 9 in the morning, a time at its time', () => {
    expect(new Date(remindTime({ start: '2026-12-26', time: false })).getHours()).toBe(9);
    expect(remindTime({ start: '2026-12-26T14:30:00.000Z', time: true })).toBe(Date.parse('2026-12-26T14:30:00.000Z'));
  });
  test('a date still to come stays as it is', () => {
    const d = { start: '2026-12-26', time: false };
    expect(remindableDate(d, at('2026-12-24T15:20:00'))).toBe(d);
    expect(remindableDate({ start: '2026-12-24', time: false }, at('2026-12-24T07:00:00'))).toEqual({ start: '2026-12-24', time: false });
  });
  test('today with its morning gone: the next whole hour, which the date then shows', () => {
    expect(remindableDate({ start: '2026-12-24', time: false }, at('2026-12-24T15:20:00'))).toEqual({ start: at('2026-12-24T16:00:00').toISOString(), time: true });
  });
  test('late at night it is tomorrow morning', () => expect(remindableDate({ start: '2026-12-24', time: false }, at('2026-12-24T23:20:00'))).toEqual({ start: '2026-12-25', time: false }));
  test('a time or a day that has passed cannot remind', () => {
    expect(remindableDate({ start: at('2026-12-24T14:00:00').toISOString(), time: true }, at('2026-12-24T15:20:00'))).toBeNull();
    expect(remindableDate({ start: '2026-12-20', time: false }, at('2026-12-24T15:20:00'))).toBeNull();
  });
});

describe('the reminders a change touches', () => {
  const schema = getSchema(schemaExtensions());
  const line = (id: string, text: string, reminderId: string | null) => ({
    type: 'blockContainer',
    attrs: { id },
    content: [{ type: 'paragraph', content: [{ type: 'text', text }, { type: 'mention', attrs: { kind: 'date', date: { start: '2027-01-02', time: false }, reminderId } }] }],
  });
  const state = () => EditorState.create({ doc: schema.nodeFromJSON({ type: 'doc', content: [{ type: 'blockGroup', content: [line('aaaaaaaaaaaa', 'Call ', 'r1'), line('bbbbbbbbbbbb', 'Pay ', 'r2'), line('cccccccccccc', 'Plain ', null)] }] }) });
  const find = (s: EditorState, text: string) => {
    let pos = -1;
    s.doc.descendants((n, p) => void (n.isText && n.text === text && (pos = p)));
    return pos;
  };
  const ids = (s: EditorState, f: (tr: EditorState['tr']) => EditorState['tr']) => [...touchedReminders([f(s.tr)]).keys()];
  test('typing in a line with one touches only that one', () => {
    const s = state();
    expect(ids(s, (tr) => tr.insertText('x', find(s, 'Call ')))).toEqual(['r1']);
    expect(ids(s, (tr) => tr.insertText('x', find(s, 'Plain ')))).toEqual([]);
  });
  test('deleting the chip or its whole line', () => {
    const s = state();
    const p = find(s, 'Pay ') + 4;
    expect(ids(s, (tr) => tr.delete(p, p + 1))).toEqual(['r2']);
    const block = s.doc.resolve(find(s, 'Pay '));
    expect(ids(s, (tr) => tr.delete(block.before(2), block.after(2)))).toEqual(['r2']);
  });
});
