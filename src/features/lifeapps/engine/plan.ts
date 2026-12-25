/**
 * Pure life-app planning (§16.1 "Generation"): answer resolution for quick / guided mode, recommendations with their
 * rationale, visible steps, and the `GenerationPlan` the wizard previews. Mirrors emp-store `lifeapps::{answers,plan,
 * recommend}`; the browser mock uses it directly and the wizard uses `visibleSteps` to decide what to ask.
 */
import type { GenerationItemKind, GenerationPlan, GenerationPlanItem, LifeAppManifest, LifeAppMode, Step, Template } from '@/backend/types';
import { evalExpr, test, type Scope } from './expr';
import type { TemplateSpec } from './manifests';
import { ROW_SEEDS } from './desktopSteps';
import { plannedReminders, skippedReminders, skippedWarnings, taxPack } from './reminderPlan';

export interface Recommendation {
  value: unknown;
  why: string;
  source: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const num = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const n = Number(v.trim());
    return v.trim() && Number.isFinite(n) ? n : 0;
  }
  return 0;
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Monthly factor of a pay frequency (Rust `recommend::per_month`). */
function perMonth(freq: string): number {
  switch (freq) {
    case 'weekly':
      return 52 / 12;
    case 'biweekly':
      return 26 / 12;
    case 'semimonthly':
      return 2;
    case 'quarterly':
      return 1 / 3;
    case 'yearly':
    case 'annual':
      return 1 / 12;
    default:
      return 1;
  }
}

/** Monthly income from Money HQ's `income` answer (`{ items: [{ amount, frequency }], stability }` or a list). */
function monthlyIncome(a: Record<string, unknown>): number {
  const items = isObj(a.income) ? (Array.isArray(a.income.items) ? a.income.items : []) : Array.isArray(a.income) ? a.income : [];
  return items.reduce((s: number, i) => s + (isObj(i) ? num(i.amount) * perMonth(str(i.frequency)) : 0), 0);
}

/** Monthly bills from Money HQ's `bills` answer (a bill without a frequency counts once a month). */
function monthlyBills(a: Record<string, unknown>): number {
  if (!Array.isArray(a.bills)) return 0;
  return a.bills.reduce((s: number, b) => {
    if (!isObj(b)) return s;
    const f = str(b.frequency);
    return s + num(b.amount) * (f ? perMonth(f) : 1);
  }, 0);
}

const stabilityOf = (a: Record<string, unknown>): string => (isObj(a.income) ? str(a.income.stability) : '');
const DEBT_TYPES = ['credit_card', 'student_loan', 'auto_loan', 'mortgage', 'personal_loan', 'other_liability'];

/** The highest APR among debt accounts, in whole percents (22.9), or null with none. */
function maxDebtApr(a: Record<string, unknown>): number | null {
  if (!Array.isArray(a.accounts)) return null;
  const aprs = a.accounts.filter((x): x is Record<string, unknown> => isObj(x) && DEBT_TYPES.includes(str(x.type))).map((x) => num(x.apr));
  return aprs.length ? Math.max(...aprs) : null;
}

/** Risk answers as a score (Rust `risk_score`): horizon, reaction to a 30% drop, income stability. */
function riskScore(a: Record<string, unknown>): number {
  const r = isObj(a.risk) ? a.risk : {};
  let score = 0;
  score += ({ lt3: -2, gt10: 2 } as Record<string, number>)[str(r.horizon)] ?? 0;
  score += ({ sell: -2, buy: 1 } as Record<string, number>)[str(r.drop)] ?? 0;
  score += ({ unstable: -1, stable: 1 } as Record<string, number>)[str(r.income)] ?? 0;
  return score;
}

const rec = (value: unknown, why: string, source: string): Recommendation => ({ value, why, source });

/**
 * Recommenders (`Step.recommend` ids), transcribed from crates/emp-store/src/lifeapps/recommend.rs: the same values,
 * rationale and sources. Each sees the user's answers merged over step defaults, and today (local `YYYY-MM-DD`).
 */
