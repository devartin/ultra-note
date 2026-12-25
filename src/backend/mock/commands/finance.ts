/**
 * Mock `finance_*` commands (§11.3 Finance) implementing the §15 engine semantics in TypeScript (CLAUDE.md
 * override 1): budget identities, rollover and to-be-assigned, net worth, savings rate, emergency-fund months,
 * cash-flow Sankey, CSV/OFX/QFX/QIF import with sniffing, payee normalisation, dedupe and transfer detection,
 * rules, recurring detection, debt simulation, forecast with a bootstrap band, amortisation and goal maths.
 *
 * Money HQ data lives in real databases (Accounts, Categories, Transactions, Recurring, Goals) created by
 * seed/finance.ts and read here by semantic role (§15.0). Budget assignments, rules and import profiles are
 * mock tables.
 */
import type { BudgetMonth, CellValue, Id, ImportMapping, Rule, RuleCondition } from '../../types';
import type { MockCallCtx, MockCtx, MockHandlers } from '../ctx';
import { createRow, liveRows, type DbApi, type DbRecord, type PropRecord, type RowRecord } from './db';
import {
  budgets,
  centsToStr,
  DEBT_TYPES,
  finSets,
  provisionMoneyHq,
  provisionPortfolio,
  provisionTax,
  strToCents,
  V,
  type FinSet,
  type ProvisionOpts,
} from '../seed/finance';
import { createRng } from '../rng';
import { vaultSettings } from '../lib/settings';
import { debtMinimum } from '../../figures';
import { merchantEditsKey, readMerchantEdits, recognise } from '../../../features/finance/shared/merchants';
import { kvRead } from './kv';

const DAY = 86_400_000;
/** The balancing source of a month that spent more than came in (Rust `cashflow_sankey`; the UI's `SANKEY_FROM_SAVINGS`). */
const SANKEY_FROM_SAVINGS = 'From savings';

// ───────────────────────────────────────────────────────────────────────────── ledger model

export interface Account {
  id: Id;
  name: string;
  type: string;
  institution: string;
  currency: string;
  opening: number;
  apr: number | null;
  minPayment: number;
  limit: number | null;
  onBudget: boolean;
  lowThreshold: number | null;
  reconciled: string | null;
  closed: boolean;
}

export interface Category {
  id: Id;
  name: string;
  group: string;
  essential: boolean;
  rollover: boolean;
  color: string;
  icon: string;
  target: number;
  income: boolean;
}

export interface Txn {
  id: Id;
  date: string;
  payee: string;
  raw: string;
  memo: string;
  amount: number;
  accountId: Id | null;
  categoryId: Id | null;
  splitParent: Id | null;
  transferId: Id | null;
  importId: string;
  cleared: string;
  hasSplits: boolean;
  /** `txn.reviewed`; null without the property. */
  reviewed: boolean | null;
  /** `txn.source` key. */
  source: string;
  /** Tag option names. */
  tags: string[];
  /** `txn.receipt` files. */
  receipts: { assetId: Id; name: string }[];
  rev: number;
}

export interface RecurringItem {
  id: Id;
  name: string;
  amount: number;
  rrule: string;
  dtstart: string;
  accountId: Id | null;
  categoryId: Id | null;
  kind: string;
  autopay: boolean;
  variable: boolean;
  prevAmount: number | null;
  cancelUrl: string;
  /** `rec.to_account`: where a transfer goes. */
  toAccountId: Id | null;
}

export interface Goal {
  id: Id;
  name: string;
  kind: string;
  target: number;
  date: string | null;
  saved: number;
  accountId: Id | null;
  priority: string;
  icon: string;
}

export interface Ledger {
  set: FinSet;
  roles: { acct: Record<string, Id>; cat: Record<string, Id>; txn: Record<string, Id>; rec: Record<string, Id>; goal: Record<string, Id> };
  primary: { acct: Id; cat: Id; txn: Id; rec: Id; goal: Id };
  accounts: Account[];
  categories: Category[];
  txns: Txn[];
  recurring: RecurringItem[];
  goals: Goal[];
  acctById: Map<Id, Account>;
  catById: Map<Id, Category>;
  txnById: Map<Id, Txn>;
}

const dbs = (ctx: MockCtx) => ctx.db.table<DbRecord>('db_databases');

function text(v: CellValue | undefined): string {
  if (!v) return '';
  if (v.t === 'text') return v.v.map((x) => x.text).join('');
  if (v.t === 'url' || v.t === 'email' || v.t === 'phone') return v.v ?? '';
  return '';
}
const moneyOf = (v: CellValue | undefined): number | null => (v && v.t === 'money' && v.v !== null ? strToCents(v.v) : null);
const numOf = (v: CellValue | undefined): number | null => (v && v.t === 'number' ? v.v : null);
const dateOf = (v: CellValue | undefined): string | null => (v && v.t === 'date' && v.v ? v.v.start.slice(0, 10) : null);
const relOf = (v: CellValue | undefined): Id | null => (v && v.t === 'relation' ? (v.v[0] ?? null) : null);
const selOf = (v: CellValue | undefined): string | null => (v && (v.t === 'select' || v.t === 'status') ? v.v : null);
const checkOf = (v: CellValue | undefined): boolean => !!(v && v.t === 'check' && v.v);

const ledgerCache = new WeakMap<object, Map<Id, { version: number; ledger: Ledger }>>();

function optionName(ctx: MockCtx, propId: Id | undefined, optId: string | null): string {
  if (!propId || !optId) return '';
  const p = ctx.db.table<PropRecord>('db_properties').get(propId);
  const opts = (p?.config.options as { id: string; name: string }[] | undefined) ?? [];
  return opts.find((o) => o.id === optId)?.name ?? optId;
}

/** A liability's opening balance is the amount owed, either sign: counted as `−|opening|` (Rust `opening_as_counted`). */
export function openingAsCounted(type: string, opening: number): number {
  return DEBT_TYPES.has(type) ? -Math.abs(opening) : opening;
}

export function readLedger(ctx: MockCtx, set: FinSet): Ledger {
  let m = ledgerCache.get(ctx.db);
  if (!m) ledgerCache.set(ctx.db, (m = new Map()));
  const hit = m.get(set.id);
  if (hit && hit.version === ctx.db.version) return hit.ledger;
  const d = (id: Id) => dbs(ctx).require(id);
  const A = d(set.dbs.accounts);
  const C = d(set.dbs.categories);
  const X = d(set.dbs.txns);
  const R = d(set.dbs.recurring);
  const G = d(set.dbs.goals);
  const ra = A.roles;
  const rc = C.roles;
  const rx = X.roles;
  const rr = R.roles;
  const rg = G.roles;

  const accounts: Account[] = liveRows(ctx, A.id).map((r) => ({
    id: r.id,
    name: text(r.values[A.primaryPropId]) || 'Untitled account',
    type: selOf(r.values[ra['acct.type']]) ?? 'other_asset',
    institution: text(r.values[findProp(ctx, A.id, 'Institution')]),
    currency: text(r.values[ra['acct.currency']]) || set.baseCurrency,
    // Card and loan openings are amounts owed, whichever sign they were entered with (Rust `opening_as_counted`).
    opening: openingAsCounted(selOf(r.values[ra['acct.type']]) ?? 'other_asset', moneyOf(r.values[ra['acct.opening']]) ?? 0),
    apr: numOf(r.values[ra['acct.apr']]),
    minPayment: moneyOf(r.values[ra['acct.min_payment']]) ?? 0,
    limit: moneyOf(r.values[ra['acct.limit']]),
    onBudget: checkOf(r.values[ra['acct.on_budget']]),
    lowThreshold: moneyOf(r.values[ra['acct.low_threshold']]),
    reconciled: dateOf(r.values[ra['acct.reconciled']]),
    closed: checkOf(r.values[ra['acct.closed']]),
  }));
  const categories: Category[] = liveRows(ctx, C.id)
    .slice()
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))
    .map((r) => {
      const group = optionName(ctx, rc['cat.group'], selOf(r.values[rc['cat.group']])) || 'Everyday';
      return {
        id: r.id,
        name: text(r.values[C.primaryPropId]) || 'Untitled',
        group,
        essential: checkOf(r.values[rc['cat.essential']]),
        rollover: checkOf(r.values[rc['cat.rollover']]),
        color: selOf(r.values[rc['cat.color']]) ?? 'gray',
        icon: text(r.values[rc['cat.icon']]) || 'circle',
        target: moneyOf(r.values[rc['cat.target']]) ?? 0,
        income: group === 'Income',
      };
    });
  const all = liveRows(ctx, X.id);
  // Rust `Ledger::build`: the part of a deleted split goes with it; a transfer whose other side was deleted is an
  // ordinary transaction again (restoring the row brings both back).
  const live = new Set(all.map((r) => r.id));
  const rows = all.filter((r) => {
    const p = relOf(r.values[rx['txn.split_parent']]);
    return !p || live.has(p);
  });
  const parents = new Set<Id>();
  for (const r of rows) {
    const p = relOf(r.values[rx['txn.split_parent']]);
    if (p) parents.add(p);
  }
  const txns: Txn[] = rows.map((r) => ({
    id: r.id,
    date: dateOf(r.values[rx['txn.date']]) ?? '1970-01-01',
    payee: text(r.values[X.primaryPropId]),
    raw: text(r.values[rx['txn.raw']]),
    memo: text(r.values[rx['txn.memo']]),
    amount: moneyOf(r.values[rx['txn.amount']]) ?? 0,
    accountId: relOf(r.values[rx['txn.account']]),
    categoryId: relOf(r.values[rx['txn.category']]),
    splitParent: relOf(r.values[rx['txn.split_parent']]),
    transferId: ((t) => (t && live.has(t) ? t : null))(relOf(r.values[rx['txn.transfer']])),
    importId: text(r.values[rx['txn.import_id']]),
    cleared: selOf(r.values[rx['txn.cleared']]) ?? 'uncleared',
    hasSplits: parents.has(r.id),
    reviewed: rx['txn.reviewed'] ? checkOf(r.values[rx['txn.reviewed']]) : null,
    source: selOf(r.values[rx['txn.source']]) ?? '',
    tags: (() => {
      const v = r.values[rx['txn.tags']];
      return v && v.t === 'multi' ? v.v.map((id) => optionName(ctx, rx['txn.tags'], id)) : [];
    })(),
    receipts: ((v) => (v && v.t === 'files' ? v.v : []))(r.values[rx['txn.receipt']]),
    rev: r.rev,
  }));
  txns.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const recurring: RecurringItem[] = liveRows(ctx, R.id).map((r) => {
    const rec = r.values[rr['rec.schedule']];
    const rv = rec && rec.t === 'recurrence' ? rec.v : null;
    // The kind decides which way the money goes, whichever sign it was entered with (Rust `signed`).
    const kind = selOf(r.values[rr['rec.kind']]) ?? 'bill';
    const size = Math.abs(moneyOf(r.values[rr['rec.amount']]) ?? 0);
    return {
      id: r.id,
      name: text(r.values[R.primaryPropId]),
      amount: kind === 'income' ? size : -size,
      rrule: rv?.rrule ?? 'FREQ=MONTHLY',
      dtstart: rv?.dtstart?.slice(0, 10) ?? ctx.clock.today(),
      accountId: relOf(r.values[rr['rec.account']]),
      categoryId: relOf(r.values[rr['rec.category']]),
      kind,
      autopay: checkOf(r.values[rr['rec.autopay']]),
      variable: checkOf(r.values[rr['rec.variable']]),
      prevAmount: moneyOf(r.values[rr['rec.prev_amount']]),
      cancelUrl: (() => {
        const v = r.values[rr['rec.cancel_url']];
        return v && v.t === 'url' ? (v.v ?? '') : text(v);
      })(),
      toAccountId: relOf(r.values[rr['rec.to_account']]),
    };
  });
  const goals: Goal[] = liveRows(ctx, G.id).map((r) => ({
    id: r.id,
    name: text(r.values[G.primaryPropId]),
    kind: selOf(r.values[rg['goal.kind']]) ?? 'savings',
    target: moneyOf(r.values[rg['goal.target']]) ?? 0,
    date: dateOf(r.values[rg['goal.date']]),
    saved: moneyOf(r.values[rg['goal.saved']]) ?? 0,
    accountId: relOf(r.values[rg['goal.account']]),
    priority: selOf(r.values[rg['goal.priority']]) ?? 'medium',
    icon: text(r.values[rg['goal.icon']]) || 'target',
  }));
  const ledger: Ledger = {
    set,
    roles: { acct: ra, cat: rc, txn: rx, rec: rr, goal: rg },
    primary: { acct: A.primaryPropId, cat: C.primaryPropId, txn: X.primaryPropId, rec: R.primaryPropId, goal: G.primaryPropId },
    accounts,
    categories,
    txns,
    recurring,
    goals,
    acctById: new Map(accounts.map((a) => [a.id, a])),
    catById: new Map(categories.map((c) => [c.id, c])),
    txnById: new Map(txns.map((t) => [t.id, t])),
  };
  m.set(set.id, { version: ctx.db.version, ledger });
  return ledger;
}

export function findProp(ctx: MockCtx, dbId: Id, name: string): Id {
  return ctx.db.table<PropRecord>('db_properties').find((p) => p.databaseId === dbId && p.name === name && !p.deletedAt)?.id ?? '';
}

export function resolveSet(ctx: MockCtx, instanceId: Id | undefined | null): FinSet {
  const all = finSets(ctx).all();
  const live = all.filter((s) => dbs(ctx).has(s.dbs.txns) && !ctx.pages.get(s.dbs.txns)?.deletedAt);
  const exact = instanceId ? live.find((s) => s.instanceId === instanceId) : undefined;
  if (exact) return exact;
  // An instance installed by the life-apps mock without our provisioning: adopt databases that carry our roles.
  if (instanceId) {
    const byRole = (role: string) => dbs(ctx).find((d) => d.appInstanceId === instanceId && !!d.roles[role] && !ctx.pages.get(d.id)?.deletedAt)?.id;
    const txns = byRole('txn.amount');
    const accounts = byRole('acct.type');
    const categories = byRole('cat.group');
    const recurring = byRole('rec.amount');
    const goals = byRole('goal.target');
    if (txns && accounts && categories && recurring && goals) {
      const set: FinSet = { id: ctx.id(), instanceId, rootPageId: ctx.pages.get(txns)?.parentId ?? null, dbs: { accounts, categories, txns, recurring, goals }, baseCurrency: 'USD', method: 'zero_based', monthStartDay: 1, createdAt: ctx.clock.now() };
      finSets(ctx).insert(set);
      return set;
    }
  }
  if (live[0]) return live[0];
  return ctx.fail('NOT_FOUND', 'Money is not set up yet');
}

// ───────────────────────────────────────────────────────────────────────────── dates

export function iso(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d.getTime());
}
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
function dayDiff(a: string, b: string): number {
  return Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / DAY);
}
function validMonth(ctx: MockCtx, m: string | undefined): string {
  if (typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)) return m;
  if (typeof m === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m)) return m.slice(0, 7);
  return ctx.clock.today().slice(0, 7);
}

// ───────────────────────────────────────────────────────────────────────────── core quantities

/** Rows that move an account balance (split children duplicate their parent's amount). */
function balanceRows(l: Ledger): Txn[] {
  return l.txns.filter((t) => !t.splitParent);
}

/** Rows that carry spending/income meaning (split parents replaced by their children). */
function spendRows(l: Ledger): Txn[] {
  return l.txns.filter((t) => !t.hasSplits);
}

export function isTransfer(l: Ledger, t: Txn): boolean {
  if (t.transferId) return true;
  const parent = t.splitParent ? l.txnById.get(t.splitParent) : undefined;
  return !!parent?.transferId;
}

/** Whether a row belongs to the budget: in an on-budget account, or one that is not listed (Rust `Scope::on_budget`). */
function onBudget(l: Ledger, t: Txn): boolean {
  const a = t.accountId ? l.acctById.get(t.accountId) : undefined;
  return !a || a.onBudget;
}

/** A transfer that stays inside the budget: its other side is on budget, or unknown (Rust `Scope::moves_inside`). */
function movesInside(l: Ledger, t: Txn): boolean {
  if (!t.transferId) return false;
  const twin = l.txnById.get(t.transferId);
  const other = twin?.accountId ? l.acctById.get(twin.accountId) : undefined;
  return !other || other.onBudget;
}

export function balanceAt(l: Ledger, accountId: Id, day: string): number {
  const a = l.acctById.get(accountId);
  let b = a?.opening ?? 0;
  for (const t of balanceRows(l)) if (t.accountId === accountId && t.date <= day) b += t.amount;
  return b;
}

function balances(l: Ledger, day: string): Map<Id, number> {
  const out = new Map<Id, number>(l.accounts.map((a) => [a.id, a.opening]));
  for (const t of balanceRows(l)) {
    if (t.date > day || !t.accountId) continue;
    out.set(t.accountId, (out.get(t.accountId) ?? 0) + t.amount);
  }
  return out;
}

/** Portfolio valuation hook (provided by commands/portfolio.ts). */
type ValueAt = (ctx: MockCtx, day: string) => number | null;

/**
 * Whether Portfolio's value counts in Money's figures in `base`: only in Investments' currency, the workspace's base
 * currency (no exchange rates are kept), as Rust `portfolio_instance_for` (r5-apps-currency).
 */
const countsPortfolio = (ctx: MockCtx, base: string) => base === (vaultSettings(ctx).baseCurrency || 'USD');

function investmentValue(ctx: MockCtx, day: string): number | null {
  const fn = ctx.services.get<ValueAt>('portfolio.valueAt');
  if (!fn) return null;
  try {
    return fn(ctx, day);
  } catch {
    return null;
  }
}

export interface NetWorthPoint {
  assets: number;
  liabilities: number;
  /** Portfolio market value counted in `assets` (null when the investment accounts are at their ledger balance). */
  investments: number | null;
}

/**
 * Net worth as of `day` — THE definition every Money HQ figure uses (overview hero, Accounts tiles, Net worth tab,
 * Home widget), mirrored by the Rust backend (`emp_finance::networth::point`):
 *  - open accounts only (closed accounts are excluded at every date);
 *  - each balance is opening + every transaction dated on or before `day` (future-dated rows don't count);
 *  - sign decides the side, not the account type: a positive balance is an asset (an overpaid card too), a negative
 *    one a liability (debts carry negative balances; an overdrawn checking account is a liability);
 *  - only accounts in the base currency count (the ledger keeps no FX rates; Rust reports others as missing rates);
 *  - when Portfolio is installed, its market value (holdings at the day's price + cash) replaces the ledger balances
 *    of every open investment account, once (§16.8); otherwise investment accounts count at their ledger balance.
 *    `withPortfolio` is false while Money's figures are in a currency other than Portfolio's (see `countsPortfolio`).
 */
export function netWorthAt(ctx: MockCtx, l: Ledger, day: string, bal = balances(l, day), base = 'USD', withPortfolio = true): NetWorthPoint {
  let assets = 0;
  let liabilities = 0;
  const inv = withPortfolio ? investmentValue(ctx, day) : null;
  for (const a of l.accounts) {
    if (a.closed || (a.currency && a.currency !== base)) continue;
    if (a.type === 'investment' && inv !== null) continue;
    const b = bal.get(a.id) ?? 0;
    if (b >= 0) assets += b;
    else liabilities -= b;
  }
  if (inv !== null) assets += inv;
  return { assets, liabilities, investments: inv };
}

/** Date of Portfolio's first transaction (provided by commands/portfolio.ts), or null without Portfolio. */
function portfolioFirstDate(ctx: MockCtx): string | null {
  const fn = ctx.services.get<(c: MockCtx) => string | null>('portfolio.firstDate');
  try {
    return fn ? fn(ctx) : null;
  } catch {
    return null;
  }
}

/**
 * Net worth snapshot rows the user entered, by month (Rust `networth_series` / `snapshot_month`): rows of the
 * instance's Net worth database whose Source is not Auto/Automatic; the month is the title (`YYYY-MM`), else the
 * Date column's month.
 */
function manualSnapshots(ctx: MockCtx, set: FinSet): Map<string, NetWorthPoint> {
  const out = new Map<string, NetWorthPoint>();
  if (!set.instanceId) return out;
  // Every live Net worth database of the instance (the app makes one, as on desktop; a user may add another).
  for (const db of dbs(ctx).filter((d) => d.appInstanceId === set.instanceId && !!d.roles['nw.assets'] && !ctx.pages.get(d.id)?.deletedAt)) {
    const src = findProp(ctx, db.id, 'Source');
    for (const r of liveRows(ctx, db.id)) {
      const source = optionName(ctx, src, selOf(r.values[src])).toLowerCase();
      if (source === 'auto' || source === 'automatic') continue;
      const title = text(r.values[db.primaryPropId]).trim();
      const month = /^\d{4}-\d{2}$/.test(title) ? title : dateOf(r.values[db.roles['nw.date']])?.slice(0, 7);
      if (!month) continue;
      const assets = moneyOf(r.values[db.roles['nw.assets']]) ?? 0;
      const liabilities = Math.abs(moneyOf(r.values[db.roles['nw.liabilities']]) ?? 0);
      out.set(month, { assets, liabilities, investments: null });
    }
  }
  return out;
}

// ── budget

interface CatMonth {
  assigned: number;
  activity: number;
  available: number;
  rollover: number;
}

interface BudgetCalc {
  months: string[];
  cats: Map<string, Map<Id, CatMonth>>;
  tba: Map<string, number>;
  income: Map<string, number>;
}

function budgetActivity(l: Ledger): Map<string, Map<Id, number>> {
  const out = new Map<string, Map<Id, number>>();
  for (const t of spendRows(l)) {
    if (!t.categoryId || !onBudget(l, t) || movesInside(l, t)) continue;
    const m = t.date.slice(0, 7);
    let mm = out.get(m);
    if (!mm) out.set(m, (mm = new Map()));
    mm.set(t.categoryId, (mm.get(t.categoryId) ?? 0) + t.amount);
  }
  return out;
}

