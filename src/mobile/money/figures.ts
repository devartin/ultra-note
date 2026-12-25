/**
 * What the phone's Money screens say, worked out from the same answers the desktop reads (`finance_overview`,
 * `finance_budget_month`, `finance_ledger`). Pure, so `figures.mock.test.ts` can hold every figure to the desktop's
 * definitions (`features/finance/shared/definitions.ts`, `backend/figures.ts`) and to Home's glance.
 */
import type { BudgetMonth, FinanceOverview, Id } from '@/backend/types';
import { isIncomeGroup, isSavingGroup, spendingBudget } from '@/backend/figures';
import type { Category, RecurringRow, Txn } from '@/features/finance/MoneyHQ/ledger';
import { num } from '@/features/finance/shared/format';

const EPS = 0.004;

// ─────────────────────────────────────────── left to spend

export type Headline =
  /** Left of this month's spending money; below zero it is what was spent over it. */
  | { kind: 'left'; amount: number; perDay: number | null }
  /** No budget to have something left of, but money that has no category yet. */
  | { kind: 'assign'; amount: number }
  /** No budget at all: what was spent (`spending.all`, asked separately). */
  | { kind: 'spent' };

/** The days after today in this month, and the day the next one starts. */
export function restOfMonth(today: string): { daysLeft: number; until: string } {
  const [y, m, d] = today.split('-').map(Number);
  const next = new Date(y, m, 1);
  return { daysLeft: new Date(y, m, 0).getDate() - d, until: `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01` };
}

/**
 * The one figure of the Money screen: the "left" Home shows (`finance_glance.left`, Rust `glance_left`), from the
 * overview. Budgets with a method of their own (50/30/20, pay yourself first, track only) say what is left to spend;
 * zero-based and envelopes, assigned less spent and less what has no category yet.
 */
