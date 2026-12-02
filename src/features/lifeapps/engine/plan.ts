/**
 * Pure life-app planning (§16.1 "Generation"): answer resolution for quick / guided mode, recommendations with their
 * rationale, visible steps, and the `GenerationPlan` the wizard previews. Mirrors emp-store `lifeapps::{answers,plan,
 * recommend}`; the browser mock uses it directly and the wizard uses `visibleSteps` to decide what to ask.
 */
import type { GenerationItemKind, GenerationPlan, GenerationPlanItem, LifeAppManifest, LifeAppMode, Step, Template } from '@/backend/types';
import { evalExpr, test, type Scope } from './expr';
import type { TemplateSpec } from './manifests';
import { plannedReminders } from './reminderPlan';

export interface Recommendation {
  value: unknown;
  why: string;
  source: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function list(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v.filter(isObj);
  if (isObj(v) && Array.isArray(v.items)) return (v.items as unknown[]).filter(isObj);
  return [];
}

/** Recommenders (`Step.recommend` ids). Each sees the user's answers merged over step defaults. */
const RECOMMENDERS: Record<string, (a: Record<string, unknown>) => Recommendation | null> = {
  recommend_budget_method(a) {
    const income = isObj(a.income) ? a.income : {};
    const stability = String(income.stability ?? 'stable');
    const accounts = list(a.accounts);
    const highApr = accounts.some((x) => ['credit_card', 'personal_loan'].includes(String(x.type)) && Number(x.apr ?? 0) >= 0.1 && Number(x.balance ?? 0) > 0);
    if (stability === 'irregular' || stability === 'variable')
      return { value: 'zero_based', why: 'Your income varies, so each dollar is assigned as it arrives, with last month\'s income as a buffer.', source: 'Irregular income' };
    if (highApr)
      return { value: 'zero_based', why: 'You carry high-interest debt. Assigning every dollar makes room for extra payments.', source: 'Debt above about 10% APR' };
    if (a.simple === true) return { value: 'fifty_thirty_twenty', why: 'You asked for something simple: three buckets, no line items.', source: 'Your answer' };
    return { value: 'fifty_thirty_twenty', why: 'Stable income and no high-interest debt: three buckets are easy to keep up with.', source: '50% needs, 30% wants, 20% savings' };
  },
  recommend_debt_strategy() {
    return { value: { strategy: 'avalanche' }, why: 'Paying the highest APR first minimises total interest. Snowball (smallest balance first) clears the first debt sooner.', source: 'Debt avalanche' };
  },
  recommend_ef_months(a) {
    const income = isObj(a.income) ? a.income : {};
    const household = isObj(a.household) ? a.household : {};
    const stability = String(income.stability ?? 'stable');
    const dependents = Number(household.dependents ?? 0);
    const dual = String(household.mode ?? 'single').startsWith('partner');
    if (stability !== 'stable') return { value: { months: 9 }, why: 'Irregular or self-employed income needs a deeper cushion.', source: '9–12 months of essential expenses' };
    if (dual && dependents === 0) return { value: { months: 3 }, why: 'Two stable incomes and no dependents: a shorter cushion is usually enough.', source: '3–6 months of essential expenses' };
    return { value: { months: 6 }, why: 'One income or dependents relying on you: six months gives more room.', source: '3–6 months of essential expenses' };
  },
  recommend_allocation(a) {
    const risk = isObj(a.risk) ? a.risk : {};
    const horizon = String(risk.horizon ?? 'long');
    if (horizon === 'short') return { value: 'sixty_forty', why: 'Money needed within 3 years usually holds more bonds to soften drops.', source: 'Education only: an example starting point' };
    if (risk.drop === 'sell') return { value: 'sixty_forty', why: 'You said you would sell after a 30% drop; a steadier mix may be easier to hold.', source: 'Education only: an example starting point' };
    return { value: 'three_fund', why: 'A long horizon can ride out drops; a broad three-fund mix is a common starting point.', source: 'Education only: an example starting point' };
  },
};

export function recommend(m: LifeAppManifest, stepId: string, answers: Record<string, unknown>): Recommendation | null {
  const step = m.steps.find((s) => s.id === stepId);
  if (!step?.recommend) return null;
  const fn = RECOMMENDERS[step.recommend];
  if (!fn) return null;
  const base: Record<string, unknown> = {};
  for (const s of m.steps) if (s.default !== undefined) base[s.id] = s.default;
  return fn({ ...base, ...answers });
}

function mergeRec(def: unknown, rec: unknown): unknown {
  if (isObj(def) && isObj(rec)) return { ...def, ...rec };
  return rec;
}

/** Steps shown for `mode` given the answers so far (`when` honoured, review always last). */
export function visibleSteps(m: LifeAppManifest, answers: Record<string, unknown>, mode: LifeAppMode, today?: string): Step[] {
  const resolved = resolveAnswers(m, answers, mode, today).answers;
  return m.steps.filter((s) => (mode === 'guided' || s.quick || s.kind === 'review') && test(s.when, { answers: resolved, today }));
}

/** User answers win; other steps take their recommendation, else their default. */
export function resolveAnswers(m: LifeAppManifest, user: Record<string, unknown>, _mode: LifeAppMode, today?: string): { answers: Record<string, unknown>; recommendations: GenerationPlan['recommendations'] } {
  const out: Record<string, unknown> = {};
  const recs: GenerationPlan['recommendations'] = [];
  for (const step of m.steps) {
    if (step.kind === 'review') continue;
    if (!test(step.when, { answers: out, today })) continue;
    const given = user[step.id];
    const rec = recommend(m, step.id, user);
    if (rec) recs.push({ stepId: step.id, value: rec.value, why: rec.why, source: rec.source });
    const value = given !== undefined && given !== null ? given : rec ? mergeRec(step.default, rec.value) : step.default;
    if (value !== undefined) out[step.id] = structuredCloneSafe(value);
  }
  for (const [k, v] of Object.entries(user)) if (!(k in out)) out[k] = v;
  return { answers: out, recommendations: recs };
}

function structuredCloneSafe<T>(v: T): T {
  try {
    return structuredClone(v);
  } catch {
    return v;
  }
}

const KIND_MAP: Record<Template['kind'], GenerationItemKind> = {
  page: 'page',
  database: 'database',
  view: 'view',
  dashboard: 'dashboard',
  workbook: 'sheet',
  reminder: 'reminder',
  recurring: 'recurring',
  rule: 'rule',
  row: 'goal',
};


export const SHEET_TITLES: Record<string, string> = {
  loan: 'Loan calculator',
  budget: 'Budget sheet',
  decision: 'Decision matrix',
  project: 'Project budget',
  timesheet: 'Timesheet',
  inventory: 'Inventory',
  split: 'Split expenses',
  compound: 'Savings & compound interest',
  blank: 'Spreadsheet',
};

export function templateTitle(m: LifeAppManifest, t: Template, answers: Record<string, unknown>): string {
  const spec = (t.spec ?? {}) as TemplateSpec;
  if (m.id === 'spreadsheet-studio' && t.key === 'workbook') return SHEET_TITLES[String(answers.intent ?? 'blank')] ?? 'Spreadsheet';
  // The Taxes hub is called "Taxes" (1.0 brief §1), as in the desktop manifest.
  if (m.id === 'tax-organizer' && t.key === 'hub') return 'Taxes';
  return spec.title ?? t.key;
}

function templateCount(m: LifeAppManifest, t: Template, scope: Scope, now: number): number | undefined {
  // Reminder templates count the reminders they make, as Rust's dry-run build counts them (reminderPlan.ts).
  const planned = plannedReminders(m.id, t.key, scope.answers ?? {}, now);
  if (planned) return planned.length;
  const c = ((t.spec ?? {}) as TemplateSpec).count;
  if (c === undefined) return undefined;
  if (typeof c === 'number') return c;
  const v = evalExpr(c, scope);
  const n = typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : Number(v ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : undefined;
}

/**
 * Plan items with `when` filtering, counts and opt-outs (`disabledKeys`), as Rust's `plan::{select, preview}`:
 * non-optional items can't be disabled, children of a disabled item are off, and reminders, recurring items, rules
 * and goals count what they make (none when they make nothing) while everything else counts once.
 */
export function buildPlan(m: LifeAppManifest, user: Record<string, unknown>, mode: LifeAppMode, disabledKeys: string[], today?: string, now: number = Date.now()): GenerationPlan {
  const { answers, recommendations } = resolveAnswers(m, user, mode, today);
  const scope: Scope = { answers, today };
  const items: GenerationPlanItem[] = [];
  const counts: Record<string, number> = {};
  const on = new Set<string>();
  for (const t of m.templates) {
    if (!test(t.when, scope)) continue;
    const kind = KIND_MAP[t.kind];
    const enabled = !(t.optional && disabledKeys.includes(t.key)) && (!t.parentKey || on.has(t.parentKey));
    if (enabled) on.add(t.key);
    const item: GenerationPlanItem = { key: t.key, kind, title: templateTitle(m, t, answers), optional: t.optional, enabled };
    if (t.parentKey) item.parentKey = t.parentKey;
    const n = templateCount(m, t, scope, now);
    if (n !== undefined && n > 0 && kind !== 'page' && kind !== 'dashboard' && kind !== 'view' && kind !== 'sheet') item.count = n;
    items.push(item);
    // Keyed by item kind, as Rust's `plan::preview` (`{ page: 5, database: 10, reminder: 14, … }`).
    const add = kind === 'reminder' || kind === 'rule' || kind === 'recurring' || kind === 'goal' ? (n ?? 0) : 1;
    if (enabled && add > 0) counts[kind] = (counts[kind] ?? 0) + add;
  }
  // Spreadsheet Studio's first spreadsheet (the template picked in the wizard, its default "blank" when none was
  // sent) is made next to the hub, so it is listed too (Rust `push_studio_sheet`). "Import a file" makes none.
  if (m.id === 'spreadsheet-studio') {
    const title = SHEET_TITLES[String(answers.intent ?? '')];
    if (title) {
      items.push({ key: `wb_${String(answers.intent)}`, kind: 'sheet', title, optional: false, enabled: true });
      counts.sheet = (counts.sheet ?? 0) + 1;
    }
  }
  // No encryption warning: the workspace's encryption was chosen at first run (1.0 brief §2.4); the wizard's review
  // mentions Settings, Security in plain words for sensitive apps.
  const warnings: string[] = [];
  if (m.id === 'portfolio' && answers.targets === 'custom') warnings.push('Custom targets start empty. Set them on the Target allocation page.');
  if (m.id === 'tax-organizer') {
    const j = isObj(answers.jurisdiction) ? answers.jurisdiction : {};
    if (j.country && j.country !== 'US') warnings.push('The estimator covers US federal tax in v1. Your organizer, documents and deadlines still work.');
  }
  return { items, counts, recommendations, warnings };
}

/** How each item kind reads in the counts line, in the order it is listed. */
const COUNT_WORDS: [GenerationItemKind, string, string][] = [
  ['page', 'page', 'pages'],
  ['database', 'database', 'databases'],
  ['dashboard', 'dashboard', 'dashboards'],
  ['sheet', 'spreadsheet', 'spreadsheets'],
  ['view', 'view', 'views'],
  ['reminder', 'reminder', 'reminders'],
  ['recurring', 'recurring item', 'recurring items'],
  ['rule', 'rule', 'rules'],
  ['goal', 'goal', 'goals'],
];

/**
 * "6 pages · 9 databases · 2 dashboards · 14 reminders" from a plan's `counts`, which both backends key by item kind
 * (`page`, `database`, `sheet`, …: Rust `plan::preview`).
 */
export function describeCounts(counts: Record<string, number>): string {
  return COUNT_WORDS.filter(([k]) => (counts[k] ?? 0) > 0)
    .map(([k, one, many]) => `${counts[k]} ${counts[k] === 1 ? one : many}`)
    .join(' · ');
}