/** Outflow of `month` without a category, in on-budget accounts and not a transfer (Rust `BudgetMonth::uncategorized_out`). */
export function uncategorizedOut(l: Ledger, month: string): number {
  let out = 0;
  for (const t of spendRows(l)) if (!t.categoryId && t.amount < 0 && t.date.startsWith(month) && onBudget(l, t) && !isTransfer(l, t)) out -= t.amount;
  return out;
}

/** Longest history a budget month is computed over (Rust `MAX_BUDGET_MONTHS`). */
const MAX_BUDGET_MONTHS = 600;

/**
 * The month the budget of `to` starts in (Rust `budget::start_month`): the first month money was assigned to a spending
 * category, or `to` itself when nothing was assigned by then. What happened before it is starting money, not overspending.
 */
function budgetStart(ctx: MockCtx, l: Ledger, to: string): string {
  const months = budgets(ctx)
    .filter((b) => b.setId === l.set.id && b.assigned !== 0 && !!l.catById.get(b.categoryId) && !l.catById.get(b.categoryId)!.income)
    .map((b) => b.month)
    .sort();
  const first = months[0] && months[0] < to ? months[0] : to;
  const cap = addMonths(to, -MAX_BUDGET_MONTHS);
  return first > cap ? first : cap;
}

/**
 * What a budget starting in `from` has to assign before its first income (Rust `budget::starting_money`): the balance of
 * the on-budget accounts in the budget's currency on the day before, opening balances included (they have no date).
 */
function startingMoney(l: Ledger, from: string): number {
  const counted = new Set(l.accounts.filter((a) => a.onBudget && (!a.currency || a.currency === l.set.baseCurrency)).map((a) => a.id));
  let sum = l.accounts.filter((a) => counted.has(a.id)).reduce((s, a) => s + a.opening, 0);
  for (const t of balanceRows(l)) if (t.accountId && counted.has(t.accountId) && t.date < `${from}-01` && !movesInside(l, t)) sum += t.amount;
  return sum;
}

/** The budget from its start through `through`, month by month (Rust `budget::compute`): To be assigned plus what every
 *  category holds is always the money in the on-budget accounts, less what has no category yet. */
function computeBudget(ctx: MockCtx, l: Ledger, through: string): BudgetCalc {
  const act = budgetActivity(l);
  const assigned = new Map<string, number>();
  for (const b of budgets(ctx).filter((x) => x.setId === l.set.id)) assigned.set(`${b.month}|${b.categoryId}`, b.assigned);
  const from = budgetStart(ctx, l, through);
  const months: string[] = [];
  for (let m = from; m <= through; m = addMonths(m, 1)) months.push(m);
  const cats = new Map<string, Map<Id, CatMonth>>();
  const tba = new Map<string, number>();
  const income = new Map<string, number>();
  const rolls = (c: Category) => c.rollover || l.set.method === 'envelopes';
  let prevTba = startingMoney(l, from);
  let prev: Map<Id, CatMonth> | null = null;
  for (const m of months) {
    const mm = new Map<Id, CatMonth>();
    let inc = 0;
    for (const c of l.categories) if (c.income) inc += act.get(m)?.get(c.id) ?? 0;
    let released = 0;
    let sumAssigned = 0;
    for (const c of l.categories) {
      if (c.income) continue;
      const a = assigned.get(`${m}|${c.id}`) ?? 0;
      const activity = act.get(m)?.get(c.id) ?? 0;
      const before = prev?.get(c.id)?.available ?? 0;
      // Overspending stays in its category until it is covered; a leftover goes back to To be assigned unless it rolls over.
      const rollover = rolls(c) || before < 0 ? before : 0;
      if (!rolls(c) && before > 0) released += before;
      mm.set(c.id, { assigned: a, activity, available: rollover + a + activity, rollover });
      sumAssigned += a;
    }
    income.set(m, inc);
    prevTba = inc + prevTba + released - sumAssigned;
    tba.set(m, prevTba);
    prev = mm;
    cats.set(m, mm);
  }
  return { months, cats, tba, income };
}

/** The plans that give every dollar a job: only they have something "to assign" (Rust `BudgetMethod::uses_tba`). */
const givesAll = (method: FinSet['method']): boolean => method === 'zero_based' || method === 'envelopes';

/** What a method that goes by income lets you spend of it, in cents. */
const budgetOf = (method: string, income: number): number => (method === 'fifty_thirty_twenty' ? Math.round(income * 0.8) : method === 'pay_yourself_first' ? income - Math.round(income * 0.2) : income);

/**
 * Left to spend for budgets without To be assigned (Rust `budget::compute`): `budget − spent`, where 50/30/20 allows
 * the needs and wants targets (80% of income) against needs and wants spending, pay yourself first allows income
 * less the 20% savings target against everything but saving, and track only allows income against all spending.
 * Outflow without a category counts as spent under each ({@link uncategorizedOut}).
 * `null` for zero-based and envelope budgets.
 */
export function leftToSpendOf(l: Ledger, b: BudgetCalc, month: string, method: string): { budget: number; spent: number; income: number; left: number } | null {
  if (method === 'zero_based' || method === 'envelopes') return null;
  const income = b.income.get(month) ?? 0;
  const cm = b.cats.get(month) ?? new Map<Id, CatMonth>();
  let needsWants = 0;
  let notSaving = 0;
  let all = 0;
  let planned = 0;
  for (const c of l.categories) {
    if (c.income) continue;
    const act = cm.get(c.id)?.activity ?? 0;
    all -= act;
    if (!isSavingCat(c)) {
      notSaving -= act;
      planned += cm.get(c.id)?.assigned ?? 0;
    }
    if (c.group === 'Needs' || c.group === 'Wants') needsWants -= act;
  }
  // The plan is the budget when no income came in, or when it is more than that income allows; with neither there is none.
  const byPlan = planned > 0 && planned > budgetOf(method, income);
  if (!byPlan && income <= 0) return null;
  const [budget, categorised] = byPlan ? [planned, notSaving] : [budgetOf(method, income), method === 'fifty_thirty_twenty' ? needsWants : method === 'pay_yourself_first' ? notSaving : all];
  // Money that went out without a category is spent all the same: most rows have none right after an import.
  const spent = categorised + uncategorizedOut(l, month);
  return { budget, spent, income, left: budget - spent };
}

function pace(ctx: MockCtx, month: string): number {
  const today = ctx.clock.today();
  if (month < today.slice(0, 7)) return 1;
  if (month > today.slice(0, 7)) return 0;
  // To four places, as Rust (whose stored first-frame views could otherwise come back a last digit off).
  return Math.round((Number(today.slice(8, 10)) / daysInMonth(month)) * 10_000) / 10_000;
}

// ── income / spending metrics

/** A savings / investing category: its outflows count as saving, not spending (Rust `Category::is_saving`). */
export function isSavingCat(c: Category | undefined): boolean {
  return !!c && !c.income && c.group.toLowerCase().includes('saving');
}

/**
 * Income and spending over `[from, to]` — the N-MO3 definition shared with Rust `metrics::income_spending`:
 * transfers never count; income = net flows in income categories; flows in saving categories are saving, never
 * spending; spending = net outflow in every other known category (a refund nets only inside its own category) plus
 * the outflows without a category; inflows without a category are neither income nor spending until categorised.
 * Split parents are replaced by their parts.
 */
export function flows(l: Ledger, from: string, to: string): { income: number; spending: number; uncategorisedIn: number } {
  let income = 0;
  let spending = 0;
  let uncategorisedIn = 0;
  for (const t of spendRows(l)) {
    if (t.date < from || t.date > to || isTransfer(l, t)) continue;
    const cat = t.categoryId ? l.catById.get(t.categoryId) : undefined;
    if (cat?.income) income += t.amount;
    else if (isSavingCat(cat)) continue;
    else if (cat || t.amount < 0) spending += -t.amount;
    else uncategorisedIn += t.amount;
  }
  return { income, spending, uncategorisedIn };
}

/** `day` moved by `n` calendar months, the day clamped to the target month (Rust `period::add_months`). */
function addMonthsToDay(day: string, n: number): string {
  const m = addMonths(day.slice(0, 7), n);
  return `${m}-${String(Math.min(Number(day.slice(8, 10)), daysInMonth(m))).padStart(2, '0')}`;
}

/** The window of {@link savingsRate3m}: the trailing 3 calendar months ending `today` (Rust `metrics::savings_window`). */
export function savingsWindow(today: string): [string, string] {
  return [addDays(addMonthsToDay(today, -3), 1), today];
}

/** Savings rate over the trailing 3 months ending `today` (Rust `metrics::savings_rate_3m`); 0 without income. */
export function savingsRate3m(l: Ledger, today: string): number {
  const fl = flows(l, ...savingsWindow(today));
  return fl.income > 0 ? (fl.income - fl.spending) / fl.income : 0;
}

/**
 * Essential monthly spend (Rust `metrics::essential_monthly_spend`): the median of the three trailing 30-day sums
 * (days 0–29, 30–59, 60–89 before `today`) of net outflows in categories marked essential; never negative.
 */
export function essentialMonthly(l: Ledger, today: string): number {
  const sums = [0, 0, 0];
  for (const t of spendRows(l)) {
    if (isTransfer(l, t)) continue;
    const age = dayDiff(t.date, today);
    if (age < 0 || age >= 90) continue;
    const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
    if (c?.essential && !c.income) sums[Math.floor(age / 30)] += -t.amount;
  }
  sums.sort((a, b) => a - b);
  return Math.max(0, sums[1]);
}

/**
 * Emergency-fund balance (`ef_balance`, shared with Rust `ef_balance`): the balance as of `today` of the account
 * linked to the emergency-fund goal; else the larger of that goal's saved amount and the open savings accounts' total;
 * else the savings total.
 */
export function emergencyBalance(l: Ledger, today: string): number {
  const ef = l.goals.find((g) => g.kind === 'emergency');
  if (ef?.accountId && l.acctById.has(ef.accountId)) return balanceAt(l, ef.accountId, today);
  const savings = l.accounts.filter((a) => a.type === 'savings' && !a.closed).reduce((s, a) => s + balanceAt(l, a.id, today), 0);
  // Money in savings is the fund until the goal names an account (Rust `ef_balance`).
  if (ef) return Math.max(ef.saved, savings);
  return savings;
}

// ───────────────────────────────────────────────────────────────────────────── recurrence

