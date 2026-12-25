/**
 * Mock-only: content for the three finance life apps (§16.2–§16.4). Databases carry the §15.0 roles (`txn.*`,
 * `acct.*`, `inv.*`, `alloc.*` …) so the finance mocks and dashboards can find them by role; sample rows are tagged
 * `sample`. Finance-specific analytics live with the finance feature — these generators only lay down the content.
 */
import type { CellValue, Id } from '@/backend/types';
import type { MockCtx } from '@/backend/mock/ctx';
import type { DbApi, PropRecord, RowRecord } from '@/backend/mock/commands/db';
import { FINANCE_DISCLAIMER, MONEY_METHODS } from '../engine/manifests';
import { nextOccurrence } from '../engine/recurrence';
import { localDay, taxPack } from '../engine/reminderPlan';
import { TAX_DEDUCTION_CATEGORIES } from '@/backend/taxDeductions';
import { finSets } from '@/backend/mock/seed/finance';
import { md } from './content';
import { ritualReminders, ritualsFor, templateReminders } from './rituals';
import { adoptSampleRows, c, DAY, F, isoDay, keepRowKeys, lucide, P, prng, sel, setAsideSampleRows, type DbHandle, type Env } from './env';
import { interpolate, test as whenHolds } from '../engine/expr';
import { templates as moneyJsonTemplates } from '../../../../crates/emp-store/lifeapps/money-hq.json';
import { templates as portfolioJsonTemplates } from '../../../../crates/emp-store/lifeapps/portfolio.json';

/** Whether an account typed in setup counts toward the budget (money-hq.json): everyday ones do, loans and investments not. */
const onBudget = (a: { type?: unknown; onBudget?: unknown }): boolean => ['checking', 'savings', 'cash', 'credit_card'].includes(String(a.type ?? 'checking')) || a.onBudget === true;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : isObj(v) && Array.isArray(v.items) ? (v.items as unknown[]).filter(isObj) : []);

// ───────────────────────────────────────────────────────────────────────────── delegation to the finance mocks

interface ProvisionOpts {
  instanceId: Id | null;
  parentId: Id | null;
  sample: boolean;
  workspaceId?: Id;
  /** Taxes: the jurisdiction's country and tax year (outside the US the Generic organizer). */
  country?: string;
  year?: number;
}
type Provision = (o: ProvisionOpts) => { dbs: Record<string, Id> };

/**
 * The finance feature owns the ledger databases (Accounts, Categories, Transactions … read by role by its engines).
 * When its mock is present we let it provision them under our hub and add only the pages and extras around them.
 */
function provisioned(env: Env, service: string, keys: Record<string, string>, extra: Partial<ProvisionOpts> = {}): boolean {
  const fn = env.ctx.services.get<Provision>(service);
  if (!fn) return false;
  const set = fn({ instanceId: env.inst.id, parentId: env.inst.rootPageId, sample: env.sample, workspaceId: env.inst.workspaceId, ...extra });
  for (const [theirs, mine] of Object.entries(keys)) {
    const id = set.dbs[theirs];
    if (id) env.keep(mine, id);
  }
  return true;
}

// ───────────────────────────────────────────────────────────────────────────── rows from the desktop templates

/** A database template's row as the desktop manifest writes it (crates/emp-store/lifeapps/*.json `spec.rows`). */
interface JsonRow {
  key: string;
  when?: string;
  forEach?: string;
  values: Record<string, unknown>;
}

/** The rows of database template `key` in a manifest's `templates`. */
function jsonRowsOf(templates: unknown, key: string): JsonRow[] {
  const t = (templates as { key: string; spec?: { rows?: JsonRow[] } }[]).find((x) => x.key === key);
  return t?.spec?.rows ?? [];
}

/**
 * The databases (manifest keys, in manifest order) whose money columns are written in the currency the person chose:
 * the desktop templates whose `money` properties read `answers.currency`. A currency-only tune-up rewrites their
 * schema (Rust lists each as `<db>[schema]`); only Money HQ asks for a currency.
 */
export function answerCurrencyDbs(appId: string): string[] {
  if (appId !== 'money-hq') return [];
  const out: string[] = [];
  for (const t of moneyJsonTemplates as unknown as { key: string; kind: string; spec?: { properties?: { type?: string; currency?: unknown }[] } }[]) {
    if (t.kind !== 'database') continue;
    if ((t.spec?.properties ?? []).some((p) => p.type === 'money' && typeof p.currency === 'string' && p.currency.includes('answers.currency'))) out.push(t.key);
  }
  return out;
}

/** `path` (`answers.rebalance.bandAbs`, `item.class`) read from `root`, as Rust's `${…}` substitution reads it. */
function pathValue(root: Record<string, unknown>, path: string): unknown {
  let cur: unknown = root;
  for (const part of path.trim().split('.')) cur = isObj(cur) ? cur[part] : undefined;
  return cur;
}

/** A template value with the answers filled in: `${path}` alone keeps the answer's type, `{{expr}}` is evaluated. */
function fillJson(v: unknown, scope: Record<string, unknown>): unknown {
  if (typeof v !== 'string') return v;
  const whole = /^\$\{([^}]+)\}$/.exec(v);
  if (whole) return pathValue(scope, whole[1]);
  const text = v.replace(/\$\{([^}]+)\}/g, (_, p: string) => String(pathValue(scope, p) ?? ''));
  if (!text.includes('{{')) return text;
  const out = interpolate(text, scope as Parameters<typeof interpolate>[1]);
  return out.trim() !== '' && Number.isFinite(Number(out)) && /^\{\{[^}]*\}\}$/.test(v.trim()) ? Number(out) : out;
}

/**
 * The rows `answers` make in a database template, as Rust's build makes them (`when`, `forEach` over an answer list,
 * `${…}` and `{{…}}` filled in): each keyed as the manifest keys it.
 */
export function templateRows(templates: unknown, dbKey: string, answers: Record<string, unknown>): { key: string; values: Record<string, unknown> }[] {
  const out: { key: string; values: Record<string, unknown> }[] = [];
  for (const r of jsonRowsOf(templates, dbKey)) {
    if (r.when && !whenHolds(r.when, { answers })) continue;
    const items: (Record<string, unknown> | undefined)[] = r.forEach ? listOf(pathValue({ answers }, r.forEach)) : [undefined];
    for (const item of items) {
      const scope: Record<string, unknown> = { answers, ...(item ? { item } : {}) };
      const key = String(fillJson(r.key, scope) ?? '');
      if (!key) continue;
      out.push({ key, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, fillJson(v, scope)])) });
    }
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── Investments answer rows

/**
 * The rows portfolio.json makes from the answers (r5-apps-mockparity #3): an investment account per `accounts` item
 * (`<name>`) and the target classes of the chosen preset (`<preset>:<class>`, `age:…`, `custom:<class>`) with your
 * bands, so a tune-up adds, removes and updates them as desktop does.
 */
export function portfolioAnswerRows(answers: Record<string, unknown>): AnswerRow[] {
  const out: AnswerRow[] = [];
  for (const a of listOf(answers.accounts)) {
    const name = nameOf(a);
    if (name) out.push({ db: 'inv_accounts', key: name, title: name, item: a });
  }
  for (const r of templateRows(portfolioJsonTemplates, 'targets', answers)) out.push({ db: 'targets', key: r.key, title: String(r.values.name ?? r.key), item: r.values });
  return out;
}

const numOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * What the answers write to a portfolio answer row: a target class's name, target and bands (the preview's Target
 * allocation keeps its relative band as a fraction, as its rebalance engine reads it), an account's name, broker,
 * type, tax treatment and currency.
 */
export function portfolioRowValues(ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>, r: AnswerRow): { values: Record<Id, CellValue> } | null {
  const dbId = keyMap[r.db];
  const page = dbId ? ctx.pages.get(dbId) : undefined;
  if (!dbId || !page || page.deletedAt || !r.item) return null;
  const schema = db.schema(ctx, dbId);
  const role = (x: string) => schema.properties.find((p) => p.role === x)?.id;
  const title = schema.properties.find((p) => p.type === 'title')?.id;
  const values: Record<Id, CellValue> = {};
  const put = (id: Id | undefined, v: CellValue) => {
    if (id) values[id] = v;
  };
  const text = (s: unknown): CellValue => ({ t: 'text', v: [{ text: String(s ?? '') }] }) as CellValue;
  if (r.db === 'targets') {
    put(title, text(r.title));
    put(role('alloc.target'), { t: 'number', v: numOr(r.item.target, 0) } as CellValue);
    put(role('alloc.band_abs'), { t: 'number', v: numOr(r.item.band_abs, 5) } as CellValue);
    put(role('alloc.band_rel'), { t: 'number', v: numOr(r.item.band_rel, 25) / 100 } as CellValue);
    return { values };
  }
  if (r.db === 'inv_accounts') {
    const str = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim() : d);
    put(title, text(r.title));
    put(role('iacct.broker'), text(str(r.item.broker, '')));
    put(role('iacct.type'), { t: 'select', v: str(r.item.type, 'taxable') } as CellValue);
    put(role('iacct.tax'), { t: 'select', v: str(r.item.taxTreatment, 'taxable') } as CellValue);
    put(role('iacct.currency'), text(str(r.item.currency, 'USD')));
    return { values };
  }
  return null;
}

/** Writes portfolio answer rows (a tune-up's adds, setup's target classes); the made rows by their spec. */
export function addPortfolioRows(ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>, rows: AnswerRow[]): [AnswerRow, Id][] {
  const made: [AnswerRow, Id][] = [];
  for (const r of rows) {
    const v = portfolioRowValues(ctx, db, keyMap, r);
    if (v) made.push([r, db.createRow(ctx, keyMap[r.db], { values: v.values, silent: true }).id]);
  }
  for (const k of new Set(made.map(([r]) => r.db))) if (keyMap[k] && !ctx.seeding) db.emitChanged(ctx, keyMap[k]);
  return made;
}

/** The demo's sample target rows that stand for its answers' classes (by the class each answer row names). */
function adoptSampleTargets(ctx: MockCtx, env: Env, rows: AnswerRow[]): [AnswerRow, Id][] {
  const dbId = env.inst.keyMap.targets;
  if (!dbId) return [];
  const title = env.db.schema(ctx, dbId).properties.find((p) => p.type === 'title')?.id;
  const live = ctx.db.table<RowRecord>('db_rows').filter((r) => r.databaseId === dbId && !r.deletedAt);
  const textOf = (r: RowRecord) => {
    const v = title ? r.values[title] : undefined;
    return v?.t === 'text' ? v.v.map((x) => x.text).join('') : '';
  };
  const out: [AnswerRow, Id][] = [];
  for (const r of rows) {
    const want = SAMPLE_CLASS[String(r.item?.class ?? '')] ?? r.title;
    const hit = live.find((x) => textOf(x) === want && !out.some(([, id]) => id === x.id));
    if (hit) out.push([r, hit.id]);
  }
  return out;
}

/**
 * The Investment accounts rows that stand for your answers' accounts: the row of the same name (a sample account of
 * that name included, as the finance mock makes no second one); in the demo, else the sample account of the same
 * account type (its brokerage stands for "Brokerage"). Outside the demo a sample account of your account's name
 * becomes yours, as desktop adds no sample account named like one you set up and puts its sample trades on yours
 * (r5-apps-sample): your name as you typed it and your details, no longer sample, so "Remove sample data" keeps it.
 */
function adoptAccounts(ctx: MockCtx, env: Env, rows: AnswerRow[]): [AnswerRow, Id][] {
  const dbId = env.inst.keyMap.inv_accounts;
  if (!dbId) return [];
  const props = env.db.schema(ctx, dbId).properties;
  const title = props.find((p) => p.type === 'title')?.id;
  const type = props.find((p) => p.role === 'iacct.type')?.id;
  const keyed = new Set(Object.keys(env.inst.rowKeys ?? {}));
  const live = ctx.db.table<RowRecord>('db_rows').filter((r) => r.databaseId === dbId && !r.deletedAt && !keyed.has(r.id));
  const textOf = (r: RowRecord) => {
    const v = title ? r.values[title] : undefined;
    return v?.t === 'text' ? v.v.map((x) => x.text).join('').trim() : '';
  };
  const out: [AnswerRow, Id][] = [];
  const free = (x: RowRecord) => !out.some(([, id]) => id === x.id);
  for (const r of rows) {
    const hit = live.find((x) => free(x) && textOf(x).toLowerCase() === r.title.trim().toLowerCase());
    if (!hit) continue;
    out.push([r, hit.id]);
    if (hit.sample && !ctx.seeding) {
      const yours = portfolioRowValues(ctx, env.db, env.inst.keyMap, r);
      ctx.db.table<RowRecord>('db_rows').update(hit.id, (x) => {
        delete x.sample;
        if (yours) x.values = { ...x.values, ...yours.values };
      });
    }
  }
  if (!ctx.seeding) return out;
  for (const r of rows) {
    if (out.some(([a]) => a === r)) continue;
    const want = typeof r.item?.type === 'string' ? r.item.type : '';
    const hit = live.find((x) => {
      const v = type ? x.values[type] : undefined;
      return free(x) && !!x.sample && v?.t === 'select' && v.v === want;
    });
    if (hit) out.push([r, hit.id]);
  }
  return out;
}

