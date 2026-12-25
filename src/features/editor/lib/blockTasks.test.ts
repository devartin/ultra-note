import { getSchema } from '@tiptap/core';
import { describe, expect, test } from 'vitest';
import { schemaExtensions } from '../schema';
import { taskLine } from './blockTasks';

const schema = getSchema(schemaExtensions());
const line = (...content: object[]) => schema.nodeFromJSON({ type: 'todoItem', attrs: { checked: false }, content });
const read = (...content: object[]) => taskLine(line(...content), 'b1', (id) => (id === 'p1' ? 'Kitchen renovation' : ''));

describe('a line as a task', () => {
  test('its words, with the names of the pages in it', () =>
    expect(read({ type: 'text', text: 'Ask about ' }, { type: 'mention', attrs: { kind: 'page', pageId: 'p1' } }, { type: 'text', text: '  tomorrow 3pm ' })).toEqual({ text: 'Ask about Kitchen renovation tomorrow 3pm', blockId: 'b1' }));
  test('a date in it is kept as a date, not as words', () =>
    expect(read({ type: 'text', text: 'Pay rent ' }, { type: 'mention', attrs: { kind: 'date', date: { start: '2027-01-01', time: false } } })).toEqual({ text: 'Pay rent', blockId: 'b1', date: { start: '2027-01-01', time: false } }));
  test('an empty line is no task', () => expect(read({ type: 'text', text: '   ' })).toBeNull());
});