const BYDAY: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** Occurrences of a (subset of) RRULE between `from` and `to` inclusive: FREQ, INTERVAL, BYDAY, BYMONTHDAY. */
export function occurrences(rrule: string, dtstart: string, from: string, to: string, cap = 500): string[] {
  const parts = Object.fromEntries(
    rrule
      .replace(/^RRULE:/i, '')
      .split(';')
      .map((p) => p.split('=') as [string, string])
      .filter((p) => p.length === 2)
      .map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]),
  );
  const freq = parts.FREQ ?? 'MONTHLY';
  const interval = Math.max(1, Number(parts.INTERVAL) || 1);
  const out: string[] = [];
  const startD = new Date(`${dtstart}T12:00:00`);
  if (!Number.isFinite(startD.getTime())) return out;
  const ends = /^\d{8}/.test(parts.UNTIL ?? '') ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` : null;
  if (ends && ends < to) to = ends;
  if (freq === 'WEEKLY' || freq === 'DAILY') {
    const step = freq === 'DAILY' ? interval : 7 * interval;
    let d = dtstart;
    if (freq === 'WEEKLY' && parts.BYDAY) {
      const want = BYDAY[parts.BYDAY.split(',')[0]] ?? startD.getDay();
      while (new Date(`${d}T12:00:00`).getDay() !== want) d = addDays(d, 1);
    }
    if (d < from) d = addDays(d, Math.floor(dayDiff(d, from) / step) * step);
    for (; d <= to && out.length < cap; d = addDays(d, step)) if (d >= from) out.push(d);
    return out;
  }
  const monthsStep = freq === 'YEARLY' ? 12 * interval : freq === 'QUARTERLY' ? 3 : interval;
  // -1 is the last day; two days are "the 15th and the last day".
  const doms = (parts.BYMONTHDAY ?? '').split(',').map(Number).filter((d) => d === -1 || (d >= 1 && d <= 31)).map((d) => (d === -1 ? 31 : d)).sort((a, b) => a - b);
  if (!doms.length) doms.push(startD.getDate());
  let m = dtstart.slice(0, 7);
  const skip = Math.max(0, Math.floor(((Number(from.slice(0, 4)) - Number(m.slice(0, 4))) * 12 + Number(from.slice(5, 7)) - Number(m.slice(5, 7))) / monthsStep) - 1);
  m = addMonths(m, skip * monthsStep);
  for (let guard = 0; guard < 2000 && out.length < cap; guard++, m = addMonths(m, monthsStep)) {
    if (`${m}-01` > to) break;
    for (const day of new Set(doms.map((d) => `${m}-${String(Math.min(d, daysInMonth(m))).padStart(2, '0')}`))) if (day <= to && day >= from && day >= dtstart && out.length < cap) out.push(day);
  }
  return out;
}

function nextDue(r: RecurringItem, after: string): string | null {
  return occurrences(r.rrule, r.dtstart, after, addDays(after, 800), 1)[0] ?? null;
}

// ───────────────────────────────────────────────────────────────────────────── debt simulation (§15.5)

interface DebtIn {
  name: string;
  balance: number;
  apr: number;
  min: number;
}

interface SimResult {
  months: number;
  totalInterest: number;
  schedule: { month: string; balances: Record<string, string>; payments: Record<string, string>; total: string }[];
}

function orderFor(strategy: string, debts: DebtIn[], custom?: string[]): DebtIn[] {
  const list = debts.slice();
  if (strategy === 'snowball') return list.sort((a, b) => a.balance - b.balance);
  if (strategy === 'hybrid') {
    const small = list.slice().sort((a, b) => a.balance - b.balance).slice(0, 2);
    const rest = list.filter((d) => !small.includes(d)).sort((a, b) => b.apr - a.apr || a.balance - b.balance);
    return [...small, ...rest];
  }
  if (strategy === 'custom' && custom?.length) {
    return list.sort((a, b) => {
      const ia = custom.indexOf(a.name);
      const ib = custom.indexOf(b.name);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
  }
  return list.sort((a, b) => b.apr - a.apr || a.balance - b.balance);
}

function simulate(debts: DebtIn[], strategy: string, extra: number, startMonth: string, custom?: string[], minimumsOnly = false): SimResult {
  const order = orderFor(strategy, debts, custom).map((d) => d.name);
  const bal = new Map(debts.map((d) => [d.name, d.balance]));
  const info = new Map(debts.map((d) => [d.name, d]));
  let totalInterest = 0;
  const schedule: SimResult['schedule'] = [];
  let months = 0;
  const totalMin = debts.reduce((s, d) => s + d.min, 0);
  for (; months < 600; months++) {
    if ([...bal.values()].every((b) => b <= 0)) break;
    const payments: Record<string, number> = {};
    // interest accrues before payment
    for (const [n, b] of bal) {
      if (b <= 0) continue;
      const i = Math.round((b * (info.get(n)!.apr / 100)) / 12);
      totalInterest += i;
      bal.set(n, b + i);
    }
    let pool = minimumsOnly ? 0 : extra;
    // freed-up minimums roll into the pool
    for (const d of debts) if ((bal.get(d.name) ?? 0) <= 0 && !minimumsOnly) pool += d.min;
    for (const d of debts) {
      const b = bal.get(d.name) ?? 0;
      if (b <= 0) continue;
      // The minimum, as Rust `debt::simulate` pays it (a minimum below the interest never clears the debt).
      const p = Math.min(b, d.min);
      bal.set(d.name, b - p);
      payments[d.name] = p;
      if (p < d.min && !minimumsOnly) pool += d.min - p;
      if (p > d.min && !minimumsOnly) pool -= p - d.min;
    }
    if (!minimumsOnly) {
      for (const n of order) {
        if (pool <= 0) break;
        const b = bal.get(n) ?? 0;
        if (b <= 0) continue;
        const p = Math.min(b, pool);
        bal.set(n, b - p);
        payments[n] = (payments[n] ?? 0) + p;
        pool -= p;
      }
    }
    const month = addMonths(startMonth, months);
    schedule.push({
      month,
      balances: Object.fromEntries([...bal].map(([n, b]) => [n, centsToStr(Math.max(0, b))])),
      payments: Object.fromEntries(Object.entries(payments).map(([n, p]) => [n, centsToStr(p)])),
      // Rust `PlanRow::total`: every balance together.
      total: centsToStr([...bal.values()].reduce((a, b) => a + Math.max(0, b), 0)),
    });
    void totalMin;
  }
  return { months, totalInterest, schedule };
}

export function debtPlan(input: { debts: { name: string; balance: string; aprPct: string; minPayment: string }[]; strategy: string; extraMonthly: string; order?: string[]; startMonth: string }) {
  const debts: DebtIn[] = input.debts
    .map((d, i) => ({ name: d.name || `Debt ${i + 1}`, balance: Math.abs(strToCents(d.balance)), apr: Number(d.aprPct) || 0, min: Math.abs(strToCents(d.minPayment)) }))
    .filter((d) => d.balance > 0);
  const extra = Math.max(0, strToCents(input.extraMonthly));
  const start = /^\d{4}-\d{2}/.test(input.startMonth ?? '') ? input.startMonth.slice(0, 7) : iso(Date.now()).slice(0, 7);
  const base = simulate(debts, 'avalanche', 0, start, undefined, true);
  const names = ['avalanche', 'snowball', 'hybrid', ...(input.order?.length ? ['custom'] : [])];
  const results = new Map<string, SimResult>();
  for (const s of names) results.set(s, simulate(debts, s, extra, start, input.order));
  const req = results.get(input.strategy) ?? results.get('avalanche')!;
  return {
    strategies: [
      ...names.map((s) => {
        const r = results.get(s)!;
        return { strategy: s, months: r.months, payoffDate: addMonths(start, Math.max(0, r.months - 1)), totalInterest: centsToStr(r.totalInterest), interestSavedVsMin: centsToStr(Math.max(0, base.totalInterest - r.totalInterest)) };
      }),
      { strategy: 'minimum', months: base.months, payoffDate: addMonths(start, Math.max(0, base.months - 1)), totalInterest: centsToStr(base.totalInterest), interestSavedVsMin: '0.00' },
    ],
    schedule: req.schedule,
  };
}

/**
 * The debts Money HQ plans with (Rust `ledger_debts`, the Debt tab's `debtInputs`): open liability accounts owing
 * money today, at their minimum payment, or `max($25, 2% of the balance)` without one ({@link debtMinimum}).
 */
export function debtsOf(l: Ledger, today: string): DebtIn[] {
  return l.accounts
    .filter((a) => DEBT_TYPES.has(a.type) && !a.closed)
    .map((a) => {
      const owed = Math.max(0, -balanceAt(l, a.id, today));
      return { name: a.name, balance: owed, apr: a.apr ?? 0, min: Math.round(debtMinimum(a.minPayment / 100, owed / 100) * 100) };
    })
    .filter((d) => d.balance > 0);
}

// ───────────────────────────────────────────────────────────────────────────── import (§15.2)

interface ImportSession {
  id: Id;
  setId: Id;
  format: 'csv' | 'ofx' | 'qfx' | 'qif';
  columns: string[];
  rows: string[][];
  fingerprint: string;
  fileName: string;
  /** FITID column index for OFX/QFX. */
  fitid?: number;
  /** OFX/QFX `<LEDGERBAL>` per statement section (mirrors Rust `ParsedStatement::closing_balance`). */
  ledger?: OfxLedger[];
  /** QIF `C` (cleared status) text per row, aligned with `rows`. */
  qifCleared?: string[];
  /** QIF `L` (category) text per row, aligned with `rows`. */
  qifCategory?: string[];
  /** QIF split lines (`S`/`E`/`$`) per row, aligned with `rows` (fix round 2C, MO-16). */
  qifSplits?: QifSplit[][];
  createdAt: number;
}

/** One QIF split line as read (Rust `StatementSplit`): the amount is still text until a mapping reads it. */
interface QifSplit {
  category?: string;
  memo?: string;
  amount?: string;
}

interface OfxLedger {
  acctId: string;
  /** cents */
  balance: number;
  asOf?: string;
  currency?: string;
  maxDate?: string;
}

interface ProfileRec {
  id: Id;
  setId: Id;
  name: string;
  fingerprint: string;
  mapping: ImportMapping;
  accountId?: Id;
  accounts?: Record<string, Id | null>;
}

const sessions = new WeakMap<object, Map<Id, ImportSession>>();
function sessionsOf(ctx: MockCtx): Map<Id, ImportSession> {
  let m = sessions.get(ctx.db);
  if (!m) sessions.set(ctx.db, (m = new Map()));
  return m;
}
const profiles = (ctx: MockCtx) => ctx.db.table<ProfileRec>('fin_profiles');
const rulesTable = (ctx: MockCtx) => ctx.db.table<Rule & { setId: Id }>('fin_rules');

/** The rows of a CSV text: the delimiter most lines agree on, lines before the header dropped (Rust `csv::read_table`). */
function parseCsv(textIn: string): string[][] {
  const textS = textIn.replace(/^\ufeff/, '');
  let best: { rows: string[][]; hits: number; width: number } | undefined;
  for (const d of [',', ';', '\t', '|']) {
    const rows = parseWith(textS, d);
    const n = new Map<number, number>();
    for (const r of rows.slice(0, 30)) n.set(r.length, (n.get(r.length) ?? 0) + 1);
    const [width, hits] = [...n.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0, 0];
    if (width >= 2 && (!best || hits > best.hits || (hits === best.hits && width > best.width))) best = { rows, hits, width };
  }
  if (!best) return parseWith(textS, ',');
  // Chase ends every line with a comma its header does not have (Rust `read_table`): empty last columns are no columns.
  for (let w = best.width; w > 2 && best.rows.every((r) => r.length !== w || !r[w - 1]); w--) {
    for (const r of best.rows) if (r.length === w) r.pop();
    best.width = w - 1;
  }
  const at = best.rows.findIndex((r) => r.length >= best!.width);
  return best.rows.slice(Math.max(0, at));
}

function parseWith(textS: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < textS.length; i++) {
    const ch = textS[i];
    if (quoted) {
      if (ch === '"') {
        if (textS[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && textS[i + 1] === '\n') i++;
      row.push(cell.trim());
      cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function parseOfx(textS: string): { columns: string[]; rows: string[][] } {
  const rows: string[][] = [];
  const blocks = textS.split(/<STMTTRN>/i).slice(1);
  const tag = (b: string, name: string) => {
    const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(b);
    return m ? m[1].trim() : '';
  };
  for (const b of blocks) {
    const dt = tag(b, 'DTPOSTED');
    const date = dt.length >= 8 ? `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` : dt;
    rows.push([date, tag(b, 'TRNAMT'), tag(b, 'NAME') || tag(b, 'PAYEE'), tag(b, 'MEMO'), tag(b, 'FITID'), tag(b, 'TRNTYPE')]);
  }
  return { columns: ['Date', 'Amount', 'Payee', 'Memo', 'FITID', 'Type'], rows };
}

/** `<LEDGERBAL>` of each statement section (`<STMTRS>` / `<CCSTMTRS>`), with the section's account and currency. */
function parseOfxLedgers(textS: string): OfxLedger[] {
  const tag = (b: string, name: string) => {
    const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(b);
    return m ? m[1].trim() : '';
  };
  const ymd = (dt: string) => (/^\d{8}/.test(dt) ? `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` : undefined);
  const out: OfxLedger[] = [];
  for (const sec of textS.split(/<(?:CC)?STMTRS>/i).slice(1)) {
    const lb = /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/(?:CC)?STMTRS>|$)/i.exec(sec);
    if (!lb) continue;
    const bal = parseAmount(tag(lb[1], 'BALAMT'), false);
    if (bal === null) continue;
    const dates = sec
      .split(/<STMTTRN>/i)
      .slice(1)
      .map((b) => ymd(tag(b, 'DTPOSTED')))
      .filter((d): d is string => !!d)
      .sort();
    out.push({ acctId: tag(sec, 'ACCTID'), balance: bal, asOf: ymd(tag(lb[1], 'DTASOF')), currency: tag(sec, 'CURDEF') || undefined, maxDate: dates[dates.length - 1] });
  }
  return out;
}

/** Whether row `idx` of an import is cleared at the bank (see `finance_import_commit`). */
function importCleared(s: ImportSession, idx: number): boolean {
  if (s.format === 'ofx' || s.format === 'qfx') return true;
  if (s.format === 'qif') return qifCleared(s.qifCleared?.[idx]);
  return false;
}

/** QIF cleared-status text the bank has cleared (`*`, `c`, `X`, `R`); mirrors Rust `import::qif_cleared`. */
function qifCleared(flag: string | undefined): boolean {
  return ['*', 'c', 'C', 'x', 'X', 'R', 'r'].includes((flag ?? '').trim());
}

function parseQif(textS: string): { columns: string[]; rows: string[][]; cleared: string[]; categories: string[]; splits: QifSplit[][] } {
  const rows: string[][] = [];
  const cleared: string[] = [];
  const categories: string[] = [];
  const splits: QifSplit[][] = [];
  let cur: Record<string, string> = {};
  let curSplits: QifSplit[] = [];
  const push = () => {
    if (!(cur.D || cur.T)) return;
    rows.push([cur.D ?? '', cur.T ?? cur.U ?? '', cur.P ?? '', cur.M ?? '', cur.N ?? '']);
    cleared.push(cur.C ?? '');
    categories.push(cur.L ?? '');
    splits.push(curSplits);
  };
  for (const line of textS.split(/\r?\n/)) {
    if (!line || line.startsWith('!')) continue;
    if (line.startsWith('^')) {
      push();
      cur = {};
      curSplits = [];
      continue;
    }
    const value = line.slice(1).trim();
    // Rust `qif::parse`: `S` starts a split line, `E` is its memo and `$` its amount (a `$` alone starts one).
    if (line[0] === 'S') curSplits.push({ category: value });
    else if (line[0] === 'E') {
      const last = curSplits[curSplits.length - 1];
      if (last) last.memo = value;
    } else if (line[0] === '$') {
      const last = curSplits[curSplits.length - 1];
      if (last) last.amount = value;
      else curSplits.push({ amount: value });
    } else cur[line[0]] = value;
  }
  push();
  return { columns: ['Date', 'Amount', 'Payee', 'Memo', 'Number'], rows, cleared, categories, splits };
}

/**
 * Bank and card-export category names that share no word with a Money category, and the categories they mean (the
 * first that exists wins). Keys are the name's words, lower case, without "and". Rust's `FILE_CATEGORY_SYNONYMS`
 * (`src-tauri/src/commands/finance.rs`) is the same table.
 */
const FILE_CATEGORY_SYNONYMS: [string, string[]][] = [
  ['food drink', ['Dining out']],
  ['restaurants', ['Dining out']],
  ['restaurant', ['Dining out']],
  ['dining', ['Dining out']],
  ['fast food', ['Dining out']],
  ['coffee shops', ['Coffee']],
  ['coffee shop', ['Coffee']],
  ['gas', ['Transportation']],
  ['fuel', ['Transportation']],
  ['gas fuel', ['Transportation']],
  ['automotive', ['Transportation']],
  ['auto transport', ['Transportation']],
  ['public transportation', ['Transportation']],
  ['parking', ['Transportation']],
  ['rideshare', ['Transportation']],
  ['taxi', ['Transportation']],
  ['bills utilities', ['Utilities']],
  ['health wellness', ['Medical']],
  ['health fitness', ['Medical']],
  ['health', ['Medical']],
  ['healthcare', ['Medical']],
  ['pharmacy', ['Medical']],
  ['doctor', ['Medical']],
  ['streaming', ['Subscriptions']],
  ['salary', ['Paycheck']],
  ['payroll', ['Paycheck']],
  ['wages', ['Paycheck']],
  ['paychecks', ['Paycheck']],
  ['ready to assign', ['Paycheck', 'Other income']],
  ['auto maintenance', ['Transportation']],
  ['public transit', ['Transportation', 'Transit']],
  ['taxi ride shares', ['Transportation', 'Transit']],
  ['restaurants bars', ['Dining out']],
  ['gas electric', ['Utilities']],
  ['internet cable', ['Internet', 'Phone & internet', 'Utilities']],
  ['interest', ['Other income']],
  ['merchandise', ['Shopping']],
];

/**
 * The category a statement's own category text names (QIF `L`: "Housing:Rent"; a CSV category column: "Shopping",
 * "Food & Drink"), as Rust `category_for_file_text`: the most specific part first, word for word, then through the
 * common bank names in {@link FILE_CATEGORY_SYNONYMS}; an "Income" part picks an income category.
 */
function categoryForFileText(l: Ledger, text: string, amount: number): Id | undefined {
  const words = (x: string) => x.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const parts = text.split(':').map((p) => p.trim()).filter(Boolean).reverse();
  for (const part of parts) {
    const want = words(part);
    if (!want.length) continue;
    const hit = l.categories.find((c) => {
      const have = words(c.name);
      return have.join(' ') === want.join(' ') || have[0] === want[0] || (want.length === 1 && have.includes(want[0]));
    });
    if (hit) return hit.id;
    const key = want.filter((w) => w !== 'and').join(' ');
    const names = FILE_CATEGORY_SYNONYMS.find(([k]) => k === key)?.[1] ?? [];
    for (const n of names) {
      const c = l.categories.find((x) => x.name.toLowerCase() === n.toLowerCase());
      if (c) return c.id;
    }
  }
  if (amount > 0 && parts.some((p) => p.toLowerCase() === 'income')) return l.categories.find((c) => c.income)?.id;
  return undefined;
}

function fingerprintOf(cols: string[]): string {
  // sha256 in Rust; a stable FNV-1a over the normalised headers is enough for the mock.
  const s = cols.map((c) => c.trim().toLowerCase()).join('\u001f');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const DATE_FORMATS = ['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY', 'DD.MM.YYYY', 'D MMM YYYY', "MM/DD'YY", 'excel'] as const;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseDate(raw: string, fmt: string): string | null {
  const s = raw.trim();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ok = (y: number, m: number, d: number) => (y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  let m: RegExpExecArray | null;
  switch (fmt) {
    case 'YYYY-MM-DD':
      m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
      return m ? ok(+m[1], +m[2], +m[3]) : null;
    case 'MM/DD/YYYY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s);
      return m ? ok(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1], +m[2]) : null;
    case 'DD/MM/YYYY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s);
      return m ? ok(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]) : null;
    case 'DD.MM.YYYY':
      m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
      return m ? ok(+m[3], +m[2], +m[1]) : null;
    case 'D MMM YYYY':
      m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]+(\d{4})$/.exec(s);
      return m ? ok(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]) : null;
    case "MM/DD'YY":
      m = /^(\d{1,2})\/\s?(\d{1,2})'(\d{2})$/.exec(s);
      return m ? ok(2000 + +m[3], +m[1], +m[2]) : null;
    case 'excel': {
      const n = Number(s);
      if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
      return iso(Date.UTC(1899, 11, 30) + n * DAY + 12 * 3_600_000);
    }
    default:
      return null;
  }
}

/** Words in the date column of a line that is no transaction (Rust `dates::is_summary`). */
const SUMMARY = /^[^\p{L}]*(totals?|subtotal|sum|summe|balance|opening|closing|beginning|ending|pending|saldo|endsaldo|anfangssaldo|gesamt|totaal|totale)(?!\p{L})/iu;

function detectDateFormat(values: string[]): { format?: string; ambiguous: boolean } {
  const vals = values.filter((v) => v && !SUMMARY.test(v));
  const readable: string[] = [];
  const ordered: string[] = [];
  for (const f of DATE_FORMATS) {
    const parsed = vals.map((v) => parseDate(v, f));
    if (!parsed.length || parsed.some((p) => p === null)) continue;
    let out = 0;
    for (let i = 1; i < parsed.length; i++) if ((parsed[i] as string) < (parsed[i - 1] as string)) out++;
    let back = 0;
    for (let i = 1; i < parsed.length; i++) if ((parsed[i] as string) > (parsed[i - 1] as string)) back++;
    readable.push(f);
    if (parsed.length < 3 || Math.min(out, back) <= Math.floor((parsed.length - 1) * 0.05)) ordered.push(f);
  }
  // Order only decides between formats that both read every value (Rust `dates::detect`).
  const fits = ordered.length ? ordered : readable;
  const differ = vals.some((v) => parseDate(v, 'MM/DD/YYYY') !== parseDate(v, 'DD/MM/YYYY'));
  return { format: fits[0], ambiguous: differ && fits.includes('MM/DD/YYYY') && fits.includes('DD/MM/YYYY') };
}

/** Amount text → cents (§15.2: thousands, decimal comma, (45.00), trailing minus, CR/DR). */
export function parseAmount(raw: string, decimalComma: boolean): number | null {
  let s = raw.trim().replace(/[−–]/g, '-').replace(/\s/g, '');
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  if (/CR$/i.test(s)) s = s.slice(0, -2);
  else if (/DR$/i.test(s)) {
    sign = -sign;
    s = s.slice(0, -2);
  }
  if (s.endsWith('-')) {
    sign = -sign;
    s = s.slice(0, -1);
  }
  if (s.startsWith('-')) {
    sign = -sign;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  s = s.replace(/[^\d.,]/g, '');
  if (decimalComma) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  if (!s || !Number.isFinite(n)) return null;
  return sign * Math.round(n * 100);
}

const PAYEE_RX = [
  /^(POS|DEBIT|PURCHASE|CHECKCARD|ACH|RECURRING|CARD PURCHASE)\s+/i,
  /^(SQ \*|TST\* |SP \*|PAYPAL \*|PP\*)/i,
  /[X*]{4,}\d{4}/gi,
  /#\d{3,}/g,
  /\s+\d{2}\/\d{2}(\/\d{2,4})?/g,
  // City + state: one city word (the spec's greedy form also ate merchant words, e.g. "GREENLEAF MARKET OAKLAND CA").
  /\s+[A-Z][A-Z.'-]+\s+[A-Z]{2}$/,
];

const BANK_TAIL = /\s+(DES:|INDN:|CO ID:|(PPD|WEB|CCD|TEL|ACH) ID\b|WEB PMTS?\b|(EPAY|ONLINE PMT|AUTOPAY)\s+\S*\d{4,}|REF\s*(NO|#|:)|TRACE\s*(NO|#|:)|CARD \d{4}\b|PASVOLGNR|TRANSACTIE:|TERM:).*$/i;
const PHONE = /(\+?1[-. ]?)?\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b|\b\d{3}-\d{7}\b/g;
const MARK = '\u0001';

/** `name` with the words `raw` writes in mixed case as `raw` writes them (Rust `payee::keep_case`): "Krause GmbH". */
function keepCase(raw: string, name: string): string {
  if (!/\p{Ll}/u.test(raw) || !/\p{Lu}/u.test(raw)) return name;
  const own = new Map(raw.split(/\s+/).filter((w) => /\p{Ll}/u.test(w)).map((w) => [w.toLowerCase(), w]));
  return name.split(' ').map((w) => own.get(w.toLowerCase()) ?? w).join(' ');
}

/** The name a person would call it (Rust `payee::clean`): without phone and reference numbers and the state after them; capitals tidied only where the bank shouted. */
export const cleanPayee = (raw: string): string => keepCase(raw, tidyPayee(raw));

function tidyPayee(raw: string): string {
  const cut = raw.replace(BANK_TAIL, '');
  const s = (cut.trim() ? cut : raw).replace(PHONE, ` ${MARK} `).replace(/\b\d{6,}\b/g, ` ${MARK} `);
  const words = s.split(/\s+/).filter(Boolean).map((w, i) => (i > 0 && (w.match(/\d/g)?.length ?? 0) >= 3 && /^[A-Z0-9*/-]+$/i.test(w) && /[a-z]/i.test(w) ? MARK : w));
  if (words.at(-2) === MARK && /^[A-Z]{2}$/i.test(words.at(-1)!)) words.pop();
  const kept = words.filter((w) => w !== MARK).join(' ');
  return normalizePayee(/\p{L}/u.test(kept) ? kept : raw);
}

export function normalizePayee(raw: string): string {
  let s = raw.trim();
  for (let pass = 0; pass < 2; pass++) for (const rx of PAYEE_RX) s = s.replace(rx, ' ').trim();
  s = s.replace(/\b(DEBIT|DEPOSIT|CREDIT|AUTOPAY|PPD ID.*|INV \d+|ONLINE PAYMENT TO|ONLINE TRANSFER TO)\b/gi, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) s = raw.trim();
  return s
    .toLowerCase()
    .split(' ')
    .map((w) => (w.length <= 2 && /\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
    .replace(/\b(Llc|Inc|Co)\b/g, (x) => (x === 'Llc' ? 'LLC' : x));
}

/** Whether two payees share a word stem (Rust `dedupe::shares_stem`): a 4+ letter word starting the other's, or the same first 5 letters. */
function sharesStem(a: string, b: string): boolean {
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter((w) => [...w].length >= 4);
  const wb = words(b);
  return words(a).some((x) => wb.some((y) => x.startsWith(y) || y.startsWith(x) || (x.length >= 5 && y.length >= 5 && x.slice(0, 5) === y.slice(0, 5))));
}

function jaroWinkler(a: string, b: string): number {
  const s1 = a.toLowerCase();
  const s2 = b.toLowerCase();
  if (s1 === s2) return 1;
  const md = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array(s1.length).fill(false);
  const m2 = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    for (let j = Math.max(0, i - md); j < Math.min(s2.length, i + md + 1); j++) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = m2[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - t / 2) / matches) / 3;
  let p = 0;
  while (p < 4 && s1[p] === s2[p]) p++;
  return jaro + p * 0.1 * (1 - jaro);
}

/** What a word in a "money in or out" column says (Rust `csv::money_in`). */
function moneyIn(word: string): boolean | null {
  const w = word.trim().replace(/^[^\p{L}\p{N}+-]+|[^\p{L}\p{N}+-]+$/gu, '').toLowerCase();
  if (/^(debit|dr|d|db|dbit|withdrawal|withdraw|out|money out|paid out|outflow|sale|purchase|charge|fee|expense|sent|debit card|af|soll|s|belastung|lastschrift|ausgabe|débit|debito|débito|cargo|uscita|-)$/.test(w)) return false;
  if (/^(credit|cr|c|crdt|deposit|in|money in|paid in|inflow|refund|return|income|received|bij|haben|h|gutschrift|einnahme|crédit|credito|crédito|abono|entrata|\+)$/.test(w)) return true;
  return null;
}

/** The column that gives unsigned amounts their direction (Rust `csv::guess_kind`). */
function guessKind(columns: string[], rows: string[][], amount: number, used: (number | undefined)[]): number | undefined {
  const vals = rows.map((r) => r[amount] ?? '').filter(Boolean);
  if (!vals.length || vals.some((v) => (parseAmount(v, false) ?? 0) < 0 || /CR\s*$/i.test(v))) return undefined;
  const at = columns.findIndex((_, i) => {
    if (i === amount || used.includes(i)) return false;
    const words = rows.filter((r) => (r[i] ?? '') && (r[amount] ?? '')).map((r) => r[i]);
    const ways = words.map(moneyIn);
    const short = words.some((w) => w.length === 1);
    return words.length > 0 && !ways.includes(null) && (!short || (ways.includes(true) && ways.includes(false)));
  });
  return at < 0 ? undefined : at;
}

/** The column that names each row's account, when it names more than one (Rust `csv::guess_account`). */
function guessAccount(columns: string[], rows: string[][], used: (number | undefined)[]): number | undefined {
  for (const k of ['account name', 'account', 'account number', 'konto', 'compte', 'cuenta', 'conto', 'rekening']) {
    const i = columns.findIndex((c, x) => c.trim().toLowerCase() === k && !used.includes(x));
    if (i < 0) continue;
    const n = new Set(rows.map((r) => (r[i] ?? '').trim()).filter(Boolean)).size;
    return n >= 2 && n <= 40 ? i : undefined;
  }
  return undefined;
}

function guessMapping(columns: string[], rows: string[][]): ImportMapping {
  const find = (...names: RegExp[]) => {
    for (const rx of names) {
      const i = columns.findIndex((c) => rx.test(c));
      if (i >= 0) return i;
    }
    return undefined;
  };
  const mapping: ImportMapping = { invert: false, decimalComma: false };
  mapping.date = find(/^(transaction |posted |posting |booking )?date$/i, /date/i);
  const plain = find(/^amount$/i);
  // "Debit Amount" and "Credit Amount" are a pair; one "Debit/Credit" column is neither of the two (Rust `guess_mapping`).
  const one = (rx: RegExp, not: RegExp) => {
    const i = columns.findIndex((c, x) => rx.test(c) && !(/debit/i.test(c) && /credit/i.test(c)) && !not.test(c) && rows.some((r) => parseAmount(r[x] ?? '', false) !== null));
    return i < 0 ? undefined : i;
  };
  mapping.debit = plain === undefined ? one(/debit|withdrawal|money out|paid out|outflow|charge|soll|belastung|débit|debe|cargo/i, /balance|saldo|date/i) : undefined;
  mapping.credit = plain === undefined ? one(/credit|deposit|money in|paid in|inflow|haben|gutschrift|crédit|haber|abono/i, /balance|saldo|date/i) : undefined;
  if (mapping.debit !== undefined && mapping.credit !== undefined && mapping.debit !== mapping.credit) {
    /* split columns */
  } else {
    mapping.amount = plain ?? find(/amount|betrag|bedrag|montant|importe|importo|valor|belopp/i);
    if (mapping.amount === undefined) mapping.amount = columns.findIndex((_, i) => rows.slice(0, 10).every((r) => parseAmount(r[i] ?? '', false) !== null && /\d/.test(r[i] ?? '')));
    if (mapping.amount !== undefined && mapping.amount < 0) mapping.amount = undefined;
    if (mapping.amount !== undefined) {
      mapping.debit = undefined;
      mapping.credit = undefined;
    }
  }
  mapping.payee = find(/^(payee|merchant|description)$/i, /payee|merchant|description/i, /name|narrative|beguenstigter|begünstigter|naam|omschrijving|libell|concepto|descri|details|beschreibung/i);
  mapping.memo = find(/memo|note|reference/i);
  mapping.balance = find(/balance/i);
  if (mapping.memo === mapping.payee) mapping.memo = undefined;
  // Rust `guess_mapping`: the bank's own category column (card exports carry one), matched to categories on preview.
  mapping.category = find(/^(category|categories|transaction category)$/i, /categor|kategorie|catégorie/i);
  if (mapping.category !== undefined && [mapping.payee, mapping.memo, mapping.date, mapping.amount].includes(mapping.category)) mapping.category = undefined;
  if (mapping.date === undefined) mapping.date = columns.findIndex((_, i) => rows.slice(0, 5).every((r) => DATE_FORMATS.some((f) => parseDate(r[i] ?? '', f))));
  if (mapping.date !== undefined && mapping.date < 0) mapping.date = undefined;
  const amtCol = mapping.amount ?? mapping.debit;
  if (amtCol !== undefined) {
    const vals = rows.map((r) => r[amtCol] ?? '').filter(Boolean);
    mapping.decimalComma = vals.length > 0 && vals.filter((v) => /\d+,\d{2}$/.test(v)).length / vals.length >= 0.8;
  }
  if (mapping.date !== undefined) {
    const f = detectDateFormat(rows.map((r) => r[mapping.date!] ?? '')).format;
    if (f) mapping.dateFormat = f;
  }
  const used = [mapping.date, mapping.amount, mapping.debit, mapping.credit, mapping.balance, mapping.payee, mapping.memo, mapping.category];
  if (mapping.amount !== undefined) mapping.kind = guessKind(columns, rows, mapping.amount, used);
  mapping.account = guessAccount(columns, rows, [...used, mapping.kind]);
  for (const k of Object.keys(mapping) as (keyof ImportMapping)[]) if (mapping[k] === undefined) delete mapping[k];
  return mapping;
}

interface ParsedRow {
  idx: number;
  date: string | null;
  amount: number | null;
  rawPayee: string;
  payee: string;
  memo: string;
  /** The file's own category text (QIF `L`, or the mapped CSV category column). */
  category: string;
  /** The file's own account name ({@link ImportMapping.account}). */
  account: string;
  fitid?: string;
}

/** Signed amount of one raw row under `mapping`, in cents (after `invert`). */
function rowAmount(r: string[], mapping: ImportMapping): number | null {
  let amount: number | null = null;
  if (mapping.amount !== undefined) {
    amount = parseAmount(r[mapping.amount] ?? '', mapping.decimalComma);
    const way = mapping.kind !== undefined ? moneyIn(r[mapping.kind] ?? '') : null;
    if (amount !== null && way !== null) amount = way ? Math.abs(amount) : -Math.abs(amount);
  } else if (mapping.debit !== undefined || mapping.credit !== undefined) {
    const d = mapping.debit !== undefined ? parseAmount(r[mapping.debit] ?? '', mapping.decimalComma) : null;
    const c = mapping.credit !== undefined ? parseAmount(r[mapping.credit] ?? '', mapping.decimalComma) : null;
    amount = d || c ? (c ? Math.abs(c) : 0) - (d ? Math.abs(d) : 0) : null;
  }
  if (amount !== null && mapping.invert) amount = -amount;
  return amount;
}

function parseRows(s: ImportSession, mapping: ImportMapping): ParsedRow[] {
  const fmt = mapping.dateFormat ?? (mapping.date !== undefined ? detectDateFormat(s.rows.map((r) => r[mapping.date!] ?? '')).format : undefined) ?? 'YYYY-MM-DD';
  return s.rows.map((r, idx) => {
    const date = mapping.date !== undefined ? parseDate(r[mapping.date] ?? '', fmt) : null;
    const amount = rowAmount(r, mapping);
    const rawPayee = mapping.payee !== undefined ? (r[mapping.payee] ?? '') : '';
    const category = s.format === 'qif' ? (s.qifCategory?.[idx] ?? '') : s.format === 'csv' && mapping.category !== undefined ? (r[mapping.category] ?? '').trim() : '';
    return { idx, date, amount, rawPayee, payee: cleanPayee(rawPayee || 'Unknown payee'), memo: mapping.memo !== undefined ? (r[mapping.memo] ?? '') : '', category, account: mapping.account !== undefined ? (r[mapping.account] ?? '').trim() : '', fitid: s.fitid !== undefined ? r[s.fitid] : undefined };
  });
}

function importKey(accountId: Id, date: string, amount: number, payee: string, occ: number): string {
  const s = `${accountId}|${date}|${amount}|${payee.toLowerCase()}|${occ}`;
  let h = 0xcbf29ce4;
  let h2 = 0x84222325;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ s.charCodeAt(i), 0x0100019d) >>> 0;
  }
  return `csv:${h.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

// ── rules

function matchCondition(c: RuleCondition, ctx: { payee: string; raw: string; memo: string; amount: number; accountId: Id | null; accountName: string; date: string }): boolean {
  const v = c.value;
  const str = (f: string) => f.toLowerCase();
  const field = (() => {
    switch (c.field) {
      case 'payee':
        return ctx.payee;
      case 'raw':
        return ctx.raw;
      case 'memo':
        return ctx.memo;
      case 'amount':
        return ctx.amount / 100;
      case 'abs_amount':
        return Math.abs(ctx.amount) / 100;
      case 'account':
        return ctx.accountName;
      case 'day_of_month':
        return Number(ctx.date.slice(8, 10));
    }
  })();
  if (c.field === 'account' && typeof v === 'string' && ctx.accountId === v) return c.op === 'equals' || c.op === 'in';
  switch (c.op) {
    case 'contains':
      return str(String(field)).includes(str(String(v ?? '')));
    case 'equals':
      return typeof field === 'number' ? field === Number(v) : str(String(field)) === str(String(v ?? ''));
    case 'starts_with':
      return str(String(field)).startsWith(str(String(v ?? '')));
    case 'regex': {
      const src = String(v ?? '');
      if (src.length > 262_144) return false;
      try {
        return new RegExp(src, 'i').test(String(field));
      } catch {
        return false;
      }
    }
    case 'lt':
      return Number(field) < Number(v);
    case 'gt':
      return Number(field) > Number(v);
    case 'between': {
      const [lo, hi] = Array.isArray(v) ? v.map(Number) : [NaN, NaN];
      return Number(field) >= lo && Number(field) <= hi;
    }
    case 'in':
      return Array.isArray(v) && v.map((x) => str(String(x))).includes(str(String(field)));
    default:
      return false;
  }
}

function rulesOf(ctx: MockCtx, setId: Id): Rule[] {
  const set = finSets(ctx).get(setId);
  if (set) ensureDefaultRules(ctx, set);
  return rulesTable(ctx)
    .filter((r) => r.setId === setId)
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
    .map(({ setId: _s, ...r }) => r);
}

function applyRules(rules: Rule[], tx: { payee: string; raw: string; memo: string; amount: number; accountId: Id | null; accountName: string; date: string }): { rule?: Rule; then: Rule['then'] } {
  const merged: Rule['then'] = {};
  let first: Rule | undefined;
  for (const r of rules) {
    if (!r.when.all.length || !r.when.all.every((c) => matchCondition(c, tx))) continue;
    first ??= r;
    Object.assign(merged, Object.fromEntries(Object.entries(r.then).filter(([, v]) => v !== undefined)));
    if (!r.continue) break;
  }
  return { rule: first, then: merged };
}

/** Whether `t` is shown as `name`, or the bank printed it that way (Rust `payees::carries_name`). */
export function carriesName(t: Txn, name: string): boolean {
  if (t.splitParent) return false;
  const k = (x: string) => x.trim().toLowerCase().split(/\s+/).join(' ');
  return k(t.payee) === k(name) || (t.source === 'import' && k(cleanPayee(t.raw)) === k(name));
}

function learnedCategory(l: Ledger, payee: string): Id | undefined {
  const counts = new Map<Id, number>();
  const p = payee.toLowerCase();
  for (const t of l.txns) {
    if (!t.categoryId || t.payee.toLowerCase() !== p) continue;
    counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
  }
  let best: Id | undefined;
  let n = 0;
  for (const [k, v] of counts) if (v > n) [best, n] = [k, v];
  return best;
}

export function emitChanged(ctx: MockCtx, dbId: Id): void {
  ctx.services.get<DbApi>('db.api')?.emitChanged(ctx, dbId);
}

export function updateTxnRows(ctx: MockCtx, updates: { id: Id; values: Record<Id, CellValue | null> }[]): void {
  const api = ctx.services.get<DbApi>('db.api');
  for (let i = 0; i < updates.length; i += 500) {
    if (api) api.updateRows(ctx, updates.slice(i, i + 500));
  }
}

// ───────────────────────────────────────────────────────────────────────────── handlers

function blockColor(c: string): import('../../types').BlockColor {
  const allowed = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
  return (allowed.includes(c) ? c : 'gray') as import('../../types').BlockColor;
}

const money = (cents: number, cur = 'USD') => ({ amount: centsToStr(cents), currency: cur });

// ───────────────────────────────────────────────────────────────────────────── ledger views (ULTRANOTE-1.0 §5)
// The same compact views Rust builds over its cached ledger (`finance_ledger`, `finance_txns_query`) and the
// key-based writes, in integer cents.

const HISTORY_DAYS = 90;
const RECENT_TXNS = 8;
const MAX_TXN_WINDOW = 1000;
const CLEARED_KEYS = ['uncleared', 'cleared', 'reconciled'];

/** Top-level rows (split parts nested), newest first; equal dates keep database order (Rust `top_level`). */
function topLevel(l: Ledger): Txn[] {
  const top = l.txns.filter((t) => !t.splitParent || !l.txnById.has(t.splitParent));
  const order = new Map(liveOrder(l).map((id, i) => [id, i]));
  return top.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)));
}

