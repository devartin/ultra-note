/// <reference types="node" />
/**
 * The wizard's "What gets created" reads the same in the browser preview as on desktop (fix1 r3): the mock manifests
 * list the items of crates/emp-store/lifeapps/*.json, counted as Rust's `plan::preview` counts them (reminders by
 * the reminders they make, recurring items once), and the preview's installers make exactly what was counted.
 * Reminder and ritual times are local wall-clock times, as Rust reads them in the Settings time zone (never UTC).
 */
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import type { LifeAppManifest } from '@/backend/types';
import { mockApi } from '@/test/helpers';
import { choiceKey, nameKeyOf } from '../steps/types';
import { ROW_SEEDS } from './desktopSteps';
import { manifestById } from './manifests';
import { buildPlan, describeCounts } from './plan';
import { localAt, nextRuleFiring, plannedReminders } from './reminderPlan';

// Local times only show up away from UTC: run in a zone with a large offset (restored afterwards).
const TZ0 = process.env.TZ;
process.env.TZ = 'America/Los_Angeles';
afterAll(() => {
  if (TZ0 === undefined) delete process.env.TZ;
  else process.env.TZ = TZ0;
});

/** Wednesday, December 2, 2026, 10:00 in Los Angeles: the day the desktop counts below were read. */
const NOW = Date.parse('2026-12-02T18:00:00Z');
const DAY = 86_400_000;

/** A mock manifest (every app id below has one). */
const mock = (id: string): LifeAppManifest => {
  const m = manifestById(id);
  if (!m) throw new Error(`no mock manifest ${id}`);
  return m;
};
const desktop = (id: string) => JSON.parse(readFileSync(new URL(`../../../../crates/emp-store/lifeapps/${id}.json`, import.meta.url), 'utf8')) as LifeAppManifest;
const shape = (m: LifeAppManifest) => m.templates.map((t) => ({ key: t.key, kind: t.kind, optional: !!t.optional, when: t.when ?? null, parentKey: t.parentKey ?? null, title: (t.spec as { title?: string } | undefined)?.title ?? null }));

/**
 * The desktop app's counts line for Quick setup with no answers on 2026-12-02 (fix1 r3 review; the same strings are
 * asserted on the desktop app by scripts/e2e/specs/apps-core.mjs).
 */
const DESKTOP_COUNTS: Record<string, string> = {
  'life-os': '2 pages · 4 databases · 1 dashboard · 4 recurring items',
  'money-hq': '5 pages · 10 databases · 1 dashboard · 2 recurring items',
  'tax-organizer': '5 pages · 4 databases · 1 dashboard · 10 reminders',
  portfolio: '3 pages · 8 databases · 1 dashboard · 1 recurring item',
  habits: '2 pages · 2 databases · 1 dashboard · 1 recurring item',
  'spreadsheet-studio': '1 page · 1 spreadsheet',
};

async function fresh() {
  const { api } = await mockApi({ seed: 'empty', freeze: NOW });
  await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, ws };
}

test('the test runs away from UTC', () => {
  expect(new Date(NOW).getHours()).toBe(10);
});

describe('mock manifests match the desktop manifests', () => {
  for (const id of ['life-os', 'money-hq', 'tax-organizer', 'portfolio', 'habits']) {
    test(`${id}: same items, kinds, opt-outs, conditions and titles, in order`, () => {
      expect(shape(mock(id))).toEqual(shape(desktop(id)));
    });
    test(`${id}: the same wizard steps, in the same answer shapes`, () => {
      expect(mock(id).steps).toEqual(desktop(id).steps);
    });
    test(`${id}: the same database seed rows`, () => {
      const want = Object.fromEntries(
        desktop(id)
          .templates.filter((t) => t.kind === 'database' && Array.isArray((t.spec as { rows?: unknown[] } | undefined)?.rows) && (t.spec as { rows: unknown[] }).rows.length)
          .map((t) => [t.key, (t.spec as { rows: { key: string; forEach?: string; when?: string }[] }).rows.map((r) => ({ key: r.key, ...(r.forEach ? { forEach: r.forEach } : {}), ...(r.when ? { when: r.when } : {}) }))]),
      );
      expect(ROW_SEEDS[id]).toEqual(want);
    });
  }
});

/**
 * The desktop app returns manifests with object keys in alphabetical order (serde_json maps), so a choice step's
 * default reads `{ age, custom, preset }`: the wizard must still find the field the cards choose (fix1 r4).
 */
