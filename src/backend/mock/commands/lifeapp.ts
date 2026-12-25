/**
 * Life apps (§11.3 "Life apps", §16): catalogue, manifests, recommendations, plan preview, install (job, paced so the
 * wizard's checklist animates for real), instances, tune-up, detach / uninstall, metrics, insights, sample data and
 * checklists. Content generators live in `features/lifeapps/mock/*` (mock-only); planning in `features/lifeapps/engine`.
 *
 * Cross-mock services:
 *   'lifeapp.instances'        (workspaceId) → LifeAppInstance[]          (workspace_open)
 *   'lifeapp.api'              { list(), get(id), byApp(appId), install(...) }
 *   'lifeapp.hooks.<appId>'    provided BY other mocks (finance) to override metrics / insights
 * Seed refs: 'lifeapp.instance.<appId>', 'lifeapp.root.<appId>'.
 */
import { BackendError } from '../../errors';
import type { CellValue, DateValue, GenerationPlan, Id, LifeAppInstance, LifeAppSummary, PlanDiff, PlanDiffItem, Insight } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import type { DbApi, RowRecord } from './db';
import { carryOver, createReminder, reminders, type ReminderRecord } from './reminder';
import { FINANCE_DISCLAIMER, MANIFESTS, manifestById } from '@/features/lifeapps/engine/manifests';
import { chosenCurrency, fmtMoney, fmtPct, interpolate } from '@/features/lifeapps/engine/expr';
import { vaultSettings } from '../lib/settings';
import { md } from '@/features/lifeapps/mock/content';
import { makeDoc } from '../lib/doc';
import { buildPlan, recommend, resolveAnswers } from '@/features/lifeapps/engine/plan';
import { localAt, nextRuleFiring, plannedReminders, type PlannedReminder } from '@/features/lifeapps/engine/reminderPlan';
import { createRituals, repeatMs, ritualFiring, ritualsFor } from '@/features/lifeapps/mock/rituals';
import { createEnv, instancesTable, isoDay, lucide, type InstanceRecord, type Env } from '@/features/lifeapps/mock/env';
import { addAreaRows, areaRows, installLifeOs, sampleLifeOs } from '@/features/lifeapps/mock/lifeos';
import { addHabitRows, habitItems, habitRowValues, installHabits, refreshHabitStats, sampleHabits } from '@/features/lifeapps/mock/habits';
import { accountByTitle, addMoneyRows, addPortfolioRows, addTaxRows, answerCurrencyDbs, appMoneyProps, installMoneyHq, installPortfolio, installTax, moneyAnswerRows, moneyGroupChanges, moneyMethodOf, moneyRowValues, moveMoneyColumns, portfolioAnswerRows, portfolioRowValues, setMoneyGroups, taxRowTitles, taxRowValues, type AccountLookup, type AnswerRow, type RowValues } from '@/features/lifeapps/mock/finance';
import { installSheets, addStudioSpreadsheet } from '@/features/lifeapps/mock/sheets';
import { appCurrency, insightsFor, metricsFor, rawMetrics } from '@/features/lifeapps/mock/metrics';
import { fillsAnswers, pageBlocks, pageFingerprint, pageTemplateKeys, renderPage, viewName, type RenderedPage } from '@/features/lifeapps/mock/rustPages';
import { habitsView, lifeosLists, lifeosToday } from '@/features/lifeapps/mock/views';
import { cellDate, cellText, c } from '@/features/lifeapps/mock/env';
import { nextOccurrence } from '@/features/lifeapps/engine/recurrence';
import type { LifeAppHooks, Raw } from '@/features/lifeapps/mock/metrics';
import type { MockCallCtx } from '../ctx';
import { debtsOf, flows, handlers as financeHandlers, readLedger, resolveSet, savingsWindow } from './finance';
import { spendingBudget } from '../../figures';
import { handlers as portfolioHandlers } from './portfolio';
import { finSets, TAX_CATEGORY_COLORS } from '../seed/finance';
import { TAX_DEDUCTION_CATEGORIES } from '../../taxDeductions';
import type { PropRecord } from './db';

const dbApi = (ctx: MockCtx): DbApi => {
  const api = ctx.services.get<DbApi>('db.api');
  if (!api) throw new BackendError('INTERNAL', 'Databases are not available');
  return api;
};

const GENERATORS: Record<string, (env: Env) => Promise<void>> = {
  'life-os': installLifeOs,
  habits: installHabits,
  'spreadsheet-studio': installSheets,
  'money-hq': installMoneyHq,
  portfolio: installPortfolio,
  'tax-organizer': installTax,
};

function requireManifest(id: string) {
  const m = manifestById(id);
  if (!m) throw new BackendError('NOT_FOUND', 'app not found');
  return m;
}

/** Apps whose hub is the app itself: they can't be detached (Rust `FINANCE_HUBS`). */
const FINANCE_HUBS: ReadonlySet<string> = new Set(['money-hq', 'portfolio', 'tax-organizer']);

function requireInstance(ctx: MockCtx, id: Id): InstanceRecord {
  const inst = instancesTable(ctx).get(id);
  if (!inst) throw new BackendError('NOT_FOUND', 'app not found');
  return inst;
}

function checkAnswers(answers: unknown): Record<string, unknown> {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new BackendError('INVALID', 'Answers must be an object', { field: 'answers' });
  let size = 0;
  try {
    size = JSON.stringify(answers).length;
  } catch {
    throw new BackendError('INVALID', 'Answers are not serialisable', { field: 'answers' });
  }
  if (size > 256 * 1024) throw new BackendError('TOO_LARGE', 'Those answers are too large');
  return answers as Record<string, unknown>;
}

// ───────────────────────────────────────────────────────────────────────────── checklist auto-ticks

function autoChecklist(ctx: MockCtx, inst: InstanceRecord): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  let raw: ReturnType<typeof rawMetrics> = {};
  try {
    raw = rawMetrics(ctx, dbApi(ctx), inst);
  } catch {
    return out;
  }
  const n = (k: string) => Number(raw[k]?.value ?? 0);
  const rows = (key: string) => {
    const id = inst.keyMap[key];
    if (!id) return 0;
    try {
      return dbApi(ctx).rows(ctx, id).length;
    } catch {
      return 0;
    }
  };
  switch (inst.appId) {
    case 'life-os':
      out.capture5 = rows('tasks') >= 5;
      out.inbox = rows('tasks') > 0 && n('inbox_count') === 0;
      out.project = rows('projects') > 0 && n('projects_without_next') < rows('projects');
      out.review = !!inst.lastReviewAt;
      break;
    case 'habits':
      out.checkin = n('today_done_pct') > 0;
      out.streak3 = n('best_streak') >= 3;
      break;
    case 'money-hq':
      out.import = rows('transactions') > 0;
      out.budget = rows('budgets') > 0;
      out.ef_goal = rows('goals') > 0;
      break;
    case 'portfolio':
      out.accounts = rows('inv_accounts') > 0;
      out.positions = rows('inv_txns') > 0;
      out.targets = rows('targets') > 0;
      break;
    case 'tax-organizer':
      out.status = true;
      out.docs = rows('documents') > 0;
      out.deduction = rows('deductions') > 0;
      break;
    default:
      break;
  }
  return out;
}

function toInstance(ctx: MockCtx, inst: InstanceRecord): LifeAppInstance {
  const m = manifestById(inst.appId);
  const auto = autoChecklist(ctx, inst);
  return {
    id: inst.id,
    appId: inst.appId,
    version: inst.version,
    rootPageId: inst.rootPageId,
    installedAt: inst.installedAt,
    upgradeAvailable: !!m && m.version !== inst.version,
    detached: inst.detached,
    checklist: (m?.checklist ?? []).map((c2) => ({ id: c2.id, label: c2.label, done: !!inst.checklist[c2.id] || !!auto[c2.id] })),
    // Sample rows that are still there (as Rust answers): deleting them by hand turns "Remove sample data" back
    // into "Add sample data".
    hasSampleData: !!inst.sampleData && liveSampleRows(ctx, inst),
  };
}

function liveSampleRows(ctx: MockCtx, inst: InstanceRecord): boolean {
  const dbs = new Set(Object.values(inst.keyMap));
  return !!ctx.db.table<RowRecord>('db_rows').find((r) => !!r.sample && !r.deletedAt && dbs.has(r.databaseId));
}

function listInstances(ctx: MockCtx, workspaceId?: Id): LifeAppInstance[] {
  const order = MANIFESTS.map((m) => m.id);
  return instancesTable(ctx)
    .filter((i) => !workspaceId || i.workspaceId === workspaceId)
    .sort((a, b) => order.indexOf(a.appId) - order.indexOf(b.appId) || a.installedAt - b.installedAt)
    .map((i) => toInstance(ctx, i));
}

// ───────────────────────────────────────────────────────────────────────────── install

export interface InstallInput {
  appId: string;
  answers: Record<string, unknown>;
  mode: 'quick' | 'guided';
  disabledKeys: string[];
  workspaceId: Id;
  sampleData: boolean;
  /** Document or project the hub is created in (Rust validates the same: a live doc page, not an app page). */
  parentId?: Id | null;
}

export async function installApp(
  ctx: MockCtx,
  input: InstallInput,
  progress: (done: number, total: number, label?: string) => void = () => undefined,
  checkCancelled: () => void = () => undefined,
): Promise<{ instanceId: Id; rootPageId: Id; created: Id[] }> {
  const m = requireManifest(input.appId);
  const answers = checkAnswers(input.answers);
  if (instancesTable(ctx).find((i) => i.appId === m.id && i.workspaceId === input.workspaceId && !i.detached)) {
    throw new BackendError('CONFLICT', `${m.title} is already set up. To change it, choose Change setup in its menu.`, { field: 'appId' });
  }
  const parentId = input.parentId ?? null;
  if (parentId) {
    const parent = ctx.pages.get(parentId);
    if (!parent || parent.deletedAt || parent.workspaceId !== input.workspaceId) throw new BackendError('NOT_FOUND', 'parent page not found');
    if (parent.kind !== 'doc') throw new BackendError('INVALID', 'apps can only be added to documents and projects', { field: 'parentId' });
    if (parent.appInstanceId) throw new BackendError('INVALID', "apps can’t be added inside another app", { field: 'parentId' });
  }
  const today = isoDay(ctx.clock.now());
  const plan: GenerationPlan = buildPlan(m, answers, input.mode, input.disabledKeys ?? [], today, ctx.clock.now());
  const resolved = resolveAnswers(m, answers, input.mode, today).answers;
  const total = plan.items.filter((i) => i.enabled).length + 2;
  progress(0, total, `Preparing ${m.title}`);

  const instanceId = ctx.id();
  // The hub: the app's dashboard, or its first item when that is a page (Spreadsheet Studio), as Rust's `root_key`.
  const rootItem = plan.items.find((i) => i.kind === 'dashboard') ?? plan.items.find((i) => i.key === m.templates[0]?.key && i.kind === 'page');
  const rootTitle = rootItem?.title ?? m.title;
  const root = ctx.pages.create({
    workspaceId: input.workspaceId,
    parentId,
    // As Rust makes the hub from its template: a dashboard, or a document for an app whose hub is a page
    // (r5-apps-mockparity #5).
    kind: rootItem && rootItem.kind !== 'dashboard' ? 'doc' : 'dashboard',
    title: rootTitle,
    icon: lucide(m.icon),
    appInstanceId: instanceId,
    templateKey: `${m.id}:root`,
    silent: ctx.seeding,
  });
  const inst: InstanceRecord = {
    id: instanceId,
    appId: m.id,
    version: m.version,
    workspaceId: input.workspaceId,
    rootPageId: root.id,
    installedAt: ctx.clock.now(),
    answers: resolved,
    mode: input.mode,
    keyMap: {},
    created: [root.id],
    detached: false,
    checklist: {},
    muted: {},
    sampleData: !!input.sampleData,
    touched: {},
  };
  if (rootItem) inst.keyMap[rootItem.key] = root.id;
  instancesTable(ctx).insert(inst);
  const env = createEnv({ ctx, db: dbApi(ctx), manifest: m, inst, answers: resolved, plan, sample: !!input.sampleData, progress, checkCancelled });
  try {
    await GENERATORS[m.id](env);
  } catch (e) {
    // Roll back: one transaction in Rust — here, remove whatever was created.
    ctx.pages.trash([root.id]);
    ctx.pages.purge([root.id]);
    reminders(ctx).deleteWhere((r) => r.instanceId === instanceId);
    instancesTable(ctx).delete(instanceId);
    throw e;
  }
  // The pages your answers fill in, and the dashboard, as the desktop writes them (before they count as made).
  writeAnswerPages(ctx, inst, resolved, plan, rootItem?.key);
  instancesTable(ctx).update(instanceId, (x) => {
    x.keyMap = inst.keyMap;
    x.created = inst.created;
    x.made = stamps(ctx, inst);
    // Which row each answer made (Rust keys its rows by template: `<db>.row:<key>`), so a tune-up finds a row you
    // renamed (r3-apps#2) and never mixes up two rows with one title (r3-apps#1).
    x.rowKeys = inferRowKeys(ctx, inst, resolved, inst.rowKeys ?? {});
  });
  if (!ctx.seeding) {
    ctx.pages.emitTree(input.workspaceId, [root.id, ...inst.created.filter((id) => ctx.pages.get(id))]);
  }
  progress(total, total, `${m.title} is ready`);
  return { instanceId, rootPageId: root.id, created: inst.created };
}