/** Database order of the transactions (the ledger sorts by date). */
const liveOrderCache = new WeakMap<Ledger, Id[]>();
function liveOrder(l: Ledger): Id[] {
  let o = liveOrderCache.get(l);
  if (!o) {
    o = l.txns.map((t) => t.id);
    liveOrderCache.set(l, o);
  }
  return o;
}

const needsCategory = (t: Txn) => !t.categoryId && !t.transferId && !t.hasSplits;

function clearedOf(l: Ledger, t: Txn): string {
  const p = t.splitParent ? l.txnById.get(t.splitParent) : undefined;
  return (p ?? t).cleared || 'uncleared';
}

function txnView(l: Ledger, t: Txn): import('../../types').LedgerTxn {
  const twin = t.transferId ? l.txnById.get(t.transferId) : undefined;
  return {
    id: t.id,
    rev: t.rev,
    date: t.date,
    payee: t.payee,
    raw: t.raw,
    memo: t.memo,
    amount: centsToStr(t.amount),
    accountId: t.accountId,
    categoryId: t.categoryId,
    transferId: t.transferId,
    transferAccountId: twin?.accountId ?? null,
    splitParent: t.splitParent,
    cleared: clearedOf(l, t) as import('../../types').ClearedState,
    reviewed: t.reviewed,
    source: t.source,
    tags: t.tags,
    ...(t.receipts.length ? { receipts: t.receipts } : {}),
    splits: t.hasSplits ? l.txns.filter((c) => c.splitParent === t.id).map((c) => txnView(l, c)) : [],
  };
}

/** Cleared balance as of `day` (opening plus cleared/reconciled top-level rows; Rust `cleared_balance`). */
function clearedAt(l: Ledger, a: Account, day: string): number {
  let b = a.opening;
  for (const t of balanceRows(l)) if (t.accountId === a.id && t.date <= day && clearedOf(l, t) !== 'uncleared') b += t.amount;
  return b;
}

function historyOf(l: Ledger, a: Account, today: string): number[] {
  const rows = balanceRows(l)
    .filter((t) => t.accountId === a.id && t.date <= today)
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
  let bal = balanceAt(l, a.id, today);
  const out: number[] = [];
  let k = 0;
  for (let d = 0; d < HISTORY_DAYS; d++) {
    const day = addDays(today, -d);
    out.push(bal / 100);
    while (k < rows.length && rows[k].date >= day) {
      bal -= rows[k].amount;
      k++;
    }
  }
  return out.reverse();
}

function ledgerView(ctx: MockCtx, set: FinSet, l: Ledger): import('../../types').FinanceLedger {
  const today = ctx.clock.today();
  const top = topLevel(l);
  const hasReviewed = !!l.roles.txn['txn.reviewed'];
  return {
    rev: String(ctx.db.version),
    currency: set.baseCurrency,
    today,
    dbs: { accounts: set.dbs.accounts, categories: set.dbs.categories, transactions: set.dbs.txns, recurring: set.dbs.recurring, goals: set.dbs.goals, budgets: null, payees: null },
    hasReviewed,
    accounts: l.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      institution: a.institution,
      currency: a.currency && a.currency !== set.baseCurrency ? a.currency : '',
      opening: centsToStr(a.opening),
      apr: a.apr,
      minPayment: centsToStr(a.minPayment),
      limit: a.limit === null ? null : centsToStr(a.limit),
      onBudget: a.onBudget,
      lowThreshold: a.lowThreshold === null ? null : centsToStr(a.lowThreshold),
      reconciled: a.reconciled,
      closed: a.closed,
      balance: centsToStr(balanceAt(l, a.id, today)),
      cleared: centsToStr(clearedAt(l, a, today)),
      history: historyOf(l, a, today),
    })),
    categories: l.categories.map((c) => ({ id: c.id, name: c.name, group: c.group, color: blockColor(c.color), icon: c.icon === 'circle' ? 'circle-dollar-sign' : c.icon, essential: c.essential, rollover: c.rollover, target: centsToStr(c.target), isIncome: c.income })),
    recurring: l.recurring.map((r) => ({ id: r.id, name: r.name, amount: centsToStr(r.amount), rrule: r.rrule, dtstart: r.dtstart, accountId: r.accountId, categoryId: r.categoryId, kind: r.kind, autopay: r.autopay, variable: r.variable, prevAmount: r.prevAmount === null ? null : centsToStr(r.prevAmount), cancelUrl: r.cancelUrl, ...(r.toAccountId ? { toAccountId: r.toAccountId } : {}) })),
    goals: l.goals.map((g) => ({ id: g.id, name: g.name, kind: g.kind, target: centsToStr(g.target), date: g.date, saved: centsToStr(g.saved), accountId: g.accountId, priority: g.priority, icon: g.icon })),
    recent: top.slice(0, RECENT_TXNS).map((t) => txnView(l, t)),
    counts: { txns: top.length, toReview: hasReviewed ? top.filter((t) => t.reviewed === false).length : null, uncategorized: top.filter(needsCategory).length },
    totals: ledgerTotals(l, today),
  };
}

/** Rust `ledger_totals` (cents, so exact; per-month factors as Rust `per_month`). */
function ledgerTotals(l: Ledger, today: string): NonNullable<import('../../types').FinanceLedger['totals']> {
  const perMonth = (rrule: string): number => {
    const freq = /FREQ=([A-Z]+)/.exec(rrule)?.[1] ?? 'MONTHLY';
    const n = Number(/INTERVAL=(\d+)/.exec(rrule)?.[1] ?? 1) || 1;
    return (freq === 'DAILY' ? 30.44 : freq === 'WEEKLY' ? 4.345 : freq === 'YEARLY' ? 1 / 12 : 1) / n;
  };
  let out = 0;
  let inc = 0;
  let subs = 0;
  for (const r of l.recurring) {
    const monthly = Math.abs(r.amount) * perMonth(r.rrule);
    // A transfer to your own savings is money you cannot spend after the schedule either (tile "Bills & transfers").
    if (r.kind === 'bill' || r.kind === 'transfer') out += monthly;
    else if (r.kind === 'subscription') {
      out += monthly;
      subs += monthly * 12;
    } else if (r.kind === 'income') inc += monthly;
  }
  let target = 0;
  let saved = 0;
  let monthly = 0;
  for (const g of l.goals) {
    const have = g.accountId && l.accounts.some((a) => a.id === g.accountId) ? balanceAt(l, g.accountId, today) : g.saved;
    target += g.target;
    saved += Math.min(g.target, have);
    // Dated goals still ahead (Rust `ledger_totals`): each one's plan, a linked account earning GOAL_ACCOUNT_YIELD_PCT.
    if (g.date && g.date > today) monthly += goalMonthlyCents(g.target, have, g.date, today, g.accountId ? GOAL_ACCOUNT_YIELD_PCT : 0);
  }
  return { monthlyOut: centsToStr(Math.round(out)), monthlyIn: centsToStr(Math.round(inc)), subscriptionsYear: centsToStr(Math.round(subs)), goalsTarget: centsToStr(target), goalsSaved: centsToStr(saved), goalsMonthly: centsToStr(monthly) };
}

function txnsQuery(ctx: MockCtx, l: Ledger, req: { filter?: string; accountId?: Id; search?: string; offset: number; limit: number; categoryId?: Id; from?: string; to?: string }): import('../../types').FinanceTxnPage {
  const filter = req.filter ?? 'all';
  if (!['all', 'review', 'uncategorized', 'transfers', 'income', 'receipt'].includes(filter)) ctx.fail('INVALID', 'unknown filter', { field: 'filter' });
  if (!Number.isInteger(req.limit) || req.limit < 0 || req.limit > MAX_TXN_WINDOW) ctx.fail('INVALID', `at most ${MAX_TXN_WINDOW} items are allowed`, { field: 'limit' });
  const needle = (req.search ?? '').trim().toLowerCase();
  if (req.from !== undefined) isoDate(ctx, 'from', req.from);
  if (req.to !== undefined) isoDate(ctx, 'to', req.to);
  const top = topLevel(l);
  /** The rows of `t` in the category asked for: its split parts, or itself. */
  const inCategory = (t: Txn): Txn[] => (t.hasSplits ? l.txns.filter((c) => c.splitParent === t.id) : [t]).filter((x) => x.categoryId === req.categoryId);
  const match = top.filter((t) => {
    if (req.accountId && t.accountId !== req.accountId) return false;
    if (req.from && t.date < req.from) return false;
    if (req.to && t.date > req.to) return false;
    if (req.categoryId && !inCategory(t).length) return false;
    if (filter === 'uncategorized' && !needsCategory(t)) return false;
    if (filter === 'review' && t.reviewed !== false) return false;
    if (filter === 'transfers' && !t.transferId) return false;
    if (filter === 'income' && !(t.amount > 0 && !t.transferId)) return false;
    if (filter === 'receipt' && !t.receipts.length) return false;
    if (!needle) return true;
    const catName = (id: Id | null) => (id ? (l.catById.get(id)?.name ?? '').toLowerCase() : '');
    const parts = t.hasSplits ? l.txns.filter((c) => c.splitParent === t.id) : [];
    // Like Rust: an amount as typed ("-82.17", "$1,500") matches the absolute amount; split parts by category.
    const amountNeedle = /^[\d.,\-\u2212$ ]+$/.test(needle) ? needle.replace(/[^\d.]/g, '') : '';
    return t.payee.toLowerCase().includes(needle) || t.raw.toLowerCase().includes(needle) || t.memo.toLowerCase().includes(needle) || catName(t.categoryId).includes(needle) || parts.some((p) => catName(p.categoryId).includes(needle)) || centsToStr(Math.abs(t.amount)).includes(needle) || (!!amountNeedle && centsToStr(Math.abs(t.amount)).includes(amountNeedle));
  });
  let inflow = 0;
  let outflow = 0;
  // Within a category the total is that category's: a split counts by its parts there, and a loan payment or an
  // investment counts although it is a transfer, as in the budget.
  for (const t of req.categoryId ? match.filter((x) => !movesInside(l, x)).flatMap(inCategory) : match.filter((x) => !x.transferId)) {
    if (t.amount > 0) inflow += t.amount;
    else outflow -= t.amount;
  }
  const hasReviewed = !!l.roles.txn['txn.reviewed'];
  return {
    rows: match.slice(req.offset ?? 0, (req.offset ?? 0) + req.limit).map((t) => txnView(l, t)),
    total: match.length,
    inflow: centsToStr(inflow),
    outflow: centsToStr(outflow),
    counts: { all: top.length, review: hasReviewed ? top.filter((t) => t.reviewed === false).length : null, uncategorized: top.filter(needsCategory).length },
  };
}