/** The Target allocation title a preview sample row has for a class (the demo's targets stand for its answers). */
const SAMPLE_CLASS: Record<string, string> = { us_equity: 'US equity', intl_developed: 'Intl developed', emerging: 'Emerging', bonds: 'Bonds', reit: 'REIT', cash: 'Cash', crypto: 'Crypto' };

// ───────────────────────────────────────────────────────────────────────────── Money HQ

/** A row an app makes from its answers: its database key, its key as the manifest keys it, its title, its answer. */
export interface AnswerRow {
  db: string;
  key: string;
  title: string;
  item?: Record<string, unknown>;
}

/** The text a list item names itself with (`name`), trimmed; '' when it has none. */
const nameOf = (x: Record<string, unknown>) => (typeof x.name === 'string' ? x.name.trim() : '');

/**
 * The rows money-hq.json makes from the answers, keyed as it keys them: an account per `accounts` item (`<name>`), a
 * recurring item per bill (`bill:<name>`) and per paycheck with an amount (`income:<name>`), the emergency fund
 * (`emergency`) and a goal per `goals` item (`<name>`).
 */
export function moneyAnswerRows(answers: Record<string, unknown>): AnswerRow[] {
  const out: AnswerRow[] = [];
  for (const a of listOf(answers.accounts)) if (nameOf(a)) out.push({ db: 'accounts', key: nameOf(a), title: nameOf(a), item: a });
  for (const b of listOf(answers.bills)) if (nameOf(b)) out.push({ db: 'recurring', key: `bill:${nameOf(b)}`, title: nameOf(b), item: b });
  const income = isObj(answers.income) ? listOf(answers.income.items) : [];
  for (const i of income) if (nameOf(i) && Number(i.amount ?? 0) > 0) out.push({ db: 'recurring', key: `income:${nameOf(i)}`, title: nameOf(i), item: i });
  out.push({ db: 'goals', key: 'emergency', title: 'Emergency fund' });
  for (const g of listOf(answers.goals)) if (nameOf(g)) out.push({ db: 'goals', key: nameOf(g), title: nameOf(g), item: g });
  // The categories money-hq.json makes only for some answers (a Shared category for partners who share money,
  // Childcare with dependents), as desktop adds them (r5-apps-mockparity #2); the standing set is the finance seed's.
  const conditional = new Set(jsonRowsOf(moneyJsonTemplates, 'categories').filter((r) => r.when).map((r) => r.key));
  for (const r of templateRows(moneyJsonTemplates, 'categories', answers)) if (conditional.has(r.key)) out.push({ db: 'categories', key: r.key, title: String(r.values.name ?? r.key), item: r.values });
  return out;
}

/** Money's currency from the answers (`currency.code`, or a bare code), US dollars when not answered. */
function moneyCurrency(answers: Record<string, unknown>): string {
  const fallback = 'USD';
  return isObj(answers.currency) ? String(answers.currency.code ?? fallback) : typeof answers.currency === 'string' ? answers.currency : fallback;
}

/** A paycheck's schedule as money-hq.json writes it (weekly, every two weeks, twice a month or monthly). */
function payRule(frequency: unknown): string {
  return frequency === 'weekly' ? 'FREQ=WEEKLY' : frequency === 'biweekly' ? 'FREQ=WEEKLY;INTERVAL=2' : frequency === 'semimonthly' ? 'FREQ=MONTHLY;BYMONTHDAY=1,15' : 'FREQ=MONTHLY';
}

/**
 * The money columns of an app database that follow the currency chosen in its setup: the ones the app made (each
 * carries a role; a column you add has none), as every money property of desktop's Money templates reads
 * `answers.currency` (r5-apps-currency).
 */
export function appMoneyProps(ctx: MockCtx, db: DbApi, dbId: Id): { id: Id; currency: string }[] {
  return db
    .schema(ctx, dbId)
    .properties.filter((p) => p.type === 'money' && !!p.role)
    .map((p) => ({ id: p.id, currency: String((p.config as { currency?: unknown }).currency ?? '') }));
}

/**
 * Moves money columns to `currency`, and every cell of a column that moves along with it (a cell keeps its own
 * currency, which is how it reads) unless each row picks its own, as desktop's tune-up does (`apply_setting_moves`).
 * An account in the old currency moves too, one you added or edited included: left behind, it would drop out of net
 * worth. Whether any row changed.
 */
export function moveMoneyColumns(ctx: MockCtx, dbId: Id, propIds: readonly Id[], currency: string): boolean {
  const props = ctx.db.table<PropRecord>('db_properties');
  const follow: Id[] = [];
  let old = '';
  for (const id of propIds) {
    const p = props.get(id);
    if (!p || (p.config as { currency?: unknown }).currency === currency) continue;
    old ||= String((p.config as { currency?: unknown }).currency ?? '').toUpperCase();
    props.update(id, (x) => void (x.config = { ...x.config, currency }));
    if (!(p.config as { perRowCurrency?: unknown }).perRowCurrency) follow.push(id);
  }
  const rows = ctx.db.table<RowRecord>('db_rows');
  const accountIn = old ? props.find((p) => p.databaseId === dbId && !p.deletedAt && p.role === 'acct.currency' && p.type === 'text')?.id : undefined;
  const inOld = (r: RowRecord) => {
    const v = accountIn ? r.values[accountIn] : undefined;
    return v?.t === 'text' && v.v.map((s) => s.text).join('').trim().toUpperCase() === old;
  };
  const stale = rows.filter((r) => r.databaseId === dbId && !r.deletedAt && (inOld(r) || follow.some((id) => { const v = r.values[id]; return v?.t === 'money' && v.cur !== currency; })));
  for (const r of stale) {
    const moves = inOld(r);
    rows.update(r.id, (x) => {
      if (moves && accountIn) x.values[accountIn] = { t: 'text', v: [{ text: currency }] };
      for (const id of follow) {
        const v = x.values[id];
        if (v?.t === 'money' && v.cur !== currency) x.values[id] = { ...v, cur: currency };
      }
    });
  }
  return stale.length > 0;
}

/** The values an answer row is written with: by property id, and the row's icon (a lucide name) when it has one. */
export interface RowValues {
  values: Record<Id, CellValue>;
  icon?: string;
}

/** Finds the Accounts row a bill pays from, by the account name the bill gives. */
export type AccountLookup = (name: string) => Id | undefined;

/** A database's rows titled `title` (trimmed text of its title property), in order. */
export function rowsTitled(ctx: MockCtx, db: DbApi, dbId: Id | undefined, title: string): RowRecord[] {
  if (!dbId || !title) return [];
  const t = db.schema(ctx, dbId).properties.find((p) => p.type === 'title');
  if (!t) return [];
  return ctx.db.table<RowRecord>('db_rows').filter((r) => {
    if (r.databaseId !== dbId || r.deletedAt) return false;
    const v = r.values[t.id];
    return v?.t === 'text' && v.v.map((x) => x.text).join('').trim() === title;
  });
}

/** An Accounts row by name: one of yours first (never a sample account when you have one of that name). */
export const accountByTitle = (ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>): AccountLookup => (name) => {
  const rows = rowsTitled(ctx, db, keyMap.accounts, name);
  return (rows.find((r) => !r.sample) ?? rows[0])?.id;
};

/**
 * The values money-hq.json writes for answer row `r` (from {@link moneyAnswerRows}) at setup and on a tune-up, by
 * role: an account's type, currency, opening balance, APR, minimum payment, limit, budget flag and low-balance
 * threshold; a bill's or paycheck's amount, schedule, kind, autopay, reminder days, account and category; a goal's kind,
 * target, date, saved amount and priority. `null` when its database is gone.
 */
export function moneyRowValues(ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>, answers: Record<string, unknown>, r: AnswerRow, o: { today: string; account: AccountLookup }): RowValues | null {
  const currency = moneyCurrency(answers);
  const dbId = keyMap[r.db];
  const page = dbId ? ctx.pages.get(dbId) : undefined;
  if (!dbId || !page || page.deletedAt) return null;
  const props = db.schema(ctx, dbId).properties;
  const title = props.find((p) => p.type === 'title');
  if (!title) return null;
  const role = (rl: string) => props.find((p) => p.role === rl);
  const optId = (rl: string, key: string) => ((role(rl)?.config.options as { id: string; name: string }[] | undefined) ?? []).find((x) => x.id === key || x.name.toLowerCase() === key.toLowerCase())?.id;
  if (r.db === 'categories') {
    // A category from money-hq.json's rows: its name, the group its method gives it and its flags.
    const it = r.item ?? {};
    const values: Record<Id, CellValue> = { [title.id]: { t: 'text', v: [{ text: r.title }] } as CellValue };
    const group = role('cat.group');
    const g = optId('cat.group', String(it.group ?? ''));
    if (group && g) values[group.id] = { t: 'select', v: g } as CellValue;
    for (const [rl, k] of [['cat.essential', 'essential'], ['cat.rollover', 'rollover']] as const) {
      const p = role(rl);
      if (p) values[p.id] = { t: 'check', v: it[k] === true };
    }
    const tt = role('cat.target_type');
    const none = optId('cat.target_type', 'none');
    if (tt && none) values[tt.id] = { t: 'select', v: none } as CellValue;
    return { values };
  }
  const category = (name: string) => {
    const rows = rowsTitled(ctx, db, keyMap.categories, name);
    return (rows.find((x) => !x.sample) ?? rows[0])?.id;
  };
  const money = (v: unknown) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : c.money(Number(v), currency));
  const values: Record<Id, CellValue> = { [title.id]: c.text(r.title)! };
  const put = (rl: string, v: CellValue | null | undefined) => {
    const p = role(rl);
    if (p && v) values[p.id] = v;
  };
  const choose = (rl: string, key: string) => {
    const id = optId(rl, key);
    if (id) put(rl, { t: 'select', v: id });
  };
  const it = r.item ?? {};
  let icon: string | undefined;
  if (r.db === 'accounts') {
    choose('acct.type', String(it.type ?? 'checking'));
    put('acct.currency', c.text(currency));
    put('acct.opening', money(it.balance));
    put('acct.apr', c.num(it.apr === undefined || it.apr === null ? null : Number(it.apr)));
    put('acct.min_payment', money(it.minPayment));
    put('acct.limit', money(it.limit));
    put('acct.on_budget', c.check(onBudget(it)));
    put('acct.low_threshold', c.money(answers.method === 'track_only' ? 0 : 100, currency));
  } else if (r.db === 'recurring') {
    const income = r.key.startsWith('income:');
    put('rec.amount', money(it.amount));
    const rule = income ? payRule(it.frequency) : billRule(it);
    const start = income && typeof it.nextPayDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.nextPayDate) ? it.nextPayDate : o.today;
    if (rule) put('rec.schedule', c.recurrence(rule, start));
    choose('rec.kind', income ? 'income' : 'bill');
    if (!income) {
      put('rec.autopay', c.check(it.autopay === true));
      const days = isObj(answers.rituals) ? Number(answers.rituals.billDays ?? 3) : 3;
      put('rec.reminder_days', c.num(Number.isFinite(days) ? days : 3));
      const name = typeof it.account === 'string' ? it.account.trim() : '';
      put('rec.account', c.rel([name ? o.account(name) : undefined]));
    }
    put('rec.category', c.rel([category(income ? 'Paycheck' : r.title)]));
  } else if (r.db === 'goals') {
    const em = isObj(answers.emergency) ? answers.emergency : {};
    if (r.key === 'emergency') {
      const months = Number(answers.emergency_months ?? em.months ?? 6) || 6;
      choose('goal.kind', 'emergency');
      put('goal.target', c.money(Math.round(months * (Number(em.starter ?? 1000) || 0)), currency));
      put('goal.saved', c.money(Number(em.current ?? 0) || 0, currency));
      choose('goal.priority', 'high');
      icon = 'life-buoy';
    } else {
      choose('goal.kind', 'sinking');
      put('goal.target', money(it.target));
      put('goal.date', typeof it.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(it.date) ? c.date(it.date.slice(0, 10)) : null);
      put('goal.saved', c.money(0, currency));
      choose('goal.priority', String(it.priority ?? 'medium'));
    }
  }
  return icon ? { values, icon } : { values };
}

/**
 * Writes the rows `rows` names (from {@link moneyAnswerRows}) to Money's Accounts, Recurring and Goals, as
 * money-hq.json makes them at setup and on a tune-up: the values the answers give ({@link moneyRowValues}). A bill pays
 * from the account of that name this call made, else one of yours, as Rust relates a template row to the rows the
 * answers make before any sample row. Returns each row's id with its row.
 */