export function headline(ov: FinanceOverview, today: string): Headline {
  const b = spendingBudget(ov.budget, ov.uncategorizedOut);
  const some = (m: { amount: string } | undefined) => Math.abs(num(m?.amount)) >= 0.005;
  // Nothing is budgeted and nobody was paid lately: there is nothing to have left of, or to be over (as the Mac's Overview).
  if (ov.leftToSpend && !some(ov.leftBudget) && ov.income3m && num(ov.income3m.amount) <= 0) return { kind: 'spent' };
  let left: number | null = null;
  if (ov.leftToSpend) left = b.assigned > 0 || some(ov.leftBudget) || some(ov.leftSpent) ? num(ov.leftToSpend.amount) : null;
  else if (b.assigned > 0) left = cents(b.assigned - b.spent - b.uncategorized);
  if (left !== null) {
    const { daysLeft } = restOfMonth(today);
    return { kind: 'left', amount: left, perDay: left > 0 && daysLeft > 0 ? Math.floor(left / daysLeft) : null };
  }
  const tba = num(ov.toBeAssigned?.amount);
  return ov.toBeAssigned && Math.abs(tba) > EPS ? { kind: 'assign', amount: tba } : { kind: 'spent' };
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** The spending category most over budget (the glance's alert), or null. Without a budget nothing is over it. */
export function mostOver(ov: FinanceOverview): { name: string; amount: number } | null {
  if (spendingBudget(ov.budget).assigned <= 0) return null;
  let worst: { name: string; amount: number } | null = null;
  for (const b of ov.budget) {
    if (isIncomeGroup(b.group) || isSavingGroup(b.group)) continue;
    // Under a plan by income a category nobody gave an amount has no limit to be over (as the glance's alert).
    if (!ov.toBeAssigned && num(b.assigned.amount) <= 0 && num(b.available.amount) - num(b.assigned.amount) - num(b.activity.amount) < EPS) continue;
    const over = -num(b.available.amount);
    if (over > EPS && (!worst || over > worst.amount)) worst = { name: b.name, amount: over };
  }
  return worst;
}

export interface Segment {
  key: string;
  name: string;
  color: string;
  amount: number;
}

/** At most this many colours in the month's bar; what is smaller goes into one last piece. */
const MAX_SEGMENTS = 7;

/**
 * This month's spending as one bar: the largest categories in their own colours, then the rest and what has no category
 * yet in slate, then what is left. The pieces and `left` add up to the money there was to spend.
 */
export function monthBar(ov: FinanceOverview, left: number): { segments: Segment[]; left: number; total: number } {
  const spent = ov.budget
    .filter((b) => !isIncomeGroup(b.group) && !isSavingGroup(b.group) && num(b.activity.amount) < -EPS)
    .map((b) => ({ key: b.categoryId, name: b.name, color: b.color as string, amount: -num(b.activity.amount) }))
    .sort((a, b) => b.amount - a.amount);
  const none = num(ov.uncategorizedOut?.amount);
  const room = MAX_SEGMENTS - (none > EPS ? 1 : 0);
  const shown = spent.length > room ? spent.slice(0, room - 1) : spent;
  const rest = spent.slice(shown.length).reduce((a, s) => a + s.amount, 0);
  const segments = [...shown];
  if (rest > EPS) segments.push({ key: 'rest', name: 'Everything else', color: 'gray', amount: cents(rest) });
  if (none > EPS) segments.push({ key: 'none', name: 'No category yet', color: 'gray', amount: none });
  const over = Math.max(0, left);
  return { segments, left: over, total: segments.reduce((a, s) => a + s.amount, 0) + over };
}

// ─────────────────────────────────────────── bills

export interface Bill {
  rowId: Id;
  name: string;
  due: string;
  amount: number;
}

/** What goes out in the next two weeks, soonest first: the desktop's "Upcoming bills" without the money coming in. */
export function comingUp(ov: FinanceOverview, recurring: readonly Pick<RecurringRow, 'id' | 'kind'>[], today: string, max = 3): Bill[] {
  const kind = new Map(recurring.map((r) => [r.id, r.kind]));
  const [y, m, d] = today.split('-').map(Number);
  const end = new Date(y, m - 1, d + 14);
  const last = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
  return ov.upcoming
    .filter((u) => kind.get(u.rowId) !== 'income' && u.due <= last)
    .slice(0, max)
    .map((u) => ({ rowId: u.rowId, name: u.name, due: u.due, amount: Math.abs(num(u.amount.amount)) }));
}

// ─────────────────────────────────────────── budget

export interface BudgetRowView {
  id: Id;
  name: string;
  color: string;
  group: string;
  assigned: number;
  activity: number;
  available: number;
  carry: number;
  target: number;
  rollover: boolean;
  saving: boolean;
}

/** Budget's categories by group, in the order the desktop shows them (income groups have no budget). */
export function budgetGroups(bm: BudgetMonth, categories: readonly Category[]): { group: string; rows: BudgetRowView[] }[] {
  const by = new Map(bm.categories.map((c) => [c.categoryId, c]));
  const out = new Map<string, BudgetRowView[]>();
  for (const c of categories) {
    if (isIncomeGroup(c.group)) continue;
    const b = by.get(c.id);
    const list = out.get(c.group) ?? [];
    list.push({ id: c.id, name: c.name, color: c.color, group: c.group, assigned: num(b?.assigned), activity: num(b?.activity), available: num(b?.available), carry: num(b?.rollover), target: c.target, rollover: c.rollover, saving: isSavingGroup(c.group) });
    out.set(c.group, list);
  }
  return [...out.entries()].map(([group, rows]) => ({ group, rows }));
}

/** Zero-based and envelope budgets say what is not assigned yet; the other methods what is left to spend. */
export function budgetHeadline(bm: BudgetMonth): { kind: 'assign' | 'left'; amount: number } {
  const assigns = !bm.method || bm.method === 'zero_based' || bm.method === 'envelopes';
  return assigns ? { kind: 'assign', amount: num(bm.toBeAssigned) } : { kind: 'left', amount: num(bm.leftToSpend) };
}

/** From this share of the money on, a bar turns amber: nearly used up. */
export const NEAR = 0.9;

export type BarTone = 'ok' | 'near' | 'over';
/** How full a category's bar is, and whether that needs a look. A paid bill (rent) is full, not a warning. */
export function budgetBar(r: Pick<BudgetRowView, 'assigned' | 'activity' | 'carry' | 'available'>): { ratio: number; tone: BarTone } {
  const spent = Math.max(0, -r.activity);
  const money = r.assigned + Math.max(0, r.carry);
  const ratio = money > 0 ? Math.min(1, spent / money) : spent > EPS ? 1 : 0;
  if (r.available < -EPS) return { ratio: 1, tone: 'over' };
  return { ratio, tone: ratio >= NEAR && r.available > EPS ? 'near' : 'ok' };
}

// ─────────────────────────────────────────── categories to offer

/**
 * The categories a transaction most likely belongs to: the one it has, the ones its payee had before, then the most
 * used, on the side of the budget the money moves on. `past` is the latest transactions, newest first.
 */
export function likelyCategories(t: Pick<Txn, 'payee' | 'amount' | 'categoryId'>, past: readonly Pick<Txn, 'payee' | 'amount' | 'categoryId'>[], categories: readonly Pick<Category, 'id' | 'group'>[], max = 6): Id[] {
  const income = new Set(categories.filter((c) => isIncomeGroup(c.group)).map((c) => c.id));
  const known = new Set(categories.map((c) => c.id));
  const fits = (id: Id) => known.has(id) && income.has(id) === t.amount > 0;
  const payee = t.payee.trim().toLowerCase();
  const out: Id[] = [];
  const add = (id: Id | null) => {
    if (id && known.has(id) && !out.includes(id)) out.push(id);
  };
  add(t.categoryId);
  const uses = new Map<Id, number>();
  for (const p of past) {
    if (!p.categoryId || !fits(p.categoryId)) continue;
    if (payee && p.payee.trim().toLowerCase() === payee) add(p.categoryId);
    uses.set(p.categoryId, (uses.get(p.categoryId) ?? 0) + 1);
  }
  for (const [id] of [...uses].sort((a, b) => b[1] - a[1])) add(id);
  for (const c of categories) if (fits(c.id)) add(c.id);
  return out.slice(0, max);
}

// ─────────────────────────────────────────── transactions by day

export type TxnItem = { kind: 'day'; id: string; date: string } | { kind: 'txn'; id: Id; txn: Txn };

/** A list of transactions with a line for each new day. Items of rows that did not change stay the same objects. */
export function byDay(rows: readonly Txn[]): TxnItem[] {
  const out: TxnItem[] = [];
  let day = '';
  for (const t of rows) {
    if (t.date !== day) {
      day = t.date;
      out.push({ kind: 'day', id: `day:${day}`, date: day });
    }
    let item = items.get(t);
    if (!item) items.set(t, (item = { kind: 'txn', id: t.id, txn: t }));
    out.push(item);
  }
  return out;
}
const items = new WeakMap<Txn, TxnItem>();

/** The bank's own text, when it says something the payee does not. */
export function bankText(t: Pick<Txn, 'raw' | 'payee'>): string {
  const raw = t.raw.trim();
  return raw && raw.toLowerCase() !== t.payee.trim().toLowerCase() ? raw : '';
}