const RECOMMENDERS: Record<string, (a: Record<string, unknown>, today: string) => Recommendation> = {
  recommend_budget_method(a) {
    const income = monthlyIncome(a);
    const bills = monthlyBills(a);
    const stab = stabilityOf(a);
    if (stab === 'irregular' || stab === 'variable')
      return rec('zero_based', "Your income varies, so each dollar is assigned as it arrives, with last month’s income as a buffer.", 'Irregular income');
    const apr = maxDebtApr(a);
    if (apr !== null && apr >= 10) return rec('zero_based', 'You carry high-interest debt. Assigning every dollar makes room for extra payments.', 'Debt above about 10% APR');
    if (income > 0 && bills / income >= 0.8) return rec('zero_based', 'Fixed bills take most of your income, so a zero-based plan shows where every dollar goes.', 'Your answers');
    if (income > 0 && (income - bills) / income >= 0.5 && stab === 'stable')
      return rec('pay_yourself_first', 'Stable income with room after bills: savings move out on payday and the rest is free to spend.', 'Savings rate of 20% or more');
    return rec('fifty_thirty_twenty', 'Stable income and no high-interest debt: three buckets are easy to keep up with.', '50% needs, 30% wants, 20% savings');
  },
  recommend_ef_months(a) {
    const household = isObj(a.household) ? a.household : null;
    const dependents = household ? num(household.dependents) : 0;
    const partner = !!household && str(household.mode).startsWith('partner');
    const stab = stabilityOf(a);
    const items = isObj(a.income) && Array.isArray(a.income.items) ? a.income.items : [];
    const selfEmployed = items.some((x) => isObj(x) && str(x.frequency) === 'irregular');
    const [months, why, source] =
      stab === 'irregular' || stab === 'variable' || selfEmployed
        ? [9, 'Irregular or self-employed income needs a deeper cushion.', '9–12 months of essential expenses']
        : partner && dependents === 0
          ? [3, 'Two stable incomes and no dependents: a shorter cushion is usually enough.', '3–6 months of essential expenses']
          : [6, 'One income or dependents relying on you: six months gives more room.', '3–6 months of essential expenses'];
    // Starter fund: about one month of essential bills, at least the common $1,000 minimum.
    const starter = Math.max(1000, Math.round(monthlyBills(a)));
    return rec({ months, starter }, why, source);
  },
  recommend_debt_strategy() {
    return rec({ strategy: 'avalanche', extra: 100 }, 'Paying the highest APR first minimises total interest. Snowball (smallest balance first) clears the first debt sooner.', 'Debt avalanche');
  },
  recommend_tax_year(_a, today) {
    const [y, m, d] = today.split('-').map(Number);
    const beforeDeadline = m < 4 || (m === 4 && d < 16);
    return rec({ year: beforeDeadline ? y - 1 : y }, beforeDeadline ? "Before April 16 most people are still preparing last year’s return." : 'After the April deadline, organise the current tax year.', 'Filing calendar');
  },
  recommend_risk_range(a) {
    const score = riskScore(a);
    const [lo, hi] = score <= -3 ? [10, 30] : score <= -1 ? [30, 50] : score <= 1 ? [50, 70] : score <= 3 ? [70, 90] : [80, 100];
    return rec({ stocksMin: lo, stocksMax: hi }, 'An educational stock/bond range from your horizon, how you would react to a 30% drop and your income stability. Not a recommendation.', 'Education');
  },
  recommend_targets(a) {
    const score = riskScore(a);
    const preset = score >= 4 ? 'all_equity' : score >= 1 ? 'three_fund' : 'sixty_forty';
    return rec({ preset }, 'An example starting point matched to your risk answers, not a recommendation. Targets must sum to 100%.', 'Example starting point');
  },
  recommend_rebalance() {
    return rec(
      { mode: 'hybrid', calendar: 'annual', bandAbs: 5, bandRel: 25, cashFlowFirst: true, avoidTaxableSells: true, minTrade: 50 },
      'Check on a schedule; trade only when a class drifts outside its band (5 percentage points or 25% of its target). New contributions go to underweight classes first.',
      '5/25 bands',
    );
  },
  recommend_grace() {
    return rec('never_miss_twice', 'Missing once is normal; missing twice starts a new pattern. Streaks forgive one miss without losing their meaning.', 'Habit research');
  },
  recommend_lifeos_style(a) {
    const areas = Array.isArray(a.areas) ? a.areas.length : 0;
    return areas >= 6
      ? rec('gtd', 'With many areas to look after, one inbox, a next step for each list and a weekly look back keep everything current.', 'Your answers')
      : rec('simple', 'One inbox and a few plain lists are enough to start; you can add lists and areas later.', 'Your answers');
  },
};