function removeInstanceContent(ctx: MockCtx, inst: InstanceRecord): void {
  const root = ctx.pages.get(inst.rootPageId);
  if (root) {
    if (!root.deletedAt) ctx.pages.trash([root.id]);
    ctx.pages.purge([root.id]);
  }
  for (const id of inst.created) {
    const p = ctx.pages.get(id);
    if (p) {
      if (!p.deletedAt) ctx.pages.trash([id]);
      ctx.pages.purge([id]);
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────── tune-up

/** Keys of the app's required (non-optional) databases the plan makes whose page is in the Trash. */
function trashedCoreDbs(ctx: MockCtx, inst: InstanceRecord, plan: GenerationPlan): string[] {
  const m = requireManifest(inst.appId);
  const pages = ctx.db.table<{ id: Id; deletedAt?: number | null }>('pages');
  // As Rust's `missing_core_dbs` over the new build: one the answers no longer make stays where it is.
  const on = new Set(plan.items.filter((i) => i.enabled).map((i) => i.key));
  return m.templates
    .filter((t) => t.kind === 'database' && !t.optional && inst.keyMap[t.key] && on.has(t.key))
    .map((t) => t.key)
    .filter((k) => !!pages.get(inst.keyMap[k])?.deletedAt);
}

type PlanItem = PlanDiffItem;

/** A record the app made that the tune-up's answers no longer make (Rust `Outdated`). */
interface Outdated {
  item: PlanItem;
  id: Id;
  db?: Id;
  /** `null`: it stays (changed by you, or other items use it). */
  how: 'trash' | 'row' | 'reminder' | null;
  /** A reminder of a template the answers keep (a bill taken away): the template itself was not taken away. */
  partial?: boolean;
}

const PAGE_KINDS: ReadonlySet<string> = new Set(['page', 'dashboard', 'database', 'workbook']);

/** Where a reminder template's reminders point (the Taxes ones at their database), else the hub. */
const REMINDER_TARGET: Record<string, string> = { deadline_first: 'deadlines', deadline_second: 'deadlines', estimate_reminders: 'estimates', bill_reminders: 'recurring' };

/** Taxes' deduction categories with the colours the finance seed gives them (an added choice looks the same). */
const TAX_CATEGORY_LIST = TAX_DEDUCTION_CATEGORIES.map((c) => ({ key: c.key as string, name: c.name as string, color: TAX_CATEGORY_COLORS[c.key] as string }));

/** A reminder template's title ("Deadline reminders"), as Rust titles the reminders a review lists. */
const reminderTitle = (m: ReturnType<typeof requireManifest>, key: string) => (m.templates.find((t) => t.key === key)?.spec as { title?: string } | undefined)?.title ?? 'Reminder';

/** A reminder the answers make, keyed as Rust keys it: `<template>:<index>` for an item of a list, else `<template>`. */
interface AnswerReminder {
  key: string;
  template: string;
  text: string;
  fireAt: number;
  rrule?: string;
  /** A repeating reminder's schedule ({@link schedOf}): what a tune-up compares, never the instant it next fires. */
  sched?: string;
}

/**
 * A repeating reminder's schedule as one string (`rule|time|lead days|first day`), as Rust stores a reminder's
 * `ReminderSchedule`: two days apart the same answers make the same schedule, whatever instant it next fires at.
 */
const schedOf = (rrule: string, time = '', daysBefore = 0, firstDay = '') => `${rrule}|${time}|${daysBefore}|${firstDay}`;

const HOUR = 3_600_000;

/**
 * Whether `fireAt` is where schedule `sched` puts its reminder (an occurrence of its rule less its lead days, within the
 * hour a daylight-saving change can shift it), as Rust's `on_schedule`: a repeating reminder that fired and was re-armed
 * is still as the app made it, never a change of yours.
 */
function onSchedule(sched: string, fireAt: number): boolean {
  const [rrule = '', time = '', lead = '0', firstDay = ''] = sched.split('|');
  if (firstDay) {
    // First on its first day (Investments' yearly review, `@today+1y`), then by its rule from that day.
    const first = localAt(firstDay, time);
    if (Math.abs(first - fireAt) <= HOUR) return true;
    if (!(fireAt > first)) return false;
    if (/FREQ=YEARLY/i.test(rrule) && !/BY/i.test(rrule)) {
      const day = `${new Date(fireAt).getFullYear()}${firstDay.slice(4)}`;
      return Math.abs(localAt(day, time) - fireAt) <= HOUR;
    }
  }
  const at = nextRuleFiring(rrule, time, fireAt - 2 * HOUR, Number(lead) || 0);
  return at !== null && Math.abs(at - fireAt) <= HOUR;
}

/**
 * Every reminder `answers` make now, as Rust's build makes them from the templates they turn on: one per bill, habit,
 * deadline or payment period (`reminder` templates, keyed by the item's place in its list) and one per ritual
 * (`recurring` templates). What a tune-up compares with the reminders the app made (r4 review: a bill's reminder days,
 * its schedule or a habit's reminder time change the reminder's time and text).
 */
function answerReminders(inst: InstanceRecord, answers: Record<string, unknown>, now: number, madeAt?: (key: string) => number): AnswerReminder[] {
  const m = requireManifest(inst.appId);
  const on = new Set(buildPlan(m, answers, 'guided', [], isoDay(now), now).items.filter((i) => i.enabled).map((i) => i.key));
  const out: AnswerReminder[] = [];
  for (const t of m.templates.filter((x) => x.kind === 'reminder' && on.has(x.key))) {
    for (const p of plannedReminders(m.id, t.key, answers, now) ?? []) out.push({ key: `${t.key}:${p.index}`, template: t.key, text: p.text, fireAt: p.fireAt, ...(p.rrule ? { rrule: p.rrule, sched: schedOf(p.rrule, p.time, p.daysBefore) } : {}) });
  }
  for (const made of ritualsFor(inst.appId, inst.keyMap, inst.rootPageId, now)) {
    // A ritual whose first day counts from today (the yearly review) counts from the day the app made its reminder.
    const r = made.firstDay && madeAt ? (ritualsFor(inst.appId, inst.keyMap, inst.rootPageId, madeAt(made.key)).find((x) => x.key === made.key) ?? made) : made;
    const at = on.has(r.key) && r.targetId ? ritualFiring(answers, r, now) : null;
    if (at) out.push({ key: r.key, template: r.key, text: r.text, fireAt: at.fireAt, rrule: at.rrule, sched: schedOf(at.rrule, at.time, 0, r.firstDay) });
  }
  return out;
}

/** The day the app made record `id` (Rust's `made_on`): the day a tune-up made it, else the day of setup. */
/** The workspace's base currency: what an app without a currency answer writes its amounts in (Rust `BuildCtx.currency`). */
const baseCurrency = (ctx: MockCtx): string => vaultSettings(ctx).baseCurrency || 'USD';
const madeDay = (inst: InstanceRecord, id: Id | undefined): string => (id ? inst.madeOn?.[id] : undefined) ?? isoDay(inst.installedAt);

/** A reminder's key as Rust keys it, from its template and item; none for a list's reminder made before items were kept. */
function reminderKeyOf(m: ReturnType<typeof requireManifest>, r: ReminderRecord): string | undefined {
  if (!r.templateKey) return undefined;
  if (r.itemIndex !== undefined) return `${r.templateKey}:${r.itemIndex}`;
  return m.templates.find((t) => t.key === r.templateKey)?.kind === 'recurring' ? r.templateKey : undefined;
}

/**
 * The instance's reminders by key. One made before reminders kept their item is matched to the reminder of its
 * template and text that `old` (the answers it was made from) makes.
 */
function liveRemindersByKey(ctx: MockCtx, inst: InstanceRecord, old: AnswerReminder[]): Map<string, ReminderRecord> {
  const m = requireManifest(inst.appId);
  const out = new Map<string, ReminderRecord>();
  const legacy: ReminderRecord[] = [];
  for (const r of reminders(ctx).filter((x) => x.instanceId === inst.id && !!x.templateKey)) {
    const k = reminderKeyOf(m, r);
    if (!k) legacy.push(r);
    else if (!out.has(k)) out.set(k, r);
  }
  for (const r of legacy) {
    const o = old.find((x) => x.template === r.templateKey && x.text === r.text && !out.has(x.key));
    if (o) out.set(o.key, r);
  }
  return out;
}

/**
 * What a reminder's fingerprint covers in Rust (`text`, `fireAt`), as comparable strings: a repeating reminder's time
 * is its schedule, as Rust compares a repeating reminder by its stored schedule (r5-apps-today: a later day's tune-up
 * with the same answers moves nothing).
 */
const reminderPrint = (text: string, fireAt: number, sched?: string): Record<string, string> => ({ fireAt: sched ? `rule:${sched}` : String(fireAt), text });

/** A reminder as it is now, against what the app last wrote: one still on that schedule is as the app wrote it. */
function diskPrint(rec: ReminderRecord, generated: Record<string, string>): Record<string, string> {
  const g = generated.fireAt ?? '';
  return { fireAt: g.startsWith('rule:') && onSchedule(g.slice(5), rec.fireAt) ? g : String(rec.fireAt), text: rec.text };
}

/** A reminder a tune-up brings up to date: its record, its new time and text, the fields that change. */
interface ReminderChange {
  key: string;
  rec: ReminderRecord;
  planned: AnswerReminder;
  fields: string[];
  conflict: boolean;
  generated: Record<string, string>;
}

/** A record the new answers change but that already holds what they write: the app's last values are kept for it. */
interface Held {
  id: Id;
  generated: Record<string, string>;
}

/**
 * As Rust's `diff` for reminders (r4 review): a reminder the app made whose time or text the new answers change (a
 * bill's reminder days or schedule, a habit's reminder time or two-minute version, a ritual's time) is brought up to
 * date, one update keyed `reminder:<key>` with the fields that change. A field you changed since the app last wrote it
 * (a snoozed reminder) makes it a conflict. The app's last values are the old answers' reminder, or what it kept for
 * one whose update was not written (`InstanceRecord.basis`).
 */
function reminderChanges(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>): { changes: ReminderChange[]; held: Held[] } {
  const now = ctx.clock.now();
  const live = liveRemindersByKey(ctx, inst, answerReminders(inst, inst.answers, now));
  const madeAt = (key: string) => localAt(madeDay(inst, live.get(key)?.id), '12:00');
  const old = answerReminders(inst, inst.answers, now, madeAt);
  const oldBy = new Map(old.map((r) => [r.key, r]));
  const changes: ReminderChange[] = [];
  const held: Held[] = [];
  for (const f of answerReminders(inst, next, now, madeAt)) {
    const rec = live.get(f.key);
    const o = oldBy.get(f.key);
    const generated = rec ? (inst.basis?.[rec.id] ?? (o ? reminderPrint(o.text, o.fireAt, o.sched) : null)) : null;
    if (!rec || !generated) continue;
    const fresh = reminderPrint(f.text, f.fireAt, f.sched);
    const disk = diskPrint(rec, generated);
    const fields = Object.keys(fresh).filter((k) => disk[k] !== fresh[k] && generated[k] !== fresh[k]);
    if (!fields.length) {
      if (Object.keys(fresh).some((k) => generated[k] !== fresh[k])) held.push({ id: rec.id, generated });
      continue;
    }
    const conflict = fields.some((k) => disk[k] !== generated[k]);
    changes.push({ key: `reminder:${f.key}`, rec, planned: f, fields, conflict, generated });
  }
  return { changes, held };
}

/**
 * `inst.basis` after a tune-up (Rust keeps a record's generated fingerprint until it writes the record): a record it
 * wrote, or took away, drops what was kept for it; one it compared but did not write (a conflict you declined, or one
 * that already held the new values) keeps the values the app last wrote, so a later tune-up offers the change again.
 */
function nextBasis(prev: InstanceRecord['basis'], compared: { id: Id; generated: Record<string, string>; written: boolean }[], gone: Id[]): InstanceRecord['basis'] {
  const out = { ...(prev ?? {}) };
  for (const c of compared) {
    if (c.written) delete out[c.id];
    else out[c.id] = c.generated;
  }
  for (const id of gone) delete out[id];
  return Object.keys(out).length ? out : undefined;
}

/**
 * What the app has now, stamped as `InstanceRecord.made`: a page by its title and its content, each hashed apart as
 * Rust fingerprints a page (`fp::page`: title, content; its icon is not part of it), so a rename or a new icon is not
 * an edit of what the app writes (r5-apps-pageconflict); a database by title.
 */
function stamps(ctx: MockCtx, inst: InstanceRecord): Record<Id, string> {
  const out: Record<Id, string> = {};
  const dbs = new Set<Id>();
  for (const id of new Set([...inst.created, ...Object.values(inst.keyMap)])) {
    const p = ctx.pages.get(id);
    if (!p || p.deletedAt) continue;
    if (p.kind === 'database') {
      out[id] = `db:${p.title}`;
      dbs.add(id);
    } else out[id] = `page:${hash(p.title)}:${hash(JSON.stringify(ctx.docs.get(id)?.doc ?? null))}`;
  }
  // A row by the values it holds, as Rust fingerprints it (`row_values_hash`): an edit counts even within the same
  // millisecond, and writing back the same value does not. Computed cells and the columns the app keeps up to date
  // itself (Habits' streaks and 30-day rate) are left out, as Rust leaves out computed values: a check-in is not your
  // edit of the habit.
  const skip = new Map<Id, Set<Id>>();
  for (const id of dbs) skip.set(id, new Set(dbApi(ctx).schema(ctx, id).properties.filter((p) => DERIVED_ROLES.has(p.role ?? '') || COMPUTED_TYPES.has(p.type)).map((p) => p.id)));
  for (const r of ctx.db.table<RowRecord>('db_rows').filter((r) => dbs.has(r.databaseId) && !r.deletedAt)) out[r.id] = `row:${hash(JSON.stringify(rowValuesOf(r, skip.get(r.databaseId))))}`;
  return out;
}

/** Columns an app writes itself (Habits' streak columns), never your edits. */
const DERIVED_ROLES: ReadonlySet<string> = new Set(['habit.streak', 'habit.best', 'habit.rate30']);
/** Property types whose cells are computed, not stored edits. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'rollup', 'created_time', 'updated_time']);

/**
 * A row's stored values in key order, without empty, computed and skipped cells (what its fingerprint covers). An
 * amount counts without its currency, as Rust's `row_values_hash` counts it: a cell's currency follows its column, so
 * a tune-up that moves the column to another currency has not made the row yours (r5-apps-currency).
 */
function rowValuesOf(r: RowRecord, skip?: ReadonlySet<Id>): [Id, unknown][] {
  return Object.keys(r.values)
    .filter((k) => !skip?.has(k) && r.values[k] && r.values[k]?.t !== 'computed')
    .sort()
    .map((k) => {
      const v = r.values[k];
      return [k, v?.t === 'money' ? { t: 'money', v: v.v } : v];
    });
}

/** One part of a page's stamp (`page:<title>:<content>`), or the whole stamp for anything else. */
function stampPart(stamp: string | undefined, part: 'title' | 'content'): string | undefined {
  if (stamp === undefined || !stamp.startsWith('page:')) return stamp;
  return stamp.split(':')[part === 'title' ? 1 : 2];
}

/** A short FNV-1a hash of `s` (stamps compare equal content, never store it). */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * As Rust's `outdated` (fix2c-apps r2 #3): what the app made for the answers it has that `plan` no longer makes. Pages,
 * databases and spreadsheets go to the Trash and generated rows are deleted, only as the app made them (and a
 * database only with no rows you added and no relation from a database the app keeps); reminders still to come go.
 * Rows are the ones the answers made, found by their key (`InstanceRecord.rowKeys`) as Rust finds them by template.
 */
function outdated(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>, plan: GenerationPlan): Outdated[] {
  const m = requireManifest(inst.appId);
  const db = dbApi(ctx);
  const now = stamps(ctx, inst);
  // An app set up before stamps were kept (the demo seed) counts what it has as made.
  const made = inst.made ?? now;
  const asMade = (id: Id) => made[id] !== undefined && made[id] === now[id];
  const on = enabledKeys(plan);
  const item = (key: string, kind: string, title: string, parentKey?: string): PlanItem => ({ key, kind, title, ...(parentKey ? { parentKey } : {}), optional: false, enabled: true }) as PlanItem;
  const live = (id: Id | undefined) => {
    const p = id ? ctx.pages.get(id) : undefined;
    return p && !p.deletedAt ? p : undefined;
  };
  const leavingKeys = m.templates.filter((t) => PAGE_KINDS.has(t.kind) && !on.has(t.key) && inst.keyMap[t.key] && inst.keyMap[t.key] !== inst.rootPageId).map((t) => t.key);
  const leaving = new Set(leavingKeys.map((k) => inst.keyMap[k]));
  const pages = ctx.db.table<{ id: Id; parentId: Id | null; deletedAt?: number }>('pages');
  const othersInside = (id: Id) => pages.filter((p) => p.parentId === id && !p.deletedAt).some((p) => !leaving.has(p.id));
  const isDb = (id: Id) => ctx.db.table<{ id: Id }>('db_databases').has(id);
  const rowsOf = (id: Id) => ctx.db.table<RowRecord>('db_rows').filter((r) => r.databaseId === id && !r.deletedAt);
  // Databases the kept ones relate to.
  const linked = new Set(
    Object.values(inst.keyMap)
      .filter((id) => !leaving.has(id) && isDb(id) && live(id))
      .flatMap((id) => db.schema(ctx, id).properties)
      .filter((p) => p.type === 'relation')
      .map((p) => String(p.config.targetDatabaseId ?? '')),
  );
  const out: Outdated[] = [];
  for (const key of leavingKeys) {
    const id = inst.keyMap[key];
    const p = live(id);
    if (!p) continue;
    let go = asMade(id) && !othersInside(id);
    if (p.kind === 'database') go = go && !linked.has(id) && rowsOf(id).every((r) => !!r.sample || asMade(r.id));
    const kind = p.kind === 'database' ? 'database' : p.kind === 'sheet' ? 'sheet' : p.kind === 'dashboard' ? 'dashboard' : 'page';
    out.push({ item: item(key, kind, p.title), id, how: go ? 'trash' : null });
  }
  {
    // The rows the old answers made that the new ones do not, for every app (r3-apps#2): Taxes' documents, deadlines
    // and payment periods, Habits' habits, Tasks' areas, Money's accounts, bills and goals. Each is found by its key,
    // so one you renamed is still listed under its new name, and two rows with one title are two rows (r3-apps#1). It
    // goes as the app made it, unless a database the app keeps relates to its database (Habits' log, Tasks' lists,
    // Money's transactions), and then it stays, as in Rust. Sample rows are never the answers' rows.
    const keyed = liveRowsByKey(ctx, inst);
    const after = new Set(answerRows(ctx, inst.appId, next).map(rowKey));
    for (const r of answerRows(ctx, inst.appId, inst.answers)) {
      const k = rowKey(r);
      const dbId = inst.keyMap[r.db];
      const row = keyed.get(k);
      if (after.has(k) || !row || !dbId || row.databaseId !== dbId || leaving.has(dbId) || !live(dbId)) continue;
      const title = db.schema(ctx, dbId).properties.find((p) => p.type === 'title');
      const now = cellText(row as unknown as Parameters<typeof cellText>[0], title).trim();
      out.push({ item: item(k, 'row', now || r.title, r.db), id: row.id, db: dbId, how: asMade(row.id) && !linked.has(dbId) ? 'row' : null });
    }
  }
  for (const r of reminders(ctx).filter((r) => r.instanceId === inst.id && !!r.templateKey && !on.has(r.templateKey) && (!r.fired || !!r.everyMs))) {
    out.push({ item: item(`reminder:${reminderKeyOf(m, r) ?? r.id}`, 'reminder', reminderTitle(m, r.templateKey!), r.templateKey), id: r.id, how: 'reminder' });
  }
  {
    // The reminders of a template the answers keep that they no longer make (a bill taken away, a habit's reminder
    // time cleared), as Rust takes away every reminder of the old answers the new ones do not make.
    const nowMs = ctx.clock.now();
    const old = answerReminders(inst, inst.answers, nowMs);
    const keep = new Set(answerReminders(inst, next, nowMs).map((r) => r.key));
    const live = liveRemindersByKey(ctx, inst, old);
    for (const o of old) {
      const r = live.get(o.key);
      if (!on.has(o.template) || keep.has(o.key) || !r || (r.fired && !r.everyMs)) continue;
      out.push({ item: item(`reminder:${o.key}`, 'reminder', reminderTitle(m, o.template), o.template), id: r.id, how: 'reminder', partial: true });
    }
  }
  return out;
}

/**
 * The rows an app makes from its answers, keyed as its manifest keys them (what a tune-up compares with what it made):
 * Taxes' documents, deadlines and payment periods (by title), Habits' habits (by name), Tasks' areas (`learning`),
 * Money's accounts, bills, paychecks and goals. One key per database once, as Rust keeps the first of a repeated key.
 */
function answerRows(ctx: MockCtx, appId: string, answers: Record<string, unknown>): AnswerRow[] {
  let rows: AnswerRow[] = [];
  if (appId === 'tax-organizer') rows = Object.entries(taxRowTitles(ctx, answers)).flatMap(([db, titles]) => titles.map((t) => ({ db, key: t, title: t })));
  else if (appId === 'habits') rows = habitItems(answers).map((h) => ({ db: 'habits', key: h.name ?? 'Habit', title: h.name ?? 'Habit' }));
  else if (appId === 'life-os') rows = areaRows(answers).map((a) => ({ db: 'areas', key: a.key, title: a.name }));
  else if (appId === 'money-hq') rows = moneyAnswerRows(answers);
  else if (appId === 'portfolio') rows = portfolioAnswerRows(answers);
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(rowKey(r)) && !!seen.add(rowKey(r)));
}

/** A row's key as Rust writes it: `<db>.row:<key>`. */
const rowKey = (r: { db: string; key: string }) => `${r.db}.row:${r.key}`;

/**
 * Which row each answer row is (row id → `<db>.row:<key>`): the instance's record, or, for an app set up before it was
 * kept, the first row of each title the app's answers make (never a sample row).
 */
function rowKeysOf(ctx: MockCtx, inst: InstanceRecord): Record<Id, string> {
  return inst.rowKeys ?? inferRowKeys(ctx, inst, inst.answers, {});
}

/**
 * `known` with the answer rows of `answers` that have no row yet matched to the first row titled as they are that no
 * other key holds (setup has just written them; sample rows and rows already matched are skipped).
 */
function inferRowKeys(ctx: MockCtx, inst: InstanceRecord, answers: Record<string, unknown>, known: Record<Id, string>): Record<Id, string> {
  const out = { ...known };
  const db = dbApi(ctx);
  const rowsTable = ctx.db.table<RowRecord>('db_rows');
  const held = new Set(Object.entries(out).filter(([id]) => { const r = rowsTable.get(id); return !!r && !r.deletedAt; }).map(([, k]) => k));
  const titleProp = new Map<Id, ReturnType<DbApi['schema']>['properties'][number] | undefined>();
  for (const r of answerRows(ctx, inst.appId, answers)) {
    const k = rowKey(r);
    const dbId = inst.keyMap[r.db];
    if (held.has(k) || !dbId || !ctx.db.table<{ id: Id }>('db_databases').has(dbId)) continue;
    if (!titleProp.has(dbId)) titleProp.set(dbId, db.schema(ctx, dbId).properties.find((p) => p.type === 'title'));
    const title = titleProp.get(dbId);
    const row = rowsTable.filter((x) => x.databaseId === dbId && !x.deletedAt && !x.sample && !(x.id in out)).find((x) => cellText(x as unknown as Parameters<typeof cellText>[0], title).trim() === r.title);
    if (!row) continue;
    out[row.id] = k;
    held.add(k);
  }
  return out;
}

/** The live answer rows of the instance by key. */
function liveRowsByKey(ctx: MockCtx, inst: InstanceRecord): Map<string, RowRecord> {
  const rowsTable = ctx.db.table<RowRecord>('db_rows');
  const out = new Map<string, RowRecord>();
  for (const [id, k] of Object.entries(rowKeysOf(ctx, inst))) {
    const r = rowsTable.get(id);
    if (r && !r.deletedAt && !out.has(k)) out.set(k, r);
  }
  return out;
}

/**
 * The values `answers` write to answer row `r` (r4-apps#2), as each app's setup writes them: Money's accounts, bills,
 * paychecks and goals, Habits' habits, Taxes' forms, deadlines and payment periods. `null` when the row holds nothing
 * the answers set beyond its key (Tasks' areas: name, standard and icon follow the area itself).
 */
function answerRowValues(ctx: MockCtx, inst: InstanceRecord, answers: Record<string, unknown>, r: AnswerRow, today: string, account: AccountLookup): RowValues | null {
  const db = dbApi(ctx);
  if (inst.appId === 'money-hq') return moneyRowValues(ctx, db, inst.keyMap, answers, r, { today, account });
  if (inst.appId === 'tax-organizer') return taxRowValues(ctx, db, inst.keyMap, answers, r);
  if (inst.appId === 'portfolio') return r.db === 'targets' ? portfolioRowValues(ctx, db, inst.keyMap, r) : null;
  if (inst.appId === 'habits') {
    const id = inst.keyMap.habits;
    const page = id ? ctx.pages.get(id) : undefined;
    const it = habitItems(answers).find((h) => (h.name ?? 'Habit') === r.key);
    return id && page && !page.deletedAt && it ? habitRowValues(ctx, db, id, it, today) : null;
  }
  return null;
}

const DAY_MS = 86_400_000;

/**
 * `values` written over row cells `cur` as Rust's `merge_row_values` writes them: a cell the app fills with the day it
 * made the row keeps the day the row holds (Started stays; a schedule takes the new rule from its own start).
 */
function keepDays(cur: Record<Id, CellValue | null | undefined>, values: Record<Id, CellValue>, dayProps: readonly Id[]): Record<Id, CellValue> {
  const out = { ...values };
  for (const p of dayProps) {
    const had = cur[p];
    const v = values[p];
    if (had?.t === 'date' && had.v && v?.t === 'date') out[p] = had;
    else if (had?.t === 'recurrence' && had.v && v?.t === 'recurrence' && v.v) out[p] = { ...v, v: { ...v.v, dtstart: had.v.dtstart } };
  }
  return out;
}

/**
 * A cell as a comparable string ('' when empty): equal strings, equal values (`45` and `45.00` are one amount). An
 * amount is compared without its currency, which follows its column (Rust's `row_values_hash`, r5-apps-currency).
 */
function cellKey(v: CellValue | null | undefined): string {
  if (!v) return '';
  switch (v.t) {
    case 'text': {
      const t = v.v.map((x) => x.text).join('');
      return t ? `text:${t}` : '';
    }
    case 'money':
      return `money:${Number(v.v)}`;
    case 'relation':
      return v.v.length ? `rel:${[...v.v].sort().join(',')}` : '';
    case 'date':
      return v.v ? `date:${v.v.start}|${v.v.end ?? ''}|${v.v.time ? 1 : 0}` : '';
    case 'recurrence':
      return v.v ? `rec:${v.v.rrule}|${v.v.dtstart}|${v.v.mode ?? 'schedule'}` : '';
    default:
      return `${v.t}:${JSON.stringify(v.v)}`;
  }
}

/** Whether every cell `want` names holds the same value in `have`. */
const holds = (have: Record<Id, CellValue | null | undefined>, want: Record<Id, CellValue>) => Object.keys(want).every((k) => cellKey(have[k]) === cellKey(want[k]));

/** An answer row a tune-up brings up to date: the row, its new values and whether you changed it since it was made. */
interface ValueChange {
  key: string;
  rowId: Id;
  dbId: Id;
  values: Record<Id, CellValue>;
  conflict: boolean;
  /** What the app last wrote to the row (property → value), kept when this update is not written. */
  generated: Record<string, string>;
  /** The cells the app fills with the day it made the row (a habit's Started, a bill's schedule start). */
  dayProps: Id[];
}

/** Each cell as {@link cellKey} reads it, by property. */
const cellKeys = (values: Record<Id, CellValue>): Record<string, string> => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, cellKey(v)]));

