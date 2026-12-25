import { describe, expect, test } from 'vitest';
import type { Property } from '@/backend/types';
import { splitRowProps } from './rowProps';

const props = (n: number): Property[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, type: 'text', config: {}, hidden: false, sortKey: String(i) }));
const ids = (l: Property[]) => l.map((p) => p.id).join();

describe('what a row shows before "more properties"', () => {
  test('nine or fewer: all of them', () => {
    const r = splitRowProps(props(9), [], new Set());
    expect([r.first.length, r.more.length]).toEqual([9, 0]);
  });
  test('more: the first seven, in the order of the view it was opened from, and nothing gets lost', () => {
    const r = splitRowProps(props(17), ['p12', 'p3'], new Set());
    expect(ids(r.first)).toBe('p12,p3,p0,p1,p2,p4,p5');
    expect(new Set([...r.first, ...r.more]).size).toBe(17);
  });
  test('empty ones wait below, but an empty row still has something to fill', () => {
    expect(ids(splitRowProps(props(4), [], new Set(['p1', 'p2'])).first)).toBe('p0,p3');
    expect(splitRowProps(props(12), [], new Set(props(12).map((p) => p.id))).first).toHaveLength(7);
  });
});
