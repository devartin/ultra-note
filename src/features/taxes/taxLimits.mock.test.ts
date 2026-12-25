/**
 * The tax pack's additive fields and the quarterly schedule, the same on both backends: Rust checks these figures in
 * `crates/emp-finance/src/tax/pack.rs` (`the_listing_carries_contribution_limits_and_itemised_floors`) and
 * `estimated.rs` (`another_year_uses_the_schedule_on_its_own_dates`, `statuses_and_remaining`).
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { TaxInput } from '@/backend/types';

const on = (day: string) => mockApi({ seed: 'demo', freeze: Date.parse(`${day}T17:00:00Z`) });
const selfEmployed = (year: number): TaxInput => ({ packId: 'us-federal-2026', year, filingStatus: 'single', dependents: 0, incomes: [{ kind: 'self_employment', amount: '80000' }], adjustments: [], deductions: 'standard', credits: [], withheld: '0', estimatedPaid: '0' });

describe('tax packs', () => {
  it('list contribution limits and itemised floors, for the US pack only', async () => {
    const { api } = await on('2026-11-26');
    const packs = await api.tax.packs({});
    const us = packs.find((p) => p.id === 'us-federal-2026')!;
    expect(us.limits).toEqual({
      ira: '7500', iraCatchUp: '1100',
      iraCoveredPhaseout: { single: ['81000', '91000'], hoh: ['81000', '91000'], mfj: ['129000', '149000'], qss: ['129000', '149000'], mfs: ['0', '10000'] },
      hsaSelf: '4400', hsaFamily: '8750', hsaCatchUp: '1000',
    });
    expect(us.itemizedFloors).toEqual({ charity: '0.005', medical: '0.075' });
    const generic = packs.find((p) => p.id === 'generic')!;
    expect(generic.limits ?? generic.itemizedFloors).toBeUndefined();
  });
});

describe('the quarterly plan', () => {
  it('spreads what is left over the periods to come and shows a missed one as past due', async () => {
    const { api } = await on('2026-09-05');
    const estimate = await api.tax.estimate(selfEmployed(2026));
    const p = await api.tax.quarterlyPlan({ packId: 'us-federal-2026', year: 2026, method: 'safe_harbor', estimate, priorYearTax: '12000', priorYearAgi: '160000', paid: [{ date: '2026-04-10', amount: '3300' }] });
    // Prior AGI over $150,000: 110% × 12,000 = 13,200, less 3,300 paid, over the 2 periods left.
    expect(p.due.map((d) => [d.status, Number(d.suggested)])).toEqual([['paid', 3300], ['late', 3300], ['due_soon', 4950], ['upcoming', 4950]]);
  });
  it('a year without rules of its own gets the schedule on its own dates', async () => {
    const { api } = await on('2027-06-10');
    const estimate = await api.tax.estimate(selfEmployed(2027));
    const p = await api.tax.quarterlyPlan({ packId: 'us-federal-2026', year: 2027, method: 'safe_harbor', estimate, priorYearTax: '12000', priorYearAgi: '160000', paid: [{ date: '2027-04-10', amount: '3300' }] });
    expect(p.due.map((d) => d.date)).toEqual(['2027-04-15', '2027-06-15', '2027-09-15', '2028-01-18']);
    expect(p.due.map((d) => d.status).slice(0, 2)).toEqual(['paid', 'due_soon']);
  });
});
