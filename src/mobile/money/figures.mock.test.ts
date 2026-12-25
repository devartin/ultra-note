/** The phone's Money figures against the desktop's own: the same answers, the same definitions, nothing counted twice. */
import { describe, expect, test } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { Id } from '@/backend/types';
import { toTxn, type Category, type Txn } from '@/features/finance/MoneyHQ/ledger';
import { budgetBar, budgetGroups, budgetHeadline, byDay, comingUp, headline, likelyCategories, monthBar, mostOver, restOfMonth } from './figures';

const MONTH = '2026-11';
const TODAY = '2026-11-26';

async function money() {
  const { api, backend } = await mockApi();
  const instanceId = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
  const [ov, bm, glance] = await Promise.all([api.finance.overview({ instanceId, month: MONTH }), api.finance.budgetMonth({ instanceId, month: MONTH }), api.finance.glance({ instanceId })]);
  return { api, instanceId, ov, bm, glance };
}

type Api = Awaited<ReturnType<typeof money>>['api'];
/** As `ledgerRead` hands it over. */
async function ledgerOf(api: Api, instanceId: Id) {
  const v = await api.finance.ledger({ instanceId });
  return { recurring: v.recurring, categories: v.categories.map((c) => ({ ...c, target: Number(c.target) })) as Category[] };
}

describe('Money on the phone', () => {
  test('what is left is the figure Home shows', async () => {
    const { ov, glance } = await money();
    const h = headline(ov, TODAY);
    expect(h.kind).toBe('left');
    if (h.kind !== 'left') return;
    expect(h.amount).toBeCloseTo(Number(glance.left), 2);
    expect(h.perDay).toBe(Math.floor(h.amount / 4));
  });

  test('without a budget or a paycheck nothing is “over budget”: it says what was spent', async () => {
    const { ov } = await money();
    const zero = { amount: '0', currency: 'USD' };
    const none = { ...ov, budget: ov.budget.map((b) => ({ ...b, assigned: zero })), leftToSpend: { amount: '-23.85', currency: 'USD' }, leftBudget: zero, leftSpent: { amount: '23.85', currency: 'USD' }, income3m: zero };
    expect(headline(none, TODAY)).toEqual({ kind: 'spent' });
  });

  test('the month’s bar adds up to the money there was', async () => {
    const { ov } = await money();
    const h = headline(ov, TODAY);
    const left = h.kind === 'left' ? h.amount : 0;
    const bar = monthBar(ov, left);
    expect(bar.segments.length).toBeLessThanOrEqual(7);
    expect(bar.segments.reduce((a, s) => a + s.amount, 0) + bar.left).toBeCloseTo(bar.total, 2);
    for (const s of bar.segments) expect(s.amount).toBeGreaterThan(0);
  });

  test('every budgeted category is in the list once, with the backend’s own figures', async () => {
    const { api, instanceId, bm } = await money();
    const ledger = await ledgerOf(api, instanceId);
    const rows = budgetGroups(bm, ledger.categories).flatMap((g) => g.rows);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const r of rows) {
      const own = bm.categories.find((c) => c.categoryId === r.id);
      expect(r.available).toBeCloseTo(Number(own?.available ?? 0), 2);
      expect(r.assigned).toBeCloseTo(Number(own?.assigned ?? 0), 2);
    }
    expect(budgetHeadline(bm).kind).toBe('assign');
  });

  test('the one alert is the category that is most over', async () => {
    const { ov, bm } = await money();
    const worst = mostOver(ov);
    const least = Math.min(...bm.categories.map((c) => Number(c.available)));
    if (least < 0) expect(worst?.amount).toBeCloseTo(-least, 2);
    else expect(worst).toBeNull();
  });

  test('a category nobody gave an amount is not “over”, unless every bit has to be assigned', async () => {
    const { ov } = await money();
    const m = (amount: string) => ({ amount, currency: 'USD' });
    const row = (name: string, assigned: string, spent: string) => ({ ...ov.budget[0], name, group: 'Everyday', assigned: m(assigned), activity: m(`-${spent}`), available: m(String(Number(assigned) - Number(spent))) });
    const plan = { ...ov, toBeAssigned: undefined, budget: [row('Coffee', '0', '12'), row('Groceries', '400', '62')] };
    expect(mostOver(plan)).toBeNull();
    expect(mostOver({ ...plan, budget: [...plan.budget, row('Dining out', '50', '60')] })).toEqual({ name: 'Dining out', amount: 10 });
    expect(mostOver({ ...plan, toBeAssigned: m('100') })?.name).toBe('Coffee');
  });

  test('coming up holds bills only, soonest first, within two weeks', async () => {
    const { api, instanceId, ov } = await money();
    const ledger = await ledgerOf(api, instanceId);
    const bills = comingUp(ov, ledger.recurring, TODAY);
    expect(bills.length).toBeGreaterThan(0);
    expect(bills.length).toBeLessThanOrEqual(3);
    expect([...bills].sort((a, b) => a.due.localeCompare(b.due))).toEqual(bills);
    for (const b of bills) expect(b.due <= '2026-12-10').toBe(true);
  });
});

describe('small rules', () => {
  test('a paid bill is a full bar, not a warning; nearly used up is amber; below zero is over', () => {
    expect(budgetBar({ assigned: 2150, activity: -2150, carry: 0, available: 0 })).toEqual({ ratio: 1, tone: 'ok' });
    expect(budgetBar({ assigned: 100, activity: -95, carry: 0, available: 5 }).tone).toBe('near');
    expect(budgetBar({ assigned: 100, activity: -102, carry: 0, available: -2 })).toEqual({ ratio: 1, tone: 'over' });
    expect(budgetBar({ assigned: 0, activity: 0, carry: 0, available: 0 })).toEqual({ ratio: 0, tone: 'ok' });
  });

  test('the days left end with the month, also in December', () => {
    expect(restOfMonth('2026-11-26')).toEqual({ daysLeft: 4, until: '2026-12-01' });
    expect(restOfMonth('2026-12-31')).toEqual({ daysLeft: 0, until: '2027-01-01' });
  });

  test('categories to offer: its own, then its payee’s, then the most used, on the right side', () => {
    const cats = [
      { id: 'fuel', group: 'Everyday' },
      { id: 'food', group: 'Everyday' },
      { id: 'pay', group: 'Income' },
    ];
    const past = [
      { payee: 'Shop', amount: -5, categoryId: 'food' },
      { payee: 'Shop', amount: -5, categoryId: 'food' },
      { payee: 'Northline Fuel', amount: -40, categoryId: 'fuel' },
      { payee: 'Acme', amount: 900, categoryId: 'pay' },
    ];
    expect(likelyCategories({ payee: 'northline fuel', amount: -50, categoryId: null }, past, cats)).toEqual(['fuel', 'food']);
    expect(likelyCategories({ payee: 'Acme', amount: 900, categoryId: null }, past, cats)[0]).toBe('pay');
  });

  test('a list by day keeps its item objects, so rows that did not change are not drawn again', async () => {
    const { api, instanceId } = await money();
    const rows: Txn[] = (await api.finance.txnsQuery({ instanceId, filter: 'all', offset: 0, limit: 30 })).rows.map(toTxn);
    const a = byDay(rows);
    const b = byDay(rows);
    expect(a.filter((x) => x.kind === 'txn').every((x, i) => x === b.filter((y) => y.kind === 'txn')[i])).toBe(true);
    expect(a[0].kind).toBe('day');
  });
});
