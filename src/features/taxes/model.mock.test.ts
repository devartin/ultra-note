/**
 * The Taxes hub's figures before and after the estimate (findings invest-tax): the tax year it opens on and the rules
 * it uses, what the Deductions choice does, and which logged costs change the estimate. Run against the preview's
 * engine, a port of the desktop one over the same pack file.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { TaxRecords } from '@/backend/types';
import { deductionTotals, openProfile, profileOfYear } from './data';
import * as model from './model';

const DEC_2026 = new Date(2026, 11, 24, 12);
const JUNE_2027 = new Date(2027, 5, 10, 12);

async function demo() {
  const { api, backend } = await mockApi();
  const packs = await api.tax.packs({});
  const instanceId = backend.ctx.seedRefs.get('finance.instance.tax')!;
  const profile = { ...model.defaultProfile(2026), ...((await api.kv.get({ ns: 'ui.tax', key: `profile:${instanceId}` })) as Partial<model.TaxProfile>) };
  const recs = await api.tax.records({ instanceId, year: 2026 });
  const balance = async (p: Partial<model.TaxProfile>, r: Partial<TaxRecords> = {}) => {
    const e = await api.tax.estimate(model.buildInput({ ...profile, ...p }, { ...recs, ...r }, packs.find((x) => x.id === 'us-federal-2026')));
    return { due: Number(e.balance), kind: e.deduction.kind, deduction: Number(e.deduction.amount), agi: Number(e.agi) };
  };
  return { api, packs, instanceId, profile, recs, balance };
}

describe('the Deductions choice', () => {
  it('Standard keeps the cash-gift deduction, and Itemise really itemises', async () => {
    const { balance } = await demo();
    const auto = await balance({ deductions: 'auto' });
    const standard = await balance({ deductions: 'standard' });
    const itemized = await balance({ deductions: 'itemized' });
    expect(auto.kind).toBe('standard');
    expect(standard, 'the larger of the two is the standard one, so choosing it changes nothing').toEqual(auto);
    expect(itemized.kind).toBe('itemized');
    expect(itemized.due).toBeGreaterThan(auto.due);
  });
});

describe('the tax year', () => {
  it('moves on by itself once the last return is due', () => {
    const saved = { ...model.defaultProfile(2026) };
    expect(model.yearToOpen(null, DEC_2026)).toBe(2026);
    expect(model.yearToOpen(null, new Date(2027, 3, 15, 12))).toBe(2026);
    expect(model.yearToOpen(saved, DEC_2026)).toBe(2026);
    expect(model.yearToOpen(saved, new Date(2027, 3, 15, 12))).toBe(2026);
    expect(model.yearToOpen(saved, JUNE_2027)).toBe(2027);
  });
  it('stays on an earlier year that was asked for this season, until the next return is due', () => {
    const saved = { ...model.defaultProfile(2026), forYear: 2026 };
    expect(model.yearToOpen({ ...saved, pickedIn: 2027 }, JUNE_2027), 'picked in the hub').toBe(2026);
    expect(model.yearToOpen({ ...saved, pickedIn: 2027 }, new Date(2028, 5, 1))).toBe(2028);
    expect(model.yearToOpen({ ...saved, forYear: 2027 }, JUNE_2027), 'a tune-up just asked for 2026').toBe(2026);
    expect(model.yearToOpen({ year: 2026 }, JUNE_2027, new Date(2027, 4, 2).getTime()), 'set up this season').toBe(2026);
    expect(model.yearToOpen({ year: 2026 }, JUNE_2027, new Date(2026, 10, 2).getTime()), 'set up last season').toBe(2027);
    expect(model.yearToOpen({ year: 2027 }, new Date(2027, 1, 1)), 'planning ahead').toBe(2027);
  });
  it('a year without its own rules uses the newest earlier ones and says so', async () => {
    const { api, packs, recs } = await demo();
    const pack = model.packForYear(packs, 2027);
    expect(pack?.id).toBe('us-federal-2026');
    expect(model.borrowedRules(pack, 2027)).toBe('Using 2026 rules until 2027 figures are added');
    expect(model.borrowedRules(pack, 2026)).toBeNull();
    const p = { ...model.defaultProfile(2027), incomes: [{ kind: 'wages' as const, amount: '90000' }] };
    const e = await api.tax.estimate(model.buildInput(p, { ...recs, pulled: [], itemized: [], deductions: [], paidEstimated: '0' }, pack));
    expect(Number(e.totalTax)).toBeGreaterThan(5000);
    expect(e.stale).toBe(true);
  });
  it('the hub opens on the new year with last year’s household and income, and keeps last year’s figures', async () => {
    const { api, instanceId, profile, balance } = await demo();
    const last = await balance({});
    const now = await openProfile(api, instanceId, JUNE_2027);
    expect(now).toMatchObject({ year: 2027, filingStatus: profile.filingStatus, withheld: '0', estimatedPaid: '0', startedFrom: 2026, forYear: 2027 });
    expect(now.incomes).toEqual(profile.incomes.map(({ kind, amount }) => ({ kind, amount })));
    expect(Number(now.priorYearAgi)).toBe(last.agi);
    expect(Number(now.priorYearTax)).toBeGreaterThan(15000);
    // The open year is saved, and 2026 is still there to go back to.
    expect(await openProfile(api, instanceId, JUNE_2027)).toEqual(now);
    const back = await profileOfYear(api, instanceId, now, 2026, []);
    expect(back).toMatchObject({ year: 2026, withheld: profile.withheld, priorYearTax: profile.priorYearTax });
  });
  it('a tune-up that asks for another year does not carry this year’s payments into it', async () => {
    const { api, instanceId, profile } = await demo();
    await api.kv.set({ ns: 'ui.tax', key: `profile:${instanceId}`, value: { ...profile, forYear: 2026, year: 2027, packId: 'us-federal-2027' } });
    const p = await openProfile(api, instanceId, new Date(2027, 1, 10, 12));
    expect(p).toMatchObject({ year: 2027, withheld: '0', startedFrom: 2026 });
    expect(await api.kv.get({ ns: 'ui.tax', key: `profile:${instanceId}:2026` })).toMatchObject({ year: 2026, withheld: profile.withheld });
  });
  it('offers last year only when its rules are known', async () => {
    const { packs } = await demo();
    expect(model.yearChoices(DEC_2026, 2026, packs)).toEqual([2026]);
    expect(model.yearChoices(new Date(2027, 1, 1), 2026, packs)).toEqual([2026, 2027]);
    expect(model.yearChoices(JUNE_2027, 2027, packs)).toEqual([2026, 2027]);
  });
  it('the return is due on a working day', () => {
    expect(model.filingDeadline(2026)).toBe('2027-04-15');
    expect(model.filingDeadline(2027), 'a weekend, then Emancipation Day').toBe('2028-04-18');
    expect(model.filingDeadline(2021)).toBe('2022-04-18');
  });
});

describe('the records of a year', () => {
  it('forms belong to the year before they arrive; last year’s return is not one to wait for', () => {
    const d = (name: string, expected: string | null, status = 'expected') => ({ name, expected, status });
    const all = [d('W-2', '2027-01-31'), d('W-2', '2026-01-31', 'received'), d('Last year’s tax return', null), d('Last year’s tax return', '2026-04-15', 'reviewed'), d('Letter from the bank', null, 'n_a')];
    const docs = model.documentsOfYear(all, 2026);
    expect(docs).toEqual([all[0], all[2], all[3], all[4]]);
    expect(model.documentCount(docs)).toEqual({ received: 0, expected: 1, waiting: 1 });
  });
  it('the total logged is the year’s, not every year’s', () => {
    const rows = [row('charity', '250.10'), row('charity', '99.95', 2025), { ...row('medical', '10.20', null), date: '2025-03-01' }, { ...row('medical', '5.05', null), date: null }];
    expect(deductionTotals(model.deductionsOfYear(rows, 2026))).toMatchObject({ all: 255.15, byCategory: [['charity', { total: 250.1, n: 1 }], ['medical', { total: 5.05, n: 1 }]] });
  });
});

const row = (key: string, amount: string, year: number | null = 2026): TaxRecords['deductions'][number] => ({ id: key + amount, desc: key, date: '2026-06-01', key, categoryName: key, kind: null, amount, pct: 1, deductible: amount, payee: '', receipt: false, year });

describe('costs logged in Deductions', () => {
  it('an HSA or IRA contribution lowers the estimate', async () => {
    const { balance } = await demo();
    const before = await balance({ adjustments: [] }, { deductions: [] });
    const after = await balance({ adjustments: [] }, { deductions: [row('ira', '3000.00'), row('hsa', '1200.50'), row('ira', '500.00', 2025)] });
    expect(after.agi).toBeCloseTo(before.agi - 4201, 0);
    expect(after.due).toBeLessThan(before.due);
  });
  it('one typed in the Estimator too counts once, as typed', async () => {
    const { profile, balance } = await demo();
    const adjustments = [{ kind: 'hsa' as const, amount: '2400' }];
    expect(await balance({ adjustments }, { deductions: [row('hsa', '2000.00')] })).toEqual(await balance({ adjustments }, { deductions: [] }));
    expect(model.loggedCosts({ ...profile, adjustments }, [row('hsa', '2000.00')]).hsa).toEqual({ logged: 2000, typed: 2400, used: 0 });
    expect(model.loggedCosts({ ...profile, adjustments: [{ kind: 'hsa', amount: '0' }] }, [row('hsa', '2000.00')]).hsa.used, 'an empty line stands for nothing').toBe(2000);
  });
  it('business costs come off self-employment income only when asked, and never below zero', async () => {
    const { profile, balance } = await demo();
    const costs = [row('business', '5000.00'), row('home_office', '500.00')];
    const plain = await balance({}, { deductions: [] });
    expect(await balance({}, { deductions: costs }), 'the field asks for the net figure').toEqual(plain);
    const less = await balance({ costsFromLog: true }, { deductions: costs });
    expect(less.due).toBeLessThan(plain.due - 1500);
    const huge = model.loggedCosts({ ...profile, costsFromLog: true }, [row('business', '99999.00')]);
    expect(huge.costs).toEqual({ logged: 99999, income: 11850, used: 11850 });
  });
  it('without self-employment income they change nothing', async () => {
    const { balance } = await demo();
    const incomes = [{ kind: 'wages' as const, amount: '80000' }];
    expect(await balance({ incomes, costsFromLog: true }, { deductions: [row('business', '5000.00')] })).toEqual(await balance({ incomes }, { deductions: [] }));
  });
});

describe('contribution limits', () => {
  it('an IRA or HSA line counts up to the yearly limit', async () => {
    const { packs } = await demo();
    const pack = model.packForYear(packs, 2026);
    expect(model.contributionLimit('ira', 'single', pack)).toBe(8600);
    expect(model.withinLimits([{ kind: 'ira', amount: '50000' }, { kind: 'hsa', amount: '9000' }, { kind: 'hsa', amount: '9000' }, { kind: 'other', amount: '20000' }], 'single', pack).map((a) => a.amount)).toEqual(['8600', '9000', '750', '20000']);
  });
  it('with a plan at work a traditional IRA stops lowering the tax as income grows', async () => {
    const { api, packs, profile, recs } = await demo();
    const pack = model.packForYear(packs, 2026);
    expect(model.deductibleIra(3000, 80000, 'single', pack)).toBe(3000);
    expect(model.deductibleIra(7500, 86000, 'single', pack)).toBe(3750);
    expect(model.deductibleIra(7500, 90900, 'single', pack), 'never under $200 while any is left').toBe(200);
    expect(model.deductibleIra(3000, 91000, 'single', pack)).toBe(0);
    const input = model.buildInput({ ...profile, adjustments: [{ kind: 'ira', amount: '3000' }] }, { ...recs, deductions: [] }, pack);
    const free = await model.runEstimate(input, false, pack, api.tax.estimate);
    const covered = await model.runEstimate(input, true, pack, api.tax.estimate);
    expect(free.ira).toEqual({ entered: 3000, deductible: 3000 });
    expect(covered.ira, 'this income is past the range').toEqual({ entered: 3000, deductible: 0 });
    expect(Number(covered.estimate.agi)).toBe(Number(free.estimate.agi) + 3000);
  });
});

describe('the result in words', () => {
  it('a minus sign is a refund', () => {
    const say = (low: number, high: number) => model.rangeWords(low, high).map((w) => (typeof w === 'number' ? `$${w}` : w)).join('');
    expect(say(-1651, 4457)).toBe('Likely between a $1651 refund and $4457 due, if your income ends up 10% lower or higher');
    expect(say(100, 900)).toBe('Likely between $100 and $900 due, if your income ends up 10% lower or higher');
    expect(say(-900, -100)).toBe('Likely a refund of $100 to $900, if your income ends up 10% lower or higher');
  });
  it('the working adds up, with no code names and no steps of zero', async () => {
    const { api, profile, recs, packs } = await demo();
    for (const patch of [{}, { filingStatus: 'hoh', dependents: 3, incomes: [{ kind: 'wages' as const, amount: '30000' }] }, { incomes: [{ kind: 'self_employment' as const, amount: '400000' }, { kind: 'ltcg' as const, amount: '50000' }] }]) {
      const est = await api.tax.estimate(model.buildInput({ ...profile, ...patch }, recs, packs.find((x) => x.id === 'us-federal-2026')));
      const rows = model.working(est);
      const v = (label: RegExp) => rows.filter((r) => label.test(r.label)).reduce((a, r) => a + r.value, 0);
      expect(rows.map((r) => r.label).join(' ')).not.toMatch(/[a-z][A-Z]|\(\w+\)|undefined/);
      expect(rows.filter((r) => /^(Credits|Self|Tax on|Net)/.test(r.label) && r.value === 0)).toEqual([]);
      expect(v(/^Total income/) + v(/^Adjustments/)).toBeCloseTo(v(/^Adjusted gross/), 0);
      expect(v(/^(Income tax|Tax on|Self-emp|Additional|Net inv|Credits$)/)).toBeCloseTo(v(/^Total tax/), 0);
      expect(v(/^(Total tax|Credits paid|Withheld|Estimated payments)/)).toBeCloseTo(Number(est.balance), 0);
    }
  });
  it('says why itemising comes to so little', () => {
    const est = { agi: '123904', deduction: { kind: 'standard' as const, amount: '16530', standardWouldBe: '16100', itemizedWouldBe: '0' } };
    const say = (r: model.ItemiseReason) => r.words.map((w) => (typeof w === 'number' ? `$${Math.round(w)}` : w)).join('');
    const reasons = model.itemiseReasons(est, [{ kind: 'medical', amount: '1240.00' }, { kind: 'charity', amount: '430.00' }], { medical: '0.075', charity: '0.005' }, true);
    expect(reasons.map(say)).toEqual(['Medical bills count only above $9293 (7.5% of your income).', 'Your $430 of cash gifts already count on top of the standard deduction.', 'State income tax you paid counts too. Add it from your pay slip.']);
  });
});