/**
 * As Rust's `diff` for the rows the answers make (r4-apps#2): a row the new answers make, whose values they change from
 * what the app last wrote (a bill's amount, the emergency fund's target, an account's balance, a habit's target) and
 * that does not already hold them, is brought up to date: one update keyed `<db>.row:<key>` with field `values`. It is
 * a conflict when you changed the row since the app made it (your edit stays unless you accept the change). What the
 * app last wrote is what the old answers write, or what it kept for a row whose update was not written
 * (`InstanceRecord.basis`, as Rust keeps a declined conflict's fingerprint): a conflict you left unticked is offered
 * again by the next tune-up. Rows in a database the tune-up takes away, or that is in the Trash, are left alone.
 */
function valueChanges(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>, leaving: ReadonlySet<string>): { changes: ValueChange[]; held: Held[] } {
  const keyed = liveRowsByKey(ctx, inst);
  const byTitle = accountByTitle(ctx, dbApi(ctx), inst.keyMap);
  const account: AccountLookup = (name) => keyed.get(`accounts.row:${name}`)?.id ?? byTitle(name);
  const before = new Map(answerRows(ctx, inst.appId, inst.answers).map((r) => [rowKey(r), r]));
  const changes: ValueChange[] = [];
  const held: Held[] = [];
  let stamped: { now: Record<Id, string>; made: Record<Id, string> } | null = null;
  for (const r of answerRows(ctx, inst.appId, next)) {
    const k = rowKey(r);
    const was = before.get(k);
    const row = keyed.get(k);
    const dbId = inst.keyMap[r.db];
    if (!row || !dbId || row.databaseId !== dbId || leaving.has(r.db)) continue;
    // "Today" is the day the app made the row (r5-apps-today, Rust's `made_on`): a later day's tune-up with the same
    // answers changes nothing, and one that changes a target never re-stamps Started or a schedule's start.
    const day = madeDay(inst, row.id);
    const fresh = answerRowValues(ctx, inst, next, r, day, account);
    if (!fresh) continue;
    const old = inst.basis?.[row.id] ? null : was ? answerRowValues(ctx, inst, inst.answers, was, day, account) : null;
    const generated = inst.basis?.[row.id] ?? (old ? cellKeys(old.values) : null);
    if (!generated) continue;
    // Only what the answers change: values the app wrote and the new answers write alike are left as you have them.
    const now = cellKeys(fresh.values);
    const keys = new Set([...Object.keys(generated), ...Object.keys(now)]);
    if ([...keys].every((p) => (generated[p] ?? '') === (now[p] ?? ''))) continue;
    if (holds(row.values, fresh.values)) {
      held.push({ id: row.id, generated });
      continue;
    }
    if (!stamped) {
      const st = stamps(ctx, inst);
      stamped = { now: st, made: inst.made ?? st };
    }
    const asMade = stamped.made[row.id] !== undefined && stamped.made[row.id] === stamped.now[row.id];
    // The cells that read the day: what the same answers write a year on differs there.
    const later = answerRowValues(ctx, inst, next, r, isoDay(localAt(day, '12:00') + 400 * DAY_MS), account)?.values ?? {};
    const dayProps = Object.keys(fresh.values).filter((p) => cellKey(fresh.values[p]) !== cellKey(later[p]));
    changes.push({ key: k, rowId: row.id, dbId, values: fresh.values, conflict: !asMade, generated, dayProps });
  }
  return { changes, held };
}