/** Local today as `YYYY-MM-DD`. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function recommend(m: LifeAppManifest, stepId: string, answers: Record<string, unknown>, today: string = localToday()): Recommendation | null {
  const step = m.steps.find((s) => s.id === stepId);
  if (!step?.recommend) return null;
  const fn = RECOMMENDERS[step.recommend];
  if (!fn) return null;
  // As Rust `answers::resolve`: every answer given, plus the defaults of the steps not answered.
  const base: Record<string, unknown> = {};
  for (const s of m.steps) if (s.default !== undefined) base[s.id] = s.default;
  return fn({ ...base, ...answers }, today);
}

function mergeRec(def: unknown, rec: unknown): unknown {
  if (isObj(def) && isObj(rec)) return { ...def, ...rec };
  return rec;
}

/**
 * A step's recommendation. The wizard passes the backend's (the plan `lifeapp_preview` returned: Rust's recommenders
 * on desktop, the ones above in the browser preview), so what it shows and what gets created agree; the preview's
 * own commands pass the recommenders above.
 */
export type RecommendFor = (stepId: string) => Pick<Recommendation, 'value' | 'why'> & { source?: string } | null | undefined;

/** Steps shown for `mode` given the answers so far (`when` honoured, review always last), with `recFor`'s recommendations. */
export function visibleStepsWith(m: LifeAppManifest, answers: Record<string, unknown>, mode: LifeAppMode, today: string | undefined, recFor: RecommendFor): Step[] {
  const resolved = resolveWith(m, answers, today, recFor).answers;
  return m.steps.filter((s) => (mode === 'guided' || s.quick || s.kind === 'review') && test(s.when, { answers: resolved, today }));
}

/** Steps shown for `mode` given the answers so far, with the preview's recommenders. */
export function visibleSteps(m: LifeAppManifest, answers: Record<string, unknown>, mode: LifeAppMode, today?: string): Step[] {
  return visibleStepsWith(m, answers, mode, today, (id) => recommend(m, id, answers, today));
}

/** User answers win; other steps take their recommendation (from `recFor`), else their default. */
export function resolveWith(m: LifeAppManifest, user: Record<string, unknown>, today: string | undefined, recFor: RecommendFor): { answers: Record<string, unknown>; recommendations: GenerationPlan['recommendations'] } {
  const out: Record<string, unknown> = {};
  const recs: GenerationPlan['recommendations'] = [];
  for (const step of m.steps) {
    if (step.kind === 'review') continue;
    if (!test(step.when, { answers: out, today })) continue;
    const given = user[step.id];
    const r = recFor(step.id);
    if (r) recs.push({ stepId: step.id, value: r.value, why: r.why, source: r.source ?? '' });
    const value = given !== undefined && given !== null ? given : r ? mergeRec(step.default, r.value) : step.default;
    if (value !== undefined) out[step.id] = structuredCloneSafe(value);
  }
  for (const [k, v] of Object.entries(user)) if (!(k in out)) out[k] = v;
  return { answers: out, recommendations: recs };
}

