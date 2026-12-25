import { expect, test } from 'vitest';
import type { SelectOption } from '../engine/values';
import { statusFill } from './Mark';

test('a state’s circle fills with how far along it is', () => {
  const o = (id: string, group: SelectOption['group']): SelectOption => ({ id, name: id, color: 'blue', group });
  const all = [o('lead', 'todo'), o('contacted', 'in_progress'), o('proposal', 'in_progress'), o('contract', 'in_progress'), o('won', 'complete')];
  expect(all.map((x) => statusFill(x, all))).toEqual([0, 0.25, 0.5, 0.75, 1]);
});