describe('steps read the desktop manifests whatever their key order', () => {
  const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v);
  const step = (app: string, id: string) => {
    const s = desktop(app).steps.find((x) => x.id === id);
    if (!s) throw new Error(`no step ${app}/${id}`);
    return sorted(s) as typeof s;
  };
  test('choice cards bind the field their options choose', () => {
    const want: [string, string, string | null][] = [
      ['money-hq', 'currency', 'code'],
      ['money-hq', 'household', 'mode'],
      ['money-hq', 'debt', 'strategy'],
      ['portfolio', 'targets', 'preset'],
      ['portfolio', 'rebalance', 'mode'],
      ['portfolio', 'benchmark', 'kind'],
      ['portfolio', 'market', 'provider'],
      ['portfolio', 'risk', null],
      ['tax-organizer', 'household', 'filingStatus'],
      ['habits', 'grace', null],
      ['spreadsheet-studio', 'intent', null],
    ];
    for (const [app, id, key] of want) expect(`${app}/${id}: ${choiceKey(step(app, id))}`).toBe(`${app}/${id}: ${key}`);
  });
  test('list items are named by their name field', () => {
    expect(nameKeyOf(step('portfolio', 'watchlist').itemSchema ?? {})).toBe('ticker');
    expect(nameKeyOf(step('money-hq', 'bills').itemSchema ?? {})).toBe('name');
    expect(nameKeyOf(step('portfolio', 'targets').itemSchema ?? {})).toBe('class');
  });
});

interface MatrixCase {
  app: string;
  answers: Record<string, unknown>;
  counts: Record<string, number>;
  items: Record<string, number>;
  warnings: string[];
  recommendations: Record<string, unknown>;
  /** Every item key the plan lists, in order (when the case gives it). */
  listed?: string[];
}

/**
 * The same plans as on desktop for the cases in crates/emp-store/src/lifeapps/testdata/plan_matrix.json (Rust's
 * `build::tests::plan_matrix` holds the desktop side to them): item counts such as "Document checklist ×2", totals,
 * warnings and recommendations.
 */
describe('plans match the desktop app', () => {
  const fixture = JSON.parse(readFileSync(new URL('../../../../crates/emp-store/src/lifeapps/testdata/plan_matrix.json', import.meta.url), 'utf8')) as { cases: MatrixCase[] };
  for (const c of fixture.cases) {
    test(`${c.app} ${JSON.stringify(c.answers).slice(0, 80)}`, () => {
      const plan = buildPlan(mock(c.app), c.answers, 'guided', [], '2026-12-02', NOW);
      expect(plan.counts).toEqual(c.counts);
      expect(Object.fromEntries(plan.items.filter((i) => i.count !== undefined).map((i) => [i.key, i.count]))).toEqual(c.items);
      expect(plan.warnings).toEqual(c.warnings);
      expect(Object.fromEntries(plan.recommendations.map((r) => [r.stepId, r.value]))).toEqual(c.recommendations);
      if (c.listed) expect(plan.items.map((i) => i.key)).toEqual(c.listed);
    });
  }
});