export function addMoneyRows(ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>, answers: Record<string, unknown>, rows: AnswerRow[], account?: AccountLookup): [AnswerRow, Id][] {
  const today = isoDay(ctx.clock.now());
  const made: [AnswerRow, Id][] = [];
  const mine = account ?? accountByTitle(ctx, db, keyMap);
  const lookup: AccountLookup = (name) => made.find(([r]) => r.db === 'accounts' && r.title === name)?.[1] ?? mine(name);
  for (const r of rows) {
    const v = moneyRowValues(ctx, db, keyMap, answers, r, { today, account: lookup });
    if (!v) continue;
    made.push([r, db.createRow(ctx, keyMap[r.db], { values: v.values, ...(v.icon ? { icon: lucide(v.icon) } : {}), silent: true }).id]);
  }
  for (const k of new Set(made.map(([r]) => r.db))) if (keyMap[k] && !ctx.seeding) db.emitChanged(ctx, keyMap[k]);
  return made;
}

/**
 * The categories whose group follows the budget method, as money-hq.json's `categories` rows do ("needs"/"wants" under
 * 50/30/20, "bills"/"everyday"/"fun" otherwise), named as the preview's categories (the finance seed's) are. Income and
 * savings categories keep their group whatever the method (r3-apps#2: a method tune-up updates these rows, as on
 * desktop).
 */
const METHOD_GROUPS: Record<string, readonly [other: string, fifty: string]> = {
  Rent: ['bills', 'needs'],
  Utilities: ['bills', 'needs'],
  'Phone & internet': ['bills', 'needs'],
  Insurance: ['bills', 'needs'],
  Transit: ['bills', 'needs'],
  Subscriptions: ['bills', 'wants'],
  Groceries: ['everyday', 'needs'],
  Fuel: ['everyday', 'needs'],
  Household: ['everyday', 'needs'],
  Health: ['everyday', 'needs'],
  'Dining out': ['everyday', 'wants'],
  'Personal care': ['everyday', 'wants'],
  Entertainment: ['fun', 'wants'],
  Shopping: ['fun', 'wants'],
  Travel: ['fun', 'wants'],
  Gifts: ['fun', 'wants'],
  Hobbies: ['fun', 'wants'],
  // The categories of a new Money without sample data are money-hq.json's own (finance seed `manifestCategories`).
  ...Object.fromEntries(
    jsonRowsOf(moneyJsonTemplates, 'categories').flatMap((r) => {
      const m = /"fifty_thirty_twenty", "([a-z_]+)", "([a-z_]+)"/.exec(String(r.values.group));
      return m && m[1] !== m[2] ? [[r.key, [m[2], m[1]] as const]] : [];
    }),
  ),
};
/** money-hq.json's 50/30/20 groups, which the finance seed's Group choices lack; first, as in the manifest. */
const FIFTY_GROUPS = [
  { id: 'needs', name: 'Needs', color: 'blue' },
  { id: 'wants', name: 'Wants', color: 'purple' },
];

/** Money's budget method in its answers (50/30/20 when not answered, as the method step's default). */
export const moneyMethodOf = (answers: Record<string, unknown>): string => (typeof answers.method === 'string' && answers.method ? answers.method : 'fifty_thirty_twenty');

/** A category row whose group a method change moves: `conflict` when you changed its group since the app set it. */
export interface MoneyGroupChange {
  rowId: Id;
  /** As the review keys a row: `categories.row:<name>`. */
  key: string;
  group: string;
  conflict: boolean;
}

/** The category rows a move from method `from` to `to` regroups (none when both group them alike). */
export function moneyGroupChanges(ctx: MockCtx, categoriesId: Id | undefined, from: string, to: string): MoneyGroupChange[] {
  const db = ctx.services.get<DbApi>('db.api');
  const page = categoriesId ? ctx.pages.get(categoriesId) : undefined;
  if (!db || !categoriesId || !page || page.deletedAt) return [];
  const schema = db.schema(ctx, categoriesId);
  const title = schema.properties.find((p) => p.type === 'title');
  const group = schema.properties.find((p) => p.role === 'cat.group');
  if (!title || !group) return [];
  const out: MoneyGroupChange[] = [];
  for (const r of db.rows(ctx, categoriesId)) {
    const t = r.values[title.id];
    const name = t?.t === 'text' ? t.v.map((s) => s.text).join('') : '';
    const g = METHOD_GROUPS[name];
    if (!g) continue;
    const [was, now] = [from, to].map((m) => (m === 'fifty_thirty_twenty' ? g[1] : g[0]));
    const cell = r.values[group.id];
    const cur = cell?.t === 'select' ? cell.v : null;
    if (was === now || cur === now) continue;
    out.push({ rowId: r.id, key: `categories.row:${name}`, group: now, conflict: cur !== was });
  }
  return out;
}

/** Sets the groups `changes` name, adding the 50/30/20 choices to the Group property first when it lacks them. */
export function setMoneyGroups(ctx: MockCtx, categoriesId: Id, changes: MoneyGroupChange[]): void {
  const db = ctx.services.get<DbApi>('db.api');
  if (!db) return;
  const group = db.schema(ctx, categoriesId).properties.find((p) => p.role === 'cat.group');
  if (!group) return;
  const have = (group.config.options as { id: string }[] | undefined) ?? [];
  const missing = FIFTY_GROUPS.filter((o) => !have.some((h) => h.id === o.id));
  if (missing.length) {
    ctx.db.table<{ id: Id; config: Record<string, unknown> }>('db_properties').update(group.id, (p) => {
      p.config = { ...p.config, options: [...missing, ...have] };
    });
  }
  if (changes.length) db.updateRows(ctx, changes.map((ch) => ({ id: ch.rowId, values: { [group.id]: { t: 'select', v: ch.group } } })));
  if (!ctx.seeding) db.emitChanged(ctx, categoriesId);
}

const ACCOUNT_TYPES =['Checking', 'Savings', 'Credit card', 'Student loan', 'Auto loan', 'Mortgage', 'Personal loan', 'Investment', 'Cash', 'Other asset', 'Other liability'];
const TYPE_KEY: Record<string, string> = { checking: 'Checking', savings: 'Savings', credit_card: 'Credit card', student_loan: 'Student loan', auto_loan: 'Auto loan', mortgage: 'Mortgage', personal_loan: 'Personal loan', investment: 'Investment', cash: 'Cash', other_asset: 'Other asset', other_liability: 'Other liability' };

const CATEGORIES: { name: string; group: string; fifty: string; essential?: boolean; rollover?: boolean; target?: number; icon: string }[] = [
  { name: 'Salary', group: 'Income', fifty: 'Income', icon: 'briefcase' },
  { name: 'Freelance', group: 'Income', fifty: 'Income', icon: 'laptop' },
  { name: 'Interest', group: 'Income', fifty: 'Income', icon: 'landmark' },
  { name: 'Rent', group: 'Bills', fifty: 'Needs', essential: true, target: 2150, icon: 'house' },
  { name: 'Utilities', group: 'Bills', fifty: 'Needs', essential: true, target: 210, icon: 'lightbulb' },
  { name: 'Insurance', group: 'Bills', fifty: 'Needs', essential: true, target: 185, icon: 'shield' },
  { name: 'Phone & internet', group: 'Bills', fifty: 'Needs', essential: true, target: 110, icon: 'wifi' },
  { name: 'Groceries', group: 'Everyday', fifty: 'Needs', essential: true, target: 680, icon: 'shopping-cart' },
  { name: 'Transport', group: 'Everyday', fifty: 'Needs', essential: true, target: 240, icon: 'train-front' },
  { name: 'Health', group: 'Everyday', fifty: 'Needs', essential: true, target: 120, icon: 'stethoscope' },
  { name: 'Dining out', group: 'Fun', fifty: 'Wants', target: 320, icon: 'soup' },
  { name: 'Shopping', group: 'Fun', fifty: 'Wants', target: 300, icon: 'shopping-bag' },
  { name: 'Subscriptions', group: 'Fun', fifty: 'Wants', target: 70, icon: 'tv' },
  { name: 'Travel', group: 'Fun', fifty: 'Wants', rollover: true, target: 400, icon: 'plane' },
  { name: 'Gifts & giving', group: 'Fun', fifty: 'Wants', rollover: true, target: 90, icon: 'gift' },
  { name: 'Emergency fund', group: 'Savings & Debt', fifty: 'Savings & Debt', rollover: true, target: 500, icon: 'life-buoy' },
  { name: 'Investing', group: 'Savings & Debt', fifty: 'Savings & Debt', target: 700, icon: 'trending-up' },
  { name: 'Debt payments', group: 'Savings & Debt', fifty: 'Savings & Debt', target: 250, icon: 'credit-card' },
];

