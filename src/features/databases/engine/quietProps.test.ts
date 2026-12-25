import { describe, expect, test } from 'vitest';
import type { Property, PropType } from '@/backend/types';
import { quietProps } from './quietProps';

const p = (id: string, type: PropType, hidden = false): Property => ({ id, name: id, type, config: {}, hidden, sortKey: id });
const all = [p('name', 'title'), p('notes', 'text'), p('stage', 'status'), p('owner', 'select'), p('due', 'date'), p('key', 'secret')];

describe('what a new view shows under each title', () => {
  test('a board leaves out what its columns already say', () => expect(quietProps(all, 'board', 'stage')).toEqual(['due', 'owner']));
  test('a list shows the date and the state', () => expect(quietProps(all, 'list')).toEqual(['due', 'stage']));
  test('without a date or a choice, the first two', () => expect(quietProps([p('name', 'title'), p('a', 'text'), p('b', 'number'), p('c', 'text')], 'gallery')).toEqual(['a', 'b']));
  test('a table keeps every column', () => expect(quietProps(all, 'table')).toBeNull());
});