export function isoDate(ctx: MockCtx, field: string, s: string | undefined): string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T12:00:00Z`))) return ctx.fail('INVALID', 'must be a date (YYYY-MM-DD)', { field });
  return s;
}

export function amountCents(ctx: MockCtx, field: string, s: string | undefined): number {
  const n = Number(String(s ?? '').replace(/[−]/g, '-').trim());
  if (s === undefined || String(s).trim() === '' || !Number.isFinite(n) || Math.abs(n) > 1e12) return ctx.fail('INVALID', 'invalid amount', { field });
  return Math.round(n * 100);
}

/** The rows each statement import made, by job, for `import_undo`. */
const statementRows = new WeakMap<object, Map<Id, { dbId: Id; ids: Id[] }>>();
/** Takes back a statement import; null when the job is not one. */
export function undoStatement(ctx: MockCtx, jobId: Id): number | null {
  const made = statementRows.get(ctx.db)?.get(jobId);
  if (!made) return null;
  statementRows.get(ctx.db)!.delete(jobId);
  softDelete(ctx, made.ids);
  emitChanged(ctx, made.dbId);
  return made.ids.length;
}

export function softDelete(ctx: MockCtx, ids: Id[]): void {
  const rows = ctx.db.table<RowRecord>('db_rows');
  const now = ctx.clock.now();
  for (const id of ids) if (rows.has(id)) rows.update(id, (x) => void (x.deletedAt = now));
}

export const handlers: MockHandlers = {
  finance_ledger: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    return ledgerView(ctx, set, readLedger(ctx, set));
  },

  finance_txns_query: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    return txnsQuery(ctx, readLedger(ctx, set), req);
  },

  finance_txns_update: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const R = l.roles.txn;
    if (req.updates.length > 1000) ctx.fail('INVALID', 'at most 1000 items are allowed', { field: 'updates' });
    const out: { id: Id; values: Record<Id, CellValue | null> }[] = [];
    for (const u of req.updates) {
      const t = l.txnById.get(u.id);
      if (!t) return ctx.fail('NOT_FOUND', 'transaction not found');
      const values: Record<Id, CellValue | null> = {};
      const parts = l.txns.filter((x) => x.splitParent === t.id);
      // Rust `txns_update`: a move to another account takes the split parts along, in the new account's currency;
      // a transfer stays between its two accounts.
      const account = u.accountId !== undefined && u.accountId !== t.accountId ? u.accountId : t.accountId;
      const moved = account !== t.accountId;
      if (moved) {
        if (!account || !l.acctById.has(account)) ctx.fail('INVALID', 'unknown account', { field: 'accountId' });
        if (t.transferId) ctx.fail('INVALID', 'a transfer stays between its two accounts: delete it and add it again to move it', { field: 'accountId' });
        if (t.splitParent) ctx.fail('INVALID', 'this is part of a split: move the transaction instead', { field: 'accountId' });
        values[R['txn.account']] = V.rel([account!]);
        for (const part of parts) out.push({ id: part.id, values: { [R['txn.account']]: V.rel([account!]) } });
      }
      const cur = (account && l.acctById.get(account)?.currency) || set.baseCurrency;
      const oldCur = (t.accountId && l.acctById.get(t.accountId)?.currency) || set.baseCurrency;
      if (moved && cur !== oldCur) for (const part of parts) out.push({ id: part.id, values: { [R['txn.amount']]: V.money(part.amount, cur) } });
      if (u.payee !== undefined) {
        const name = u.payee.trim();
        if (!name) ctx.fail('INVALID', 'must not be empty', { field: 'payee' });
        if (name.length > 500) ctx.fail('INVALID', 'is too long', { field: 'payee' });
        // The preview keeps the payee in the title (no Payees database); split parts carry it too.
        if (name !== t.payee) {
          // Rust finds payees regardless of capitals and shows the payee's own name. A new spelling of the
          // transaction's own payee renames that payee on all of its transactions (fix1 review: a case-only rename);
          // a transaction moved onto another known payee takes that payee's spelling and renames nothing else
          // (fix1 r2 review: the Undo of that edit could not rename the others back).
          const same = name.toLowerCase();
          const own = t.payee.toLowerCase() === same;
          const known = own ? undefined : l.txns.find((o) => o.id !== t.id && !o.splitParent && o.payee.toLowerCase() === same)?.payee;
          const shown = known ?? name;
          values[l.primary.txn] = V.text(shown);
          for (const part of parts) out.push({ id: part.id, values: { [l.primary.txn]: V.text(shown) } });
          if (own)
            for (const o of l.txns) {
              if (o.id === t.id || o.splitParent === t.id || o.payee === name || o.payee.toLowerCase() !== same) continue;
              out.push({ id: o.id, values: { [l.primary.txn]: V.text(name) } });
            }
        }
      }
      if ('categoryId' in u && u.categoryId !== undefined) {
        if (u.categoryId !== null && !l.catById.has(u.categoryId)) ctx.fail('INVALID', 'unknown category', { field: 'categoryId' });
        values[R['txn.category']] = V.rel(u.categoryId ? [u.categoryId] : []);
      }
      if (u.receipts !== undefined) {
        if (!R['txn.receipt']) ctx.fail('INVALID', 'no Receipt column', { field: 'receipts' });
        values[R['txn.receipt']] = { t: 'files', v: u.receipts };
      }
      if (u.memo !== undefined) values[R['txn.memo']] = V.text(u.memo);
      if (u.date !== undefined) {
        const day = isoDate(ctx, 'date', u.date);
        if (t.splitParent && day !== t.date) ctx.fail('INVALID', "this is part of a split: change the transaction’s date instead", { field: 'date' });
        values[R['txn.date']] = V.date(day);
        // A split's parts are the same transaction: they move with it (Rust `txns_update`).
        for (const part of parts) out.push({ id: part.id, values: { [R['txn.date']]: V.date(day) } });
        // So does the other side of a transfer that was on the same day.
        const dayTwin = t.transferId ? l.txnById.get(t.transferId) : undefined;
        if (dayTwin && day !== t.date && dayTwin.date === t.date) out.push({ id: dayTwin.id, values: { [R['txn.date']]: V.date(day) } });
      }
      if (u.amount !== undefined) {
        const cents = amountCents(ctx, 'amount', u.amount);
        if (parts.length && cents !== t.amount) ctx.fail('INVALID', 'this transaction is split: change its parts, or remove the split first', { field: 'amount' });
        if (t.splitParent && cents !== t.amount) ctx.fail('INVALID', 'this is part of a split: edit the split instead', { field: 'amount' });
        values[R['txn.amount']] = V.money(cents, cur);
        // The mirrored other side of a transfer follows a new amount (same currency, opposite sign).
        const twin = t.transferId ? l.txnById.get(t.transferId) : undefined;
        const twinCur = twin ? (twin.accountId && l.acctById.get(twin.accountId)?.currency) || set.baseCurrency : '';
        if (twin && cents !== t.amount && twin.amount === -t.amount && twinCur === cur) out.push({ id: twin.id, values: { [R['txn.amount']]: V.money(-cents, cur) } });
      } else if (moved && cur !== oldCur) values[R['txn.amount']] = V.money(t.amount, cur);
      if (u.reviewed !== undefined && R['txn.reviewed']) values[R['txn.reviewed']] = V.check(u.reviewed);
      if (u.cleared !== undefined) {
        if (!CLEARED_KEYS.includes(u.cleared)) ctx.fail('INVALID', 'must be uncleared, cleared or reconciled', { field: 'cleared' });
        values[R['txn.cleared']] = V.status(u.cleared);
        for (const part of l.txns) if (part.splitParent === t.id) out.push({ id: part.id, values: { [R['txn.cleared']]: V.status(u.cleared) } });
      }
      if (Object.keys(values).length) out.push({ id: t.id, values });
    }
    // Rust `finance_txns_update`: the others that still carry the name one transaction had.
    const one = req.updates.length === 1 && req.updates[0].payee !== undefined ? l.txnById.get(req.updates[0].id) : undefined;
    const alike = one && one.payee !== req.updates[0].payee?.trim() ? l.txns.filter((t) => t.id !== one.id && carriesName(t, one.payee)).length : 0;
    updateTxnRows(ctx, out);
    return { updated: out.length, ...(alike ? { alike } : {}) };
  },

  /** Rust `finance_txns_delete`: transactions with their split parts (a part stands for its whole split). */
  finance_txns_delete: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const want = new Set<Id>();
    for (const id of req.ids ?? []) {
      const t = l.txnById.get(id);
      if (!t) return ctx.fail('NOT_FOUND', 'transaction not found');
      want.add(t.splitParent && l.txnById.has(t.splitParent) ? t.splitParent : id);
    }
    for (const t of l.txns) if (t.splitParent && want.has(t.splitParent)) want.add(t.id);
    const ids = [...want].sort();
    softDelete(ctx, ids);
    emitChanged(ctx, set.dbs.txns);
    return { ids };
  },

  finance_txn_create: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const R = l.roles.txn;
    const date = isoDate(ctx, 'date', req.date);
    const cents = amountCents(ctx, 'amount', req.amount);
    const acct = l.acctById.get(req.accountId);
    if (!acct) return ctx.fail('INVALID', 'unknown account', { field: 'accountId' });
    if (req.categoryId && !l.catById.has(req.categoryId)) ctx.fail('INVALID', 'unknown category', { field: 'categoryId' });
    if (!req.payee?.trim()) ctx.fail('INVALID', 'must not be empty', { field: 'payee' });
    // Rust links the payee found regardless of capitals and shows that payee's name: a known payee keeps its spelling.
    const typed = req.payee.trim();
    const known = l.txns.find((t) => !t.splitParent && t.payee.toLowerCase() === typed.toLowerCase())?.payee;
    const values: Record<Id, CellValue> = {
      [l.primary.txn]: V.text(known ?? typed),
      [R['txn.date']]: V.date(date),
      [R['txn.amount']]: V.money(cents, acct.currency || set.baseCurrency),
      [R['txn.account']]: V.rel([acct.id]),
      ...(req.categoryId ? { [R['txn.category']]: V.rel([req.categoryId]) } : {}),
      ...(req.memo?.trim() ? { [R['txn.memo']]: V.text(req.memo.trim()) } : {}),
      ...(R['txn.cleared'] ? { [R['txn.cleared']]: V.status('uncleared') } : {}),
      ...(R['txn.source'] ? { [R['txn.source']]: V.sel('manual') } : {}),
      // Entered by hand, field by field: nothing left to review.
      ...(R['txn.reviewed'] ? { [R['txn.reviewed']]: V.check(true) } : {}),
    };
    const row = createRow(ctx, set.dbs.txns, { values, silent: true });
    emitChanged(ctx, set.dbs.txns);
    return { id: row.id };
  },

  finance_txn_split: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const R = l.roles.txn;
    const parent = l.txnById.get(req.parentId);
    if (!parent) return ctx.fail('NOT_FOUND', 'transaction not found');
    if (parent.splitParent || parent.transferId) ctx.fail('INVALID', 'this transaction cannot be split', { field: 'parentId' });
    const parts = req.parts.map((p) => {
      const c = amountCents(ctx, 'parts.amount', p.amount);
      if (!l.catById.has(p.categoryId)) ctx.fail('INVALID', 'unknown category', { field: 'parts.categoryId' });
      if (c === 0 || c < 0 !== parent.amount < 0) ctx.fail('INVALID', "each part must have the transaction’s sign", { field: 'parts.amount' });
      return { categoryId: p.categoryId, cents: c };
    });
    if (parts.length && parts.reduce((s, p) => s + p.cents, 0) !== parent.amount) ctx.fail('INVALID', 'the parts must add up to the transaction', { field: 'parts' });
    softDelete(ctx, l.txns.filter((t) => t.splitParent === parent.id).map((t) => t.id));
    for (const p of parts) {
      createRow(ctx, set.dbs.txns, {
        silent: true,
        values: {
          [l.primary.txn]: V.text(parent.payee),
          [R['txn.date']]: V.date(parent.date),
          [R['txn.amount']]: V.money(p.cents, set.baseCurrency),
          ...(parent.accountId ? { [R['txn.account']]: V.rel([parent.accountId]) } : {}),
          [R['txn.category']]: V.rel([p.categoryId]),
          [R['txn.split_parent']]: V.rel([parent.id]),
          ...(R['txn.cleared'] ? { [R['txn.cleared']]: V.status(parent.cleared || 'uncleared') } : {}),
          ...(R['txn.reviewed'] ? { [R['txn.reviewed']]: V.check(true) } : {}),
        },
      });
    }
    if (parts.length) updateTxnRows(ctx, [{ id: parent.id, values: { [R['txn.category']]: V.rel([]) } }]);
    emitChanged(ctx, set.dbs.txns);
    return { parts: parts.length };
  },

  finance_reconcile: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const asOf = isoDate(ctx, 'asOf', req.asOf);
    const a = l.acctById.get(req.accountId);
    if (!a) return ctx.fail('INVALID', 'unknown account', { field: 'accountId' });
    const cleared = clearedAt(l, a, asOf);
    const lock = l.txns.filter((t) => t.accountId === a.id && t.date <= asOf && clearedOf(l, t) === 'cleared');
    const count = lock.filter((t) => !t.splitParent).length;
    let reconciled = a.reconciled;
    if (req.commit) {
      const R = l.roles.txn;
      updateTxnRows(ctx, lock.map((t) => ({ id: t.id, values: { [R['txn.cleared']]: V.status('reconciled') } })));
      const rec = l.roles.acct['acct.reconciled'];
      if (rec) {
        ctx.services.get<DbApi>('db.api')?.updateRows(ctx, [{ id: a.id, values: { [rec]: V.date(asOf) } }]);
        reconciled = asOf;
      }
    }
    return { cleared: centsToStr(cleared), count, reconciled };
  },

  finance_goal_upsert: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const G = l.roles.goal;
    const values: Record<Id, CellValue | null> = {};
    if (req.name !== undefined) {
      if (!req.name.trim()) ctx.fail('INVALID', 'must not be empty', { field: 'name' });
      values[l.primary.goal] = V.text(req.name.trim());
    }
    if (req.target !== undefined) values[G['goal.target']] = V.money(amountCents(ctx, 'target', req.target), set.baseCurrency);
    if (req.saved !== undefined) values[G['goal.saved']] = V.money(amountCents(ctx, 'saved', req.saved), set.baseCurrency);
    if (req.date !== undefined && G['goal.date']) {
      if (req.date === null) values[G['goal.date']] = null;
      else {
        const day = isoDate(ctx, 'date', req.date);
        // As Rust: a target date lies ahead; a goal whose date has passed can be edited without moving it.
        const unchanged = !!req.id && l.goals.find((g) => g.id === req.id)?.date === day;
        if (day < ctx.clock.today() && !unchanged) ctx.fail('INVALID', 'choose a date from today on', { field: 'date' });
        values[G['goal.date']] = V.date(day);
      }
    }
    if (req.kind !== undefined) {
      if (!['emergency', 'sinking', 'savings'].includes(req.kind)) ctx.fail('INVALID', 'must be emergency, sinking or savings', { field: 'kind' });
      if (G['goal.kind']) values[G['goal.kind']] = V.sel(req.kind);
    }
    if (req.id) {
      if (!l.goals.some((g) => g.id === req.id)) return ctx.fail('NOT_FOUND', 'goal not found');
      ctx.services.get<DbApi>('db.api')?.updateRows(ctx, [{ id: req.id, values }]);
      return { id: req.id };
    }
    if (req.name === undefined || req.target === undefined) return ctx.fail('INVALID', 'a new goal needs a name and a target', { field: 'name' });
    if (G['goal.saved'] && !values[G['goal.saved']]) values[G['goal.saved']] = V.money(0, set.baseCurrency);
    if (G['goal.icon']) values[G['goal.icon']] = V.text('target');
    const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Record<Id, CellValue>;
    const row = createRow(ctx, set.dbs.goals, { values: clean, silent: true });
    emitChanged(ctx, set.dbs.goals);
    return { id: row.id };
  },

  finance_account_create: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const A = l.roles.acct;
    const types = ['checking', 'savings', 'credit_card', 'student_loan', 'auto_loan', 'mortgage', 'personal_loan', 'investment', 'cash', 'other_asset', 'other_liability'];
    if (!types.includes(req.type)) ctx.fail('INVALID', 'unknown account type', { field: 'type' });
    if (!req.name?.trim()) ctx.fail('INVALID', 'must not be empty', { field: 'name' });
    const cents = (field: string, v?: string) => (v === undefined || String(v).trim() === '' ? null : amountCents(ctx, field, v));
    const opening = cents('opening', req.opening);
    const limit = cents('limit', req.limit);
    const minPayment = cents('minPayment', req.minPayment);
    const onBudget = req.onBudget ?? ['checking', 'savings', 'cash', 'credit_card'].includes(req.type);
    const inst = findProp(ctx, set.dbs.accounts, 'Institution');
    const values: Record<Id, CellValue> = {
      [l.primary.acct]: V.text(req.name.trim()),
      [A['acct.type']]: V.sel(req.type),
      ...(opening !== null && A['acct.opening'] ? { [A['acct.opening']]: V.money(opening, set.baseCurrency) } : {}),
      ...(limit !== null && A['acct.limit'] ? { [A['acct.limit']]: V.money(limit, set.baseCurrency) } : {}),
      ...(minPayment !== null && A['acct.min_payment'] ? { [A['acct.min_payment']]: V.money(minPayment, set.baseCurrency) } : {}),
      ...(req.apr !== undefined && A['acct.apr'] ? { [A['acct.apr']]: V.num(req.apr) } : {}),
      ...(req.institution?.trim() && inst ? { [inst]: V.text(req.institution.trim()) } : {}),
      ...(A['acct.on_budget'] ? { [A['acct.on_budget']]: V.check(onBudget) } : {}),
    };
    const row = createRow(ctx, set.dbs.accounts, { values, silent: true });
    emitChanged(ctx, set.dbs.accounts);
    return { id: row.id };
  },

  finance_budget_assign_many: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const month = validMonth(ctx, req.month);
    if (req.items.length > 1000) ctx.fail('INVALID', 'at most 1000 items are allowed', { field: 'items' });
    for (const it of req.items) {
      if (!l.catById.has(it.categoryId)) ctx.fail('NOT_FOUND', 'Category not found', { field: 'categoryId' });
      budgets(ctx).put({ id: `${set.id}|${month}|${it.categoryId}`, setId: set.id, month, categoryId: it.categoryId, assigned: amountCents(ctx, 'items.amount', it.amount) });
    }
    const b = computeBudget(ctx, readLedger(ctx, set), month);
    if (req.items.length) ctx.services.get<(id: Id | null, item: string) => void>('lifeapp.checklist.tick')?.(set.instanceId, 'budget');
    return {
      toBeAssigned: centsToStr(givesAll(set.method) ? (b.tba.get(month) ?? 0) : 0),
      categories: req.items.map((it) => ({ categoryId: it.categoryId, available: centsToStr(b.cats.get(month)?.get(it.categoryId)?.available ?? 0) })),
    };
  },

  finance_overview: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const today = ctx.clock.today();
    const month = validMonth(ctx, req.month);
    const cur = set.baseCurrency;
    const pf = countsPortfolio(ctx, cur);
    const nw = netWorthAt(ctx, l, today, undefined, cur, pf);
    const nw30 = netWorthAt(ctx, l, addDays(today, -30), undefined, cur, pf);
    const b = computeBudget(ctx, l, month);
    const cm = b.cats.get(month) ?? new Map<Id, CatMonth>();
    const pc = pace(ctx, month);
    const lines = l.categories
      .filter((c) => !c.income)
      .map((c) => {
        const v = cm.get(c.id) ?? { assigned: 0, activity: 0, available: 0, rollover: 0 };
        return { categoryId: c.id, name: c.name, group: c.group, color: blockColor(c.color), assigned: money(v.assigned, cur), activity: money(v.activity, cur), available: money(v.available, cur), pace: pc };
      });
    const ess = essentialMonthly(l, today);
    const ef = emergencyBalance(l, today);
    // `debtFreeDate` (Rust `debt_free_date`): minimums only, starting next month (this month's payments are in the
    // ledger) — the Overview tile, the `debt_free_date` metric and its KPI tile all show this one date.
    const debts = debtsOf(l, today);
    const debtStart = addMonths(today.slice(0, 7), 1);
    const plan = debts.length ? simulate(debts, 'avalanche', 0, debtStart, undefined, true) : null;
    const upcoming: { rowId: Id; name: string; due: string; amount: { amount: string; currency: string }; autopay: boolean }[] = [];
    for (const r of l.recurring) {
      if (r.kind === 'income') continue;
      const due = nextDue(r, today);
      if (due && due <= addDays(today, 14)) upcoming.push({ rowId: r.id, name: r.name, due, amount: money(r.amount, cur), autopay: r.autopay });
    }
    upcoming.sort((a, b2) => (a.due < b2.due ? -1 : 1));
    const left = leftToSpendOf(l, b, month, set.method);
    return {
      netWorth: money(nw.assets - nw.liabilities, cur),
      netWorthDelta30d: money(nw.assets - nw.liabilities - (nw30.assets - nw30.liabilities), cur),
      assets: money(nw.assets, cur),
      liabilities: money(nw.liabilities, cur),
      investments: nw.investments !== null ? money(nw.investments, cur) : undefined,
      efBalance: money(ef, cur),
      essentialMonthly: money(ess, cur),
      toBeAssigned: givesAll(set.method) ? money(b.tba.get(month) ?? 0, cur) : undefined,
      // Like Rust `budget::compute`: zero-based and envelope budgets report To be assigned instead.
      leftToSpend: left ? money(left.left, cur) : undefined,
      // Rust `Overview::left_budget` / `left_spent` (fix round 2C, MO-15): what Budget's hero is made of.
      leftBudget: left ? money(left.budget, cur) : undefined,
      leftSpent: left ? money(left.spent, cur) : undefined,
      uncategorizedOut: money(uncategorizedOut(l, month), cur),
      // Investments is set up but its money is in another currency than Money's, so it is not in net worth: say so.
      investmentsLeftOut: !pf && investmentValue(ctx, today) !== null ? vaultSettings(ctx).baseCurrency || 'USD' : undefined,
      savingsRate3m: savingsRate3m(l, today),
      income3m: money(flows(l, ...savingsWindow(today)).income, cur),
      efMonths: ess > 0 ? ef / ess : 0,
      debtFreeDate: plan && plan.months < 600 ? addMonths(debtStart, plan.months - 1) : undefined,
      budget: lines,
      upcoming: upcoming.slice(0, 12),
      uncategorized: spendRows(l).filter((t) => !t.categoryId && !isTransfer(l, t)).length,
      asOf: ctx.clock.now(),
    };
  },

  /**
   * Rust `networth_series`, rule for rule: one {@link netWorthAt} point per month (`YYYY-MM`) — month ends, the
   * current month as of today, so the last point is the overview's net worth — from the first ledger or Portfolio
   * transaction (before the ledger starts, accounts sit at their opening balance); Net worth snapshot rows the user
   * entered (any source but Auto/Automatic) override past months; the current month is always live.
   */
  finance_networth_series: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const today = ctx.clock.today();
    const cur = set.baseCurrency;
    const span: Record<string, number> = { '6m': 6, '1y': 12, '3y': 36, '5y': 60 };
    const n = span[req.range];
    if (n === undefined && req.range !== 'all') ctx.fail('INVALID', 'Range must be 6m, 1y, 3y, 5y or all', { field: 'range' });
    const to = today.slice(0, 7);
    const pf = countsPortfolio(ctx, cur);
    const firsts = [l.txns.reduce<string | null>((m, t) => (m === null || t.date < m ? t.date : m), null), pf ? portfolioFirstDate(ctx) : null].filter((d): d is string => !!d);
    const earliest = firsts.length ? firsts.reduce((a, b2) => (a < b2 ? a : b2)).slice(0, 7) : to;
    const from = n !== undefined ? addMonths(to, -(n - 1)) : earliest;
    const points = new Map<string, NetWorthPoint>();
    for (let m = from > earliest ? from : earliest; m <= to; m = addMonths(m, 1)) {
      points.set(m, netWorthAt(ctx, l, m === to ? today : `${m}-${String(daysInMonth(m)).padStart(2, '0')}`, undefined, cur, pf));
    }
    for (const [m, p] of manualSnapshots(ctx, set)) if (m >= from && m < to) points.set(m, p);
    const months = [...points.keys()].sort();
    const at = (m: string) => points.get(m)!;
    return {
      t: months,
      assets: months.map((m) => at(m).assets / 100),
      liabilities: months.map((m) => at(m).liabilities / 100),
      net: months.map((m) => (at(m).assets - at(m).liabilities) / 100),
      currency: cur,
    };
  },

  finance_spending_breakdown: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const from = req.from?.slice(0, 10);
    const to = req.to?.slice(0, 10);
    if (!from || !to || from > to) ctx.fail('INVALID', 'Choose a valid date range', { field: 'from' });
    const len = dayDiff(from, to) + 1;
    const prevFrom = addDays(from, -len);
    const prevTo = addDays(from, -1);
    const keyOf = (t: Txn): { key: string; label: string; color?: string } => {
      const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
      switch (req.by) {
        case 'group':
          return { key: c?.group ?? 'Uncategorised', label: c?.group ?? 'Uncategorised' };
        case 'payee':
          return { key: t.payee.toLowerCase(), label: t.payee };
        case 'account': {
          const a = t.accountId ? l.acctById.get(t.accountId) : undefined;
          return { key: a?.id ?? 'none', label: a?.name ?? 'No account' };
        }
        default:
          return { key: c?.id ?? 'uncategorized', label: c?.name ?? 'Uncategorised', color: c?.color };
      }
    };
    const sum = (a: string, b2: string) => {
      const m = new Map<string, { label: string; color?: string; amount: number }>();
      for (const t of spendRows(l)) {
        // Net spending per key (Rust `metrics::spend_by`, the N-MO3 definition of {@link flows}): income and saving
        // categories are not spending, an uncategorised inflow is no refund; keys at or below zero are dropped below.
        if (t.date < a || t.date > b2 || isTransfer(l, t)) continue;
        const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
        if (c?.income || isSavingCat(c) || (!c && t.amount > 0)) continue;
        const k = keyOf(t);
        const e = m.get(k.key) ?? { label: k.label, color: k.color, amount: 0 };
        e.amount += -t.amount;
        m.set(k.key, e);
      }
      return m;
    };
    const curr = sum(from, to);
    const prev = sum(prevFrom, prevTo);
    const positive = [...curr.entries()].filter(([, e]) => e.amount > 0);
    const total = positive.reduce((s, [, e]) => s + e.amount, 0);
    return positive
      .sort((a, b2) => b2[1].amount - a[1].amount)
      .map(([key, e]) => {
        const p = prev.get(key)?.amount;
        return { key, label: e.label, color: e.color, amount: centsToStr(e.amount), pct: total ? e.amount / total : 0, deltaPct: p !== undefined && p > 0 ? (e.amount - p) / p : undefined };
      });
  },

  finance_cashflow_sankey: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const month = validMonth(ctx, req.month);
    const inMonth = (t: Txn) => t.date.slice(0, 7) === month;
    const incomeBy = new Map<string, number>();
    const spendBy = new Map<string, Map<string, number>>();
    let saved = 0;
    let invested = 0;
    let debt = 0;
    for (const t of spendRows(l)) {
      if (!inMonth(t)) continue;
      const acct = t.accountId ? l.acctById.get(t.accountId) : undefined;
      if (isTransfer(l, t)) {
        // Outflows from on-budget accounts to savings / investments / debts are where the surplus went.
        if (t.amount >= 0 || !acct?.onBudget) continue;
        const twin = t.transferId ? l.txnById.get(t.transferId) : undefined;
        const dest = twin?.accountId ? l.acctById.get(twin.accountId) : undefined;
        if (!dest || dest.type === 'checking' || dest.type === 'credit_card') continue;
        if (dest.type === 'investment') invested += -t.amount;
        else if (DEBT_TYPES.has(dest.type)) debt += -t.amount;
        else saved += -t.amount;
        continue;
      }
      if (acct && acct.type === 'investment') continue;
      const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
      // Uncategorised inflows are neither income nor spending until categorised (N-MO3, Rust `cashflow_sankey`).
      if (!c && t.amount > 0) continue;
      if (c?.income) {
        incomeBy.set(c.name, (incomeBy.get(c.name) ?? 0) + t.amount);
        continue;
      }
      const g = c?.group ?? 'Uncategorised';
      const name = c?.name ?? 'Uncategorised';
      let gm = spendBy.get(g);
      if (!gm) spendBy.set(g, (gm = new Map()));
      gm.set(name, (gm.get(name) ?? 0) + -t.amount);
    }
    // A refund lowers its own category; what nets to nothing or less is not drawn (Rust `cashflow_sankey`).
    for (const [name, v] of incomeBy) if (v <= 0) incomeBy.delete(name);
    for (const gm of spendBy.values()) for (const [name, v] of gm) if (v <= 0) gm.delete(name);
    const income = [...incomeBy.values()].reduce((s, v) => s + v, 0);
    const spent = [...spendBy.values()].reduce((s, m) => s + [...m.values()].reduce((a, v) => a + v, 0), 0);
    const leftover = Math.max(0, income - spent - saved - invested - debt);
    // The month used more than it earned: the rest came out of savings (Rust adds the same source).
    const drawn = Math.max(0, spent + saved + invested + debt - income);
    if (drawn > 0) incomeBy.set(SANKEY_FROM_SAVINGS, drawn);
    const nodes: { name: string; color?: string }[] = [];
    const links: { source: number; target: number; value: number }[] = [];
    const node = (name: string, color?: string) => {
      nodes.push({ name, color });
      return nodes.length - 1;
    };
    const incomeSources = [...incomeBy.entries()].sort((a, b2) => b2[1] - a[1]);
    const hub = node('Income');
    for (const [name, v] of incomeSources) links.push({ source: node(name), target: hub, value: v / 100 });
    const groupOrder = ['Bills', 'Everyday', 'Fun', 'Uncategorised'];
    for (const g of [...groupOrder, ...[...spendBy.keys()].filter((k) => !groupOrder.includes(k))]) {
      const gm = spendBy.get(g);
      if (!gm) continue;
      const total = [...gm.values()].reduce((s, v) => s + v, 0);
      if (total <= 0) continue;
      const gi = node(g);
      links.push({ source: hub, target: gi, value: total / 100 });
      const cats = [...gm.entries()].sort((a, b2) => b2[1] - a[1]);
      const top = cats.slice(0, 4);
      const rest = cats.slice(4).reduce((s, [, v]) => s + v, 0);
      for (const [name, v] of top) links.push({ source: gi, target: node(name), value: v / 100 });
      if (rest > 0) links.push({ source: gi, target: node(`Other ${g.toLowerCase()}`), value: rest / 100 });
    }
    const savingsTotal = saved + invested + debt + leftover;
    if (savingsTotal > 0) {
      const si = node('Saved & paid down');
      links.push({ source: hub, target: si, value: savingsTotal / 100 });
      if (saved) links.push({ source: si, target: node('Savings'), value: saved / 100 });
      if (invested) links.push({ source: si, target: node('Investing'), value: invested / 100 });
      if (debt) links.push({ source: si, target: node('Debt payments'), value: debt / 100 });
      if (leftover) links.push({ source: si, target: node('Left over'), value: leftover / 100 });
    }
    return { nodes, links };
  },

  finance_budget_month: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const month = validMonth(ctx, req.month);
    const b = computeBudget(ctx, l, month);
    const cm = b.cats.get(month) ?? new Map<Id, CatMonth>();
    return {
      categories: l.categories
        .filter((c) => !c.income)
        .map((c) => {
          const v = cm.get(c.id) ?? { assigned: 0, activity: 0, available: 0, rollover: 0 };
          return { categoryId: c.id, assigned: centsToStr(v.assigned), activity: centsToStr(v.activity), available: centsToStr(v.available), rollover: centsToStr(v.rollover) };
        }),
      toBeAssigned: centsToStr(givesAll(set.method) ? (b.tba.get(month) ?? 0) : 0),
      currency: set.baseCurrency,
      method: set.method as BudgetMonth['method'],
      income: centsToStr(b.income.get(month) ?? 0),
      uncategorizedOut: centsToStr(uncategorizedOut(l, month)),
      ...(() => {
        const left = leftToSpendOf(l, b, month, set.method);
        return left ? { leftToSpend: centsToStr(left.left), leftBudget: centsToStr(left.budget), leftSpent: centsToStr(left.spent), ...(set.method === 'pay_yourself_first' ? { savingsShare: 0.2 } : {}) } : {};
      })(),
      // Rust `budget_totals`: non-income categories, grouped in category order (cents, so exact).
      ...(() => {
        const groups = new Map<string, { assigned: number; activity: number; available: number }>();
        const t = { assigned: 0, spent: 0, available: 0 };
        for (const c of l.categories.filter((x) => !x.income)) {
          const v = cm.get(c.id) ?? { assigned: 0, activity: 0, available: 0, rollover: 0 };
          const g = groups.get(c.group) ?? { assigned: 0, activity: 0, available: 0 };
          g.assigned += v.assigned;
          g.activity += v.activity;
          g.available += v.available;
          groups.set(c.group, g);
          t.assigned += v.assigned;
          t.spent -= v.activity;
          t.available += v.available;
        }
        return {
          totals: { assigned: centsToStr(t.assigned), spent: centsToStr(t.spent), available: centsToStr(t.available) },
          groups: [...groups].map(([group, g]) => ({ group, assigned: centsToStr(g.assigned), activity: centsToStr(g.activity), available: centsToStr(g.available) })),
        };
      })(),
    };
  },

  finance_budget_assign: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const month = validMonth(ctx, req.month);
    if (!l.catById.has(req.categoryId)) ctx.fail('NOT_FOUND', 'Category not found', { field: 'categoryId' });
    const n = Number(String(req.amount).replace(/[−]/g, '-'));
    if (!Number.isFinite(n) || Math.abs(n) > 1e10) ctx.fail('INVALID', 'Enter an amount', { field: 'amount' });
    budgets(ctx).put({ id: `${set.id}|${month}|${req.categoryId}`, setId: set.id, month, categoryId: req.categoryId, assigned: Math.round(n * 100) });
    const b = computeBudget(ctx, readLedger(ctx, set), month);
    ctx.services.get<(id: Id | null, item: string) => void>('lifeapp.checklist.tick')?.(set.instanceId, 'budget');
    return { available: centsToStr(b.cats.get(month)?.get(req.categoryId)?.available ?? 0), toBeAssigned: centsToStr(givesAll(set.method) ? (b.tba.get(month) ?? 0) : 0) };
  },

  finance_import_start: async (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const file = ctx.grants.read(req.grantId);
    if (file.size > 25 * 1024 * 1024) ctx.fail('TOO_LARGE', 'Statements over 25 MB are not supported');
    const buf = await file.text();
    const head = buf.slice(0, 400).trimStart();
    const lower = file.name.toLowerCase();
    let format: ImportSession['format'] = 'csv';
    if (/^OFXHEADER:\s*100/i.test(head) || /<OFX>/i.test(head.slice(0, 400))) format = lower.endsWith('.qfx') ? 'qfx' : 'ofx';
    else if (/^<\?xml/i.test(head) && /<\?OFX/i.test(buf.slice(0, 600))) format = lower.endsWith('.qfx') ? 'qfx' : 'ofx';
    else if (/^!Type:/i.test(head)) format = 'qif';
    let columns: string[];
    let rows: string[][];
    let fitid: number | undefined;
    let ledger: OfxLedger[] | undefined;
    let qifC: string[] | undefined;
    let qifCat: string[] | undefined;
    let qifSplits: QifSplit[][] | undefined;
    if (format === 'ofx' || format === 'qfx') {
      ({ columns, rows } = parseOfx(buf));
      fitid = 4;
      ledger = parseOfxLedgers(buf);
    } else if (format === 'qif') ({ columns, rows, cleared: qifC, categories: qifCat, splits: qifSplits } = parseQif(buf));
    else {
      const all = parseCsv(buf);
      if (!all.length) ctx.fail('INVALID', 'That file has no rows');
      const first = all[0];
      const looksHeader = first.some((c) => /[a-z]/i.test(c)) && !first.some((c) => DATE_FORMATS.some((f) => parseDate(c, f)));
      columns = looksHeader ? first.map((c, i) => c || `Column ${i + 1}`) : first.map((_, i) => `Column ${i + 1}`);
      rows = looksHeader ? all.slice(1) : all;
    }
    if (rows.length > 100_000) ctx.fail('TOO_LARGE', 'At most 100,000 rows per import');
    if (!rows.length) ctx.fail('INVALID', 'No transactions found in that file');
    const fingerprint = fingerprintOf(columns);
    const prof = profiles(ctx).find((p) => p.setId === set.id && p.fingerprint === fingerprint);
    const mapping = prof ? prof.mapping : guessMapping(columns, rows);
    // Rust `finance_import_start`: dates that read both ways are taken the way this person writes dates.
    if (!prof && format === 'csv' && mapping.date !== undefined && vaultSettings(ctx).dateFormat === 'dmy' && detectDateFormat(rows.map((r) => r[mapping.date!] ?? '')).ambiguous) mapping.dateFormat = 'DD/MM/YYYY';
    const l = readLedger(ctx, set);
    // Rust `account_guess_of`: a saved layout's account first, while it is open (MO-17).
    const profAcct = prof?.accountId ? l.acctById.get(prof.accountId) : undefined;
    const accountGuess =
      (profAcct && !profAcct.closed ? profAcct.id : undefined) ??
      l.accounts.find((a) => lower.includes(a.name.toLowerCase().split(' ')[0]) || lower.includes(a.type.replace('_', '')) || (a.type === 'credit_card' && /card|visa|amex|master/.test(lower)))?.id ??
      l.accounts.find((a) => a.type === 'checking')?.id;
    const id = ctx.id();
    sessionsOf(ctx).set(id, { id, setId: set.id, format, columns, rows, fingerprint, fileName: file.name, fitid, ledger, qifCleared: qifC, qifCategory: qifCat, qifSplits, createdAt: ctx.clock.now() });
    return {
      importId: id,
      format,
      columns,
      sample: rows.slice(0, 8),
      mappingGuess: mapping,
      profileMatch: prof ? { id: prof.id, name: prof.name } : undefined,
      accountGuess,
      rowCount: rows.length,
      encoding: 'utf-8',
      warnings: [],
      ...(format === 'csv' && !prof && mapping.date !== undefined && detectDateFormat(rows.map((r) => r[mapping.date!] ?? '')).ambiguous ? { dateAmbiguity: ['MM/DD/YYYY', 'DD/MM/YYYY'] } : {}),
      ...(format === 'csv' && mapping.account !== undefined ? { fileAccounts: [...new Set(rows.map((r) => (r[mapping.account!] ?? '').trim()).filter(Boolean))].slice(0, 40) } : {}),
    };
  },

  finance_import_preview: (req, ctx) => {
    const s = sessionsOf(ctx).get(req.importId);
    if (!s) ctx.fail('NOT_FOUND', 'This import expired. Choose the file again.');
    const set = finSets(ctx).require(s!.setId);
    const l = readLedger(ctx, set);
    if (!l.acctById.has(req.accountId)) ctx.fail('INVALID', 'Choose an account', { field: 'accountId' });
    return previewImport(ctx, l, s!, req.mapping, req.accountId, req.accounts).result;
  },

  finance_import_commit: async (req, ctx) => {
    const s = sessionsOf(ctx).get(req.importId);
    if (!s) ctx.fail('NOT_FOUND', 'This import expired. Choose the file again.');
    const set = finSets(ctx).require(s!.setId);
    const l = readLedger(ctx, set);
    const acct = l.acctById.get(req.accountId);
    if (!acct) ctx.fail('INVALID', 'Choose an account', { field: 'accountId' });
    const { result: preview, keys } = previewImport(ctx, l, s!, req.mapping, req.accountId, req.accounts);
    /** New rows by the file's index: the two halves of a transfer inside the file find each other. */
    const byIndex = new Map<number, Id>();
    const skip = new Set(req.skip ?? []);
    const R = l.roles.txn;
    const parsed = parseRows(s!, req.mapping);
    const total = preview.rows.length;
    let inserted = 0;
    let skipped = 0;
    let transfersLinked = 0;
    const rulesUsed = new Map<Id, number>();
    const rows = ctx.db.table<RowRecord>('db_rows');
    // Rust `commit_import`: the first statement into an empty account with no opening balance sets the opening
    // balance from the file's closing balance, so the account then shows what the bank shows.
    const fresh = !l.txns.some((t) => t.accountId === req.accountId) && acct!.opening === 0;
    const statementDate = preview.statement?.asOf;
    let throughStatement = 0;
    for (let k = 0; k < preview.rows.length; k++) {
      const pr = preview.rows[k];
      if (k % 25 === 0) {
        (ctx as MockCallCtx).checkCancelled?.();
        (ctx as MockCallCtx).progress?.(k, total, 'Importing transactions');
        await ctx.sleep(8);
      }
      if (skip.has(pr.idx) || pr.duplicateOf) {
        skipped++;
        continue;
      }
      const o = req.overrides?.[pr.idx] ?? {};
      const raw = parsed[pr.idx];
      const into = (pr.accountId && l.acctById.get(pr.accountId)) || acct!;
      const pair = pr.transferPair?.startsWith('#') ? byIndex.get(Number(pr.transferPair.slice(1))) : pr.transferPair;
      const values: Record<Id, CellValue> = {
        [l.primary.txn]: V.text(o.payee ?? pr.payee),
        [R['txn.date']]: V.date(pr.date),
        [R['txn.amount']]: V.money(strToCents(pr.amount), into.currency),
        [R['txn.account']]: V.rel([into.id]),
        [R['txn.raw']]: V.text(pr.rawPayee),
        // Same rule as Rust `finance_import_commit`: OFX/QFX rows are bank-posted (cleared); QIF follows its `C`
        // field; CSV carries no status, so rows stay uncleared until the user reconciles. Source is always
        // "import" (a rule's category is provenance, not source) and every imported row starts unreviewed.
        [R['txn.import_id']]: V.text(keys.get(pr.idx) ?? `import:${s!.id}:${pr.idx}`),
      };
      if (R['txn.cleared']) values[R['txn.cleared']] = V.status(importCleared(s!, pr.idx) ? 'cleared' : 'uncleared');
      if (R['txn.source']) values[R['txn.source']] = V.sel('import');
      if (R['txn.reviewed']) values[R['txn.reviewed']] = V.check(false);
      if (raw?.memo) values[R['txn.memo']] = V.text(raw.memo);
      const cat = o.categoryId ?? pr.categoryId;
      if (cat && l.catById.has(cat)) values[R['txn.category']] = V.rel([cat]);
      if (pair && R['txn.transfer']) values[R['txn.transfer']] = V.rel([pair]);
      const row = createRow(ctx, set.dbs.txns, { values, silent: true });
      byIndex.set(pr.idx, row.id);
      // Rust `commit_import` (fix round 2C, MO-16): the file's split lines become the row's split parts unless the
      // user picked one category for it — same date, account, status and bank text, the line's category, and its
      // memo (with the file's text when it names no category).
      if (!o.categoryId && pr.splits?.length && R['txn.split_parent']) {
        for (const line of pr.splits) {
          const pv: Record<Id, CellValue> = {
            [l.primary.txn]: values[l.primary.txn],
            [R['txn.date']]: values[R['txn.date']],
            [R['txn.amount']]: V.money(strToCents(line.amount), into.currency),
            [R['txn.account']]: values[R['txn.account']],
            [R['txn.raw']]: values[R['txn.raw']],
            [R['txn.split_parent']]: V.rel([row.id]),
          };
          if (R['txn.cleared']) pv[R['txn.cleared']] = values[R['txn.cleared']];
          if (R['txn.source']) pv[R['txn.source']] = values[R['txn.source']];
          if (R['txn.reviewed']) pv[R['txn.reviewed']] = V.check(false);
          if (line.categoryId && l.catById.has(line.categoryId)) pv[R['txn.category']] = V.rel([line.categoryId]);
          const label = line.label.trim();
          const note = !line.categoryId && label ? (line.memo ? `${label} · ${line.memo}` : label) : line.memo;
          if (note) pv[R['txn.memo']] = V.text(note);
          createRow(ctx, set.dbs.txns, { values: pv, silent: true });
        }
      }
      if (statementDate && pr.date <= statementDate) throughStatement += strToCents(pr.amount);
      if (pair && R['txn.transfer'] && rows.has(pair)) {
        rows.update(pair, (x) => void (x.values[R['txn.transfer']] = V.rel([row.id])));
        transfersLinked++;
      }
      if (pr.ruleId) rulesUsed.set(pr.ruleId, (rulesUsed.get(pr.ruleId) ?? 0) + 1);
      inserted++;
    }
    for (const [rid, n] of rulesUsed) if (rulesTable(ctx).has(rid)) rulesTable(ctx).update(rid, (r) => void (r.timesApplied += n));
    if (req.saveProfileAs?.trim()) {
      const existing = profiles(ctx).find((p) => p.setId === set.id && p.fingerprint === s!.fingerprint);
      const rec: ProfileRec = { id: existing?.id ?? ctx.id(), setId: set.id, name: req.saveProfileAs.trim().slice(0, 120), fingerprint: s!.fingerprint, mapping: req.mapping, accountId: acct!.id, ...(preview.fileAccounts ? { accounts: Object.fromEntries(preview.fileAccounts.filter((f) => f.accountId || f.leftOut).map((f) => [f.name, f.accountId ?? null])) } : {}) };
      profiles(ctx).put(rec);
    }
    let openingBalance: string | undefined;
    if (fresh && statementDate && preview.statement) {
      // Rust `commit_import`: a card or loan statement balance is an amount owed, whichever sign the bank printed.
      const owed = OWED.includes(acct!.type);
      const closing = strToCents(preview.statement.balance);
      const value = (owed ? -Math.abs(closing) : closing) - throughStatement;
      const col = l.roles.acct['acct.opening'];
      if (value !== 0 && col) {
        ctx.services.get<DbApi>('db.api')?.updateRows(ctx, [{ id: acct!.id, values: { [col]: V.money(value, acct!.currency || set.baseCurrency) } }]);
        openingBalance = centsToStr(value);
      }
    }
    (ctx as MockCallCtx).progress?.(total, total, 'Done');
    if (!statementRows.has(ctx.db)) statementRows.set(ctx.db, new Map());
    const jobId = [...ctx.jobs.values()].find((j) => j.controller.signal === (ctx as MockCallCtx).signal)?.jobId;
    const made = new Set(byIndex.values());
    if (jobId) statementRows.get(ctx.db)!.set(jobId, { dbId: set.dbs.txns, ids: [...made, ...readLedger(ctx, set).txns.filter((t) => t.splitParent && made.has(t.splitParent)).map((t) => t.id)] });
    emitChanged(ctx, set.dbs.txns);
    sessionsOf(ctx).delete(s!.id);
    ctx.services.get<(id: Id | null, item: string) => void>('lifeapp.checklist.tick')?.(set.instanceId, 'import');
    return { inserted, skipped, transfersLinked, ...(openingBalance ? { openingBalance } : {}) };
  },

  finance_rules_list: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    ensureDefaultRules(ctx, set);
    return rulesOf(ctx, set.id);
  },

  finance_rule_upsert: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const r = req.rule;
    if (!r || typeof r.name !== 'string') ctx.fail('INVALID', 'A rule needs a name', { field: 'name' });
    if (!Array.isArray(r.when?.all) || !r.when.all.length) ctx.fail('INVALID', 'Add at least one condition', { field: 'when' });
    for (const c of r.when.all) {
      if (c.op === 'regex') {
        try {
          new RegExp(String(c.value ?? ''));
        } catch {
          ctx.fail('INVALID', 'That regular expression is not valid', { field: 'when' });
        }
      }
    }
    const existing = r.id ? rulesTable(ctx).get(r.id) : undefined;
    const rec = {
      id: existing?.id ?? ctx.id(),
      setId: set.id,
      name: r.name.trim().slice(0, 200) || 'Untitled rule',
      priority: Number.isFinite(r.priority) ? r.priority : (rulesOf(ctx, set.id).at(-1)?.priority ?? 0) + 10,
      when: { all: r.when.all.slice(0, 20) },
      then: r.then ?? {},
      continue: !!r.continue,
      timesApplied: existing?.timesApplied ?? 0,
    };
    rulesTable(ctx).put(rec);
    const { setId: _s, ...out } = rec;
    return out;
  },

  finance_rule_delete: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const r = rulesTable(ctx).get(req.id);
    if (!r || r.setId !== set.id) ctx.fail('NOT_FOUND', 'Rule not found');
    rulesTable(ctx).delete(req.id);
  },

  finance_rules_apply: async (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const rules = rulesOf(ctx, set.id);
    const R = l.roles.txn;
    const updates: { id: Id; values: Record<Id, CellValue | null> }[] = [];
    const sample: { rowId: Id; from?: string; to: string }[] = [];
    const used = new Map<Id, number>();
    const paired = new Set<Id>();
    let changed = 0;
    const list = spendRows(l).filter((t) => !isTransfer(l, t) && (req.scope === 'all' || !t.categoryId));
    for (let k = 0; k < list.length; k++) {
      const t = list[k];
      if (paired.has(t.id)) continue;
      if (k % 100 === 0) {
        (ctx as MockCallCtx).checkCancelled?.();
        (ctx as MockCallCtx).progress?.(k, list.length, req.dryRun ? 'Checking rules' : 'Applying rules');
        await ctx.sleep(4);
      }
      const acct = t.accountId ? l.acctById.get(t.accountId) : undefined;
      const { rule, then } = applyRules(rules, { payee: t.payee, raw: t.raw, memo: t.memo, amount: t.amount, accountId: t.accountId, accountName: acct?.name ?? '', date: t.date });
      if (!rule) continue;
      const values: Record<Id, CellValue | null> = {};
      if (then.categoryId && then.categoryId !== t.categoryId && l.catById.has(then.categoryId)) values[R['txn.category']] = V.rel([then.categoryId]);
      const what: string[] = [];
      if (values[R['txn.category']]) what.push(l.catById.get(then.categoryId!)?.name ?? '');
      if (then.renamePayee && then.renamePayee !== t.payee) {
        values[l.primary.txn] = V.text(then.renamePayee);
        what.push(`“${then.renamePayee}”`);
      }
      // "Treat as a transfer" (Rust `finance_rules_apply`): link it with the matching amount the other way in another
      // account within the transfer window, not linked yet (closest date first).
      if (then.markTransfer && R['txn.transfer'] && !paired.has(t.id)) {
        const other = l.txns
          .filter((c) => c.accountId && c.accountId !== t.accountId && c.amount === -t.amount && !isTransfer(l, c) && !c.hasSplits && !c.splitParent && !paired.has(c.id) && Math.abs(dayDiff(c.date, t.date)) <= 3)
          .sort((a, b) => Math.abs(dayDiff(a.date, t.date)) - Math.abs(dayDiff(b.date, t.date)) || (a.id < b.id ? -1 : 1))[0];
        if (other) {
          values[R['txn.transfer']] = V.rel([other.id]);
          updates.push({ id: other.id, values: { [R['txn.transfer']]: V.rel([t.id]) } });
          paired.add(other.id).add(t.id);
          const name = l.acctById.get(other.accountId!)?.name ?? 'another account';
          what.push(t.amount < 0 ? `transfer to ${name}` : `transfer from ${name}`);
        }
      }
      if (!Object.keys(values).length) continue;
      used.set(rule.id, (used.get(rule.id) ?? 0) + 1);
      changed++;
      updates.push({ id: t.id, values });
      if (sample.length < 12) {
        const from = t.categoryId ? l.catById.get(t.categoryId)?.name : undefined;
        sample.push({ rowId: t.id, from, to: `${t.payee} → ${what.join(', ')}` });
      }
    }
    if (!req.dryRun && updates.length) {
      updateTxnRows(ctx, updates);
      for (const [rid, n] of used) rulesTable(ctx).update(rid, (r) => void (r.timesApplied += n));
    }
    (ctx as MockCallCtx).progress?.(list.length, list.length);
    return { changed, sample };
  },

  finance_recurring_detect: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    return detectRecurring(ctx, l);
  },

  finance_recurring_accept: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const RR = l.roles.rec;
    const created: Id[] = [];
    for (const it of req.items ?? []) {
      if (!['bill', 'subscription', 'income', 'transfer'].includes(it.kind)) ctx.fail('INVALID', 'must be bill, subscription, income or transfer', { field: 'items.kind' });
      const due = /^\d{4}-\d{2}-\d{2}$/.test(it.nextDue) ? it.nextDue : ctx.clock.today();
      const cand = detectRecurring(ctx, l).find((c) => c.payee === it.payee);
      const lastTxn = cand ? l.txnById.get(cand.rowIds[cand.rowIds.length - 1]) : undefined;
      const values: Record<Id, CellValue> = {
        [l.primary.rec]: V.text(it.payee.slice(0, 200)),
        [RR['rec.amount']]: V.money(strToCents(it.amount.amount), it.amount.currency),
        [RR['rec.schedule']]: V.rec(cadenceRule(it.cadence, due, twoDays(ctx, it.cadence, it.monthDays)), due),
        [RR['rec.kind']]: V.sel(it.kind),
        [RR['rec.autopay']]: V.check(it.kind === 'subscription'),
        [RR['rec.reminder_days']]: V.num(3),
      };
      if (lastTxn?.accountId) values[RR['rec.account']] = V.rel([lastTxn.accountId]);
      if (lastTxn?.categoryId) values[RR['rec.category']] = V.rel([lastTxn.categoryId]);
      created.push(createRow(ctx, set.dbs.recurring, { values, silent: true }).id);
    }
    if (created.length) emitChanged(ctx, set.dbs.recurring);
    return { created };
  },

  finance_debt_plan: (req) => debtPlan(req),

  finance_forecast: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    return forecast(ctx, l, Math.max(7, Math.min(365, Math.round(req.horizonDays || 90))), !!req.band);
  },

  finance_amortization: (req, ctx) => {
    const P = strToCents(req.principal);
    const r = Number(req.annualRatePct) / 100 / 12;
    const n = Math.round(req.termMonths);
    if (!(P > 0) || !Number.isFinite(r) || r < 0 || !(n > 0) || n > 1200) ctx.fail('INVALID', 'Check the loan amount, rate and term');
    const extra = Math.max(0, strToCents(req.extraMonthly ?? '0'));
    const pay = r === 0 ? Math.round(P / n) : Math.round((P * r) / (1 - (1 + r) ** -n));
    let bal = P;
    let interest = 0;
    const rows: { n: number; date: string; payment: string; principal: string; interest: string; balance: string }[] = [];
    const start = /^\d{4}-\d{2}-\d{2}$/.test(req.startDate) ? req.startDate : ctx.clock.today();
    for (let k = 1; k <= n && bal > 0; k++) {
      const i = Math.round(bal * r);
      const p = Math.min(bal, pay + extra - i);
      bal -= p;
      interest += i;
      rows.push({ n: k, date: `${addMonths(start.slice(0, 7), k - 1)}-${start.slice(8, 10)}`, payment: centsToStr(p + i), principal: centsToStr(p), interest: centsToStr(i), balance: centsToStr(Math.max(0, bal)) });
    }
    return { payment: centsToStr(pay), totalInterest: centsToStr(interest), payoffDate: rows[rows.length - 1]?.date ?? start, rows };
  },

  finance_goal_plan: (req, ctx) => {
    const target = strToCents(req.target);
    const current = strToCents(req.current);
    const today = ctx.clock.today();
    return { monthlyRequired: centsToStr(goalMonthlyCents(target, current, req.by, today, Number(req.annualYieldPct) || 0)), onTrack: current >= target, monthsLeft: goalMonths(req.by, today) };
  },
};

/** The RRULE of a cadence from its next date (Rust `cadence_rrule`, which reads the day from the start date). */
export function cadenceRule(cadence: string, due: string, days?: number[]): string {
  if (cadence === 'semimonthly' && days) return `FREQ=MONTHLY;BYMONTHDAY=${days.map((d) => (d >= 31 ? -1 : d)).join(',')}`;
  const weekday = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][new Date(`${due}T12:00:00`).getDay()];
  const dom = Number(due.slice(8, 10));
  switch (cadence) {
    case 'weekly':
      return `FREQ=WEEKLY;BYDAY=${weekday}`;
    case 'biweekly':
      return `FREQ=WEEKLY;INTERVAL=2;BYDAY=${weekday}`;
    case 'quarterly':
      return `FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=${dom}`;
    case 'yearly':
      return `FREQ=YEARLY;BYMONTHDAY=${dom}`;
    default:
      return `FREQ=MONTHLY;BYMONTHDAY=${dom}`;
  }
}

/** The two days of "twice a month", checked as Rust `cadence_rule` does. */
export function twoDays(ctx: MockCtx, cadence: string, days: number[] | undefined): number[] | undefined {
  if (cadence !== 'semimonthly') return undefined;
  const d = [...new Set(days ?? [])].filter((x) => Number.isInteger(x) && x >= 1 && x <= 31).sort((a, b) => a - b);
  if (d.length !== 2) ctx.fail('INVALID', 'choose two different days of the month', { field: 'monthDays' });
  return d;
}

/** The yield (percent) a goal linked to an account is assumed to earn (Rust `GOAL_ACCOUNT_YIELD_PCT`). */
const GOAL_ACCOUNT_YIELD_PCT = 4.1;

/** Calendar months from `today` to `byIso`: the payments a goal's monthly amount is divided over (Rust `months_left`). */
function goalMonths(byIso: string, today: string): number {
  const by = /^\d{4}-\d{2}-\d{2}/.test(byIso) ? byIso.slice(0, 10) : today;
  return Math.max(0, (Number(by.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(by.slice(5, 7)) - Number(today.slice(5, 7)));
}

/** Cents a month a goal needs to reach `target` by `by` from `current` (Rust `emp_finance::goals::plan`). */
function goalMonthlyCents(target: number, current: number, byIso: string, today: string, yieldPct: number): number {
  const months = goalMonths(byIso, today);
  const r = yieldPct / 100 / 12;
  let monthly: number;
  if (months <= 0) monthly = Math.max(0, target - current);
  else if (r > 0) {
    const g = (1 + r) ** months;
    monthly = Math.max(0, ((target - current * g) * r) / (g - 1));
  } else monthly = Math.max(0, (target - current) / months);
  return Math.ceil(monthly);
}

/** Rust `run_preview_for`: a file that names several accounts is worked out account by account. */
function previewImport(ctx: MockCtx, l: Ledger, s: ImportSession, mapping: ImportMapping, accountId: Id, picks: Record<string, Id | null> = {}): { result: import('../../types').FinanceImportPreview; keys: Map<number, string> } {
  const all = parseRows(s, mapping);
  const bad = all.filter((r) => !r.date || r.amount === null);
  const unread = bad.length ? { unread: { count: bad.length, lines: bad.slice(0, 5).map((r) => s.rows[r.idx].filter(Boolean).join(' ').slice(0, 120)) } } : {};
  if (mapping.account === undefined) {
    const one = previewRows(ctx, l, s, mapping, accountId, all);
    return { result: { ...one.result, ...unread }, keys: one.keys };
  }
  const saved = profiles(ctx).find((p) => p.setId === l.set.id && p.fingerprint === s.fingerprint)?.accounts ?? {};
  const found = new Map<string, import('../../types').FinanceFileAccount>();
  const into = new Map<Id, ParsedRow[]>();
  for (const r of all) {
    if (!r.date || r.amount === null) continue;
    let f = found.get(r.account);
    if (!f) {
      const pick = r.account in picks ? picks[r.account] : r.account in saved ? saved[r.account] : undefined;
      const id = pick === undefined ? l.accounts.find((a) => !a.closed && a.name.trim().toLowerCase() === r.account.toLowerCase())?.id : pick && l.acctById.has(pick) ? pick : undefined;
      f = { name: r.account, rows: 0, ...(id ? { accountId: id } : {}), ...(pick === null ? { leftOut: true } : {}) };
      found.set(r.account, f);
    }
    f.rows++;
    if (f.accountId) into.set(f.accountId, [...(into.get(f.accountId) ?? []), r]);
  }
  const keys = new Map<number, string>();
  const out: import('../../types').FinanceImportPreview = { rows: [], newCount: 0, duplicates: 0, categorized: 0, suggested: 0, fileAccounts: [...found.values()] };
  const unknown = new Set<string>();
  for (const [id, rows] of into) {
    const part = previewRows(ctx, l, s, mapping, id, rows);
    for (const [k, v] of part.keys) keys.set(k, v);
    out.newCount += part.result.newCount;
    out.duplicates += part.result.duplicates;
    out.categorized += part.result.categorized;
    out.suggested = (out.suggested ?? 0) + (part.result.suggested ?? 0);
    part.result.unknownCategories?.forEach((c) => unknown.add(c));
    out.rows.push(...part.result.rows.map((r) => ({ ...r, accountId: id })));
  }
  out.rows.sort((a, b) => a.idx - b.idx);
  // Rust `pair_inside_file`: money out of one account and into another of the same file, within three days.
  const used = new Set<number>();
  for (const o of out.rows) {
    if (!o.amount.startsWith('-') || o.duplicateOf || o.transferPair) continue;
    const twin = out.rows
      .filter((x) => !used.has(x.idx) && !x.duplicateOf && !x.transferPair && x.accountId !== o.accountId && strToCents(x.amount) === -strToCents(o.amount) && Math.abs(dayDiff(o.date, x.date)) <= 3)
      .sort((a, b) => Math.abs(dayDiff(o.date, a.date)) - Math.abs(dayDiff(o.date, b.date)))[0];
    if (!twin) continue;
    used.add(twin.idx);
    o.transferPair = `#${twin.idx}`;
    twin.transferPair = `#${o.idx}`;
  }
  return { result: { ...out, ...(unknown.size ? { unknownCategories: [...unknown] } : {}), ...unread }, keys };
}

