import { describe, expect, test } from 'vitest';
import type { Property } from '@/backend/types';
import { offersFor } from './FindPanel';

const props: Property[] = [
  { id: 'name', name: 'Company', type: 'title', config: {}, hidden: false, sortKey: 'a' },
  { id: 'stage', name: 'Stage', type: 'status', config: { options: [{ id: 'o1', name: 'Won', color: 'green', group: 'complete' }, { id: 'o2', name: 'Lost', color: 'red', group: 'complete' }] }, hidden: false, sortKey: 'b' },
  { id: 'tags', name: 'Tags', type: 'multi_select', config: { options: [{ id: 't1', name: 'Wonderful', color: 'blue' }] }, hidden: false, sortKey: 'c' },
  { id: 'pin', name: 'Pin', type: 'secret', config: {}, hidden: false, sortKey: 'd' },
];

describe('what "Search or filter" offers', () => {
  test('a word that is a choice offers the finished rule first', () => {
    const [first, second] = offersFor(props, 'won');
    expect(first).toMatchObject({ hint: 'Stage', label: 'Won', rule: { prop: 'stage', op: 'eq', value: 'o1' } });
    expect(second.rule).toEqual({ prop: 'tags', op: 'any_of', value: ['t1'] });
  });
  test('with nothing typed, every property but secrets, and the two times', () => {
    expect(offersFor(props, '').map((o) => o.label)).toEqual(['Company', 'Stage', 'Tags', 'Created time', 'Last edited time']);
  });
  test('a property is found by its name', () => expect(offersFor(props, 'comp').map((o) => o.key)).toEqual(['name']));
});