export async function installMoneyHq(env: Env): Promise<void> {
  const { ctx, answers } = env;
  const currency = moneyCurrency(answers);
  const method = String(answers.method ?? 'fifty_thirty_twenty');
  const fifty = method === 'fifty_thirty_twenty';
  const methodLabel: Record<string, string> = { fifty_thirty_twenty: '50/30/20', zero_based: 'Zero-based', pay_yourself_first: 'Pay yourself first', envelopes: 'Envelopes', track_only: 'Track only' };
  const disclaimer = `> [!note] ${FINANCE_DISCLAIMER}`;

  await env.step('Writing “How your budget works”');
  // One "How your budget works" page per method (money-hq.json `how`, `how_zero_based` …); the chosen one is made.
  const howKey = MONEY_METHODS.find(([, m]) => m === method)?.[0] ?? 'how';
  if (env.on(howKey)) env.page(howKey, {
    title: 'How your budget works',
    icon: lucide('book-open'),
    // The 50/30/20 page (`how`) names your paychecks' total, so it is written from its desktop template after setup.
    blocks: fifty ? [] : md(`> [!info] Method: **${methodLabel[method] ?? method}**. You can change it any time with a tune-up.
## The idea
${method === 'zero_based' ? 'Assign all income to categories before the month starts. Income minus everything you assign should equal **zero** — not because you spend it all, but because savings and debt payments get jobs too.' : method === 'pay_yourself_first' ? 'Move savings out on payday, then spend the rest freely. The savings transfer is the budget.' : method === 'envelopes' ? 'Each category is an envelope with a fixed amount. When it is empty, it is empty — or you move money from another envelope.' : 'No targets — just a clear picture of where money goes. Most people start here.'}
## How to use it
- Each category belongs to one group (see **Categories**).
- The Budget tab compares what you assigned with what you spent.
- A weekly check-in of ten minutes keeps it honest.
${disclaimer}`),
  });
  // money-hq.json `order` and `ef_guide` name your starter fund and months: written from their desktop templates after
  // setup (mock/rustPages), as are `how` (your paychecks' total) and `debt_guide` (your strategy and extra payment).
  env.page('order', { title: 'Financial order of operations', icon: lucide('list-todo'), blocks: [] });
  env.page('ef_guide', { title: 'Your emergency fund', icon: lucide('life-buoy'), blocks: [] });
  if (env.on('debt_guide')) env.page('debt_guide', { title: 'Avalanche vs snowball', icon: lucide('snowflake'), blocks: [] });
  if (env.on('weekly')) env.page('weekly', { title: 'Weekly check-in', icon: lucide('calendar'), blocks: md('- [ ] Categorise new transactions\n- [ ] Check categories close to their limit\n- [ ] Look at bills due in the next 7 days\n- [ ] Move money if something ran over') });
  if (env.on('monthly')) env.page('monthly', { title: 'Monthly review', icon: lucide('calendar'), blocks: md('## Last month\n- [ ] Reconcile every account\n- [ ] Compare budget vs actual by group\n- [ ] Snapshot net worth\n## Next month\n- [ ] Assign income to categories\n- [ ] Adjust sinking-fund targets') });
  // The two rituals (money-hq.json `weekly_ritual`, `monthly_ritual`), each on its own page as on desktop.
  ritualReminders(env, ritualsFor('money-hq', env.inst.keyMap, env.inst.rootPageId, env.now));

  if (provisioned(env, 'finance.provision', { accounts: 'accounts', categories: 'categories', txns: 'transactions', recurring: 'recurring', goals: 'goals' })) {
    // The budget method chosen here drives the preview's budget figures, as the answers do on desktop (r3-apps#2).
    const fs = finSets(ctx).find((f) => f.instanceId === env.inst.id);
    const method = typeof answers.method === 'string' ? answers.method : null;
    if (fs && method && fs.method !== method) finSets(ctx).update(fs.id, (f) => void (f.method = method as typeof f.method));
    // Its figures and money columns are in the currency chosen here, as desktop's ledger and templates are
    // (r5-apps-currency): the ledger the finance mock laid down in dollars, its rows included, moves to it.
    if (fs && fs.baseCurrency !== currency) finSets(ctx).update(fs.id, (f) => void (f.baseCurrency = currency));
    for (const key of answerCurrencyDbs('money-hq')) {
      const dbId = env.inst.keyMap[key];
      if (dbId) moveMoneyColumns(ctx, dbId, appMoneyProps(ctx, env.db, dbId).map((p) => p.id), currency);
    }
    await env.step('Setting up accounts, categories and transactions');
    await env.step('Adding recurring bills and goals');
    // The finance mock lays down the ledger; the rest of money-hq.json's databases go next to it, as on desktop.
    const catId = env.inst.keyMap.categories;
    // Its categories come grouped for a zero-based budget; 50/30/20 groups them into needs and wants, as on desktop.
    if (catId) setMoneyGroups(ctx, catId, moneyGroupChanges(ctx, catId, 'zero_based', moneyMethodOf(answers)));
    const made: DbHandle[] = [];
    if (catId) made.push(payeesDb(env, catId));
    if (catId && env.on('budgets')) made.push(budgetsDb(env, catId, currency));
    made.push(networthDb(env, currency));
    if (env.on('subscriptions')) {
      const subs = subscriptionsDb(env, currency);
      if (env.sample) sampleSubscriptions(env, subs, currency);
      made.push(subs);
    }
    if (catId && env.on('rules')) made.push(rulesDb(env, catId));
    // money-hq.json's rows from the answers (the accounts, bills, paychecks and goals you entered, and the emergency
    // fund), with your values, as desktop makes them with or without sample data (r3-apps#2: a tune-up compares with
    // these). With sample data from the wizard the ledger's accounts are the sample set's (flagged sample by the
    // finance seed, so "Remove sample data" takes them away, as on desktop, r5-fin-seed) and a sample row of an answer
    // row's name steps aside (r4-apps#1); the demo's answers are its own ledger's rows (adoptSampleRows).
    const answerRows = moneyAnswerRows(answers);
    if (env.sample && !ctx.seeding) setAsideSampleRows(ctx, env.db, env.inst.keyMap, answerRows);
    const rows = env.sample && ctx.seeding ? adoptSampleRows(ctx, env.db, env.inst.keyMap, answerRows) : answerRows;
    keepRowKeys(env.inst, addMoneyRows(ctx, env.db, env.inst.keyMap, answers, rows));
    templateReminders(env, 'bill_reminders', env.inst.keyMap.recurring);
    for (const h of made) if (!ctx.seeding) env.db.emitChanged(ctx, h.id);
    return;
  }

  await env.step('Creating Accounts');
  const accounts = env.database('accounts', {
    title: 'Accounts',
    icon: lucide('landmark'),
    props: [
      P.title('Name'),
      P.select('Type', ACCOUNT_TYPES, 'acct.type'),
      P.text('Institution'),
      P.select('Currency', [currency], 'acct.currency'),
      P.money('Opening balance', 'acct.opening', currency),
      P.money('Balance', 'acct.balance', currency),
      P.check('On budget', 'acct.on_budget'),
      P.num('APR', 'acct.apr', 'percent'),
      P.money('Min payment', 'acct.min_payment', currency),
      P.money('Credit limit', 'acct.limit', currency),
      P.money('Low-balance threshold', 'acct.low_threshold', currency),
      P.date('Last reconciled'),
      P.check('Closed'),
    ],
    firstView: { name: 'All accounts', layout: 'table' },
  });
  await env.step('Creating Categories');
  const categories = env.database('categories', {
    title: 'Categories',
    icon: lucide('tag'),
    props: [
      P.title('Name'),
      P.select('Group', fifty ? ['Needs', 'Wants', 'Savings & Debt', 'Income'] : ['Bills', 'Everyday', 'Savings & Debt', 'Fun', 'Income'], 'cat.group'),
      P.check('Essential', 'cat.essential'),
      P.check('Rollover', 'cat.rollover'),
      P.select('Target type', ['Monthly', 'By date', 'Balance'], 'cat.target_type'),
      P.money('Target', 'cat.target', currency),
    ],
    firstView: { name: 'By group', layout: 'table' },
  });
  const catIds: Record<string, Id> = {};
  for (const cat of CATEGORIES) catIds[cat.name] = env.row(categories, { Name: c.text(cat.name), Group: sel(fifty ? cat.fifty : cat.group), Essential: c.check(!!cat.essential), Rollover: c.check(!!cat.rollover), 'Target type': cat.target ? sel('Monthly') : null, Target: c.money(cat.target ?? null, currency) }, { icon: lucide(cat.icon), sample: false });
  const payees = payeesDb(env, categories.id);

  await env.step('Creating Transactions');
  const txns = env.database('transactions', {
    title: 'Transactions',
    icon: lucide('credit-card'),
    props: [
      P.title('Description', 'txn.raw'),
      P.date('Date', 'txn.date'),
      P.money('Amount', 'txn.amount', currency),
      P.rel('Account', accounts.id, 'txn.account', 'one'),
      P.rel('Category', categories.id, 'txn.category', 'one'),
      P.rel('Payee', payees.id, 'txn.payee', 'one'),
      P.text('Memo', 'txn.memo'),
      P.status('Cleared', [{ name: 'Uncleared', color: 'gray', group: 'todo' }, { name: 'Cleared', color: 'blue', group: 'in_progress' }, { name: 'Reconciled', color: 'green', group: 'complete' }], 'txn.cleared'),
      P.multi('Tags', ['Reimbursable', 'Tax', 'Shared']),
      P.select('Source', ['Manual', 'Import', 'Rule'], 'txn.source'),
      P.check('Reviewed', 'txn.reviewed'),
      P.hidden(P.text('Import ID', 'txn.import_id')),
    ],
    firstView: { name: 'All transactions', layout: 'table' },
  });
  env.ctx.db.table<{ id: Id; sorts: unknown[] }>('db_views').update(txns.views['All transactions'], (v) => void (v.sorts = [F.sort(txns, 'Date', 'desc')]));
  env.view(txns, 'Uncategorised', 'table', { filter: { prop: txns.props.Category.id, op: 'empty' }, sorts: [F.sort(txns, 'Date', 'desc')] });
  env.view(txns, 'Spending by month', 'chart', { chart: { type: 'bar', x: { prop: txns.props.Date.id, bucket: 'month' }, y: [{ agg: 'sum', prop: txns.props.Amount.id }] } });

  let budgets: DbHandle | null = null;
  if (env.on('budgets')) {
    await env.step('Setting up Budgets');
    budgets = budgetsDb(env, categories.id, currency);
  }
  await env.step('Adding Recurring bills');
  const recurring = env.database('recurring', {
    title: 'Recurring',
    icon: lucide('repeat'),
    props: [
      P.title('Name'),
      P.money('Amount', 'rec.amount', currency),
      P.recurrence('Schedule', 'rec.schedule'),
      P.date('Next date', 'rec.next'),
      P.rel('Account', accounts.id, 'rec.account', 'one'),
      P.rel('Category', categories.id, 'rec.category', 'one'),
      P.check('Autopay', 'rec.autopay'),
      P.num('Reminder days', 'rec.reminder_days'),
      P.select('Kind', ['Bill', 'Income', 'Transfer', 'Subscription'], 'rec.kind'),
      P.check('Variable'),
    ],
    firstView: { name: 'Upcoming', layout: 'table' },
  });
  const goals = env.database('goals', {
    title: 'Goals',
    icon: lucide('flag'),
    props: [
      P.title('Name'),
      P.select('Kind', [{ name: 'Emergency', color: 'red' }, { name: 'Sinking', color: 'blue' }, { name: 'Savings', color: 'green' }], 'goal.kind'),
      P.money('Target', 'goal.target', currency),
      P.date('Target date', 'goal.date'),
      P.money('Saved', 'goal.saved', currency),
      P.select('Priority', ['High', 'Medium', 'Low']),
      P.progress('Progress'),
    ],
    firstView: { name: 'Goals', layout: 'gallery' },
  });
  const networth = networthDb(env, currency);
  const subs: DbHandle | null = env.on('subscriptions') ? subscriptionsDb(env, currency) : null;
  const rules: DbHandle | null = env.on('rules') ? rulesDb(env, categories.id) : null;

  // user answers → rows (accounts, bills, goals)
  const acctIds: Record<string, Id> = {};
  const userAccounts = listOf(answers.accounts);
  const sampleAccounts = env.sample
    ? [
        { name: 'Everyday Checking', type: 'checking', balance: 4250.32, institution: 'Northwind Bank', onBudget: true, low: 500 },
        { name: 'High-yield Savings', type: 'savings', balance: 14800, institution: 'Harbor Savings', onBudget: true },
        { name: 'Rewards Visa', type: 'credit_card', balance: -1287.44, institution: 'Northwind Bank', apr: 0.2199, limit: 6000, min: 35, onBudget: true },
        { name: 'Student loan', type: 'student_loan', balance: -11840, institution: 'Federal Loan Servicing', apr: 0.0455, min: 162, onBudget: false },
      ]
    : [];
  // The wizard asks for APR in whole percents (24.99, as money-hq.json stores it); this Accounts column holds fractions.
  const acctSource = sampleAccounts.length ? sampleAccounts : userAccounts.map((a) => ({ name: String(a.name ?? 'Account'), type: String(a.type ?? 'checking'), balance: Number(a.balance ?? 0), apr: typeof a.apr === 'number' ? a.apr / 100 : undefined, limit: a.limit === undefined ? undefined : Number(a.limit), min: a.minPayment === undefined ? undefined : Number(a.minPayment), onBudget: onBudget(a), institution: '', low: undefined as number | undefined }));
  for (const a of acctSource) {
    const liability = ['credit_card', 'student_loan', 'auto_loan', 'mortgage', 'personal_loan', 'other_liability'].includes(a.type);
    const bal = liability ? -Math.abs(a.balance) : a.balance;
    acctIds[a.name] = env.row(accounts, {
      Name: c.text(a.name),
      Type: sel(TYPE_KEY[a.type] ?? 'Checking'),
      Institution: c.text(a.institution),
      Currency: sel(currency),
      'Opening balance': c.money(bal, currency),
      Balance: c.money(bal, currency),
      'On budget': c.check(!!a.onBudget),
      APR: c.num(a.apr ?? null),
      'Min payment': c.money(a.min ?? null, currency),
      'Credit limit': c.money(a.limit ?? null, currency),
      'Low-balance threshold': c.money('low' in a ? (a.low ?? null) : null, currency),
      'Last reconciled': env.sample ? c.date(isoDay(env.now - 12 * DAY)) : null,
    }, { sample: false });
  }
  const checking = Object.values(acctIds)[0] ?? null;
  const card = acctIds['Rewards Visa'] ?? checking;

  const bills = listOf(answers.bills);
  const billSource = env.sample && !bills.length
    ? [
        { name: 'Rent — Maple Court', amount: 2150, day: 1, cat: 'Rent', autopay: true },
        { name: 'City Power & Water', amount: 168, day: 12, cat: 'Utilities', autopay: false },
        { name: 'Fiber internet', amount: 54.99, day: 14, cat: 'Phone & internet', autopay: true },
        { name: 'Phone plan', amount: 45, day: 22, cat: 'Phone & internet', autopay: true },
        { name: 'Home & auto insurance', amount: 185, day: 5, cat: 'Insurance', autopay: true },
        { name: 'Student loan payment', amount: 162, day: 28, cat: 'Debt payments', autopay: true },
      ]
    : bills.map((b, i) => ({ name: String(b.name ?? 'Bill'), amount: Number(b.amount ?? 0), day: ruleDay(billRule(b)) ?? ((i * 7) % 28) + 1, cat: '', autopay: !!b.autopay, rrule: billRule(b) }));
  const billDays = isObj(answers.rituals) ? Number(answers.rituals.billDays ?? 3) : 3;
  for (const b of billSource) {
    // The next date the bill's own schedule gives (Rust's computed "Next date"); a sample bill's day of the month.
    const rule = 'rrule' in b && b.rrule ? b.rrule : '';
    const next = (rule && nextOccurrence(rule, localDay(env.now - DAY))) || nextMonthDay(env.now, b.day);
    env.row(recurring, {
      Name: c.text(b.name),
      Amount: c.money(b.amount, currency),
      Schedule: c.recurrence(('rrule' in b && b.rrule) || `FREQ=MONTHLY;BYMONTHDAY=${b.day}`, next),
      'Next date': c.date(next),
      Account: c.rel([checking]),
      Category: c.rel([catIds[b.cat] ?? null]),
      Autopay: c.check(b.autopay),
      'Reminder days': c.num(billDays),
      Kind: sel('Bill'),
    }, { sample: false });
  }
  // money-hq.json `bill_reminders`: one per bill with a schedule, local 9 AM `billDays` before it is due.
  templateReminders(env, 'bill_reminders', recurring.id);

  // The emergency-fund goal is always there (money-hq.json `goals` rows: months × starter fund).
  const em = isObj(answers.emergency) ? answers.emergency : {};
  const efMonths = Number(em.months ?? 6) || 6;
  const efStarter = Number(em.starter ?? 1000) || 1000;
  env.row(goals, { Name: c.text('Emergency fund'), Kind: sel('Emergency'), Target: c.money(env.sample ? efMonths * 3200 : Math.round(efMonths * efStarter), currency), Saved: c.money(env.sample ? 14800 : Number(em.current ?? 0), currency), Priority: sel('High'), Progress: c.progress(env.sample ? 14800 / (efMonths * 3200) : 0) }, { icon: lucide('life-buoy'), sample: false });
  const userGoals = listOf(answers.goals);
  const goalSource = env.sample && !userGoals.length ? [{ name: 'Lisbon trip', target: 3200, saved: 2100, date: 120 }, { name: 'Car replacement', target: 12000, saved: 3400, date: 700 }, { name: 'Holidays & gifts', target: 900, saved: 640, date: 28 }] : userGoals.map((g) => ({ name: String(g.name ?? 'Goal'), target: Number(g.target ?? 0), saved: 0, date: 365 }));
  for (const g of goalSource) env.row(goals, { Name: c.text(g.name), Kind: sel('Sinking'), Target: c.money(g.target, currency), 'Target date': c.date(isoDay(env.now + g.date * DAY)), Saved: c.money(g.saved, currency), Priority: sel('Medium'), Progress: c.progress(g.target ? g.saved / g.target : 0) }, { sample: false });

  if (env.sample) {
    await env.step('Adding 6 months of sample transactions');
    sampleTransactions(env, txns, { catIds, checking, card, currency });
    for (let m = 11; m >= 0; m--) {
      const d = new Date(env.now);
      const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - m, 1));
      const assets = 52_000 + (11 - m) * 1_450 + Math.sin(m) * 900;
      const liab = 15_400 - (11 - m) * 210;
      env.row(networth, { Month: c.text(month.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })), Date: c.date(isoDay(month.getTime())), Assets: c.money(Math.round(assets), currency), Liabilities: c.money(Math.round(liab), currency), 'Net worth': c.money(Math.round(assets - liab), currency), Source: sel('Auto') });
    }
    if (budgets) {
      const month = isoDay(Date.UTC(new Date(env.now).getUTCFullYear(), new Date(env.now).getUTCMonth(), 1));
      for (const cat of CATEGORIES) if (cat.target) env.row(budgets, { Line: c.text(`${month.slice(0, 7)} · ${cat.name}`), Month: c.date(month), Category: c.rel([catIds[cat.name]]), Assigned: c.money(cat.target, currency) });
    }
    if (subs) sampleSubscriptions(env, subs, currency);
  }
  for (const h of [accounts, categories, payees, txns, recurring, goals, networth, ...(budgets ? [budgets] : []), ...(subs ? [subs] : []), ...(rules ? [rules] : [])]) if (!ctx.seeding) env.db.emitChanged(ctx, h.id);
}