/** Texts banks put in a category column that are no category (Rust `no_category_text`). */
const NO_CATEGORY_TEXT = /^(uncategori[sz]ed|payments?|none|other)$|transfer|credit card payment/i;

function previewRows(ctx: MockCtx, l: Ledger, s: ImportSession, mapping: ImportMapping, accountId: Id, rows: ParsedRow[]) {
  const edits = readMerchantEdits(kvRead(ctx, 'ui.money', merchantEditsKey(l.set.instanceId ?? '')));
  const categoryNamed = (names: string[]) => {
    for (const n of names) {
      const c = l.categories.find((x) => x.name.trim().toLowerCase() === n.trim().toLowerCase());
      if (c) return c.id;
    }
    return undefined;
  };
  let suggested = 0;
  const unknown = new Set<string>();
  const rules = rulesOf(ctx, l.set.id);
  const acct = l.acctById.get(accountId)!;
  const existingIds = new Map<string, Id>();
  for (const t of l.txns) if (t.importId) existingIds.set(t.importId, t.id);
  const inAccount = l.txns.filter((t) => t.accountId === accountId && !t.splitParent);
  const others = l.txns.filter((t) => t.accountId && t.accountId !== accountId && !t.transferId && !t.splitParent);
  const occ = new Map<string, number>();
  const out: import('../../types').FinanceImportPreviewRow[] = [];
  const keys = new Map<number, string>();
  let duplicates = 0;
  let categorized = 0;
  let unsplit = 0;
  const usedPairs = new Set<Id>();
  // Payee alias table (§15.2): a raw description seen before maps to the payee name and category used then.
  const alias = new Map<string, { payee: string; categoryId: Id | null }>();
  for (const t of l.txns) {
    if (!t.raw || t.transferId) continue;
    const k = cleanPayee(t.raw).toLowerCase();
    alias.set(k, { payee: t.payee, categoryId: t.categoryId ?? alias.get(k)?.categoryId ?? null });
  }
  for (const r of rows) {
    if (!r.date || r.amount === null) continue;
    const seen = recognise(r.rawPayee, r.amount > 0, edits);
    const known = alias.get(r.payee.toLowerCase());
    if (known) r.payee = known.payee;
    else if (seen?.name) r.payee = seen.name;
    const k = `${r.date}|${r.amount}|${r.payee.toLowerCase()}`;
    const n = (occ.get(k) ?? 0) + 1;
    occ.set(k, n);
    const exactKey = r.fitid ? `ofx:${accountId}:${r.fitid}` : importKey(accountId, r.date, r.amount, r.payee, n);
    keys.set(r.idx, exactKey);
    // Sample rows carry readable import ids: match those by (date, amount, payee) as well.
    let duplicateOf = existingIds.get(exactKey);
    if (!duplicateOf) duplicateOf = inAccount.find((t) => t.importId.startsWith('sample:') && t.date === r.date && t.amount === r.amount && (t.payee.toLowerCase() === r.payee.toLowerCase() || t.raw === r.rawPayee))?.id;
    let possibleDuplicate: Id | undefined;
    if (!duplicateOf) {
      // As Rust `dedupe::classify`: a similar payee within 3 days, a shared word stem within a day, or the same day
      // and an amount of at least 100 (amounts are cents here).
      possibleDuplicate = inAccount.find((t) => {
        if (t.amount !== r.amount) return false;
        const days = Math.abs(dayDiff(t.date, r.date as string));
        if (days > 3) return false;
        return jaroWinkler(t.payee, r.payee) >= 0.9 || (days <= 1 && (sharesStem(t.payee, r.payee) || sharesStem(t.raw ?? '', r.payee))) || (days === 0 && Math.abs(r.amount as number) >= 10_000);
      })?.id;
    }
    let transferPair: Id | undefined;
    if (!duplicateOf) {
      const twin = others.find((t) => t.amount === -(r.amount as number) && !usedPairs.has(t.id) && Math.abs(dayDiff(t.date, r.date as string)) <= 3);
      if (twin) {
        transferPair = twin.id;
        usedPairs.add(twin.id);
      }
    }
    const { rule, then } = applyRules(rules, { payee: r.payee, raw: r.rawPayee, memo: r.memo, amount: r.amount, accountId, accountName: acct.name, date: r.date });
    let categoryId = then.categoryId;
    let confidence: 'rule' | 'learned' | 'suggested' | 'none' = rule && categoryId ? 'rule' : 'none';
    const twinAcct = transferPair ? l.acctById.get(l.txnById.get(transferPair)?.accountId ?? '') : undefined;
    const payee = then.renamePayee ?? (twinAcct ? twinAcct.name : r.payee);
    // Rust `file_splits` (fix round 2C, MO-16): two or more split lines that add up to the row with its sign make the
    // row a split; lines that do not are counted (`unsplit`) and the row imports whole; one line is its category.
    const fileSplits = fileSplitsOf(l, s.qifSplits?.[r.idx] ?? [], r.amount as number, mapping.decimalComma);
    if (fileSplits === 'bad') unsplit++;
    const splits = Array.isArray(fileSplits) && !duplicateOf && !transferPair ? fileSplits : undefined;
    if (splits) {
      categoryId = undefined;
      confidence = 'learned';
    } else if (!categoryId && !transferPair) {
      categoryId = learnedCategory(l, payee) ?? alias.get(r.payee.toLowerCase())?.categoryId ?? undefined;
      // A category the file itself carries (QIF `L` or a single split line, or a CSV category column).
      const fileText = r.category || (s.qifSplits?.[r.idx]?.length === 1 ? (s.qifSplits[r.idx][0].category ?? '') : '');
      if (!categoryId && !duplicateOf && fileText) categoryId = (/ready to assign$/i.test(fileText) && seen ? categoryNamed(seen.categories) : undefined) ?? categoryForFileText(l, fileText, r.amount as number);
      if (categoryId) confidence = 'learned';
      else if (seen && (categoryId = categoryNamed(seen.categories))) {
        confidence = 'suggested';
        suggested++;
      }
      if (!categoryId && !duplicateOf && r.category && !NO_CATEGORY_TEXT.test(r.category.trim())) unknown.add(r.category.trim());
    }
    if (duplicateOf) duplicates++;
    if (splits ? splits.every((x) => x.categoryId) : categoryId) categorized++;
    out.push({
      idx: r.idx,
      date: r.date,
      payee,
      rawPayee: r.rawPayee,
      amount: centsToStr(r.amount),
      categoryId: transferPair ? undefined : categoryId,
      confidence: transferPair ? 'none' : confidence,
      ruleId: splits ? undefined : rule?.id,
      duplicateOf,
      possibleDuplicate,
      transferPair,
      ...(splits ? { splits } : {}),
    });
  }
  const statement = closingBalance(s, mapping, acct.name);
  return { result: { rows: out, newCount: out.filter((r) => !r.duplicateOf).length, duplicates, categorized, suggested, ...(unsplit ? { unsplit } : {}), ...(statement ? { statement } : {}), ...(unknown.size ? { unknownCategories: [...unknown] } : {}) }, keys };
}