describe('What gets created', () => {
  test('Quick setup counts read as on desktop', async () => {
    const { api } = await fresh();
    for (const [appId, line] of Object.entries(DESKTOP_COUNTS)) {
      const plan = await api.lifeapp.preview({ appId, answers: {}, mode: 'quick', disabledKeys: [] });
      expect(`${appId}: ${describeCounts(plan.counts)}`).toBe(`${appId}: ${line}`);
    }
    const guided = await api.lifeapp.preview({ appId: 'money-hq', answers: {}, mode: 'guided', disabledKeys: [] });
    expect(describeCounts(guided.counts)).toBe(DESKTOP_COUNTS['money-hq']);
    // Studio's "Import a file" makes no spreadsheet (scripts/e2e/specs/apps-core.mjs reads "1 page" on desktop).
    const imported = await api.lifeapp.preview({ appId: 'spreadsheet-studio', answers: { intent: 'import' }, mode: 'quick', disabledKeys: [] });
    expect(describeCounts(imported.counts)).toBe('1 page');
  }, 30_000);

  test('reminders count what they make: opt-outs, days before and self-employment', () => {
    const tax = mock('tax-organizer');
    const counts = (answers: Record<string, unknown>, off: string[] = []) => describeCounts(buildPlan(tax, answers, 'guided', off, '2026-12-02', NOW).counts);
    expect(counts({})).toBe('5 pages · 4 databases · 1 dashboard · 10 reminders');
    expect(counts({}, ['deadline_second'])).toBe('5 pages · 4 databases · 1 dashboard · 5 reminders');
    // A first reminder 60 days ahead of the W-2 date (Jan 31) has already passed on Dec 2; the other four are ahead.
    expect(counts({ reminders: { first: 60, second: 3 } })).toBe('5 pages · 4 databases · 1 dashboard · 9 reminders');
    // Self-employment adds the mileage log and the Q4 estimated payment (Jan 15); Q1–Q3 are behind us.
    expect(counts({ income: ['employment', 'self_employment'] })).toBe('5 pages · 5 databases · 1 dashboard · 11 reminders');
    // Outside the US there is no deadline pack, so no deadline reminders (Rust `pack.deadlines` is empty), and the
    // US federal pages and the estimated payments database are not made (r1-apps-r4#2): the Generic organizer.
    expect(counts({ jurisdiction: { country: 'CA', year: 2026 } })).toBe('3 databases · 1 dashboard');
    const money = mock('money-hq');
    const bills = { bills: [{ name: 'Rent', amount: 1800, schedule: 'FREQ=MONTHLY;BYMONTHDAY=1' }, { name: 'Gym', amount: 40 }] };
    // Only bills with a schedule get a reminder.
    expect(buildPlan(money, bills, 'guided', [], '2026-12-02', NOW).counts.reminder).toBe(1);
    expect(buildPlan(money, bills, 'guided', ['bill_reminders'], '2026-12-02', NOW).counts.reminder).toBeUndefined();
    const habits = mock('habits');
    const pick = { pick: [{ name: 'Walk', twoMinute: 'Shoes on', reminder: '07:30' }, { name: 'Read', twoMinute: 'One page' }] };
    expect(buildPlan(habits, pick, 'guided', [], '2026-12-02', NOW).counts.reminder).toBe(1);
  });

  test('the preview makes exactly what it counted', async () => {
    for (const appId of ['life-os', 'money-hq', 'tax-organizer', 'portfolio', 'habits']) {
      const { api, ws } = await fresh();
      const plan = await api.lifeapp.preview({ appId, answers: {}, mode: 'quick', disabledKeys: [] });
      const before = new Set((await api.workspace.open({ id: ws.id })).pages.map((p) => p.id));
      const job = await api.lifeapp.install({ appId, answers: {}, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false });
      await job.result;
      const made = (await api.workspace.open({ id: ws.id })).pages.filter((p) => !before.has(p.id) && !p.deletedAt);
      const reminders = await api.reminder.list({ from: 0, to: NOW + 800 * DAY });
      const got = {
        page: made.filter((p) => p.kind === 'doc').length,
        database: made.filter((p) => p.kind === 'database').length,
        dashboard: made.filter((p) => p.kind === 'dashboard').length,
        timed: reminders.length,
      };
      const want = { page: plan.counts.page ?? 0, database: plan.counts.database ?? 0, dashboard: plan.counts.dashboard ?? 0, timed: (plan.counts.reminder ?? 0) + (plan.counts.recurring ?? 0) };
      expect({ appId, ...got }).toEqual({ appId, ...want });
    }
  }, 60_000);

  test('Taxes outside the US builds the Generic organizer, as Rust does (r1-apps-r4#2)', async () => {
    const { api, ws } = await fresh();
    const answers = { jurisdiction: { country: 'CA', year: 2026 } };
    const plan = await api.lifeapp.preview({ appId: 'tax-organizer', answers, mode: 'guided', disabledKeys: [] });
    expect(describeCounts(plan.counts)).toBe('3 databases · 1 dashboard');
    const before = new Set((await api.workspace.open({ id: ws.id })).pages.map((p) => p.id));
    const job = await api.lifeapp.install({ appId: 'tax-organizer', answers, mode: 'guided', disabledKeys: [], workspaceId: ws.id, sampleData: false });
    await job.result;
    const made = (await api.workspace.open({ id: ws.id })).pages.filter((p) => !before.has(p.id) && !p.deletedAt);
    // No US federal pages, no Estimated payments table and plain titles, as Rust builds them (r3-x-taxseed).
    expect(made.filter((p) => p.kind === 'doc')).toEqual([]);
    expect(made.filter((p) => p.kind === 'database').map((p) => p.title).sort()).toEqual(['Deadlines', 'Deductions & credits', 'Document checklist']);
    for (const t of ['Deadlines', 'Deductions & credits', 'Document checklist']) expect(made.some((p) => p.kind === 'database' && p.title.endsWith(t))).toBe(true);
    expect(await api.reminder.list({ from: 0, to: NOW + 800 * DAY })).toEqual([]);
    // The documents to collect: no US forms (W-2, 1099s), just last year's return, as crates/emp-store builds it.
    const docs = made.find((p) => p.title.endsWith('Document checklist'))!;
    const schema = await api.db.getSchema({ id: docs.id });
    const title = schema.properties.find((p) => p.type === 'title')!.id;
    const r = await api.db.query({ databaseId: docs.id, window: { offset: 0, limit: 50 }, reqId: 1 });
    const names = 'rows' in r ? r.rows.map((row) => { const v = row.values[title]; return v?.t === 'text' ? v.v.map((s) => s.text).join('') : ''; }) : [];
    expect(names).toEqual(["Last year’s tax return"]);
    const deadlines = made.find((p) => p.title === 'Deadlines')!;
    const d = await api.db.query({ databaseId: deadlines.id, window: { offset: 0, limit: 50 }, reqId: 2 });
    expect('rows' in d ? d.rows.length : -1).toBe(0);
  }, 60_000);
});

