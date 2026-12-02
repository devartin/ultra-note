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
    // Outside the US there is no deadline pack, so no deadline reminders (Rust `pack.deadlines` is empty).
    expect(counts({ jurisdiction: { country: 'CA', year: 2026 } })).toBe('5 pages · 4 databases · 1 dashboard');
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
        dashboard: made.filter((p) => p.kind === 'app').length,
        timed: reminders.length,
      };
      const want = { page: plan.counts.page ?? 0, database: plan.counts.database ?? 0, dashboard: plan.counts.dashboard ?? 0, timed: (plan.counts.reminder ?? 0) + (plan.counts.recurring ?? 0) };
      expect({ appId, ...got }).toEqual({ appId, ...want });
    }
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
    expect(tasks).toContain("Plan your day: pick today's top 3 @ 12/3 8:30");
    const money = await at('money-hq', {});
    expect(money).toContain('Time for your 10-minute money check-in @ 12/6 10:00');
    const tax = await at('tax-organizer', {});
    expect(tax).toContain('Employers furnish Form W-2 in 14 days @ 1/17 9:00');
    expect(tax).toContain('Federal return due in 3 days @ 4/12 9:00');
    const habits = await at('habits', { pick: [{ name: 'Walk', type: 'build', twoMinute: 'Shoes on', reminder: '07:30' }] });
    expect(habits).toContain('Walk: Shoes on @ 12/3 7:30');
    const investments = await at('portfolio', {});
    expect(investments).toEqual(['Time for your annual investing review @ 12/2 10:00']);
  }, 60_000);
});