/** The keys a plan makes (Rust's `enabled`): the pages a dashboard links to and the databases a page shows. */
/** A ritual whose rule is empty is off: it is listed, and makes nothing. */
const enabledKeys = (plan: GenerationPlan): Set<string> => new Set(plan.items.filter((i) => i.enabled && !(i.kind === 'recurring' && !i.count)).map((i) => i.key));

/**
 * The app's pages and dashboard whose content the new answers change, as Rust's `diff` lists them (`content`): each
 * page the app made is rendered from its desktop template with the old and the new answers (text the answers fill
 * in, the pages a dashboard links to and the databases a page shows, as each plan turns them on) and listed when the
 * two differ. A ritual's time changes no page; Habits' identity line is on the dashboard and its streak rule in the
 * guide (r4 review). A page you edited since the app made it is a conflict.
 */
function answerPageChanges(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>, leaving: ReadonlySet<string>): { key: string; id: Id; conflict: boolean; generated: Record<string, string>; page: RenderedPage }[] {
  const keys = pageTemplateKeys(inst.appId);
  if (!keys.length) return [];
  const m = requireManifest(inst.appId);
  const now = ctx.clock.now();
  const today = isoDay(now);
  const was = enabledKeys(buildPlan(m, inst.answers, 'guided', [], today, now));
  const will = enabledKeys(buildPlan(m, next, 'guided', [], today, now));
  const base = baseCurrency(ctx);
  const out: { key: string; id: Id; conflict: boolean; generated: Record<string, string>; page: RenderedPage }[] = [];
  let stamped: { now: Record<Id, string>; made: Record<Id, string> } | null = null;
  for (const key of keys) {
    const id = inst.keyMap[key];
    const p = id ? ctx.pages.get(id) : undefined;
    if (!id || !p || p.deletedAt || leaving.has(key)) continue;
    const before = renderPage(inst.appId, key, inst.answers, (k) => was.has(k), today, base);
    const after = renderPage(inst.appId, key, next, (k) => will.has(k), today, base);
    if (!before || !after) continue;
    // What the app last wrote: the old answers' page, or the one kept for a page whose rewrite was not written.
    const generated = inst.basis?.[id] ?? { content: pageFingerprint(before) };
    if (generated.content === pageFingerprint(after)) continue;
    if (!stamped) {
      const st = stamps(ctx, inst);
      stamped = { now: st, made: inst.made ?? st };
    }
    // As Rust: a conflict only when you changed what the app rewrites (the content), not when you renamed the page or
    // gave it a new icon (r5-apps-pageconflict).
    const madeContent = stampPart(stamped.made[id], 'content');
    out.push({ key, id, conflict: !(madeContent !== undefined && madeContent === stampPart(stamped.now[id], 'content')), generated, page: after });
  }
  return out;
}

/**
 * The document of a rendered page, its links and views pointing at what `keyMap` names (a page or database in the
 * Trash is left out, as Rust leaves out what is off).
 */
function renderedDoc(ctx: MockCtx, inst: InstanceRecord, page: RenderedPage, keyMap: Record<string, Id>): ReturnType<typeof makeDoc> {
  const live = (k: string): Id | undefined => {
    const x = keyMap[k];
    const p = x ? ctx.pages.get(x) : undefined;
    return p && !p.deletedAt ? x : undefined;
  };
  const view = (dbKey: string, viewKey: string): Id | null => {
    const dbId = live(dbKey);
    const name = viewName(inst.appId, dbKey, viewKey);
    if (!dbId || !name) return null;
    return ctx.db.table<{ id: Id; databaseId: Id; name: string }>('db_views').find((v) => v.databaseId === dbId && v.name === name)?.id ?? null;
  };
  return makeDoc(pageBlocks(page, { instanceId: inst.id, id: live, view }));
}

/** Writes a rendered page into the page the app made; the new document's revision. */
function writeRenderedPage(ctx: MockCtx, inst: InstanceRecord, id: Id, page: RenderedPage, keyMap: Record<string, Id>): number {
  return ctx.docs.save(id, 'page', renderedDoc(ctx, inst, page, keyMap)).rev;
}

/**
 * After setup: the pages whose text follows your answers, and the dashboard, written from their desktop templates
 * (Rust renders every page this way), so a later tune-up brings exactly these up to date.
 */
function writeAnswerPages(ctx: MockCtx, inst: InstanceRecord, answers: Record<string, unknown>, plan: GenerationPlan, rootKey: string | undefined): void {
  const on = enabledKeys(plan);
  const today = isoDay(ctx.clock.now());
  for (const key of pageTemplateKeys(inst.appId)) {
    const id = inst.keyMap[key];
    if (!id || !ctx.pages.get(id)) continue;
    // A page the app's own generator wrote stays as written unless the desktop fills it from your answers.
    if (key !== rootKey && !fillsAnswers(inst.appId, key)) continue;
    const page = renderPage(inst.appId, key, answers, (k) => on.has(k), today, baseCurrency(ctx));
    if (page) writeRenderedPage(ctx, inst, id, page, inst.keyMap);
  }
}

/**
 * The rows `next` makes that the app never made, as `row` items keyed `<db>.row:<key>` (Rust adds a record it has no
 * fingerprint for): one the app made is there or was deleted by you, and is not made again.
 */
function newAnswerRows(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>): PlanItem[] {
  const made = new Set(Object.values(rowKeysOf(ctx, inst)));
  const out: PlanItem[] = [];
  for (const r of answerRows(ctx, inst.appId, next)) {
    const dbId = inst.keyMap[r.db];
    const page = dbId ? ctx.pages.get(dbId) : undefined;
    if (!dbId || !page || page.deletedAt || made.has(rowKey(r))) continue;
    out.push({ key: rowKey(r), kind: 'row', title: r.title, parentKey: r.db, optional: false, enabled: true } as unknown as PlanItem);
  }
  return out;
}

/** Taxes' country (`answers.jurisdiction.country`), the United States when not answered. */
function countryOf(answers: Record<string, unknown>): string {
  const j = answers.jurisdiction;
  const c = j && typeof j === 'object' && !Array.isArray(j) ? (j as { country?: unknown }).country : undefined;
  return typeof c === 'string' && c.trim() ? c.trim().toUpperCase() : 'US';
}

/** Choices made only for some answers (tax-organizer.json options with `when`): the US-only deduction categories. */
const OPTION_GATES: Record<string, { db: string; prop: string; role: string; keys: string[]; on: (a: Record<string, unknown>) => boolean }[]> = {
  'tax-organizer': [{ db: 'deductions', prop: 'category', role: 'taxded.category', keys: ['salt', 'hsa', 'ira'], on: (a) => countryOf(a) === 'US' }],
};

interface OptionChange {
  item: PlanItem;
  dbId: Id;
  propId: Id;
  option: { id: string; name: string; color?: string };
  how: 'add' | 'remove' | 'stay';
}

/**
 * As Rust's `option_changes` (r3-x-taxdeduct): the choices the new answers turn on (added unless the property has them)
 * or off (taken away unless a row uses them or you renamed them, and then they stay).
 */
/**
 * A database whose money columns a new currency moves (desktop lists it as `<db>[schema]`): the currency the app last
 * wrote to them (`was`), the one the answers choose now, the columns that do not have it yet, and whether one of them
 * holds a currency you chose yourself (a conflict, left as it is unless you take the app's version).
 */
interface CurrencyChange {
  key: string;
  dbId: Id;
  props: Id[];
  was: string;
  currency: string;
  conflict: boolean;
}

/**
 * The databases a new currency moves, as desktop's tune-up compares a database's settings (`setting_moves`,
 * r5-apps-currency): when the answers choose another currency than the one the app last wrote to a database, each of
 * its generated money columns that does not have the new one moves to it, cells and all. A column in a currency you
 * chose yourself (neither the app's old one nor the new one) makes the move a conflict; after you declined an earlier
 * move, any column off the app's last currency does (desktop then no longer has what the app made, `made_db`). A
 * database already in the new currency is compared but not written (`held`), as desktop keeps its fingerprint.
 */
function currencyChanges(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>): { changes: CurrencyChange[]; held: { id: Id; generated: Record<string, string> }[] } {
  const answered = chosenCurrency(inst.answers) ?? baseCurrency(ctx);
  const now = chosenCurrency(next) ?? baseCurrency(ctx);
  const db = dbApi(ctx);
  const changes: CurrencyChange[] = [];
  const held: { id: Id; generated: Record<string, string> }[] = [];
  for (const key of answerCurrencyDbs(inst.appId)) {
    const dbId = inst.keyMap[key];
    const page = dbId ? ctx.pages.get(dbId) : undefined;
    if (!dbId || !page || page.deletedAt || !ctx.db.table<{ id: Id }>('db_databases').has(dbId)) continue;
    const was = inst.basis?.[dbId]?.currency ?? answered;
    if (was === now) continue;
    const cols = appMoneyProps(ctx, db, dbId);
    const moving = cols.filter((p) => p.currency !== now);
    if (!moving.length) {
      held.push({ id: dbId, generated: { currency: was } });
      continue;
    }
    const conflict = was === answered ? moving.some((p) => p.currency !== was) : cols.some((p) => p.currency !== was);
    changes.push({ key, dbId, props: moving.map((p) => p.id), was, currency: now, conflict });
  }
  return { changes, held };
}

/** Moves the money columns (and their cells) of the currency changes given; returns the databases it changed. */
function applyCurrencyChanges(ctx: MockCtx, changes: CurrencyChange[]): Id[] {
  const db = dbApi(ctx);
  for (const c of changes) {
    moveMoneyColumns(ctx, c.dbId, c.props, c.currency);
    db.emitChanged(ctx, c.dbId);
  }
  return changes.map((c) => c.dbId);
}

function optionChanges(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>): OptionChange[] {
  const out: OptionChange[] = [];
  const db = dbApi(ctx);
  for (const g of OPTION_GATES[inst.appId] ?? []) {
    const was = g.on(inst.answers);
    const now = g.on(next);
    if (was === now) continue;
    const dbId = inst.keyMap[g.db];
    const page = dbId ? ctx.pages.get(dbId) : undefined;
    if (!dbId || !page || page.deletedAt) continue;
    const prop = db.schema(ctx, dbId).properties.find((p) => p.role === g.role);
    if (!prop) continue;
    const have = (prop.config.options as { id: string; name: string; color?: string }[] | undefined) ?? [];
    const made = TAX_CATEGORY_LIST.filter((c) => g.keys.includes(c.key));
    const rows = db.rows(ctx, dbId);
    const item = (o: { id: string; name: string }) => ({ key: `${g.db}.prop:${g.prop}.opt:${o.id}`, kind: 'option', title: o.name, parentKey: g.db, optional: false, enabled: true }) as unknown as PlanItem;
    for (const c of made) {
      const h = have.find((o) => o.id === c.key);
      if (now && !h) out.push({ item: item({ id: c.key, name: c.name }), dbId, propId: prop.id, option: { id: c.key, name: c.name, color: c.color }, how: 'add' });
      if (!now && h) {
        const used = rows.some((r) => {
          const v = r.values[prop.id];
          return !!v && ((v.t === 'select' && v.v === h.id) || (v.t === 'multi' && v.v.includes(h.id)));
        });
        out.push({ item: item(h), dbId, propId: prop.id, option: h, how: used || h.name !== c.name ? 'stay' : 'remove' });
      }
    }
  }
  return out;
}