/** A bill's rule from the wizard (`schedule`: a rule string or `{ rrule }`), or '' when it has none. */
/** The day of the month a monthly rule falls on (`BYMONTHDAY=12` is 12), or null. */
function ruleDay(rule: string): number | null {
  const m = /BYMONTHDAY=(\d{1,2})/i.exec(rule);
  return m ? Number(m[1]) : null;
}

function billRule(b: Record<string, unknown>): string {
  if (typeof b.schedule === 'string') return b.schedule.trim();
  return isObj(b.schedule) && typeof b.schedule.rrule === 'string' ? b.schedule.rrule.trim() : '';
}

// money-hq.json's databases that sit around the ledger (made by both the delegated and the standalone path).

function payeesDb(env: Env, categoriesId: Id): DbHandle {
  return env.database('payees', { title: 'Payees', icon: lucide('receipt'), props: [P.title('Name', 'payee.name'), P.text('Aliases', 'payee.aliases'), P.rel('Default category', categoriesId, 'payee.default_category', 'one'), P.text('Icon', 'payee.icon')], firstView: { name: 'All payees', layout: 'table' } });
}

function budgetsDb(env: Env, categoriesId: Id, currency: string): DbHandle {
  return env.database('budgets', {
    title: 'Budgets',
    icon: lucide('chart-column'),
    description: 'One row per month and category: what you assigned, what you spent and what is left.',
    props: [P.title('Line', 'budget.name'), P.date('Month', 'budget.month'), P.rel('Category', categoriesId, 'budget.category', 'one'), P.money('Assigned', 'budget.assigned', currency)],
    firstView: { name: 'This month', layout: 'table' },
  });
}

function networthDb(env: Env, currency: string): DbHandle {
  const networth = env.database('networth', {
    title: 'Net worth snapshots',
    icon: lucide('trending-up'),
    description: 'A snapshot is taken on the first unlock of each month.',
    props: [P.title('Month'), P.date('Date', 'nw.date'), P.money('Assets', 'nw.assets', currency), P.money('Liabilities', 'nw.liabilities', currency), P.money('Net worth', 'nw.net', currency), P.select('Source', ['Auto', 'Manual'], 'nw.source')],
    firstView: { name: 'History', layout: 'table' },
  });
  env.view(networth, 'Trend', 'chart', { chart: { type: 'area', x: { prop: networth.props.Date.id, bucket: 'month' }, y: [{ agg: 'sum', prop: networth.props['Net worth'].id }] } });
  return networth;
}

function subscriptionsDb(env: Env, currency: string): DbHandle {
  return env.database('subscriptions', {
    title: 'Subscriptions',
    icon: lucide('tv'),
    props: [P.title('Service', 'sub.name'), P.money('Amount', 'sub.amount', currency), P.select('Cycle', ['Monthly', 'Yearly', 'Weekly', 'Quarterly'], 'sub.cycle'), P.date('Next charge', 'sub.next'), P.select('Status', [{ name: 'Active', color: 'green' }, { name: 'Trial', color: 'blue' }, { name: 'Cancelled', color: 'gray' }], 'sub.status'), P.rating('Value', 'sub.rating'), P.url('Cancel URL', 'sub.cancel_url')],
    firstView: { name: 'Active', layout: 'table' },
  });
}

function sampleSubscriptions(env: Env, subs: DbHandle, currency: string): void {
  const list: [string, number, string, number][] = [['Streaming bundle', 22.99, 'Monthly', 3], ['Music', 11.99, 'Monthly', 20], ['Cloud storage', 2.99, 'Monthly', 9], ['Climbing gym', 39, 'Monthly', 18], ['News', 99, 'Yearly', 41], ['Password manager', 36, 'Yearly', 12]];
  for (const [name, amt, cycle, day] of list) env.row(subs, { Service: c.text(name), Amount: c.money(amt, currency), Cycle: sel(cycle), 'Next charge': c.date(cycle === 'Yearly' ? isoDay(env.now + day * DAY) : nextMonthDay(env.now, day)), Status: sel('Active'), Value: c.rating(3 + (day % 3)) });
}

function rulesDb(env: Env, categoriesId: Id): DbHandle {
  return env.database('rules', {
    title: 'Rules',
    icon: lucide('settings'),
    description: 'Categorisation rules applied to imports, in priority order.',
    props: [P.title('Name', 'rule.name'), P.text('Match text', 'rule.match'), P.select('Field', ['Payee', 'Description', 'Amount'], 'rule.field'), P.rel('Category', categoriesId, 'rule.category', 'one'), P.text('Rename payee to', 'rule.rename'), P.num('Priority', 'rule.priority'), P.check('Enabled', 'rule.enabled')],
    firstView: { name: 'All rules', layout: 'table' },
  });
}

function nextMonthDay(now: number, day: number): string {
  const d = new Date(now);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), Math.min(28, Math.max(1, day)));
  if (t < Math.floor(now / DAY) * DAY) t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(28, Math.max(1, day)));
  return isoDay(t);
}

function sampleTransactions(env: Env, txns: DbHandle, x: { catIds: Record<string, Id>; checking: Id | null; card: Id | null; currency: string }) {
  const rnd = prng(20261126);
  const amt = (lo: number, hi: number) => Math.round((lo + rnd() * (hi - lo)) * 100) / 100;
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const today = Math.floor(env.now / DAY) * DAY;
  const add = (daysAgo: number, desc: string, cat: string | null, amount: number, acct: Id | null, cleared = true) => {
    if (daysAgo < 0) return;
    env.row(txns, {
      Description: c.text(desc),
      Date: c.date(isoDay(today - daysAgo * DAY)),
      Amount: c.money(amount, x.currency),
      Account: c.rel([acct]),
      Category: cat ? c.rel([x.catIds[cat]]) : null,
      Cleared: sel(daysAgo < 3 ? 'Uncleared' : cleared ? (daysAgo > 14 ? 'Reconciled' : 'Cleared') : 'Uncleared'),
      Source: sel('Import'),
    });
  };
  for (let m = 5; m >= 0; m--) {
    const base = m * 30;
    add(base + 25, 'Payroll — Northwind Labs', 'Salary', 3425, x.checking);
    add(base + 10, 'Payroll — Northwind Labs', 'Salary', 3425, x.checking);
    add(base + 25, 'Rent — Maple Court Apt 4B', 'Rent', -2150, x.checking);
    add(base + 21, 'Home & auto insurance', 'Insurance', -185, x.checking);
    add(base + 14, 'City Power & Water', 'Utilities', -amt(128, 196), x.checking);
    add(base + 12, 'Fiber internet', 'Phone & internet', -54.99, x.checking);
    add(base + 4, 'Phone plan', 'Phone & internet', -45, x.checking);
    add(base + 23, 'Streaming bundle', 'Subscriptions', -22.99, x.card);
    add(base + 6, 'Music', 'Subscriptions', -11.99, x.card);
    add(base + 8, 'Climbing gym', 'Subscriptions', -39, x.card);
    add(base + 1, 'Transfer to brokerage', 'Investing', -700, x.checking);
    add(base + 2, 'Savings transfer', 'Emergency fund', -400, x.checking);
    add(base + 28, 'Student loan payment', 'Debt payments', -162, x.checking);
    add(base + 3, 'Savings interest', 'Interest', amt(38, 52), x.checking);
    for (let i = 0; i < 7; i++) add(base + Math.floor(rnd() * 30), pick(['Green Basket Market', 'Corner Grocer', 'Farmers market', 'Wholesale Club']), 'Groceries', -amt(32, 128), x.card);
    for (let i = 0; i < 5; i++) add(base + Math.floor(rnd() * 30), pick(['Osteria Lumen', 'Pho 88', 'Blue Door Coffee', 'Taqueria Sol', 'Sushi Kame']), 'Dining out', -amt(12, 86), x.card);
    for (let i = 0; i < 4; i++) add(base + Math.floor(rnd() * 30), pick(['Metro card top-up', 'Fuel — Shell', 'Rideshare', 'Parking']), 'Transport', -amt(14, 68), x.card);
    for (let i = 0; i < 2; i++) add(base + Math.floor(rnd() * 30), pick(['Hardware store', 'Bookshop', 'Outdoor gear', 'Home goods']), 'Shopping', -amt(24, 160), x.card);
    if (rnd() < 0.6) add(base + Math.floor(rnd() * 30), pick(['Pharmacy', 'Dentist co-pay', 'Physio session']), 'Health', -amt(18, 120), x.card);
    if (m % 2 === 0) add(base + 15, 'Logo design — Acme Bakery', 'Freelance', amt(450, 1200), x.checking);
    // a few uncategorised imports near today
    if (m === 0) for (let i = 0; i < 4; i++) add(Math.floor(rnd() * 6), pick(['POS 4471 MKT ST', 'SQ *KIOSK 22', 'AMZN MKTP US*2K', 'PAYPAL *LOCALSHOP']), null, -amt(9, 64), x.card, false);
  }
}

// ───────────────────────────────────────────────────────────────────────────── Portfolio

export const SAMPLE_HOLDINGS: { ticker: string; name: string; cls: string; region: string; type: string; er: number; qty: number; cost: number; price: number }[] = [
  { ticker: 'EMPX:XNAS', name: 'Empyrean Total Market ETF', cls: 'US equity', region: 'US', type: 'ETF', er: 0.0003, qty: 120, cost: 182.4, price: 214.6 },
  { ticker: 'NOVA:XNAS', name: 'Nova Semiconductors', cls: 'US equity', region: 'US', type: 'Stock', er: 0, qty: 35, cost: 96.1, price: 141.25 },
  { ticker: 'ORBT:XNYS', name: 'Orbit Logistics', cls: 'US equity', region: 'US', type: 'Stock', er: 0, qty: 60, cost: 41.7, price: 38.9 },
  { ticker: 'KITE:XNAS', name: 'Kite International Developed ETF', cls: 'Intl developed', region: 'Developed ex-US', type: 'ETF', er: 0.0007, qty: 210, cost: 48.2, price: 53.4 },
  { ticker: 'LUMA:XNYS', name: 'Luma Emerging Markets ETF', cls: 'Emerging', region: 'Emerging', type: 'ETF', er: 0.0011, qty: 140, cost: 39.9, price: 42.15 },
  { ticker: 'VOLT:XNAS', name: 'Volt Aggregate Bond ETF', cls: 'Bonds', region: 'US', type: 'ETF', er: 0.0004, qty: 260, cost: 72.3, price: 71.1 },
  { ticker: 'BRIX:XNYS', name: 'Brix Real Estate Fund', cls: 'REIT', region: 'US', type: 'Fund', er: 0.0062, qty: 55, cost: 88.4, price: 92.7 },
  { ticker: 'ZENO:CRYPTO', name: 'Zeno', cls: 'Crypto', region: 'Global', type: 'Crypto', er: 0, qty: 0.42, cost: 21_400, price: 27_850 },
];