/** User answers win; other steps take the preview's recommendation, else their default. */
export function resolveAnswers(m: LifeAppManifest, user: Record<string, unknown>, _mode: LifeAppMode, today?: string): { answers: Record<string, unknown>; recommendations: GenerationPlan['recommendations'] } {
  return resolveWith(m, user, today, (id) => recommend(m, id, user, today));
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

/** The value at `path` (`answers.<id>.<field>`, `pack.<field>`, `item.<field>`, `index`), as Rust's `Scope::lookup`. */
function lookup(path: string, sc: { answers: Record<string, unknown>; pack?: Record<string, unknown>; item?: unknown; index?: number }): unknown {
  const [root, ...parts] = path.trim().split('.');
  let cur: unknown;
  if (root === 'answers') {
    const first = parts.shift();
    if (first === undefined) return undefined;
    cur = sc.answers[first];
  } else if (root === 'pack') cur = sc.pack;
  else if (root === 'item') cur = sc.item;
  else if (root === 'index') return sc.index;
  else return undefined;
  for (const p of parts) {
    if (Array.isArray(cur)) cur = cur[Number(p)];
    else if (isObj(cur)) cur = cur[p];
    else return undefined;
  }
  return cur;
}

/** `${path}` substitution as Rust's `answers::subst_str`: missing paths and nulls become empty. */
function substStr(text: string, sc: Parameters<typeof lookup>[1]): string {
  return text.replace(/\$\{([^}]*)\}/g, (_m, path: string) => {
    const v = lookup(path, sc);
    if (v === undefined || v === null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    return JSON.stringify(v);
  });
}

/**
 * The rows a database template seeds (Rust `build::expand_seed` and `Build::count_for`): every seed row, once per item
 * of its list, when its condition holds; rows with the same key are made once. Undefined for a template with no
 * seed rows.
 */
function seededRows(appId: string, key: string, answers: Record<string, unknown>, pack: Record<string, unknown> | undefined, today?: string): number | undefined {
  const seeds = ROW_SEEDS[appId]?.[key];
  if (!seeds) return undefined;
  const keys = new Set<string>();
  for (const seed of seeds) {
    const list = seed.forEach ? lookup(seed.forEach, { answers, pack }) : [undefined];
    if (!Array.isArray(list)) continue;
    list.forEach((item, index) => {
      const sc = { answers, pack, item, index };
      if (seed.when && !test(substStr(seed.when, sc), { answers, pack, today })) return;
      keys.add(substStr(seed.key, sc));
    });
  }
  return keys.size;
}

/** The Taxes pack as the templates read it (`pack.id`, `pack.selectedDocuments`, `pack.estimatedPeriods`, …). */
function packScope(m: LifeAppManifest, answers: Record<string, unknown>): Record<string, unknown> | undefined {
  if (m.id !== 'tax-organizer') return undefined;
  const p = taxPack(answers);
  return { id: p.id, deadlines: p.deadlines, estimatedPeriods: p.periods, selectedDocuments: p.selectedDocuments };
}

function ruleOff(rule: unknown, answers: Record<string, unknown>): boolean {
  const path = typeof rule === 'string' ? /^\$\{answers\.([\w.]+)\}$/.exec(rule.trim())?.[1] : undefined;
  if (!path) return false;
  const given = path.split('.').reduce<unknown>((v, k) => (isObj(v) ? v[k] : undefined), answers);
  return typeof given === 'string' && !given.trim();
}

function templateCount(m: LifeAppManifest, t: Template, scope: Scope, now: number): number | undefined {
  // Reminder templates count the reminders they make, as Rust's dry-run build counts them (reminderPlan.ts).
  const planned = plannedReminders(m.id, t.key, scope.answers ?? {}, now);
  if (planned) return planned.length;
  // Databases count the rows they are seeded with ("Document checklist ×2").
  if (t.kind === 'database') return seededRows(m.id, t.key, scope.answers ?? {}, scope.pack, scope.today);
  // A ritual that is off makes nothing, as in Rust. Off is a rule that was given and is empty: answers without a word
  // about a ritual (older ones, `{ billDays: 3 }`) leave it at its default, which is what setup made.
  if (t.kind === 'recurring' && ruleOff(isObj(t.spec) ? t.spec.rrule : undefined, scope.answers ?? {})) return 0;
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
  const scope: Scope = { answers, today, pack: packScope(m, answers) };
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
    // As Rust `plan::preview`: only items that are made carry a count.
    const n = enabled ? templateCount(m, t, scope, now) : undefined;
    if (n !== undefined && n > 0 && kind !== 'page' && kind !== 'dashboard' && kind !== 'view' && kind !== 'sheet') item.count = n;
    // As Rust `plan::preview`: a reminder template that makes no reminder is not listed (a switched-off one is).
    if (!(enabled && kind === 'reminder' && n === 0)) items.push(item);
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
  // Rust `plan::preview`: the selection's warnings, then the dry-run build's (reminders that could not be set, told
  // once per template in plain words), in manifest order.
  const warnings: string[] = [];
  for (const t of m.templates) if (!t.optional && disabledKeys.includes(t.key) && test(t.when, scope)) warnings.push(`${templateTitle(m, t, answers)} is required and stays on.`);
  for (const k of disabledKeys) if (!m.templates.some((t) => t.key === k)) warnings.push(`Unknown item ${k} was ignored.`);
  for (const t of m.templates)
    if (t.kind === 'reminder' && on.has(t.key) && test(t.when, scope)) warnings.push(...skippedWarnings(templateTitle(m, t, answers), skippedReminders(m.id, t.key, answers, now)));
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