/** Writes the choices a tune-up adds and takes away, added ones in the manifest's order (Rust `apply_option_changes`). */
function applyOptionChanges(ctx: MockCtx, changes: OptionChange[]): Id[] {
  const order = TAX_CATEGORY_LIST.map((c) => c.key);
  const touched = new Set<Id>();
  for (const propId of new Set(changes.filter((c) => c.how !== 'stay').map((c) => c.propId))) {
    const mine = changes.filter((c) => c.propId === propId && c.how !== 'stay');
    ctx.db.table<PropRecord>('db_properties').update(propId, (p) => {
      let list = [...((p.config.options as { id: string; name: string; color?: string }[] | undefined) ?? [])];
      list = list.filter((o) => !mine.some((c) => c.how === 'remove' && c.option.id === o.id));
      for (const c of mine.filter((x) => x.how === 'add')) {
        const rank = order.indexOf(c.option.id);
        let at = 0;
        list.forEach((o, i) => {
          const r = order.indexOf(o.id);
          if (r >= 0 && r < rank) at = i + 1;
        });
        list.splice(at, 0, c.option);
      }
      p.config = { ...p.config, options: list };
    });
    touched.add(mine[0].dbId);
  }
  for (const id of touched) dbApi(ctx).emitChanged(ctx, id);
  return [...touched];
}

/** The recurring items `plan` turns on that the app does not have (a ritual turned back on), keyed as Rust keys them. */
function ritualAdds(inst: InstanceRecord, plan: GenerationPlan, back: string[], now: number): string[] {
  const m = requireManifest(inst.appId);
  const was = enabledKeys(buildPlan(m, inst.answers, 'guided', [], isoDay(now), now));
  return plan.items.filter((i) => i.enabled && i.kind === 'recurring' && !!i.count && (!was.has(i.key) || back.includes(i.key))).map((i) => i.key);
}

/** What a tune-up took away that `plan` makes again: page keys, reminder template keys and `<db>.row:<key>` keys. */
function comingBack(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>, plan: GenerationPlan): string[] {
  const on = enabledKeys(plan);
  const rows = new Set(answerRows(ctx, inst.appId, next).map(rowKey));
  return (inst.removed ?? []).filter((k) => (k.includes('.row:') ? rows.has(k) : on.has(k)));
}

/**
 * A page a tune-up adds that the app never made (Money's guide for a new budget method, fix2c-apps r3 #3), from its
 * template as Rust's build makes it: title, icon and text blocks (`md`, `callout`, `checklist`, `disclaimer`) with
 * the answers filled in. The preview's copy leaves out embedded views, charts and figures.
 */
function templatePage(ctx: MockCtx, inst: InstanceRecord, key: string, answers: Record<string, unknown>): Id | null {
  const m = requireManifest(inst.appId);
  const t = m.templates.find((x) => x.key === key);
  if (!t || t.kind !== 'page') return null;
  const spec = (t.spec ?? {}) as { title?: string; icon?: string; blocks?: { t?: string; md?: string; items?: string[] }[] };
  const icon = typeof spec.icon === 'string' && spec.icon.startsWith('lucide:') ? lucide(spec.icon.slice('lucide:'.length)) : undefined;
  const now = ctx.clock.now();
  // As desktop writes it: its desktop template with these answers, showing the databases these answers make.
  const on = enabledKeys(buildPlan(m, answers, 'guided', [], isoDay(now), now));
  const rendered = renderPage(inst.appId, key, answers, (k) => on.has(k), isoDay(now), baseCurrency(ctx));
  if (rendered) {
    return ctx.pages.create({ workspaceId: inst.workspaceId, parentId: inst.rootPageId, kind: 'doc', title: rendered.title, icon, appInstanceId: inst.id, templateKey: `${inst.appId}:${key}`, doc: renderedDoc(ctx, inst, rendered, inst.keyMap) }).id;
  }
  const scope = { answers, today: isoDay(now), currency: chosenCurrency(answers) ?? baseCurrency(ctx) };
  const parts: string[] = [];
  for (const b of spec.blocks ?? []) {
    if (b.t === 'md' && b.md) parts.push(interpolate(b.md, scope));
    else if (b.t === 'callout' && b.md) parts.push(`> [!info] ${interpolate(b.md, scope)}`);
    else if (b.t === 'checklist') parts.push((b.items ?? []).map((i) => `- [ ] ${interpolate(i, scope)}`).join('\n'));
    else if (b.t === 'disclaimer') parts.push(`> [!note] ${FINANCE_DISCLAIMER}`);
  }
  return ctx.pages.create({
    workspaceId: inst.workspaceId,
    parentId: inst.rootPageId,
    kind: 'doc',
    title: interpolate(spec.title ?? key, scope),
    icon,
    appInstanceId: inst.id,
    templateKey: `${inst.appId}:${key}`,
    doc: makeDoc(md(parts.join('\n\n'))),
  }).id;
}

/**
 * The reminders `plan` sets that the app does not have, as Rust's `diff` adds them (fix2c-apps r3 #2): all of a
 * template these answers turn on (Taxes moved to the United States) or that an earlier tune-up took away, and the new
 * items of one the app keeps (a bill or a habit given a reminder time), by their place in the template's list as Rust
 * keys them (`<template>:<index>`).
 */
function reminderAdds(ctx: MockCtx, inst: InstanceRecord, next: Record<string, unknown>, plan: GenerationPlan, back: string[]): { key: string; planned: PlannedReminder }[] {
  const m = requireManifest(inst.appId);
  const now = ctx.clock.now();
  const on = new Set(plan.items.filter((i) => i.enabled).map((i) => i.key));
  const was = new Set(buildPlan(m, inst.answers, 'guided', [], isoDay(now), now).items.filter((i) => i.enabled).map((i) => i.key));
  const out: { key: string; planned: PlannedReminder }[] = [];
  for (const t of m.templates.filter((t) => t.kind === 'reminder' && on.has(t.key))) {
    const fresh = !was.has(t.key) || back.includes(t.key);
    const had = new Set(fresh ? [] : (plannedReminders(m.id, t.key, inst.answers, now) ?? []).map((p) => p.index));
    for (const p of plannedReminders(m.id, t.key, next, now) ?? []) if (!had.has(p.index)) out.push({ key: t.key, planned: p });
  }
  return out;
}

/**
 * Writes the answer rows `specs` (a tune-up's new or returning rows) as each app's setup makes them: Tasks' areas,
 * Habits' habits, Taxes' documents, deadlines and payment periods, Money's accounts, bills, paychecks and goals.
 * Returns each row's key and id.
 */
function makeAnswerRows(ctx: MockCtx, inst: InstanceRecord, answers: Record<string, unknown>, specs: AnswerRow[], today: string): [string, Id][] {
  if (!specs.length) return [];
  const db = dbApi(ctx);
  const out: [string, Id][] = [];
  const titled = (dbKey: string, ids: Id[]) => {
    // Rows made by title (areas, taxes): matched back to their keys by the title each was written with.
    const dbId = inst.keyMap[dbKey];
    const title = db.schema(ctx, dbId).properties.find((p) => p.type === 'title');
    const left = specs.filter((s) => s.db === dbKey);
    for (const id of ids) {
      const row = ctx.db.table<RowRecord>('db_rows').get(id);
      const t = row ? cellText(row as unknown as Parameters<typeof cellText>[0], title).trim() : '';
      const i = left.findIndex((s) => s.title === t);
      if (i < 0) continue;
      out.push([rowKey(left[i]), id]);
      left.splice(i, 1);
    }
    db.emitChanged(ctx, dbId);
  };
  if (inst.appId === 'life-os') titled('areas', addAreaRows(ctx, db, inst.keyMap.areas, specs.map((s) => s.title)));
  else if (inst.appId === 'habits') {
    const items = habitItems(answers);
    const pick = specs.map((s) => items.find((h) => (h.name ?? 'Habit') === s.key)).filter((h): h is NonNullable<typeof h> => !!h);
    const ids = addHabitRows(ctx, db, inst.keyMap.habits, pick, today);
    pick.forEach((h, i) => out.push([rowKey({ db: 'habits', key: h.name ?? 'Habit' }), ids[i]]));
    db.emitChanged(ctx, inst.keyMap.habits);
  } else if (inst.appId === 'tax-organizer') {
    const byDb: Record<string, string[]> = {};
    for (const s of specs) (byDb[s.db] ??= []).push(s.title);
    const ids = addTaxRows(ctx, db, inst.keyMap, answers, byDb);
    const rowsTable = ctx.db.table<RowRecord>('db_rows');
    for (const dbKey of Object.keys(byDb)) if (inst.keyMap[dbKey]) titled(dbKey, ids.filter((id) => rowsTable.get(id)?.databaseId === inst.keyMap[dbKey]));
  } else if (inst.appId === 'money-hq') {
    for (const [r, id] of addMoneyRows(ctx, db, inst.keyMap, answers, specs)) out.push([rowKey(r), id]);
  } else if (inst.appId === 'portfolio') {
    for (const [r, id] of addPortfolioRows(ctx, db, inst.keyMap, specs)) out.push([rowKey(r), id]);
  }
  return out;
}

function tuneupDiff(ctx: MockCtx, inst: InstanceRecord, answers: Record<string, unknown>): PlanDiff {
  const m = requireManifest(inst.appId);
  const today = isoDay(ctx.clock.now());
  const next = resolveAnswers(m, { ...inst.answers, ...answers }, 'guided', today).answers;
  const plan = buildPlan(m, next, 'guided', [], today, ctx.clock.now());
  // Spreadsheet Studio's first spreadsheet (`wb_<intent>`) is an ordinary spreadsheet setup makes next to the hub, never
  // part of the app: a tune-up neither lists it nor makes another (Rust builds `wb_*` only for "New spreadsheet").
  const studioSheet = (i: PlanItem) => inst.appId === 'spreadsheet-studio' && i.key.startsWith('wb_');
  const add = plan.items.filter((i) => i.enabled && !inst.keyMap[i.key] && i.kind !== 'reminder' && i.kind !== 'rule' && i.kind !== 'recurring' && !studioSheet(i));
  // As in Rust: a database the app needs that is in the Trash comes back with the tune-up.
  for (const k of trashedCoreDbs(ctx, inst, plan)) {
    const item = plan.items.find((i) => i.key === k);
    if (item && !add.some((a) => a.key === k)) add.push(item);
  }
  const update: PlanDiff['update'] = [];
  const keep: string[] = [];
  const gone = outdated(ctx, inst, next, plan);
  const leaving = new Set(gone.filter((g) => g.how === 'trash').map((g) => g.item.key));
  // The pages whose content the answers change, as desktop renders them (a ritual's time changes no page; Habits'
  // identity line is on the dashboard). The rows answers make (habits, areas, tax documents, Money's accounts, bills
  // and goals) are listed row by row below, never as an update of their database, as Rust lists them.
  const pages = new Map(answerPageChanges(ctx, inst, next, leaving).map((p) => [p.key, p]));
  for (const key of Object.keys(inst.keyMap)) {
    if (leaving.has(key)) continue;
    const page = pages.get(key);
    if (page) update.push({ key, fields: ['content'], conflict: page.conflict });
    else keep.push(key);
  }
  // Money's categories the new budget method regroups, one update per row as Rust lists them ("16 rows in Categories"
  // in the review); a row whose group you changed is a conflict (r3-apps#2).
  if (inst.appId === 'money-hq') {
    for (const g of moneyGroupChanges(ctx, inst.keyMap.categories, moneyMethodOf(inst.answers), moneyMethodOf(next))) update.push({ key: g.key, fields: ['values'], conflict: g.conflict });
  }
  // The rows the answers make whose values they change (a bill's amount, an account's balance, the emergency fund's
  // target, a habit's target), one update each as Rust lists them (r4-apps#2: "A row in Recurring" in the review).
  for (const v of valueChanges(ctx, inst, next, leaving).changes) update.push({ key: v.key, fields: ['values'], conflict: v.conflict });
  // The reminders the answers fill whose time or text they change (a bill's reminder days, a habit's reminder time),
  // one update each, as Rust lists them (r4 review).
  for (const r of reminderChanges(ctx, inst, next).changes) update.push({ key: r.key, fields: r.fields, conflict: r.conflict });
  // What an earlier tune-up took away comes back when the answers make it again (Rust restores it from the Trash).
  const back = comingBack(ctx, inst, next, plan);
  const nextRows = answerRows(ctx, inst.appId, next);
  for (const k of back) {
    if (add.some((a) => a.key === k)) continue;
    const row = nextRows.find((r) => rowKey(r) === k);
    const it = plan.items.find((i) => i.key === k);
    // A row's item (kind `row`, as Rust's added rows), titled as the answers make it; reminders follow, one item each.
    if (row) add.push({ key: k, kind: 'row', title: row.title, parentKey: row.db, optional: false, enabled: true } as unknown as PlanDiff['add'][number]);
    // A recurring item comes back as its reminder (below), never as a page-like line (r3-apps#2).
    else if (it && it.kind !== 'reminder' && it.kind !== 'recurring') add.push(it);
  }
  // Rows the new answers make that the app never made (a habit, an area, a tax form or payment period), one item each
  // under their database, as Rust lists them (r3-apps#2). One the app made before and you deleted is not made again.
  for (const r of newAnswerRows(ctx, inst, next)) if (!add.some((a) => a.key === r.key)) add.push(r as unknown as PlanDiff['add'][number]);
  // Choices the new answers turn on (r3-x-taxdeduct); their database's properties change, so it is brought up to date
  // (Rust's `schema` field), as on desktop.
  const opts = optionChanges(ctx, inst, next);
  for (const o of opts.filter((x) => x.how === 'add')) add.push(o.item as unknown as PlanDiff['add'][number]);
  for (const dbKey of new Set(opts.map((o) => o.item.parentKey ?? ''))) {
    if (!dbKey || update.some((u) => u.key === dbKey)) continue;
    update.push({ key: dbKey, fields: ['schema'], conflict: false });
    const k = keep.indexOf(dbKey);
    if (k >= 0) keep.splice(k, 1);
  }
  // A new currency moves the money columns of the databases that hold amounts (r5-apps-currency), one `schema`
  // update each, as desktop lists them; a column whose currency you chose yourself makes it a conflict.
  for (const c of currencyChanges(ctx, inst, next).changes) {
    const u = update.find((x) => x.key === c.key);
    if (u) {
      u.conflict = u.conflict || c.conflict;
      continue;
    }
    update.push({ key: c.key, fields: ['schema'], conflict: c.conflict });
    const k = keep.indexOf(c.key);
    if (k >= 0) keep.splice(k, 1);
  }
  // The reminders it sets, one item each under their template (as Rust lists them and as `remove` lists reminders).
  for (const r of reminderAdds(ctx, inst, next, plan, back)) {
    add.push({ key: `reminder:${r.key}:${r.planned.index}`, kind: 'reminder', title: reminderTitle(m, r.key), parentKey: r.key, optional: false, enabled: true } as unknown as PlanDiff['add'][number]);
  }
  // A ritual turned (back) on makes its repeating reminder, keyed as Rust keys it (r3-apps#2).
  for (const k of ritualAdds(inst, plan, back, ctx.clock.now())) {
    add.push({ key: `reminder:${k}`, kind: 'reminder', title: reminderTitle(m, k), parentKey: k, optional: false, enabled: true } as unknown as PlanDiff['add'][number]);
  }
  return {
    add,
    update,
    keep,
    remove: [...gone.filter((g) => g.how).map((g) => g.item), ...opts.filter((o) => o.how === 'remove').map((o) => o.item)],
    stay: [...gone.filter((g) => !g.how).map((g) => g.item), ...opts.filter((o) => o.how === 'stay').map((o) => o.item)],
  };
}