describe('reminder times are local', () => {
  test('dates and rules fire at the local wall-clock time', () => {
    const w2 = new Date(localAt('2027-01-31', '09:00', 14));
    expect([w2.getMonth(), w2.getDate(), w2.getHours(), w2.getMinutes()]).toEqual([0, 17, 9, 0]);
    // Across the March DST change: still 9 AM local.
    const fed = new Date(localAt('2027-04-15', '09:00', 30));
    expect([fed.getMonth(), fed.getDate(), fed.getHours()]).toEqual([2, 16, 9]);
    const fri = new Date(nextRuleFiring('FREQ=WEEKLY;BYDAY=FR', '16:00', NOW) ?? 0);
    expect([fri.getDay(), fri.getDate(), fri.getHours()]).toEqual([5, 4, 16]);
    // Today counts while its time is still ahead (10:00 now): 17:30 today, 08:30 tomorrow.
    expect(new Date(nextRuleFiring('FREQ=DAILY', '17:30', NOW) ?? 0).getDate()).toBe(2);
    expect(new Date(nextRuleFiring('FREQ=DAILY', '08:30', NOW) ?? 0).getDate()).toBe(3);
    expect(plannedReminders('tax-organizer', 'deadline_first', {}, NOW)?.map((r) => new Date(r.fireAt).getHours())).toEqual([9, 9, 9, 9, 9]);
    expect(plannedReminders('life-os', 'daily_plan', {}, NOW)).toBeNull();
  });

  test('installed rituals, deadlines and habit reminders fire at local times', async () => {
    const at = async (appId: string, answers: Record<string, unknown>) => {
      const { api, ws } = await fresh();
      const job = await api.lifeapp.install({ appId, answers, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false });
      await job.result;
      return (await api.reminder.list({ from: 0, to: NOW + 800 * DAY })).map((r) => {
        const d = new Date(r.fireAt);
        return `${r.text} @ ${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
      });
    };
    const tasks = await at('life-os', {});
    expect(tasks).toContain('Time for your weekly review @ 12/4 16:00');
    expect(tasks).toContain("Plan your day: pick today’s top 3 @ 12/3 8:30");
    const money = await at('money-hq', {});
    expect(money).toContain('Time for your 10-minute money check-in @ 12/6 10:00');
    const tax = await at('tax-organizer', {});
    expect(tax).toContain('Your wage statement (W-2) from your employer is due in 14 days @ 1/17 9:00');
    expect(tax).toContain('Federal return due in 3 days @ 4/12 9:00');
    const habits = await at('habits', { pick: [{ name: 'Walk', type: 'build', twoMinute: 'Shoes on', reminder: '07:30' }] });
    expect(habits).toContain('Walk: Shoes on @ 12/3 7:30');
    const investments = await at('portfolio', {});
    expect(investments).toEqual(['Time for your annual investing review @ 12/2 10:00']);
  }, 60_000);
});