const TARGETS: Record<string, [string, number][]> = {
  three_fund: [['US equity', 0.6], ['Intl developed', 0.25], ['Emerging', 0.05], ['Bonds', 0.1]],
  sixty_forty: [['US equity', 0.42], ['Intl developed', 0.18], ['Bonds', 0.4]],
  age_based: [['US equity', 0.55], ['Intl developed', 0.17], ['Emerging', 0.05], ['Bonds', 0.23]],
  all_equity: [['US equity', 0.7], ['Intl developed', 0.2], ['Emerging', 0.1]],
  custom: [],
};

/** portfolio.json's asset-class keys (`targets.custom[].class`) and the names the Investments pages use. */
const CLASS_LABEL: Record<string, string> = { us_equity: 'US equity', intl_developed: 'Intl developed', emerging: 'Emerging', bonds: 'Bonds', inflation_linked: 'Inflation-linked', reit: 'REIT', cash: 'Cash', crypto: 'Crypto', other: 'Other' };

/** The target allocation your answers set (portfolio.json `targets`: a preset, or your own classes in whole percents). */
function targetAllocation(answers: Record<string, unknown>): [string, number][] {
  const targetAnswer = isObj(answers.targets) ? answers.targets : { preset: answers.targets };
  const target = typeof targetAnswer.preset === 'string' ? targetAnswer.preset : 'three_fund';
  const custom = (Array.isArray(targetAnswer.custom) ? targetAnswer.custom : [])
    .filter(isObj)
    .map((r): [string, number] => [CLASS_LABEL[String(r.class)] ?? 'Other', (Number(r.target) || 0) / 100])
    .filter(([, v]) => v > 0);
  return target === 'custom' ? custom : (TARGETS[target] ?? TARGETS.three_fund);
}

export async function installPortfolio(env: Env): Promise<void> {
  const { ctx, answers } = env;
  await env.step('Writing your Investment Policy Statement');
  // portfolio.json `ips` and `rebalance` name your goal, horizon, preset and bands: written from their desktop
  // templates after setup (mock/rustPages), so a tune-up rewrites exactly what desktop rewrites.
  env.page('ips', { title: 'Investment Policy Statement', icon: lucide('scroll-text'), blocks: [] });
  env.page('rebalance', { title: 'Rebalance planner', icon: lucide('scale'), blocks: [] });
  env.page('review', { title: 'Annual investing review', icon: lucide('search'), blocks: md(`- [ ] Re-read the Investment Policy Statement\n- [ ] Check allocation against targets and bands\n- [ ] Review fees and expense ratios\n- [ ] Confirm contributions (employer match, IRA, HSA limits)\n- [ ] Look for tax-loss harvesting opportunities in taxable accounts\n- [ ] Update beneficiaries\n- [ ] Sign and date the IPS again\n> [!note] ${FINANCE_DISCLAIMER}`) });

  if (provisioned(env, 'portfolio.provision', { accounts: 'inv_accounts', securities: 'securities', txns: 'inv_txns', targets: 'targets' })) {
    await env.step('Setting up accounts, securities and targets');
    await env.step('Adding holdings and dividends');
    // portfolio.json's other databases, next to the ones the finance mock made.
    const secId = env.inst.keyMap.securities;
    const acctId = env.inst.keyMap.inv_accounts;
    const made: DbHandle[] = [];
    if (secId && acctId) made.push(...lotsAndHoldings(env, secId, acctId));
    if (env.on('watchlist')) made.push(watchlistDb(env));
    if (secId && acctId) made.push(dividendsDb(env, secId, acctId));
    // portfolio.json's target classes for your preset and bands, as desktop makes them with or without sample data
    // (the accounts are the finance mock's setup accounts); the demo's sample classes stand for its answers.
    const answerRows = portfolioAnswerRows(answers);
    const targets = answerRows.filter((r) => r.db === 'targets');
    if (ctx.seeding) keepRowKeys(env.inst, adoptSampleTargets(ctx, env, targets));
    else keepRowKeys(env.inst, addPortfolioRows(ctx, env.db, env.inst.keyMap, targets));
    // Your accounts are the finance mock's setup accounts; a sample account stands for the one it replaces.
    keepRowKeys(env.inst, adoptAccounts(ctx, env, answerRows.filter((r) => r.db === 'inv_accounts')));
    reviewRitual(env);
    for (const h of made) if (!ctx.seeding) env.db.emitChanged(ctx, h.id);
    return;
  }

  await env.step('Creating Investment accounts');
  const accts = env.database('inv_accounts', {
    title: 'Investment accounts',
    icon: lucide('landmark'),
    props: [P.title('Name'), P.text('Broker'), P.select('Type', ['401k', '403b', 'IRA', 'Roth IRA', 'HSA', 'Taxable', '529', 'Crypto'], 'acct.type'), P.select('Tax treatment', ['Taxable', 'Tax-deferred', 'Tax-free']), P.select('Currency', ['USD'], 'acct.currency')],
    firstView: { name: 'Accounts', layout: 'table' },
  });
  const typeLabel: Record<string, string> = { '401k': '401k', '403b': '403b', ira: 'IRA', roth_ira: 'Roth IRA', hsa: 'HSA', taxable: 'Taxable', '529': '529', crypto: 'Crypto' };
  const taxLabel: Record<string, string> = { taxable: 'Taxable', deferred: 'Tax-deferred', free: 'Tax-free' };
  const acctList = env.sample
    ? [{ name: 'Brokerage', broker: 'Harbor Invest', type: 'taxable', tax: 'taxable' }, { name: 'Roth IRA', broker: 'Harbor Invest', type: 'roth_ira', tax: 'free' }, { name: 'Crypto wallet', broker: 'Self-custody', type: 'crypto', tax: 'taxable' }]
    : listOf(answers.accounts).map((a) => ({ name: String(a.name ?? 'Account'), broker: String(a.broker ?? ''), type: String(a.type ?? 'taxable'), tax: String(a.taxTreatment ?? 'taxable') }));
  const acctIds = acctList.map((a) => env.row(accts, { Name: c.text(a.name), Broker: c.text(a.broker), Type: sel(typeLabel[a.type] ?? 'Taxable'), 'Tax treatment': sel(taxLabel[a.tax] ?? 'Taxable'), Currency: sel('USD') }, { sample: false }));

  await env.step('Creating Securities and transactions');
  const secs = env.database('securities', {
    title: 'Securities',
    icon: lucide('bookmark'),
    props: [P.title('Name'), P.ticker('Ticker', 'sec.ticker'), P.select('Asset class', ['US equity', 'Intl developed', 'Emerging', 'Bonds', 'Inflation-linked', 'REIT', 'Cash', 'Crypto', 'Other'], 'sec.class'), P.text('Region'), P.select('Type', ['Stock', 'ETF', 'Fund', 'Crypto', 'Bond']), P.num('Expense ratio', 'sec.expense_ratio', 'percent'), P.money('Last price', 'sec.price'), P.date('Price as-of')],
    firstView: { name: 'All securities', layout: 'table' },
  });
  const tx = env.database('inv_txns', {
    title: 'Investment transactions',
    icon: lucide('repeat'),
    props: [P.title('Memo'), P.date('Date', 'inv.date'), P.select('Type', [{ name: 'Buy', color: 'green' }, { name: 'Sell', color: 'red' }, { name: 'Dividend', color: 'blue' }, { name: 'Contribution', color: 'purple' }, { name: 'Fee', color: 'gray' }], 'inv.type'), P.rel('Security', secs.id, 'inv.security', 'one'), P.rel('Account', accts.id, 'inv.account', 'one'), P.num('Quantity', 'inv.qty'), P.money('Price', 'inv.price'), P.money('Amount', 'inv.amount'), P.money('Fees', 'inv.fees')],
    firstView: { name: 'All transactions', layout: 'table' },
  });
  const targets = env.database('targets', {
    title: 'Target allocation',
    icon: lucide('target'),
    props: [P.title('Asset class', 'alloc.class'), P.num('Target', 'alloc.target', 'percent'), P.num('Band (abs)', 'alloc.band_abs', 'percent'), P.num('Band (rel)', 'alloc.band_rel', 'percent'), P.num('Current', 'alloc.current', 'percent'), P.num('Drift', 'alloc.drift', 'percent'), P.select('Status', [{ name: 'In band', color: 'green' }, { name: 'Outside band', color: 'orange' }])],
    firstView: { name: 'Targets', layout: 'table' },
  });
  const [lots, holdings] = lotsAndHoldings(env, secs.id, accts.id);
  const watch = env.on('watchlist') ? watchlistDb(env) : null;
  const divs = dividendsDb(env, secs.id, accts.id);

  // current weights for the sample (to compute drift)
  const total = env.sample ? SAMPLE_HOLDINGS.reduce((s, h) => s + h.qty * h.price, 0) : 0;
  const byClass: Record<string, number> = {};
  if (env.sample) for (const h of SAMPLE_HOLDINGS) byClass[h.cls] = (byClass[h.cls] ?? 0) + (h.qty * h.price) / total;
  for (const [cls, t] of targetAllocation(answers)) {
    const cur = byClass[cls] ?? 0;
    const drift = env.sample ? cur - t : 0;
    env.row(targets, { 'Asset class': c.text(cls), Target: c.num(t), 'Band (abs)': c.num(0.05), 'Band (rel)': c.num(0.25), Current: env.sample ? c.num(Math.round(cur * 1000) / 1000) : null, Drift: env.sample ? c.num(Math.round(drift * 1000) / 1000) : null, Status: sel(Math.abs(drift) > 0.05 ? 'Outside band' : 'In band') }, { sample: false });
  }

  if (env.sample) {
    await env.step('Adding 8 sample holdings');
    const rnd = prng(8);
    SAMPLE_HOLDINGS.forEach((h, i) => {
      const sid = env.row(secs, { Name: c.text(h.name), Ticker: c.ticker(h.ticker), 'Asset class': sel(h.cls), Region: c.text(h.region), Type: sel(h.type), 'Expense ratio': c.num(h.er), 'Last price': c.money(h.price), 'Price as-of': c.date(isoDay(env.now)) });
      const acct = h.cls === 'Crypto' ? acctIds[2] : i % 3 === 1 ? acctIds[1] : acctIds[0];
      const lots = h.cls === 'Crypto' ? 1 : 2;
      for (let l = 0; l < lots; l++) {
        const q = lots === 1 ? h.qty : l === 0 ? Math.round(h.qty * 0.6 * 100) / 100 : Math.round(h.qty * 0.4 * 100) / 100;
        const price = Math.round(h.cost * (l === 0 ? 0.94 : 1.06) * 100) / 100;
        const days = 400 - l * 160 - Math.floor(rnd() * 60);
        env.row(tx, { Memo: c.text(`Buy ${h.ticker.split(':')[0]}`), Date: c.date(isoDay(env.now - days * DAY)), Type: sel('Buy'), Security: c.rel([sid]), Account: c.rel([acct]), Quantity: c.num(q), Price: c.money(price), Amount: c.money(-q * price), Fees: c.money(0) });
      }
      if (h.type === 'ETF' || h.cls === 'REIT') {
        for (let q = 0; q < 4; q++) {
          const amount = Math.round(h.qty * h.price * (h.cls === 'Bonds' ? 0.009 : h.cls === 'REIT' ? 0.011 : 0.0042) * 100) / 100;
          const date = isoDay(env.now - (20 + q * 91) * DAY);
          env.row(divs, { Memo: c.text(`${h.ticker.split(':')[0]} dividend`), Date: c.date(date), Security: c.rel([sid]), Amount: c.money(amount), Account: c.rel([acct]) });
          env.row(tx, { Memo: c.text(`${h.ticker.split(':')[0]} dividend`), Date: c.date(date), Type: sel('Dividend'), Security: c.rel([sid]), Account: c.rel([acct]), Amount: c.money(amount) });
        }
      }
    });
  }
  reviewRitual(env);
  for (const h of [accts, secs, tx, lots, holdings, targets, ...(watch ? [watch] : []), divs]) if (!ctx.seeding) env.db.emitChanged(ctx, h.id);
}

/**
 * portfolio.json `review_ritual`: a yearly reminder on the review page, first a year from today at 10:00 local
 * (`at: @today+1y`).
 */
function reviewRitual(env: Env): void {
  ritualReminders(env, ritualsFor('portfolio', env.inst.keyMap, env.inst.rootPageId, env.now));
}

/** Lots and Holdings: positions Ultranote works out from the investment transactions (read-only on desktop). */
function lotsAndHoldings(env: Env, securitiesId: Id, accountsId: Id): [DbHandle, DbHandle] {
  const lots = env.database('lots', {
    title: 'Lots',
    icon: lucide('brick-wall'),
    description: 'Computed by Ultranote from investment transactions (read-only).',
    props: [P.title('Name', 'lot.name'), P.rel('Security', securitiesId, 'lot.security', 'one'), P.rel('Account', accountsId, 'lot.account', 'one'), P.date('Acquired', 'lot.acquired'), P.num('Quantity', 'lot.qty'), P.money('Cost basis', 'lot.basis'), P.text('Term', 'lot.term'), P.money('Unrealised', 'lot.unrealized')],
    firstView: { name: 'All lots', layout: 'table' },
  });
  const holdings = env.database('holdings', {
    title: 'Holdings',
    icon: lucide('briefcase'),
    description: 'Computed view of positions by security.',
    props: [P.title('Name', 'hold.name'), P.rel('Security', securitiesId, 'hold.security', 'one'), P.num('Quantity', 'hold.qty'), P.money('Value', 'hold.value'), P.num('Weight', 'hold.weight', 'percent'), P.money('Today', 'hold.day')],
    firstView: { name: 'All holdings', layout: 'table' },
  });
  return [lots, holdings];
}