/**
 * Rust `file_splits`: a row's QIF split lines as its parts — `null` with fewer than two, `'bad'` when a line is zero,
 * has the other sign or the lines do not add up to the row, else the parts with the categories their text names.
 */
function fileSplitsOf(l: Ledger, lines: QifSplit[], amount: number, decimalComma: boolean): import('../../types').FinanceImportSplit[] | 'bad' | null {
  if (lines.length < 2) return null;
  const cents = lines.map((x) => parseAmount(x.amount ?? '', decimalComma));
  if (cents.some((c) => c === null || c === 0 || c < 0 !== amount < 0)) return 'bad';
  if ((cents as number[]).reduce((a, c) => a + c, 0) !== amount) return 'bad';
  return lines.map((x, i) => {
    const label = x.category ?? '';
    const categoryId = categoryForFileText(l, label, cents[i] as number);
    const memo = x.memo?.trim() ? x.memo : undefined;
    // Rust writes the part's amount as `Decimal::normalize` does ("-12.00" → "-12", "-84.10" → "-84.1").
    const amt = centsToStr(cents[i] as number).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    return { ...(categoryId ? { categoryId } : {}), label, ...(memo ? { memo } : {}), amount: amt };
  });
}

/**
 * `FinanceImportPreview.statement`: the closing balance the file reports. Mirrors Rust
 * `ParsedStatement::closing_balance` — OFX: the section whose account number's last four digits appear in the
 * account name, else the only section with a balance; CSV: {@link csvClosing}; QIF: none.
 */
