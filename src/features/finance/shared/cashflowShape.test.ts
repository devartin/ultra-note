/** Where the money went (P0): each bar is as wide as the money behind it, on both backends' shapes. */
import { describe, expect, it } from 'vitest';
import type { SankeyData } from '@/backend/types';
import { cashflowShape } from './cashflowShape';
import { keptFromSankey } from './definitions';

/** Rust's shape: sources straight to groups, groups to categories; "From savings" balances an overspent month. */
const desktop: SankeyData = (() => {
  const nodes = ['From savings', 'Paycheck', 'Needs', 'Uncategorised', 'Rent', 'Groceries', 'Uncategorised'].map((name) => ({ name }));
  const share = (total: number) => [(total * 450) / 3450, (total * 3000) / 3450] as const;
  const links = [
    { source: 0, target: 2, value: share(2550)[0] },
    { source: 1, target: 2, value: share(2550)[1] },
    { source: 0, target: 3, value: share(900)[0] },
    { source: 1, target: 3, value: share(900)[1] },
    { source: 2, target: 4, value: 2150 },
    { source: 2, target: 5, value: 400 },
    { source: 3, target: 6, value: 900 },
  ];
  return { nodes, links };
})();

/** The preview's shape: an "Income" node in the middle already. */
const preview: SankeyData = {
  nodes: ['Income', 'Paycheck', 'From savings', 'Bills', 'Rent', 'Uncategorised', 'Uncategorised'].map((name) => ({ name })),
  links: [
    { source: 1, target: 0, value: 3000 },
    { source: 2, target: 0, value: 50 },
    { source: 0, target: 3, value: 2150 },
    { source: 3, target: 4, value: 2150 },
    { source: 0, target: 5, value: 900 },
    { source: 5, target: 6, value: 900 },
  ],
};

const through = (s: ReturnType<typeof cashflowShape>, i: number) => ({
  into: s.links.filter((l) => l.target === i).reduce((a, l) => a + l.value, 0),
  out: s.links.filter((l) => l.source === i).reduce((a, l) => a + l.value, 0),
});

describe('cash-flow chart shape', () => {
  for (const [backend, data] of [['desktop', desktop], ['preview', preview]] as const) {
    it(`draws uncategorised spending once, at its own amount (${backend})`, () => {
      const s = cashflowShape(data);
      expect(s.links.every((l) => l.source !== l.target)).toBe(true);
      const unc = s.nodes.map((n, i) => (n.name === 'No category yet' ? i : -1)).filter((i) => i >= 0);
      expect(unc).toHaveLength(1);
      expect(through(s, unc[0]).into).toBeCloseTo(900, 2);
      expect(through(s, unc[0]).out).toBe(0);
    });

    it(`calls the middle bar what it is when a month used savings (${backend})`, () => {
      const s = cashflowShape(data);
      expect(s.nodes[s.hub].name).toBe('Money used');
      expect(through(s, s.hub).into).toBeCloseTo(through(s, s.hub).out, 2);
      const pay = s.nodes.findIndex((n) => n.name === 'Paycheck');
      expect(through(s, pay).out).toBeCloseTo(3000, 2);
      // The words beside the chart say the same: income is what was earned.
      expect(keptFromSankey(data).income).toBeCloseTo(3000, 2);
    });
  }

  it('says Income when the month paid for itself, and keeps same-named groups and categories apart', () => {
    const s = cashflowShape({
      nodes: ['Paycheck', 'Travel', 'Saved', 'Travel', 'Hotels'].map((name) => ({ name })),
      links: [
        { source: 0, target: 1, value: 500 },
        { source: 0, target: 2, value: 1500 },
        { source: 1, target: 3, value: 300 },
        { source: 1, target: 4, value: 200 },
      ],
    });
    expect(s.nodes[s.hub].name).toBe('Income');
    const travel = s.nodes.map((n, i) => (n.name === 'Travel' ? { ...n, i } : null)).filter((n) => n !== null);
    expect(travel.map((t) => t.role)).toEqual(['group', 'category']);
    expect(through(s, travel[0].i)).toEqual({ into: 500, out: 500 });
    expect(through(s, travel[1].i)).toEqual({ into: 300, out: 0 });
  });

  it('has nothing to draw for an empty month', () => {
    expect(cashflowShape({ nodes: [], links: [] })).toEqual({ nodes: [], links: [], hub: -1 });
  });

  it('a month with no income is what was spent, not a withdrawal from savings nobody has', () => {
    const none: SankeyData = {
      nodes: ['From savings', 'Everyday', 'Uncategorised', 'Groceries', 'Uncategorised'].map((name) => ({ name })),
      links: [
        { source: 0, target: 1, value: 62.4 },
        { source: 0, target: 2, value: 24.5 },
        { source: 1, target: 3, value: 62.4 },
        { source: 2, target: 4, value: 24.5 },
      ],
    };
    const s = cashflowShape(none);
    expect(s.nodes.map((n) => n.name)).toEqual(['Spent', 'Everyday', 'Groceries', 'No category yet']);
    expect(s.hub).toBe(0);
    expect(through(s, 0)).toEqual({ into: 0, out: 86.9 });
  });
});