function watchlistDb(env: Env): DbHandle {
  const watch = env.database('watchlist', {
    title: 'Watchlist',
    icon: lucide('eye'),
    props: [P.title('Name', 'watch.name'), P.ticker('Ticker', 'watch.ticker'), P.money('Alert above', 'watch.alert_above'), P.money('Alert below', 'watch.alert_below'), P.num('Alert % move', 'watch.alert_pct', 'percent')],
    firstView: { name: 'Watchlist', layout: 'table' },
  });
  for (const w of listOf(env.answers.watchlist)) {
    const ticker = String(w.ticker ?? '').trim();
    if (!ticker) continue;
    const n = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(v));
    env.row(watch, { Name: c.text(ticker), Ticker: c.ticker(ticker), 'Alert above': c.money(n(w.alertAbove)), 'Alert below': c.money(n(w.alertBelow)), 'Alert % move': c.num(n(w.alertPct)) }, { sample: false });
  }
  return watch;
}

function dividendsDb(env: Env, securitiesId: Id, accountsId: Id): DbHandle {
  const divs = env.database('dividends', {
    title: 'Dividends',
    icon: lucide('hand-coins'),
    props: [P.title('Memo', 'div.name'), P.date('Date', 'div.date'), P.rel('Security', securitiesId, 'div.security', 'one'), P.money('Amount', 'div.amount'), P.rel('Account', accountsId, 'div.account', 'one'), P.select('Kind', ['Qualified', 'Ordinary', 'Reinvested'], 'div.kind')],
    firstView: { name: 'All dividends', layout: 'table' },
  });
  env.view(divs, 'By month', 'chart', { chart: { type: 'bar', x: { prop: divs.props.Date.id, bucket: 'month' }, y: [{ agg: 'sum', prop: divs.props.Amount.id }] } });
  return divs;
}

// ───────────────────────────────────────────────────────────────────────────── Tax Organizer

const DOCS: { doc: string; issuer: string; for: string; by: string; when?: string }[] = [
  { doc: 'W-2', issuer: 'Northwind Labs', for: 'Wages', by: '01-31', when: 'employment' },
  { doc: '1099-NEC', issuer: 'Acme Bakery', for: 'Self-employment income', by: '01-31', when: 'self_employment' },
  { doc: '1099-INT', issuer: 'Harbor Savings', for: 'Interest', by: '01-31', when: 'interest' },
  { doc: '1099-DIV', issuer: 'Harbor Invest', for: 'Dividends', by: '02-15', when: 'dividends' },
  { doc: '1099-B', issuer: 'Harbor Invest', for: 'Brokerage sales', by: '02-15', when: 'brokerage' },
  { doc: '1099-DA', issuer: 'Exchange', for: 'Crypto sales', by: '02-15', when: 'crypto' },
  { doc: '1098', issuer: 'Mortgage lender', for: 'Mortgage interest', by: '01-31' },
  { doc: '1098-E', issuer: 'Federal Loan Servicing', for: 'Student loan interest', by: '01-31' },
  { doc: '5498', issuer: 'Harbor Invest', for: 'IRA contributions', by: '05-31' },
  { doc: 'Property tax statement', issuer: 'County assessor', for: 'Itemized deductions', by: '01-31' },
];

export async function installTax(env: Env): Promise<void> {
  const { ctx, answers } = env;
  const j = isObj(answers.jurisdiction) ? answers.jurisdiction : {};
  const year = Number(j.year ?? new Date(env.now).getUTCFullYear());
  const income = Array.isArray(answers.income) ? (answers.income as string[]) : ['employment'];
  const se = income.includes('self_employment');
  const payments = isObj(answers.payments) ? answers.payments : {};
  // tax-organizer.json `estimates` rows: the pack's periods, for self-employment income or expected estimated payments.
  const estimating = se || payments.expectEstimated === true;
  const disclaimer = '> [!note] Estimates for planning. This is not a filed return; check figures with the IRS or a tax professional.';

  // Outside the US the app is the Generic organizer (tax-organizer.json `when`): no estimator, quarterly, year-end or
  // retention pages, no estimated payments (r1-apps-r4#2).
  await env.step(env.on('estimator') ? 'Creating the estimator' : 'Creating your organizer');
  if (env.on('estimator')) env.page('estimator', { title: 'Estimator', icon: lucide('calculator'), blocks: md(`Pulls figures from Money and Investments when installed; each pulled figure needs your confirmation.\n## How it is calculated\nEvery line of the estimate is listed with its source.\n## Scenarios\n- +$5,000 self-employment income\n- +$X retirement contribution\n${disclaimer}`) });
  if (env.on('quarterly')) env.page('quarterly', { title: 'Quarterly payments', icon: lucide('calendar'), blocks: md(`Estimated payments for tax year ${year}: April 15 · June 15 · September 15 · January 15.\n- [ ] Q1 paid\n- [ ] Q2 paid\n- [ ] Q3 paid\n- [ ] Q4 paid\n${disclaimer}`) });
  // tax-organizer.json `packet` names your filing status and dependents: written from its desktop template after setup.
  if (env.on('packet')) env.page('packet', { title: 'Preparer packet', icon: lucide('package'), blocks: [] });
  if (env.on('year_end')) env.page('year_end', { title: 'Year-end planning checklist', icon: lucide('circle-check'), blocks: md(`- [ ] Max out retirement contributions you planned\n- [ ] Use HSA / FSA balances\n- [ ] Bunch charitable gifts if close to itemizing\n- [ ] Review unrealized losses (December)\n- [ ] Confirm Q4 estimated payment\n${disclaimer}`) });
  if (env.on('retention')) env.page('retention', { title: 'Record retention guide', icon: lucide('archive'), blocks: md('| Record | Keep for |\n|---|---|\n| Returns and supporting documents | 3 years after filing |\n| Records for unreported income > 25% | 6 years |\n| Property and investment basis records | Until 3 years after you sell |\n| Employment tax records | 4 years |') });

  // The country decides US or Generic tables (r3-x-taxseed: outside the US no Estimated payments, US forms or titles).
  const country = String((isObj(j) ? j.country : undefined) ?? 'US').toUpperCase();
  // The tax year the answers name, as desktop builds the tables for `answers.jurisdiction_year`.
  const answeredYear = Number.isInteger(j.year) && (j.year as number) > 1900 ? (j.year as number) : undefined;
  const delegated = provisioned(env, 'tax.provision', { documents: 'documents', deductions: 'deductions', payments: 'estimates' }, { country, ...(answeredYear ? { year: answeredYear } : {}) });
  if (delegated) {
    await env.step('Building your document checklist');
    // The forms the pack selects and last year's return, with or without sample data, as Rust makes the template rows
    // and the sample rows together (r3-apps#2 review); a sample form of the same name is that row.
    packDocuments(env);
    await env.step(country === 'US' ? 'Setting up deductions and estimated payments' : 'Setting up deductions and deadlines');
    const deadlines = taxDeadlines(env);
    // The Generic organizer's sample deadlines, as crates/emp-store's sample generator makes them.
    if (env.sample && country !== 'US') {
      env.row(deadlines, { Deadline: c.text('Property tax installment'), Date: c.date(isoDay(env.now + 10 * DAY)), Kind: sel('Local') });
      env.row(deadlines, { Deadline: c.text('Send receipts to your accountant'), Date: c.date(isoDay(env.now + 2 * DAY)), Kind: sel('Personal') });
    }
    // tax-organizer.json `estimates` rows (the pack's periods) for self-employment or expected estimated payments; the
    // US sample set's period of the same name is that row.
    if (estimating && env.inst.keyMap.estimates) {
      const periods = estimatePeriods(answers).map((p) => ({ db: 'estimates', key: p, title: p }));
      keepRowKeys(env.inst, writeTitled(env, periods, (titles) => addEstimateRows(ctx, env.db, env.inst.keyMap.estimates, answers, titles)));
    }
    const mileage = env.on('mileage') ? mileageDb(env) : null;
    taxReminders(env);
    for (const h of [deadlines, ...(mileage ? [mileage] : [])]) if (!ctx.seeding) env.db.emitChanged(ctx, h.id);
    return;
  }

  await env.step('Building your document checklist');
  const docs = env.database('documents', {
    title: 'Document checklist',
    icon: lucide('file-text'),
    props: [P.title('Document'), P.text('Issuer'), P.text('For'), P.date('Expected by', 'doc.expected'), P.status('Status', [{ name: 'Expected', color: 'gray', group: 'todo' }, { name: 'Received', color: 'blue', group: 'in_progress' }, { name: 'Reviewed', color: 'purple', group: 'in_progress' }, { name: 'Sent to preparer', color: 'green', group: 'complete' }, { name: 'N/A', color: 'brown', group: 'complete' }], 'doc.status'), P.files('File'), P.money('Amount summary'), P.text('Notes'), P.date('Keep until')],
    firstView: { name: 'Checklist', layout: 'table' },
  });
  env.view(docs, 'By status', 'board', { groupBy: { prop: docs.props.Status.id } });
  // The US forms only in the US (as Rust: the Generic organizer has no forms).
  const relevant = taxPack(answers).id === 'generic' ? [] : DOCS.filter((d) => !d.when || income.includes(d.when));
  relevant.forEach((d, i) => {
    const status = env.sample ? (i < 3 ? 'Received' : i < 4 ? 'Reviewed' : 'Expected') : 'Expected';
    env.row(docs, { Document: c.text(d.doc), Issuer: c.text(d.issuer), For: c.text(d.for), 'Expected by': c.date(`${year + 1}-${d.by}`), Status: sel(status), 'Keep until': c.date(`${year + 4}-04-15`) }, { sample: false });
  });

  const deductions = env.database('deductions', {
    title: 'Deductions & credits',
    icon: lucide('receipt'),
    // tax-organizer.json's categories; the US-only ones (its options with `when`) only in the US.
    props: [P.title('Description'), P.date('Date'), P.select('Category', TAX_DEDUCTION_CATEGORIES.filter((k) => taxPack(answers).id !== 'generic' || !['salt', 'hsa', 'ira'].includes(k.key)).map((k) => k.name)), P.money('Amount', 'ded.amount'), P.num('Deductible %', undefined, 'percent'), P.files('Receipt'), P.text('Payee'), P.num('Tax year')],
    firstView: { name: 'All deductions', layout: 'table' },
  });
  const estimates = env.database('estimates', {
    title: 'Estimated payments',
    icon: lucide('hand-coins'),
    props: [P.title('Period'), P.date('Due date', 'est.due'), P.money('Suggested', 'est.suggested'), P.money('Paid amount', 'est.paid'), P.date('Paid date'), P.select('Method', ['IRS Direct Pay', 'EFTPS', 'Check', 'Card']), P.select('Status', [{ name: 'Upcoming', color: 'gray' }, { name: 'Due soon', color: 'orange' }, { name: 'Paid', color: 'green' }, { name: 'Late', color: 'red' }])],
    firstView: { name: 'Schedule', layout: 'table' },
  });
  const deadlines = taxDeadlines(env);
  const packPeriods = taxPack(answers).periods;
  const periods = packPeriods.length ? packPeriods : [{ id: 'Q1', due: `${year}-04-15` }, { id: 'Q2', due: `${year}-06-15` }, { id: 'Q3', due: `${year}-09-15` }, { id: 'Q4', due: `${year + 1}-01-15` }];
  if (estimating || env.sample)
    periods.forEach(({ id: q, due: d }, i) => {
      const past = Date.parse(`${d}T00:00:00Z`) < env.now;
      env.row(estimates, { Period: c.text(q), 'Due date': c.date(d), Suggested: c.money(1450), 'Paid amount': past ? c.money(1450) : null, 'Paid date': past ? c.date(isoDay(Date.parse(`${d}T00:00:00Z`) - 3 * DAY)) : null, Method: past ? sel('IRS Direct Pay') : null, Status: sel(past ? 'Paid' : i === 3 ? 'Upcoming' : 'Due soon') }, { sample: false });
    });
  const mileage = env.on('mileage') ? mileageDb(env) : null;
  if (env.sample) {
    await env.step('Adding sample deductions');
    const list: [string, string, number, number][] = [['Food bank donation', 'Charitable gifts', 250, 40], ['Dental crown', 'Medical & dental', 1180, 95], ['Home office chair', 'Home office', 329, 120], ['Design software', 'Business expense', 54.99, 30], ['Animal shelter', 'Charitable gifts', 120, 60]];
    for (const [d, cat, amt, ago] of list) env.row(deductions, { Description: c.text(d), Date: c.date(isoDay(env.now - ago * DAY)), Category: sel(cat), Amount: c.money(amt), 'Deductible %': c.num(1), 'Tax year': c.num(year) });
  }
  taxReminders(env);
  for (const h of [docs, deductions, estimates, deadlines, ...(mileage ? [mileage] : [])]) if (!ctx.seeding) env.db.emitChanged(ctx, h.id);
}