function closingBalance(s: ImportSession, mapping: ImportMapping, accountName: string): import('../../types').FinanceImportStatement | undefined {
  if (s.format === 'ofx' || s.format === 'qfx') {
    const with_ = s.ledger ?? [];
    const sec = with_.find((l) => l.acctId.length > 0 && accountName.includes(l.acctId.slice(-4))) ?? (with_.length === 1 ? with_[0] : undefined);
    if (!sec) return undefined;
    const asOf = sec.asOf ?? sec.maxDate;
    return { balance: centsToStr(sec.balance), ...(asOf ? { asOf } : {}), ...(sec.currency ? { currency: sec.currency } : {}), source: 'ofx' };
  }
  if (s.format === 'csv' && mapping.balance !== undefined) {
    const fmt = mapping.dateFormat ?? 'YYYY-MM-DD';
    // Rust drops rows without a valid date or amount before it looks at balances; do the same.
    const rows: { date: string; amount: number; bal: number | null }[] = [];
    for (const r of s.rows) {
      const date = mapping.date !== undefined ? parseDate(r[mapping.date] ?? '', fmt) : null;
      const amount = rowAmount(r, mapping);
      if (!date || amount === null) continue;
      const raw = parseAmount(r[mapping.balance] ?? '', mapping.decimalComma);
      // `invert` applies to the balance too: it carries the ledger's sign (an owed card balance is negative).
      rows.push({ date, amount, bal: raw === null ? null : mapping.invert ? -raw : raw });
    }
    const closing = csvClosing(rows);
    return closing ? { balance: centsToStr(closing.bal), asOf: closing.date, source: 'csv' } : undefined;
  }
  return undefined;
}

/**
 * The closing row of a CSV statement (Rust `import::csv_closing`): the balance column on the last row of the latest
 * date, worked out rather than taken from file order — one row that day: it; several: the row whose balance no other
 * same-day row continues from (`bal(r) + amount(s) = bal(s)`), when exactly one qualifies; otherwise the file's
 * direction (majority of neighbouring date steps): the first same-day row of a newest-first file, else the last.
 */
export function csvClosing(rows: { date: string; amount: number; bal: number | null }[]): { date: string; bal: number } | undefined {
  let latest: string | undefined;
  for (const r of rows) if (r.bal !== null && (!latest || r.date > latest)) latest = r.date;
  if (!latest) return undefined;
  const day = rows.map((r, i) => ({ ...r, i })).filter((r) => r.date === latest && r.bal !== null) as { date: string; amount: number; bal: number; i: number }[];
  if (day.length === 1) return { date: latest, bal: day[0].bal };
  const ends = day.filter((r) => !day.some((s) => s.i !== r.i && Math.round(r.bal + s.amount) === Math.round(s.bal)));
  if (ends.length === 1) return { date: latest, bal: ends[0].bal };
  let up = 0;
  let down = 0;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].date > rows[i - 1].date) up++;
    else if (rows[i].date < rows[i - 1].date) down++;
  }
  const pick = down > up ? day[0] : day[day.length - 1];
  return { date: latest, bal: pick.bal };
}

const CADENCES: { cadence: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'; days: number; tol: number }[] = [
  { cadence: 'weekly', days: 7, tol: 1 },
  { cadence: 'biweekly', days: 14, tol: 2 },
  { cadence: 'monthly', days: 30.44, tol: 3 },
  { cadence: 'quarterly', days: 91.31, tol: 7 },
  { cadence: 'yearly', days: 365.25, tol: 10 },
];

/** The two days of the month a series falls on, when it is paid twice a month (Rust `recurring::twice_a_month`). */
export function twiceAMonth(dates: string[]): number[] | null {
  const monthsOf = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
  if (dates.length < 5 || monthsOf(dates[0], dates[dates.length - 1]) + 1 < 3) return null;
  let fortnights = 0;
  for (let i = 1; i < dates.length; i++) if (dayDiff(dates[i - 1], dates[i]) === 14) fortnights++;
  if (fortnights * 10 >= (dates.length - 1) * 7) return null;
  const gap = (d: string, day: number) =>
    [-1, 0, 1]
      .map((k) => {
        const m = addMonths(d.slice(0, 7), k);
        return dayDiff(d, `${m}-${String(Math.min(day, daysInMonth(m))).padStart(2, '0')}`);
      })
      .reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  let best: { n: number; days: number[] } | null = null;
  for (let a = 1; a <= 28; a++) {
    const ga = dates.map((d) => gap(d, a));
    for (let b = Math.max(12, a + 10); b <= 31 && b - a <= 20; b++) {
      const gb = dates.map((d) => gap(d, b));
      if (!dates.every((_, i) => (ga[i] >= -1 && ga[i] <= 3) || (gb[i] >= -1 && gb[i] <= 3))) continue;
      const turn = dates.map((_, i) => Math.abs(ga[i]) < Math.abs(gb[i]));
      if (turn.some((t, i) => i > 0 && t === turn[i - 1])) continue;
      const n = dates.filter((_, i) => ga[i] === 0 || gb[i] === 0).length;
      if (!best || n > best.n || (n === best.n && b === 31)) best = { n, days: [a, b] };
    }
  }
  return best && best.n * 2 >= dates.length ? best.days : null;
}

/** What it costs now and, when that changed within a year, what it cost before (Rust `recurring::price_level`). */
export function priceLevel(rows: { date: string; amount: number }[]): { amount: number; change?: { from: number; to: number } } {
  const levels: { since: string; amount: number; n: number }[] = [];
  for (const r of rows) {
    const l = levels[levels.length - 1];
    if (l && Math.abs(l.amount - r.amount) <= Math.abs(l.amount) * 0.02) [l.amount, l.n] = [r.amount, l.n + 1];
    else levels.push({ since: r.date, amount: r.amount, n: 1 });
  }
  const now = levels[levels.length - 1];
  const was = levels[levels.length - 2];
  const changed = was && was.n >= 2 && Math.abs(now.amount - was.amount) > 50 && dayDiff(now.since, rows[rows.length - 1].date) <= 366 && levels.length <= 1 + Math.floor(rows.length / 3);
  const sorted = rows.map((r) => r.amount).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return { amount: now.n >= 2 ? now.amount : median, ...(changed ? { change: { from: was.amount, to: now.amount } } : {}) };
}

function detectRecurring(ctx: MockCtx, l: Ledger) {
  const groups = new Map<string, Txn[]>();
  for (const t of spendRows(l)) {
    if (isTransfer(l, t)) continue;
    const key = `${t.payee.toLowerCase()}|${t.amount < 0 ? '-' : '+'}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = []));
    g.push(t);
  }
  const known = l.recurring.map((r) => r.name.toLowerCase());
  const today = ctx.clock.today();
  const out: import('../../types').RecurringCandidate[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => (a.date < b.date ? -1 : 1));
    const intervals: number[] = [];
    for (let i = 1; i < g.length; i++) intervals.push(dayDiff(g[i - 1].date, g[i].date));
    const med = intervals.slice().sort((a, b) => a - b)[Math.floor(intervals.length / 2)];
    const twice = med >= 12 && med <= 19 ? twiceAMonth(g.map((t) => t.date)) : null;
    const cad = twice ? { cadence: 'semimonthly' as const, days: 15.22, tol: 3 } : CADENCES.find((c) => Math.abs(med - c.days) <= c.tol);
    if (!cad) continue;
    if (g.length < (cad.cadence === 'yearly' ? 2 : 3)) continue;
    const price = priceLevel(g.map((t) => ({ date: t.date, amount: t.amount })));
    const changedAt = price.change ? g.reduce((at, t, i) => (Math.abs(t.amount - price.change!.to) > Math.abs(price.change!.to) * 0.02 ? i + 1 : at), 0) : 0;
    const amounts = g.slice(changedAt).map((t) => Math.abs(t.amount));
    const mean = amounts.reduce((s, v) => s + v, 0) / amounts.length;
    const sd = Math.sqrt(amounts.reduce((s, v) => s + (v - mean) ** 2, 0) / amounts.length);
    const cv = mean ? sd / mean : 0;
    const fit = 1 - Math.min(1, intervals.reduce((s, v) => s + Math.min(1, Math.abs(v - cad.days) / (cad.tol * 2)), 0) / intervals.length);
    const amountFit = cv < 0.1 ? 1 - cv * 5 : 0.3;
    const confidence = 0.5 * fit + 0.3 * amountFit + 0.2 * Math.min(g.length / 6, 1);
    if (confidence < 0.6) continue;
    const last = g[g.length - 1];
    const priceChange = price.change ? { from: centsToStr(price.change.from), to: centsToStr(price.change.to) } : undefined;
    const step = (day: string) => (twice ? occurrences(cadenceRule('semimonthly', day, twice), day, addDays(day, 1), addDays(day, 40), 1)[0] : addDays(day, Math.round(cad.days)));
    let next = step(last.date);
    // Paid on the Friday before: the same payday.
    if (twice && dayDiff(last.date, next) <= 3) next = step(next);
    while (next < today) next = step(next);
    const d = new Date(`${next}T12:00:00`).getDay();
    if (d === 6) next = addDays(next, 2);
    else if (d === 0) next = addDays(next, 1);
    if (known.some((k) => k.includes(last.payee.toLowerCase()) || last.payee.toLowerCase().includes(k.split(' · ')[0]))) continue;
    out.push({ payee: last.payee, cadence: cad.cadence, ...(twice ? { monthDays: twice } : {}), amount: money(price.amount, l.set.baseCurrency), nextDue: next, confidence: Math.round(confidence * 100) / 100, rowIds: g.map((t) => t.id), priceChange });
  }
  return out.sort((a, b) => b.confidence - a.confidence);
}

/** Liquid accounts of the budget in its currency: what the forecast projects (Rust `finance_forecast`). */
export function cashAccounts(l: Ledger): Account[] {
  return l.accounts.filter((a) => ['checking', 'savings', 'cash'].includes(a.type) && a.onBudget && !a.closed && (!a.currency || a.currency === l.set.baseCurrency));
}

const OWED = ['credit_card', 'student_loan', 'auto_loan', 'mortgage', 'personal_loan', 'other_liability'];

const payeeKey = (x: string): string => x.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/**
 * The history rows of the last 90 days that are payments of scheduled items: they are in the schedule already, so they
 * are not everyday spending too. A row is an item's payment when it goes the same way and its payee is the item's name
 * (or either part of "Rent · Parkside Residences"). An item nobody was paid under (a bill added by hand is often named
 * for what it is, "Rent") takes, for each day it fell on, the nearest row of the same amount within 4 days. A row is one
 * payment: an item never takes one another item has.
 */
export function scheduledPayments(l: Ledger, items: RecurringItem[], today: string): Set<Id> {
  const from = addDays(today, -89);
  const rows = spendRows(l).filter((t) => t.date >= from && t.date <= today && !isTransfer(l, t));
  const taken = new Set<Id>();
  const unnamed: RecurringItem[] = [];
  for (const r of items) {
    const names = new Set([r.name, ...r.name.split(' · ')].map(payeeKey).filter(Boolean));
    const mine = rows.filter((t) => t.amount < 0 === r.amount < 0 && names.has(payeeKey(t.payee)));
    for (const t of mine) taken.add(t.id);
    if (!mine.length) unnamed.push(r);
  }
  for (const r of unnamed) {
    for (const day of pastOccurrences(r, addDays(from, -4), addDays(today, 4))) {
      const paid = rows
        .filter((t) => !taken.has(t.id) && t.amount < 0 === r.amount < 0 && Math.abs(t.amount - r.amount) <= Math.max(100, Math.abs(r.amount) * 0.01) && Math.abs(dayDiff(day, t.date)) <= 4)
        .sort((x, y) => Math.abs(dayDiff(day, x.date)) - Math.abs(dayDiff(day, y.date)) || (x.id < y.id ? -1 : 1))[0];
      if (paid) taken.add(paid.id);
    }
  }
  return taken;
}

/** The days a schedule fell on within `[from, to]`, also before it was entered (its start is often the next due date). */
function pastOccurrences(r: RecurringItem, from: string, to: string): string[] {
  const next = occurrences(r.rrule, r.dtstart, r.dtstart, addDays(r.dtstart, 800), 1)[0];
  if (!next) return [];
  let start = next;
  // Whole years back (52 weeks for weekly rules) keep the pattern of days.
  const weekly = /FREQ=(WEEKLY|DAILY)/.test(r.rrule);
  const every = Math.min(1000, Math.max(1, Number(/INTERVAL=(\d+)/.exec(r.rrule)?.[1]) || 1));
  while (start > from) start = weekly ? addDays(start, -364 * every) : `${Number(start.slice(0, 4)) - every}${start.slice(4).replace('-02-29', '-02-28')}`;
  return occurrences(r.rrule, start, from, to);
}

/**
 * Projected cash (Rust `finance_forecast` over `emp_finance::forecast::cashflow`): every cash account from its balance
 * today, the scheduled items paid from them, and the average day's other spending (whatever account it is on: a card is
 * paid from here in the end) taken from the main checking account. A transfer to another cash account leaves the total.
 */
function forecast(ctx: MockCtx, l: Ledger, horizon: number, band: boolean) {
  const today = ctx.clock.today();
  const cash = cashAccounts(l);
  // No cash account yet: nothing to project, as Rust answers.
  if (!cash.length) return { t: [], balance: [], breaches: [] };
  const main = cash.find((a) => a.type === 'checking') ?? cash[0];
  const end = addDays(today, horizon);
  const days: string[] = [];
  for (let d = addDays(today, 1); d <= end; d = addDays(d, 1)) days.push(d);
  const index = new Map(days.map((d, i) => [d, i]));
  const flows = new Map(cash.map((a) => [a.id, { delta: new Array<number>(days.length).fill(0), out: [] as { i: number; name: string; amount: number }[] }]));
  const scheduled: RecurringItem[] = [];
  // What is bought on a card of the budget comes out of the main account, as everyday spending does: paying the card off
  // only settles it.
  const onCard = (id: Id | null | undefined): boolean => {
    const a = id ? l.acctById.get(id) : undefined;
    return !!a && a.onBudget && OWED.includes(a.type);
  };
  for (const r of l.recurring) {
    const { amount } = r;
    const source = r.accountId && l.acctById.has(r.accountId) && !onCard(r.accountId) ? r.accountId : main.id;
    if (r.kind === 'transfer' && onCard(r.toAccountId)) continue;
    const goes = flows.get(source);
    const to = r.kind === 'transfer' ? transferTarget(l, r, source) : undefined;
    if (goes) scheduled.push(r);
    for (const d of occurrences(r.rrule, r.dtstart, days[0], end)) {
      const i = index.get(d);
      if (i === undefined) continue;
      if (goes) {
        goes.delta[i] += amount;
        if (amount < 0) goes.out.push({ i, name: r.name, amount: -amount });
      }
      const comes = to ? flows.get(to) : undefined;
      if (comes) comes.delta[i] -= amount;
    }
  }
  // Everyday spending: the average of the last 90 days without what the schedule already pays (income and saving are not
  // spending). The average, not the median: most days have none, and the resampled band below centres on it.
  const paid = scheduledPayments(l, scheduled, today);
  const daily = new Array<number>(90).fill(0);
  for (const t of spendRows(l)) {
    const age = dayDiff(t.date, today);
    if (age < 0 || age >= 90 || t.amount >= 0 || isTransfer(l, t) || paid.has(t.id)) continue;
    const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
    if (c?.income || isSavingCat(c)) continue;
    daily[89 - age] -= t.amount;
  }
  const average = Math.round(daily.reduce((x, v) => x + v, 0) / daily.length);
  const total = new Array<number>(days.length).fill(0);
  const breaches: { date: string; accountId: Id; amount: string; topOutflows: string[] }[] = [];
  for (const a of cash) {
    const f = flows.get(a.id)!;
    let bal = balanceAt(l, a.id, today);
    let hit = -1;
    let at = 0;
    f.delta.forEach((d, i) => {
      bal += d - (a === main ? average : 0);
      total[i] += bal;
      if (hit < 0 && a.lowThreshold !== null && bal < a.lowThreshold) {
        hit = i;
        at = bal;
      }
    });
    if (hit < 0) continue;
    const by = new Map<string, number>();
    for (const o of f.out) if (o.i <= hit) by.set(o.name, (by.get(o.name) ?? 0) + o.amount);
    if (a === main && average > 0) by.set('Everyday spending', average * (hit + 1));
    breaches.push({ date: days[hit], accountId: a.id, amount: centsToStr(at), topOutflows: [...by].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 3).map(([name]) => name) });
  }
  breaches.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.accountId < y.accountId ? -1 : 1));
  let p10: number[] | undefined;
  let p90: number[] | undefined;
  if (band) {
    const rng = createRng(`emp:forecast:${l.set.id}:${today.slice(0, 7)}`);
    const N = 1000;
    const byDay = days.map(() => new Float64Array(N));
    for (let k = 0; k < N; k++) {
      let spent = 0;
      for (let i = 0; i < days.length; i++) {
        spent += daily[Math.floor(rng.next() * daily.length)];
        byDay[i][k] = total[i] + average * (i + 1) - spent;
      }
    }
    for (const col of byDay) col.sort();
    p10 = byDay.map((col) => col[Math.floor(N * 0.1)] / 100);
    p90 = byDay.map((col) => col[Math.floor(N * 0.9)] / 100);
  }
  return { t: days, balance: total.map((v) => v / 100), p10, p90, threshold: main.lowThreshold === null ? undefined : main.lowThreshold / 100, breaches };
}

/** Where a scheduled transfer goes: the account it names, else the first savings account it does not come from. */
export function transferTarget(l: Ledger, r: RecurringItem, source: Id): Id | undefined {
  if (r.toAccountId && r.toAccountId !== source && l.acctById.has(r.toAccountId)) return r.toAccountId;
  return cashAccounts(l).find((a) => a.type === 'savings' && a.id !== source)?.id;
}

function ensureDefaultRules(ctx: MockCtx, set: FinSet): void {
  if (rulesTable(ctx).find((r) => r.setId === set.id)) return;
  const meta = ctx.db.meta<Record<string, boolean>>('fin_rules_seeded') ?? {};
  if (meta[set.id]) return;
  const l = readLedger(ctx, set);
  // They belong to the sample transactions: a Money with your own data starts without rules, as on desktop.
  if (!l.txns.some((t) => t.importId.startsWith('sample:'))) return;
  const cat = (name: string) => l.categories.find((c) => c.name === name)?.id;
  const defs: { name: string; when: RuleCondition[]; then: Rule['then']; times: number }[] = [
    { name: 'Payroll deposits', when: [{ field: 'raw', op: 'contains', value: 'PAYROLL' }], then: { categoryId: cat('Paycheck') }, times: 13 },
    { name: 'Coffee and bakeries', when: [{ field: 'payee', op: 'regex', value: 'coffee|bakery|cafe' }], then: { categoryId: cat('Dining out') }, times: 41 },
    { name: 'Groceries', when: [{ field: 'payee', op: 'in', value: ['Greenleaf Market', 'Corner Grocer', 'FreshCo'] }], then: { categoryId: cat('Groceries') }, times: 52 },
    { name: 'Arcadia orders', when: [{ field: 'raw', op: 'starts_with', value: 'ARCADIA' }], then: { categoryId: cat('Shopping'), renamePayee: 'Arcadia Online' }, times: 9 },
    { name: 'Streaming & music', when: [{ field: 'payee', op: 'in', value: ['Streamflix', 'Melodia Music'] }], then: { categoryId: cat('Subscriptions') }, times: 12 },
    { name: 'Fuel stations', when: [{ field: 'raw', op: 'contains', value: 'FUEL' }, { field: 'abs_amount', op: 'lt', value: 120 }], then: { categoryId: cat('Fuel') }, times: 17 },
  ];
  defs.forEach((d, i) => {
    rulesTable(ctx).insert({ id: ctx.id(), setId: set.id, name: d.name, priority: (i + 1) * 10, when: { all: d.when }, then: d.then, continue: false, timesApplied: d.times });
  });
  ctx.db.setMeta('fin_rules_seeded', { ...meta, [set.id]: true });
}

// ───────────────────────────────────────────────────────────────────────────── services

export function setup(ctx: MockCtx): void {
  ctx.services.provide('finance.provision', (o: ProvisionOpts) => provisionMoneyHq(ctx, o));
  ctx.services.provide('portfolio.provision', (o: ProvisionOpts) => provisionPortfolio(ctx, o));
  ctx.services.provide('tax.provision', (o: ProvisionOpts & { year?: number }) => provisionTax(ctx, o));
  /** Cross-app figures for the tax estimator (§16.4 "Pulls figures from Money HQ income categories"). */
  ctx.services.provide('finance.incomeYtd', (instanceId: Id | null, year: number) => {
    const set = resolveSet(ctx, instanceId);
    const l = readLedger(ctx, set);
    const out: Record<string, number> = {};
    for (const t of spendRows(l)) {
      if (!t.date.startsWith(String(year)) || isTransfer(l, t)) continue;
      const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
      if (c?.income) out[c.name] = (out[c.name] ?? 0) + t.amount;
    }
    return out;
  });
}

export { DAY };