async function applyTuneup(ctx: MockCtx, inst: InstanceRecord, answers: Record<string, unknown>, acceptConflicts: string[], progress: (d: number, t: number, l?: string) => void): Promise<Id[]> {
  const m = requireManifest(inst.appId);
  const today = isoDay(ctx.clock.now());
  const next = resolveAnswers(m, { ...inst.answers, ...answers }, 'guided', today).answers;
  const diff = tuneupDiff(ctx, inst, answers);
  const db = dbApi(ctx);
  const changed: Id[] = [];
  const plan = buildPlan(m, next, 'guided', [], today, ctx.clock.now());
  const restore = trashedCoreDbs(ctx, inst, plan).map((k) => inst.keyMap[k]);
  if (restore.length) {
    ctx.pages.restore(restore);
    changed.push(...restore);
  }
  // Rows an update regroups (Money's categories) are one step, rows whose values it changes another, and reminders it
  // moves a third, as each is one line in the review.
  const pageUpdates = diff.update.filter((u) => !u.key.includes('.row:') && !u.key.startsWith('reminder:'));
  const leavingNow = new Set(outdated(ctx, inst, next, plan).filter((g) => g.how === 'trash').map((g) => g.item.key));
  // What the review listed for pages and row values, decided before anything changes; a row or page you changed is
  // overwritten only when you accepted it, as Rust overwrites a conflict.
  const accepted = (c: { key: string; conflict: boolean }) => !c.conflict || acceptConflicts.includes(c.key);
  const pagesListed = answerPageChanges(ctx, inst, next, leavingNow);
  const rowsListed = valueChanges(ctx, inst, next, leavingNow);
  const remindersListed = reminderChanges(ctx, inst, next);
  const currencyListed = currencyChanges(ctx, inst, next);
  const rewrite = pagesListed.filter(accepted);
  const values = rowsListed.changes.filter(accepted);
  const retimed = remindersListed.changes.filter(accepted);
  const currency = currencyListed.changes.filter(accepted);
  // What the app last wrote to each record it compared, kept for those it does not write now (Rust keeps their
  // fingerprints): a conflict left unticked is offered again by the next tune-up, and can be accepted then.
  const compared = [
    ...pagesListed.map((p) => ({ id: p.id, generated: p.generated, written: accepted(p) })),
    ...rowsListed.changes.map((v) => ({ id: v.rowId, generated: v.generated, written: accepted(v) })),
    ...remindersListed.changes.map((r) => ({ id: r.rec.id, generated: r.generated, written: accepted(r) })),
    ...currencyListed.changes.map((c) => ({ id: c.dbId, generated: { currency: c.was }, written: accepted(c) })),
    ...[...rowsListed.held, ...remindersListed.held, ...currencyListed.held].map((h) => ({ ...h, written: false })),
  ];
  const regroupRows = diff.update.some((u) => u.key.startsWith('categories.row:'));
  const total = Math.max(1, diff.add.length + pageUpdates.length + (regroupRows ? 1 : 0) + (values.length ? 1 : 0) + (retimed.length ? 1 : 0)) + 1;
  let done = 0;
  const tick = async (label: string) => {
    done += 1;
    progress(done, total, label);
    if (!ctx.seeding) await ctx.sleep(160);
  };
  // What the review listed for choices, currency, rituals and rows, decided before anything changes (as Rust does).
  const opts = optionChanges(ctx, inst, next);
  const rituals = ritualAdds(inst, plan, comingBack(ctx, inst, next, plan), ctx.clock.now());
  // A row whose group you changed is regrouped only when you accepted it, as Rust overwrites a conflict.
  const regroup = inst.appId === 'money-hq' ? moneyGroupChanges(ctx, inst.keyMap.categories, moneyMethodOf(inst.answers), moneyMethodOf(next)).filter((g) => !g.conflict || acceptConflicts.includes(g.key)) : [];
  for (const u of pageUpdates) if (!changed.includes(inst.keyMap[u.key])) await tick(`Updating ${u.key.replace(/_/g, ' ')}`);
  if (regroup.length && inst.keyMap.categories) {
    await tick('Updating categories');
    setMoneyGroups(ctx, inst.keyMap.categories, regroup);
    changed.push(inst.keyMap.categories);
  }
  // The answer rows whose values the new answers change (r4-apps#2): their new values written over what they hold, as
  // Rust inserts every generated value; what you added to a row stays.
  if (values.length) {
    await tick(values.length === 1 ? 'Updating a row' : 'Updating rows');
    const rowsNow = ctx.db.table<RowRecord>('db_rows');
    db.updateRows(ctx, values.map((v) => ({ id: v.rowId, values: keepDays(rowsNow.get(v.rowId)?.values ?? {}, v.values, v.dayProps) })));
    for (const d of new Set(values.map((v) => v.dbId))) db.emitChanged(ctx, d);
    if (inst.appId === 'habits') refreshHabitStats(ctx, db, inst);
    changed.push(...values.map((v) => v.rowId));
  }
  // The reminders whose time or text the new answers change: their new time, text and rule, as Rust rewrites them
  // (a reminder that already fired fires again at its new time).
  if (retimed.length) {
    await tick(retimed.length === 1 ? 'Updating a reminder' : 'Updating reminders');
    for (const r of retimed) {
      reminders(ctx).update(r.rec.id, (x) => {
        x.fireAt = r.planned.fireAt;
        x.text = r.planned.text;
        x.fired = false;
        if (r.planned.rrule) x.everyMs = repeatMs(r.planned.rrule);
        else delete x.everyMs;
      });
    }
  }
  // fix2c-apps r2 #3: take away what the new answers no longer make, and bring back what an earlier tune-up took away.
  const back = comingBack(ctx, inst, next, plan);
  const gone = outdated(ctx, inst, next, plan).filter((g) => g.how);
  const removedReminders = new Set(gone.filter((g) => g.how === 'reminder').map((g) => g.id));
  if (removedReminders.size) reminders(ctx).deleteWhere((r) => removedReminders.has(r.id));
  const removedRows = new Set(gone.filter((g) => g.how === 'row').map((g) => g.id));
  if (removedRows.size) {
    ctx.db.table<RowRecord>('db_rows').deleteWhere((r) => removedRows.has(r.id));
    for (const d of new Set(gone.filter((g) => g.how === 'row').map((g) => g.db!))) db.emitChanged(ctx, d);
  }
  const toTrash = gone.filter((g) => g.how === 'trash').map((g) => g.id);
  if (toTrash.length) ctx.pages.trash(toTrash);
  changed.push(...applyOptionChanges(ctx, opts));
  changed.push(...applyCurrencyChanges(ctx, currency));
  const backPages = back.map((k) => inst.keyMap[k]).filter((id): id is Id => !!id && !!ctx.pages.get(id)?.deletedAt);
  if (backPages.length) {
    ctx.pages.restore(backPages);
    changed.push(...backPages);
  }
  // Then the rows the review listed to add, into databases already back from the Trash (a habit, an area, a tax form
  // or payment period, an account, bill or goal; one an earlier tune-up took away included): exactly those, made as
  // setup makes them and keyed as the answers key them (r3-apps#2: the review and what happens agree, and a row you
  // have is never made twice).
  const rowsToAdd = (diff.add as PlanItem[]).filter((a) => a.kind === 'row' && a.key.includes('.row:'));
  const madeRows: [string, Id][] = [];
  if (rowsToAdd.length) {
    const wanted = new Set(rowsToAdd.map((a) => a.key));
    const specs = answerRows(ctx, inst.appId, next).filter((r) => wanted.has(rowKey(r)) && !!inst.keyMap[r.db]);
    if (specs.length) await tick(`Adding ${specs.length === 1 ? 'a row' : 'rows'}`);
    madeRows.push(...makeAnswerRows(ctx, inst, next, specs, today));
    changed.push(...madeRows.map(([, id]) => id));
  }
  // Pages it adds that the app never made (a Trash restore above covers the ones it made before), as Rust adds them.
  const madePages: [string, Id][] = [];
  for (const a of diff.add.filter((x) => x.kind === 'page' && !inst.keyMap[x.key])) {
    const id = templatePage(ctx, inst, a.key, next);
    if (id) madePages.push([a.key, id]);
  }
  changed.push(...madePages.map(([, id]) => id));
  // The pages the review listed get the content the new answers give them, as desktop renders it (r4-apps#2, r4
  // review: the dashboard's identity line, a guide's streak rule, Money's emergency-fund pages), the old content kept
  // as a version; their links and views point at what the app has now, pages it just made or restored included.
  const linkKeys = { ...inst.keyMap, ...Object.fromEntries(madePages) };
  for (const p of rewrite) {
    const cur = ctx.docs.get(p.id);
    if (cur) ctx.versions.create({ targetId: p.id, targetKind: 'page_doc', reason: 'pre_lifeapp', label: 'Before the setup changed', snapshot: cur.doc });
    const rev = writeRenderedPage(ctx, inst, p.id, p.page, linkKeys);
    ctx.pages.touch(p.id);
    ctx.emit('page:changed', { id: p.id, docRev: rev });
    changed.push(p.id);
  }
  // The reminders the review listed: a template these answers turn on or bring back, and new items of one kept.
  const hadReminders = new Set(reminders(ctx).filter((r) => r.instanceId === inst.id).map((r) => r.id));
  for (const { key, planned: r } of reminderAdds(ctx, inst, next, plan, back)) {
    const target = inst.keyMap[REMINDER_TARGET[key] ?? ''] ?? inst.rootPageId;
    createReminder(ctx, { fireAt: r.fireAt, targetKind: 'page', targetId: target, text: r.text, instanceId: inst.id, templateKey: key, itemIndex: r.index, ...(r.rrule ? { everyMs: repeatMs(r.rrule) } : {}) });
  }
  // The rituals the review listed, on their pages as setup makes them (a page restored or made above included).
  if (rituals.length) {
    const keyMap = { ...inst.keyMap, ...Object.fromEntries(madePages) };
    createRituals(ctx, inst.id, next, ritualsFor(inst.appId, keyMap, inst.rootPageId, ctx.clock.now()).filter((r) => rituals.includes(r.key)), ctx.clock.now());
  }
  // Money's budget method drives the preview's budget figures (its finance set), as the answers do on desktop; its
  // figures are in the currency the answers choose, as desktop's ledger is (r5-apps-currency).
  if (inst.appId === 'money-hq') {
    const fs = finSets(ctx).find((f) => f.instanceId === inst.id);
    if (fs && typeof next.method === 'string' && fs.method !== next.method) finSets(ctx).update(fs.id, (f) => void (f.method = next.method as typeof f.method));
    const cur = chosenCurrency(next) ?? baseCurrency(ctx);
    if (fs && fs.baseCurrency !== cur) finSets(ctx).update(fs.id, (f) => void (f.baseCurrency = cur));
  }
  // A reminder taken away from a template the answers keep (a bill gone) does not take the template away.
  const takenAway = gone.filter((g) => !g.partial).map((g) => (g.how === 'reminder' ? g.item.parentKey! : g.item.key));
  instancesTable(ctx).update(inst.id, (x) => {
    x.answers = next;
    for (const [key, id] of madePages) {
      x.keyMap[key] = id;
      x.created.push(id);
    }
    x.removed = [...new Set([...(x.removed ?? []).filter((k) => !back.includes(k)), ...takenAway])];
    // The rows it made are the answers' rows from now; the ones it deleted are not (a later tune-up makes them afresh).
    const keys = { ...rowKeysOf(ctx, inst) };
    for (const g of gone) if (g.how === 'row') delete keys[g.id];
    for (const [k, id] of madeRows) keys[id] = k;
    x.rowKeys = keys;
    // What was taken away is no longer as made; what came back (or is new) counts as made from now.
    const made = { ...(x.made ?? stamps(ctx, x)) };
    for (const g of gone) delete made[g.id];
    const fresh = stamps(ctx, x);
    for (const [id, st] of Object.entries(fresh)) if (!(id in made)) made[id] = st;
    // Rows the tune-up itself regrouped or brought up to date are as the app made them.
    for (const id of [...regroup.map((g) => g.rowId), ...values.map((v) => v.rowId)]) if (fresh[id]) made[id] = fresh[id];
    // A rewritten page's content is the app's again; a title you gave it stays yours (Rust writes only the content).
    for (const { id } of rewrite) {
      if (!fresh[id]) continue;
      const title = made[id]?.startsWith('page:') ? stampPart(made[id], 'title') : undefined;
      made[id] = title === undefined ? fresh[id] : `page:${title}:${stampPart(fresh[id], 'content')}`;
    }
    x.made = made;
    // What it made today reads today from now on (r5-apps-today); what it took away is forgotten.
    const madeOn = { ...(x.madeOn ?? {}) };
    for (const g of gone) delete madeOn[g.id];
    const newReminders = reminders(ctx).filter((r) => r.instanceId === inst.id && !hadReminders.has(r.id));
    for (const id of [...madeRows.map(([, id]) => id), ...newReminders.map((r) => r.id)]) madeOn[id] = today;
    if (Object.keys(madeOn).length) x.madeOn = madeOn;
    else delete x.madeOn;
    const basis = nextBasis(x.basis, compared, gone.map((g) => g.id));
    if (basis) x.basis = basis;
    else delete x.basis;
  });
  // Every database the app has hears that it changed, as Rust's `after_write` tells each database of the build
  // (r5-apps-mockparity #7): open tables, totals and insights read the tune-up's work.
  const after = instancesTable(ctx).get(inst.id) ?? inst;
  for (const id of new Set(Object.values(after.keyMap))) {
    const page = ctx.pages.get(id);
    if (page && !page.deletedAt && ctx.db.table<{ id: Id }>('db_databases').has(id)) db.emitChanged(ctx, id);
  }
  progress(total, total, 'Done');
  return changed;
}