/**
 * tax-organizer.json `deadlines`: the pack's deadlines (US federal 2026: W-2s, 1099-Bs, the return, IRA and HSA
 * contributions, the extension); none for the Generic organizer outside the US.
 */
function taxDeadlines(env: Env): DbHandle {
  const deadlines = env.database('deadlines', {
    title: 'Deadlines',
    icon: lucide('alarm-clock'),
    props: [P.title('Deadline', 'deadline.name'), P.date('Date', 'deadline.date'), P.select('Kind', ['Federal', 'State', 'Local', 'Estimated', 'Personal'], 'deadline.kind'), P.check('Done', 'deadline.done'), P.text('Notes', 'deadline.notes')],
    firstView: { name: 'Upcoming', layout: 'table' },
  });
  // As in Rust: the pack's deadlines, none for the Generic organizer (the deadlines are the ones you add).
  for (const d of taxPack(env.answers).deadlines) env.row(deadlines, { Deadline: c.text(d.name), Date: c.date(d.date), Kind: sel('Federal') }, { sample: false });
  return deadlines;
}

/**
 * tax-organizer.json `documents` rows on the provisioned Document checklist: the forms the pack selects for the
 * answers (none for the Generic organizer), then last year's return (r1-apps-x-taxbackfill). With sample data a sample
 * form of the same name (the US sample set's W-2, 1099-INT …) is that row (adoptSampleRows).
 */
function packDocuments(env: Env): void {
  const id = env.inst.keyMap.documents;
  if (!id) return;
  const forms = packDocumentList(env.answers).map((d) => ({ db: 'documents', key: d.name, title: d.name }));
  keepRowKeys(env.inst, writeTitled(env, forms, (titles) => addPackDocuments(env.ctx, env.db, id, env.answers, new Set(titles))));
}

/**
 * Writes Taxes' answer rows (forms, payment periods), each with the values the answers give: with sample data from the
 * wizard a sample row of the same name steps aside first (r4-apps#1: no sample payments stand in for yours), and the
 * demo's answers are its own sample rows (adoptSampleRows). Returns each row made with its answer row, matched by the
 * title it was written with.
 */
function writeTitled<R extends { db: string; key: string; title: string }>(env: Env, rows: R[], write: (titles: string[]) => Id[]): [R, Id][] {
  const { ctx } = env;
  if (env.sample && !ctx.seeding) setAsideSampleRows(ctx, env.db, env.inst.keyMap, rows);
  const left = env.sample && ctx.seeding ? adoptSampleRows(ctx, env.db, env.inst.keyMap, rows) : rows;
  const ids = write(left.map((r) => r.title));
  const table = ctx.db.table<RowRecord>('db_rows');
  const out: [R, Id][] = [];
  const open = [...left];
  for (const id of ids) {
    const row = table.get(id);
    const dbId = row?.databaseId;
    const title = dbId ? env.db.schema(ctx, dbId).properties.find((p) => p.type === 'title') : undefined;
    const v = row && title ? row.values[title.id] : undefined;
    const text = v?.t === 'text' ? v.v.map((x) => x.text).join('').trim() : '';
    const i = open.findIndex((r) => r.title === text && env.inst.keyMap[r.db] === dbId);
    if (i < 0) continue;
    out.push([open[i], id]);
    open.splice(i, 1);
  }
  return out;
}

/** The documents the pack selects for the answers, then last year's return (tax-organizer.json `documents` rows). */
function packDocumentList(answers: Record<string, unknown>): { name: string; expectedBy?: string; notes?: string }[] {
  return [...taxPack(answers).selectedDocuments, { name: "Last year’s tax return", notes: 'Handy for comparing years and for anything carried over.' }];
}

/** Adds the pack's documents to a Document checklist (`only`: just these titles, for a tune-up that makes them again). */
function addPackDocuments(ctx: MockCtx, db: DbApi, id: Id, answers: Record<string, unknown>, only?: ReadonlySet<string>): Id[] {
  const made: Id[] = [];
  for (const d of packDocumentList(answers)) {
    if (only && !only.has(d.name)) continue;
    const v = docValues(ctx, db, id, d);
    if (v) made.push(db.createRow(ctx, id, { values: v, silent: true }).id);
  }
  return made;
}

/** A pack document's values on the provisioned Document checklist: name, expected by, status Expected, for and notes. */
function docValues(ctx: MockCtx, db: DbApi, id: Id, d: { name: string; expectedBy?: string; notes?: string }): Record<Id, CellValue> | null {
  const props = db.schema(ctx, id).properties;
  const role = (r: string) => props.find((p) => p.role === r)?.id;
  // The finance seed's title property carries no role (it renames the default title), so fall back to the title.
  const name = role('taxdoc.name') ?? props.find((p) => p.type === 'title')?.id;
  const [expected, status, purpose, notes] = [role('taxdoc.expected'), role('taxdoc.status'), role('taxdoc.for'), role('taxdoc.notes')];
  if (!name) return null;
  const values: Record<Id, CellValue> = { [name]: c.text(d.name)! };
  if (expected && d.expectedBy) values[expected] = c.date(d.expectedBy)!;
  if (status) values[status] = { t: 'status', v: 'expected' };
  if (purpose) values[purpose] = c.text('self')!;
  if (notes && d.notes) values[notes] = c.text(d.notes)!;
  return values;
}

/** A pack deadline's values on Deadlines: name, date and kind Federal. */
function deadlineValues(ctx: MockCtx, db: DbApi, id: Id, d: { name: string; date: string }): Record<Id, CellValue> | null {
  const props = db.schema(ctx, id).properties;
  const title = props.find((p) => p.type === 'title')?.id;
  if (!title) return null;
  const date = props.find((p) => p.name === 'Date')?.id;
  const kind = props.find((p) => p.name === 'Kind');
  const federal = ((kind?.config.options as { id: Id; name: string }[] | undefined) ?? []).find((o) => o.name === 'Federal')?.id;
  const values: Record<Id, CellValue> = { [title]: c.text(d.name)! };
  if (date) values[date] = c.date(d.date)!;
  if (kind && federal) values[kind.id] = { t: 'select', v: federal };
  return values;
}

/** A payment period's values on Estimated payments: period and due date. */
function periodValues(ctx: MockCtx, db: DbApi, id: Id, p: { id: string; due: string }): Record<Id, CellValue> | null {
  const props = db.schema(ctx, id).properties;
  const title = props.find((x) => x.type === 'title')?.id;
  if (!title) return null;
  const due = props.find((x) => x.role === 'taxpay.due' || x.role === 'est.due')?.id;
  const values: Record<Id, CellValue> = { [title]: c.text(p.id)! };
  if (due) values[due] = c.date(p.due)!;
  return values;
}

/**
 * The values tax-organizer.json writes for its answer row `r` (a form on the Document checklist, a deadline, a payment
 * period), as setup and a tune-up write them; `null` when the answers make no such row or its database is gone (and
 * for the built-in Document checklist, which the mock fills only when the finance mock is absent).
 */
export function taxRowValues(ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>, answers: Record<string, unknown>, r: { db: string; title: string }): RowValues | null {
  const id = keyMap[r.db];
  const page = id ? ctx.pages.get(id) : undefined;
  if (!id || !page || page.deletedAt) return null;
  let values: Record<Id, CellValue> | null = null;
  if (r.db === 'documents') {
    const d = ctx.services.get('tax.provision') ? packDocumentList(answers).find((x) => x.name === r.title) : undefined;
    values = d ? docValues(ctx, db, id, d) : null;
  } else if (r.db === 'deadlines') {
    const d = taxPack(answers).deadlines.find((x) => x.name === r.title);
    values = d ? deadlineValues(ctx, db, id, d) : null;
  } else if (r.db === 'estimates') {
    const p = periodsOf(answers).find((x) => x.id === r.title);
    values = p ? periodValues(ctx, db, id, p) : null;
  }
  return values ? { values } : null;
}

/**
 * The rows tax-organizer.json makes for the answers, by database key and title: what a tune-up compares with what
 * the app made (fix2c-apps r2 #3: US to Canada takes away the W-2 and the US deadlines, and back brings them again).
 */
export function taxRowTitles(ctx: MockCtx, answers: Record<string, unknown>): Record<string, string[]> {
  const pack = taxPack(answers);
  const income = Array.isArray(answers.income) ? (answers.income as string[]) : ['employment'];
  const documents = ctx.services.get('tax.provision') ? packDocumentList(answers).map((d) => d.name) : pack.id === 'generic' ? [] : DOCS.filter((d) => !d.when || income.includes(d.when)).map((d) => d.doc);
  return { documents, deadlines: pack.deadlines.map((d) => d.name), estimates: estimatePeriods(answers) };
}

/**
 * The estimated-payment periods the answers make rows for (tax-organizer.json `estimates`: the US pack's periods, for
 * self-employment income or expected estimated payments; none outside the US).
 */
export function estimatePeriods(answers: Record<string, unknown>): string[] {
  const pack = taxPack(answers);
  if (pack.id === 'generic') return [];
  const income = Array.isArray(answers.income) ? (answers.income as string[]) : ['employment'];
  const payments = isObj(answers.payments) ? answers.payments : {};
  if (!income.includes('self_employment') && payments.expectEstimated !== true) return [];
  return periodsOf(answers).map((p) => p.id);
}

function periodsOf(answers: Record<string, unknown>): { id: string; due: string }[] {
  const j = isObj(answers.jurisdiction) ? answers.jurisdiction : {};
  const year = Number(j.year ?? new Date().getUTCFullYear());
  const packPeriods = taxPack(answers).periods;
  return packPeriods.length ? packPeriods : [{ id: 'Q1', due: `${year}-04-15` }, { id: 'Q2', due: `${year}-06-15` }, { id: 'Q3', due: `${year}-09-15` }, { id: 'Q4', due: `${year + 1}-01-15` }];
}

/** Writes the estimated-payment periods named in `ids` to the Estimated payments table (period and due date). */
function addEstimateRows(ctx: MockCtx, db: DbApi, estimatesId: Id, answers: Record<string, unknown>, ids: string[]): Id[] {
  const made: Id[] = [];
  for (const p of periodsOf(answers).filter((x) => ids.includes(x.id))) {
    const values = periodValues(ctx, db, estimatesId, p);
    if (values) made.push(db.createRow(ctx, estimatesId, { values, silent: true }).id);
  }
  return made;
}

/** A tune-up makes these rows (by database key and title): the pack's documents, deadlines and estimated payments. */
export function addTaxRows(ctx: MockCtx, db: DbApi, keyMap: Record<string, Id>, answers: Record<string, unknown>, titles: Record<string, string[]>): Id[] {
  const made: Id[] = [];
  if (keyMap.documents && titles.documents?.length && ctx.services.get('tax.provision')) made.push(...addPackDocuments(ctx, db, keyMap.documents, answers, new Set(titles.documents)));
  const dl = keyMap.deadlines;
  if (dl && titles.deadlines?.length) {
    for (const d of taxPack(answers).deadlines) {
      const values = titles.deadlines.includes(d.name) ? deadlineValues(ctx, db, dl, d) : null;
      if (values) made.push(db.createRow(ctx, dl, { values, silent: true }).id);
    }
  }
  if (keyMap.estimates && titles.estimates?.length) made.push(...addEstimateRows(ctx, db, keyMap.estimates, answers, titles.estimates));
  return made;
}

function mileageDb(env: Env): DbHandle {
  const mileage = env.database('mileage', {
    title: 'Mileage log',
    icon: lucide('car'),
    props: [P.title('Purpose', 'mileage.purpose'), P.date('Date', 'mileage.date'), P.text('From', 'mileage.from'), P.text('To', 'mileage.to'), P.num('Miles', 'mileage.miles'), P.num('Rate per mile', 'mileage.rate')],
    firstView: { name: 'Trips', layout: 'table' },
  });
  if (env.sample) {
    const trips = ['Client meeting — Acme', 'Supplier pickup', 'Workshop venue', 'Client meeting — Northside', 'Post office'];
    trips.forEach((t, i) => env.row(mileage, { Purpose: c.text(t), Date: c.date(isoDay(env.now - (6 + i * 9) * DAY)), Miles: c.num([18.4, 7.2, 22, 12.5, 3.1][i]), 'Rate per mile': c.num(0.7) }));
  }
  return mileage;
}

/**
 * The deadline and estimated-payment reminders (tax-organizer.json `deadline_first`, `deadline_second`,
 * `estimate_reminders`): 9 AM local, N days before each date still ahead, on the Deadlines and Estimated payments
 * pages; exactly the ones the wizard counted.
 */
function taxReminders(env: Env): void {
  templateReminders(env, 'deadline_first', env.inst.keyMap.deadlines);
  templateReminders(env, 'deadline_second', env.inst.keyMap.deadlines);
  templateReminders(env, 'estimate_reminders', env.inst.keyMap.estimates);
}
