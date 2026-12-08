/**
 * Life-apps demo seed (§13.6 "demo: all 6 life apps installed with sample data"). Installs every v1 app through the
 * same code path as the wizard, with realistic answers, then backdates installs and ticks a few checklist items so
 * Getting-started lists look lived-in. Runs before the finance seed (150), which adopts these instances.
 * Refs: 'lifeapp.instance.<appId>', 'lifeapp.root.<appId>'.
 */
import type { MockCtx } from '../ctx';
import { installApp } from '../commands/lifeapp';
import { instancesTable } from '@/features/lifeapps/mock/env';

export const order = 60;

const DAY = 86_400_000;

const DEMO: { appId: string; answers: Record<string, unknown>; daysAgo: number; ticks?: string[] }[] = [
  {
    appId: 'money-hq',
    daysAgo: 190,
    ticks: ['categorize'],
    answers: {
      currency: { code: 'USD', numberFormat: 'en-US', monthStartDay: 1 },
      household: { mode: 'single', dependents: 0, splitPct: 50 },
      // The accounts and paycheck the demo's ledger holds (src/backend/mock/seed/finance.ts), so the rows these answers
      // make are those rows and a tune-up with nothing changed lists nothing (apps round 3 review #2).
      income: { items: [{ name: 'Paycheck · Acme Studio', amount: 3084.2, frequency: 'biweekly', net: true, nextPayDate: null }], stability: 'stable' },
      method: 'zero_based',
      accounts: [
        { name: 'Everyday Checking', type: 'checking', balance: 3850, onBudget: true },
        { name: 'High-Yield Savings', type: 'savings', balance: 12400, onBudget: true },
        { name: 'Sapphire Rewards Card', type: 'credit_card', balance: 1184.32, apr: 22.99, limit: 8000, minPayment: 75, onBudget: true },
      ],
      emergency: { current: 12400, months: 6, starter: 1000 },
      data: { source: 'sample' },
    },
  },
  {
    appId: 'portfolio',
    daysAgo: 160,
    answers: {
      experience: 'intermediate',
      accounts: [{ name: 'Brokerage', broker: 'Harbor Invest', currency: 'USD', type: 'taxable', taxTreatment: 'taxable' }, { name: 'Roth IRA', broker: 'Harbor Invest', currency: 'USD', type: 'roth_ira', taxTreatment: 'free' }],
      depth: 'history',
      targets: { preset: 'three_fund', age: 40, custom: [] },
      rebalance: { mode: 'hybrid', calendar: 'annual', bandAbs: 5, bandRel: 25, cashFlowFirst: true, avoidTaxableSells: true, minTrade: 50 },
      risk: { horizon: 'gt10', drop: 'hold', income: 'stable', goal: 'growth' },
    },
  },
  {
    appId: 'tax-organizer',
    daysAgo: 70,
    answers: {
      jurisdiction: { country: 'US', region: 'CA', year: 2026, residency: 'resident' },
      household: { filingStatus: 'single', dependents: 0, seniorOrBlind: 0 },
      income: ['employment', 'self_employment', 'interest', 'dividends', 'brokerage'],
      preparer: 'professional',
    },
  },
  { appId: 'spreadsheet-studio', daysAgo: 45, ticks: ['inputs'], answers: { intent: 'decision', structure: ['inputs', 'calculations', 'output', 'checks', 'changelog'], chart: 'bar' } },
  {
    appId: 'life-os',
    daysAgo: 120,
    ticks: ['capture5'],
    answers: { style: 'mix', areas: ['work', 'health', 'home', 'money', 'learning', 'fun', 'relationships', 'side_project'], priority: 'p1_p4' },
  },
  {
    appId: 'habits',
    daysAgo: 150,
    answers: {
      pick: ['Read 20 min', 'Walk 8k steps', 'Meditate', 'Strength train', 'Water', 'No phone first hour'],
      identity: 'takes care of their body and mind',
      grace: 'never_miss_twice',
      review: true,
    },
  },
];

export async function seed(ctx: MockCtx): Promise<void> {
  if (ctx.seedKind !== 'demo') return;
  let ws: string;
  try {
    ws = ctx.workspaceId();
  } catch {
    return;
  }
  for (const app of DEMO) {
    try {
      const res = await installApp(ctx, { appId: app.appId, answers: app.answers, mode: 'guided', disabledKeys: [], workspaceId: ws, sampleData: true });
      const installedAt = ctx.clock.now() - app.daysAgo * DAY;
      instancesTable(ctx).update(res.instanceId, (x) => {
        x.installedAt = installedAt;
        for (const t of app.ticks ?? []) x.checklist[t] = true;
        if (app.appId === 'life-os') x.lastReviewAt = ctx.clock.now() - 9 * DAY;
      });
      ctx.pages.table().update(res.rootPageId, (p) => {
        p.createdAt = installedAt;
      });
      ctx.seedRefs.set(`lifeapp.instance.${app.appId}`, res.instanceId);
      ctx.seedRefs.set(`lifeapp.root.${app.appId}`, res.rootPageId);
    } catch (err) {
      console.error(`[emp mock] demo install of ${app.appId} failed`, err);
    }
  }
  ctx.pages.emitTree(ws, Array.from(ctx.seedRefs.entries()).filter(([k]) => k.startsWith('lifeapp.root.')).map(([, v]) => v));
}