// ───────────────────────────────────────────────────────────────────────────── reactive upkeep

/** `v` on `day`, at its own time of day and as long as before. */
function laterDay(v: DateValue, day: string): DateValue {
  if (!v.time) return { start: day, time: false };
  const from = new Date(v.start);
  const to = new Date(`${day}T00:00:00`);
  to.setHours(from.getHours(), from.getMinutes(), 0, 0);
  const end = v.end ? new Date(to.getTime() + (Date.parse(v.end) - from.getTime())).toISOString() : undefined;
  return { ...v, start: to.toISOString(), ...(end ? { end } : {}) };
}

/** Completing a recurring Life OS task spawns the next occurrence (§15.8); habit log changes refresh streak columns. */
function onDbChanged(ctx: MockCtx, databaseId: Id, rowIds: Id[] | undefined): void {
  const inst = instancesTable(ctx).find((i) => !i.detached && Object.values(i.keyMap).includes(databaseId));
  if (!inst) return;
  const db = dbApi(ctx);
  if (inst.appId === 'habits' && inst.keyMap.log === databaseId) {
    refreshHabitStats(ctx, db, inst);
    return;
  }
  if (inst.appId === 'life-os' && inst.keyMap.tasks === databaseId && rowIds?.length) {
    const schema = db.schema(ctx, databaseId);
    const role = (r: string) => schema.properties.find((p) => p.role === r);
    const status = role('task.status');
    const repeat = role('task.recurrence');
    const due = role('task.due');
    const completed = role('task.completed');
    if (!status) return;
    const doneOpt = ((status.config.options as { id: Id; name: string }[]) ?? []).find((o) => o.name === 'Done')?.id;
    const nextOpt = ((status.config.options as { id: Id; name: string }[]) ?? []).find((o) => o.name === 'Next')?.id;
    const spawned = ctx.db.table<{ id: Id }>('lifeapp_spawned');
    for (const row of db.rows(ctx, databaseId).filter((r) => rowIds.includes(r.id))) {
      const st = row.values[status.id];
      if (!st || st.t !== 'status' || st.v !== doneOpt) continue;
      const updates: Record<Id, ReturnType<typeof c.date>> = {};
      if (completed && !row.values[completed.id]) updates[completed.id] = c.date(isoDay(ctx.clock.now()));
      if (Object.keys(updates).length) db.updateRows(ctx, [{ id: row.id, values: updates as Record<Id, NonNullable<ReturnType<typeof c.date>>> }]);
      const rr = repeat ? row.values[repeat.id] : undefined;
      if (!rr || rr.t !== 'recurrence' || !rr.v || spawned.has(row.id)) continue;
      const base = (due && cellDate(row, due)?.start?.slice(0, 10)) || isoDay(ctx.clock.now());
      const from = rr.v.mode === 'completion' ? isoDay(ctx.clock.now()) : base;
      const nextDay = nextOccurrence(rr.v.rrule, from);
      if (!nextDay) continue;
      spawned.put({ id: row.id });
      const values: Record<Id, (typeof row.values)[string]> = {};
      for (const p of schema.properties) {
        if (p.id === completed?.id || p.type === 'created_time' || p.type === 'updated_time' || p.type === 'formula' || p.type === 'rollup') continue;
        if (row.values[p.id]) values[p.id] = row.values[p.id];
      }
      values[status.id] = { t: 'status', v: nextOpt ?? null };
      const was = due ? row.values[due.id] : undefined;
      // At the same time of day, as in Rust (`moved`).
      if (due) values[due.id] = was?.t === 'date' && was.v ? { t: 'date', v: laterDay(was.v, nextDay) } : c.date(nextDay)!;
      carryOver(ctx, row.id, db.createRow(ctx, databaseId, { values, afterId: row.id }).id);
      // As in Rust: the completed occurrence keeps its history and hands the repeat rule to the new one.
      if (repeat) db.updateRows(ctx, [{ id: row.id, values: { [repeat.id]: null } }]);
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────── finance metrics (default hooks)

const money = (m: { amount: string; currency: string } | undefined) => (m ? Number(m.amount) : 0);
// Rust's `fmt_money` / `fmt_pct` (metric displays), so figures read the same as on desktop.
const fmtM = fmtMoney;
const pct = (f: number) => fmtPct(f);

function asMetrics(ctx: MockCtx, raw: Raw) {
  const asOf = ctx.clock.now();
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, { value: v.value, display: v.display, math: v.math ?? [], asOf }]));
}

/**
 * Money HQ's headline metrics exactly as `finance_overview` computes them — the same metric set, values, "no
 * value" nulls and "Show math" lines as the desktop app's `FinanceMetrics` provider (Rust
 * `money_metric_overrides`), so KPI tiles, insights and editor KPI blocks never show a second formula. The mock's
 * extra `month_spend` / `month_budget` metrics use the shared {@link spendingBudget} (Home ring, Overview).
 */
const moneyHook: LifeAppHooks = {
  async metrics(ctx, instanceId) {
    const fn = financeHandlers.finance_overview;
    if (!fn) return null;
    const today = isoDay(ctx.clock.now());
    const o = await fn({ instanceId, month: today.slice(0, 7) }, ctx as MockCallCtx);
    const l = readLedger(ctx, resolveSet(ctx, instanceId));
    // Figures in the currency the person chose for the app, else the workspace's (Rust `MetricData.currency`).
    const inst = instancesTable(ctx).get(instanceId);
    const cur = inst ? appCurrency(ctx, inst) : o.netWorth.currency;
    const f = fmtM;
    const nw = money(o.netWorth);
    const assets = money(o.assets);
    const liab = money(o.liabilities);
    const d30 = money(o.netWorthDelta30d);
    const none = (math: Raw[string]['math'] = []) => ({ value: null, display: '—', math });
    const nwMath = [
      { label: 'Assets', value: f(assets, cur), source: 'Accounts' },
      { label: 'Liabilities', value: f(-liab, cur), source: 'Accounts' },
      ...(o.investments ? [{ label: 'of which Investments', value: f(money(o.investments), cur), source: 'Investments' }] : []),
    ];
    const [from, to] = savingsWindow(today);
    const fl = flows(l, from, to);
    const rateMath = [
      { label: 'Income (3 months)', value: f(fl.income / 100, cur), source: 'Transactions' },
      { label: 'Spending (3 months)', value: f(fl.spending / 100, cur), source: 'Transactions' },
      { label: 'Savings rate', value: '(income − spending) ÷ income' },
    ];
    const ess = money(o.essentialMonthly);
    const ef = money(o.efBalance);
    const sb = spendingBudget(o.budget);
    // Rust `BudgetMonth::is_over`: under a plan by income a category nobody gave an amount has no limit to be over.
    const over = o.budget.filter((b) => money(b.available) < 0 && (!!o.toBeAssigned || money(b.assigned) > 0 || money(b.available) - money(b.assigned) - money(b.activity) >= 0.005)).length;
    const until = isoDay(ctx.clock.now() + 7 * 86_400_000);
    const bills = o.upcoming.filter((u) => u.due <= until);
    const billSum = bills.reduce((s2, u) => s2 + Math.abs(money(u.amount)), 0);
    const debtMath = [
      { label: 'Debts', value: String(debtsOf(l, today).length), source: 'Accounts' },
      { label: 'Paying', value: 'minimums only' },
    ];
    const budgetLine = (label: string, m: { amount: string; currency: string } | undefined) => (m ? { value: money(m), display: f(money(m), cur), math: [{ label, value: f(money(m), cur), source: 'Budget' }] } : none());
    const raw: Raw = {
      net_worth: { value: nw, display: f(nw, cur), math: nwMath },
      net_worth_delta_30d: { value: d30, display: f(d30, cur), math: [{ label: 'Net worth today', value: f(nw, cur), source: 'Accounts' }, { label: '30 days ago', value: f(nw - d30, cur), source: 'Accounts' }] },
      to_be_assigned: budgetLine('To be assigned', o.toBeAssigned),
      left_to_spend: budgetLine('Left to spend', o.leftToSpend),
      savings_rate_3m: fl.income > 0 ? { value: o.savingsRate3m, display: pct(o.savingsRate3m), math: rateMath } : none(rateMath),
      essential_monthly_spend: { value: ess, display: f(ess, cur), math: [{ label: 'Essentials / month (median of the last three 30-day periods)', value: f(ess, cur), source: 'Transactions' }] },
      ef_balance: { value: ef, display: f(ef, cur), math: [{ label: 'Emergency fund', value: f(ef, cur), source: 'Goals' }] },
      ef_months: { value: o.efMonths, display: `${o.efMonths.toFixed(1)} mo`, math: [{ label: 'Emergency fund', value: f(ef, cur), source: 'Goals' }, { label: 'Essentials / month', value: f(ess, cur), source: 'Transactions' }] },
      debt_free_date: o.debtFreeDate
        ? { value: o.debtFreeDate, display: new Date(`${o.debtFreeDate.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }), math: debtMath }
        : none(debtMath),
      uncategorized_count: { value: o.uncategorized, display: String(o.uncategorized) },
      upcoming_bills_7d: { value: billSum, display: f(billSum, cur), math: bills.map((b) => ({ label: b.name, value: f(Math.abs(money(b.amount)), cur), source: b.due })) },
      upcoming_bills_7d_count: { value: bills.length, display: String(bills.length) },
      month_budget: { value: sb.assigned, display: f(sb.assigned, cur) },
      month_spend: { value: sb.spent, display: f(sb.spent, cur) },
      cat_over_count: { value: over, display: String(over) },
    };
    // Rust's manifest expression: To be assigned for zero-based / envelopes, else Left to spend — the overview
    // reports exactly one of the two.
    raw.budget_headline = o.toBeAssigned ? raw.to_be_assigned : raw.left_to_spend;
    return asMetrics(ctx, raw);
  },
};

const portfolioHook: LifeAppHooks = {
  async metrics(ctx, instanceId) {
    const fn = portfolioHandlers.portfolio_summary;
    if (!fn) return null;
    const s2 = await fn({ instanceId }, ctx as MockCallCtx);
    const inst = instancesTable(ctx).get(instanceId);
    const cur = inst ? appCurrency(ctx, inst) : s2.totalValue.currency;
    const raw: Raw = {
      total_value: { value: money(s2.totalValue), display: fmtM(money(s2.totalValue), cur) },
      day_change: { value: money(s2.dayChange), display: fmtM(money(s2.dayChange), cur) },
      day_change_pct: { value: s2.dayChangePct, display: pct(s2.dayChangePct) },
      unrealized: { value: money(s2.unrealized), display: fmtM(money(s2.unrealized), cur) },
      div_ttm: { value: money(s2.divTtm), display: fmtM(money(s2.divTtm), cur) },
      div_fwd_12m: { value: money(s2.divFwd12m), display: fmtM(money(s2.divFwd12m), cur) },
      // portfolio drift is in percentage points (§15.7); metrics carry fractions
      max_drift: { value: s2.maxDrift / 100, display: `${s2.maxDrift.toFixed(1)} pp`, math: s2.allocation.map((a) => ({ label: a.assetClass, value: `${a.drift >= 0 ? '+' : '−'}${Math.abs(a.drift).toFixed(1)} pp`, source: 'Target allocation' })) },
      fees_per_year: { value: money(s2.feesPerYear), display: fmtM(money(s2.feesPerYear), cur) },
    };
    if (s2.xirrYtd !== undefined) raw.xirr_ytd = { value: s2.xirrYtd, display: pct(s2.xirrYtd) };
    if (s2.xirrAll !== undefined) raw.xirr_all = { value: s2.xirrAll, display: pct(s2.xirrAll) };
    return asMetrics(ctx, raw);
  },
};

let listening = new WeakSet<object>();

export function setup(ctx: MockCtx): void {
  ctx.services.provide('lifeapp.instances', (workspaceId: Id) => listInstances(ctx, workspaceId));
  // Finance mocks call this when their events happen (§16.1 checklist auto-tick).
  ctx.services.provide('lifeapp.checklist.tick', (instanceId: Id | null, itemId: string) => {
    if (!instanceId) return;
    const inst = instancesTable(ctx).get(instanceId);
    if (inst) instancesTable(ctx).update(inst.id, (x) => void (x.checklist = { ...x.checklist, [itemId]: true }));
  });
  if (!ctx.services.get('lifeapp.hooks.money-hq')) ctx.services.provide('lifeapp.hooks.money-hq', moneyHook);
  if (!ctx.services.get('lifeapp.hooks.portfolio')) ctx.services.provide('lifeapp.hooks.portfolio', portfolioHook);
  ctx.services.provide('lifeapp.api', {
    list: () => instancesTable(ctx).all(),
    get: (id: Id) => instancesTable(ctx).get(id),
    byApp: (appId: string) => instancesTable(ctx).find((i) => i.appId === appId && !i.detached),
    install: (input: InstallInput) => installApp(ctx, input),
  });
  if (!listening.has(ctx.events)) {
    listening.add(ctx.events);
    ctx.events.listen('db:changed', (e) => {
      try {
        onDbChanged(ctx, e.databaseId, e.rowIds);
      } catch (err) {
        console.error('[emp mock] life-app upkeep failed', err);
      }
    });
  }
}

/** Test hook: forget listeners between independent mock instances. */
export function __resetListeners(): void {
  listening = new WeakSet<object>();
}

// ───────────────────────────────────────────────────────────────────────────── handlers

export const handlers: MockHandlers = {
  lifeapp_list: (_req, ctx) => {
    const counts = new Map<string, number>();
    for (const i of instancesTable(ctx).all()) if (!i.detached) counts.set(i.appId, (counts.get(i.appId) ?? 0) + 1);
    return MANIFESTS.map(
      (m): LifeAppSummary => ({ id: m.id, version: m.version, title: m.title, tagline: m.tagline, icon: m.icon, color: m.color, category: m.category, estMinutes: m.estMinutes, installed: counts.get(m.id) ?? 0, v1: true }),
    );
  },
  lifeapp_manifest: (req) => requireManifest(req.id),
  lifeapp_recommend: (req, ctx) => {
    const m = requireManifest(req.appId);
    const step = m.steps.find((s) => s.id === req.stepId);
    if (!step) throw new BackendError('NOT_FOUND', 'Unknown step');
    const rec = recommend(m, req.stepId, checkAnswers(req.answers ?? {}), isoDay(ctx.clock.now()));
    return rec ?? { value: step.default ?? null, why: step.why ?? 'Default starting point you can change later.', source: 'Default' };
  },
  lifeapp_preview: (req, ctx) => {
    const m = requireManifest(req.appId);
    return buildPlan(m, checkAnswers(req.answers ?? {}), req.mode === 'guided' ? 'guided' : 'quick', req.disabledKeys ?? [], isoDay(ctx.clock.now()), ctx.clock.now());
  },
  lifeapp_install: async (req, ctx) =>
    installApp(ctx, { appId: req.appId, answers: req.answers ?? {}, mode: req.mode === 'guided' ? 'guided' : 'quick', disabledKeys: req.disabledKeys ?? [], workspaceId: req.workspaceId, sampleData: !!req.sampleData, parentId: req.parentId ?? null }, ctx.progress, ctx.checkCancelled),
  lifeapp_instances: (req, ctx) => listInstances(ctx, req.workspaceId),
  lifeapp_tuneup_preview: (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    const answers = checkAnswers(req.answers ?? {});
    const diff = tuneupDiff(ctx, inst, answers);
    // Portfolio's Lots follow a new cost-basis method, so the review names them, as desktop's (r3-fin-basis review#2).
    ctx.services.get<(c: MockCtx, id: Id, a: Record<string, unknown>, d: PlanDiff) => void>('portfolio.tuneupLots')?.(ctx, inst.id, { ...inst.answers, ...answers }, diff);
    return diff;
  },
  lifeapp_tuneup_apply: async (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    if (inst.detached) throw new BackendError('CONFLICT', 'This app was detached; tune-ups no longer change its content');
    return { changed: await applyTuneup(ctx, inst, checkAnswers(req.answers ?? {}), req.acceptConflicts ?? [], ctx.progress) };
  },
  lifeapp_detach: (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    // As Rust: the finance hubs are the app itself (they find their databases through the app link), so they can't
    // be detached; uninstalling with "keep" keeps their pages and databases.
    if (FINANCE_HUBS.has(inst.appId)) {
      throw new BackendError('INVALID', `${manifestById(inst.appId)?.title ?? 'This app'} can’t be detached. To keep its pages and databases without the app, uninstall it and keep them.`);
    }
    instancesTable(ctx).update(inst.id, (x) => void (x.detached = true));
    reminders(ctx).deleteWhere((r) => r.instanceId === inst.id && !!r.everyMs);
    // As Rust (`strip_app`): what the app made becomes ordinary pages, the hub included (AppPage then lists them).
    const stripped: Id[] = [];
    for (const id of [inst.rootPageId, ...inst.created]) {
      const p = ctx.pages.get(id);
      if (p && p.appInstanceId === inst.id) {
        ctx.pages.update(id, { appInstanceId: undefined });
        stripped.push(id);
      }
    }
    if (stripped.length) ctx.pages.emitTree(inst.workspaceId, stripped);
  },
  lifeapp_uninstall: (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    reminders(ctx).deleteWhere((r) => r.instanceId === inst.id);
    if (!req.keepContent) removeInstanceContent(ctx, inst);
    else {
      // As Rust (`strip_app`): every page the app made, the hub included, stays where it is as an ordinary page (the
      // hub keeps its pages and databases under it); nothing moves and nothing goes to Trash.
      for (const id of [inst.rootPageId, ...inst.created]) {
        const p = ctx.pages.get(id);
        if (p && p.appInstanceId === inst.id) ctx.pages.update(id, { appInstanceId: undefined });
      }
    }
    instancesTable(ctx).delete(inst.id);
  },
  lifeapp_metrics: async (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    if ((req.names ?? []).length > 64) throw new BackendError('INVALID', 'Ask for at most 64 metrics');
    return metricsFor(ctx, dbApi(ctx), inst, req.names ?? []);
  },
  lifeapp_insights: async (req, ctx) => {
    const list = req.instanceId ? [requireInstance(ctx, req.instanceId)] : instancesTable(ctx).all();
    const out: Insight[] = [];
    for (const inst of list) {
      try {
        out.push(...(await insightsFor(ctx, dbApi(ctx), inst)));
      } catch (err) {
        console.error('[emp mock] insights failed for', inst.appId, err);
      }
    }
    const rank = { critical: 0, warn: 1, tip: 2, info: 3 } as const;
    return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  },
  lifeapp_insight_mute: (req, ctx) => {
    requireInstance(ctx, req.instanceId);
    if (req.until !== null && !Number.isFinite(req.until)) throw new BackendError('INVALID', 'Pick when to show it again');
    instancesTable(ctx).update(req.instanceId, (x) => void (x.muted = { ...x.muted, [req.ruleId]: req.until }));
  },
  lifeapp_sample_data: async (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    const db = dbApi(ctx);
    const dbIds = Object.values(inst.keyMap).filter((id) => ctx.db.table<{ id: Id }>('db_databases').has(id));
    if (!req.on) {
      const rows = ctx.db.table<RowRecord>('db_rows');
      let n = 0;
      // Rows already in Trash go too, but only the ones still there count.
      for (const id of dbIds) n += rows.filter((r) => r.databaseId === id && !!r.sample && !r.deletedAt).length;
      for (const id of dbIds) rows.deleteWhere((r) => r.databaseId === id && !!r.sample);
      for (const id of dbIds) db.emitChanged(ctx, id);
      instancesTable(ctx).update(inst.id, (x) => void (x.sampleData = false));
      return { rows: n };
    }
    if (inst.sampleData && liveSampleRows(ctx, inst)) return { rows: 0 };
    const before = dbIds.reduce((s2, id) => s2 + db.rows(ctx, id).length, 0);
    const m = requireManifest(inst.appId);
    const plan = buildPlan(m, inst.answers, 'guided', [], isoDay(ctx.clock.now()), ctx.clock.now());
    const env = createEnv({ ctx, db, manifest: m, inst, answers: inst.answers, plan, sample: true, progress: () => undefined, checkCancelled: () => undefined });
    if (inst.appId === 'life-os') {
      const tasks = env.handle('tasks');
      const projects = env.handle('projects');
      const areasDb = env.handle('areas');
      const daily = env.handle('daily');
      if (tasks && projects && areasDb && daily) {
        const titleOf = (h: NonNullable<typeof areasDb>) => Object.values(h.props).find((p) => p.type === 'title');
        const areaIds: Record<string, Id> = {};
        for (const r of db.rows(ctx, areasDb.id)) areaIds[cellText(r, titleOf(areasDb))] = r.id;
        sampleLifeOs(env, { tasks, projects, areasDb, daily, resources: env.handle('resources'), areaIds });
      }
    } else if (inst.appId === 'habits') {
      const log = env.handle('log');
      const habits = env.handle('habits');
      if (log && habits) {
        // As Rust's generator adds them later: the sample habits next to yours, their check-ins on a picked habit going
        // to yours of that name.
        const title = Object.values(habits.props).find((p) => p.type === 'title');
        const mine = ctx.db.table<RowRecord>('db_rows').filter((r) => r.databaseId === habits.id && !r.deletedAt && !r.sample).map((r) => ({ id: r.id, item: { name: cellText(r as unknown as Parameters<typeof cellText>[0], title).trim(), icon: '' } }));
        sampleHabits(env, habits, log, mine);
        refreshHabitStats(ctx, db, inst);
      }
    }
    for (const id of dbIds) db.emitChanged(ctx, id);
    instancesTable(ctx).update(inst.id, (x) => void (x.sampleData = true));
    const after = dbIds.reduce((s2, id) => s2 + db.rows(ctx, id).length, 0);
    return { rows: Math.max(0, after - before) };
  },
  lifeapp_checklist_tick: (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    const m = requireManifest(inst.appId);
    if (!m.checklist.some((x) => x.id === req.itemId)) throw new BackendError('NOT_FOUND', 'Unknown checklist item');
    instancesTable(ctx).update(inst.id, (x) => {
      x.checklist = { ...x.checklist, [req.itemId]: true };
      if (inst.appId === 'life-os' && req.itemId === 'review') x.lastReviewAt = ctx.clock.now();
    });
  },
  lifeapp_event: (req, ctx) => {
    if (!/^[a-z0-9_.-]{1,64}$/.test(req.event ?? '')) throw new BackendError('INVALID', 'invalid id', { field: 'event' });
    const out: { instanceId: Id; itemId: string }[] = [];
    for (const inst of instancesTable(ctx).all()) {
      if (inst.detached) continue;
      const m = manifestById(inst.appId);
      for (const item of m?.checklist ?? []) {
        if (item.autoTick?.event !== req.event || inst.checklist[item.id]) continue;
        instancesTable(ctx).update(inst.id, (x) => void (x.checklist = { ...x.checklist, [item.id]: true }));
        out.push({ instanceId: inst.id, itemId: item.id });
      }
    }
    return out;
  },
  lifeapp_add_workbook: (req, ctx) => {
    const inst = requireInstance(ctx, req.instanceId);
    if (inst.appId !== 'spreadsheet-studio') throw new BackendError('INVALID', 'Not a Spreadsheet Studio app', { field: 'instanceId' });
    if (inst.detached) throw new BackendError('INVALID', 'this app was detached');
    const intents = (requireManifest(inst.appId).steps.find((st) => st.id === 'intent')?.options ?? []).map((o) => o.value);
    if (!intents.includes(req.intent) || req.intent === 'import') throw new BackendError('INVALID', 'unknown template', { field: 'intent' });
    const structure = Array.isArray(inst.answers.structure) ? (inst.answers.structure as string[]) : ['inputs', 'calculations', 'output', 'checks', 'changelog'];
    const id = addStudioSpreadsheet(ctx, inst, req.intent, structure);
    return ctx.pages.meta(id);
  },
  // 1.0 compact views (Rust: crates/emp-store/src/lifeapps/views.rs).
  // Checked in Rust's order (src-tauri/src/commands/lifeapp.rs `ViewReq`): unknown fields, instanceId, today, heatDays,
  // then the instance itself; every malformed request is INVALID with its field, with Rust's messages.
  lifeos_today: (req, ctx) => {
    viewFields(req, ['instanceId', 'today']);
    const id = checkId(req.instanceId);
    const today = checkDay(req.today);
    return lifeosToday(ctx, dbApi(ctx), viewInstance(ctx, id, 'life-os'), today);
  },
  lifeos_lists: (req, ctx) => {
    viewFields(req, ['instanceId']);
    return lifeosLists(ctx, dbApi(ctx), viewInstance(ctx, checkId(req.instanceId), 'life-os'));
  },
  habits_view: (req, ctx) => {
    viewFields(req, ['instanceId', 'today', 'heatDays']);
    const id = checkId(req.instanceId);
    const today = checkDay(req.today);
    const heatDays: unknown = req.heatDays;
    if (typeof heatDays !== 'number' || !Number.isInteger(heatDays) || heatDays < 0 || heatDays > 366) throw new BackendError('INVALID', 'must be a whole number of days from 0 to 366', { field: 'heatDays' });
    return habitsView(ctx, dbApi(ctx), viewInstance(ctx, id, 'habits'), today, heatDays);
  },
};

/** Rejects fields other than `allowed` (Rust: INVALID, field = the unknown key). */
function viewFields(req: object, allowed: string[]): void {
  const extra = Object.keys(req).find((k) => !allowed.includes(k));
  if (extra !== undefined) throw new BackendError('INVALID', 'unknown field', { field: extra.slice(0, 64) });
}

/** A record id, as Rust's `validate::id`. */
function checkId(v: unknown): Id {
  if (typeof v !== 'string' || !/^[0-9a-z:_-]{1,64}$/.test(v)) throw new BackendError('INVALID', 'invalid id', { field: 'instanceId' });
  return v;
}

/** The instance behind a Tasks / Habits view. A detached one has no app screens: empty results, as in Rust. */
function viewInstance(ctx: MockCtx, id: Id, appId: string): InstanceRecord {
  const inst = requireInstance(ctx, id);
  if (inst.appId !== appId) throw new BackendError('INVALID', `Not a ${appId} instance`, { field: 'instanceId' });
  return inst.detached ? { ...inst, keyMap: {} } : inst;
}

/** A real calendar day 'YYYY-MM-DD' (2026-02-30 is not one), as Rust's `validate::ymd`. */
function checkDay(v: unknown): string {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) throw new BackendError('INVALID', 'must be a date (YYYY-MM-DD)', { field: 'today' });
  return v as string;
}

export { listInstances };
