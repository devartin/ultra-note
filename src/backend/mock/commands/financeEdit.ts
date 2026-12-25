/**
 * Mock commands that correct Money in place (1.0; Rust `commands::finance::edit`): an account's balance and terms, budget
 * categories, recurring items, and a transfer whose other half is missing. Same checks and error codes as Rust.
 */
import type { CellValue, Id } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { createRow, type DbApi, type PropRecord } from './db';
import { DEBT_TYPES, V, type FinSet } from '../seed/finance';
import { amountCents, balanceAt, cadenceRule, emitChanged, findProp, isoDate, isTransfer, readLedger, resolveSet, softDelete, twoDays, updateTxnRows, type Ledger, type Txn } from './finance';

type Values = Record<Id, CellValue | null>;

const ACCOUNT_KEYS = ['checking', 'savings', 'credit_card', 'student_loan', 'auto_loan', 'mortgage', 'personal_loan', 'investment', 'cash', 'other_asset', 'other_liability'];
const RECURRING_KINDS = ['bill', 'subscription', 'income', 'transfer'];
const CADENCES = ['weekly', 'biweekly', 'semimonthly', 'monthly', 'quarterly', 'yearly'];
/** Days between the two halves of one transfer (Rust `emp_finance::transfers::TRANSFER_DAYS`). */
const TRANSFER_DAYS = 3;

const update = (ctx: MockCtx, id: Id, values: Values): void => void ctx.services.get<DbApi>('db.api')?.updateRows(ctx, [{ id, values }]);
const daysApart = (a: string, b: string): number => Math.abs(Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000));

function name(ctx: MockCtx, field: string, v: string): string {
  const out = v.trim();
  if (!out) ctx.fail('INVALID', 'must not be empty', { field });
  if (out.length > 500) ctx.fail('INVALID', 'is too long', { field });
  return out;
}

/** A money column's new value: text sets it, `null` clears it. */
function moneyOrNone(ctx: MockCtx, field: string, v: string | null, cur: string): CellValue | null {
  if (v === null || v.trim() === '') return null;
  const c = amountCents(ctx, field, v);
  if (c < 0) ctx.fail('INVALID', 'must not be negative', { field });
  return V.money(c, cur);
}

/** The option of a select column by its name (the group as `finance_ledger` names it). */
function optionNamed(ctx: MockCtx, propId: Id | undefined, wanted: string): string | undefined {
  const p = propId ? ctx.db.table<PropRecord>('db_properties').get(propId) : undefined;
  const want = wanted.trim().toLowerCase();
  return ((p?.config.options as { id: string; name: string }[] | undefined) ?? []).find((o) => o.name.toLowerCase() === want)?.id;
}

function openTransaction(ctx: MockCtx, l: Ledger, id: Id): Txn {
  const t = l.txnById.get(id);
  if (!t) return ctx.fail('NOT_FOUND', 'transaction not found');
  if (t.splitParent || t.hasSplits) ctx.fail('INVALID', 'this transaction is split: remove the split first', { field: 'id' });
  return t;
}

/** The mirrored other side of `t` in `accountId`, entered by hand and linked to it. */
function mirror(ctx: MockCtx, set: FinSet, l: Ledger, t: Txn, accountId: Id): Id {
  const R = l.roles.txn;
  const from = t.accountId ? l.acctById.get(t.accountId)?.name : undefined;
  return createRow(ctx, set.dbs.txns, {
    silent: true,
    values: {
      [l.primary.txn]: V.text(from ?? 'Transfer'),
      [R['txn.date']]: V.date(t.date),
      [R['txn.amount']]: V.money(-t.amount, l.acctById.get(accountId)?.currency || set.baseCurrency),
      [R['txn.account']]: V.rel([accountId]),
      [R['txn.transfer']]: V.rel([t.id]),
      ...(R['txn.cleared'] ? { [R['txn.cleared']]: V.status('uncleared') } : {}),
      ...(R['txn.source'] ? { [R['txn.source']]: V.sel('manual') } : {}),
      ...(R['txn.reviewed'] ? { [R['txn.reviewed']]: V.check(true) } : {}),
    },
  }).id;
}

export const handlers: MockHandlers = {
  finance_account_update: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const A = l.roles.acct;
    const a = l.acctById.get(req.id);
    if (!a) return ctx.fail('NOT_FOUND', 'account not found');
    const type = req.type ?? a.type;
    if (!ACCOUNT_KEYS.includes(type)) ctx.fail('INVALID', 'unknown account type', { field: 'type' });
    const cur = a.currency || set.baseCurrency;
    const values: Values = {};
    if (req.name !== undefined) values[l.primary.acct] = V.text(name(ctx, 'name', req.name));
    if (req.type !== undefined) values[A['acct.type']] = V.sel(type);
    const inst = findProp(ctx, set.dbs.accounts, 'Institution');
    if (req.institution !== undefined && inst) values[inst] = req.institution.trim() ? V.text(req.institution.trim()) : null;
    if (req.balanceToday !== undefined && A['acct.opening']) {
      const entered = amountCents(ctx, 'balanceToday', req.balanceToday);
      const debt = DEBT_TYPES.has(type);
      // What the account's own rows add up to; the opening balance makes up the rest.
      const rows = balanceAt(l, a.id, ctx.clock.today()) - a.opening;
      const opening = (debt ? -Math.abs(entered) : entered) - rows;
      // A card or loan opens with an amount owed, so rows that already owe more than this cannot be explained by it.
      if (debt && opening > 0) ctx.fail('INVALID', 'the transactions in this account add up to more than that: a payment may be missing', { field: 'balanceToday' });
      values[A['acct.opening']] = V.money(opening, cur);
      // It is what the bank shows today: the account is checked as of today, also when no opening was needed.
      if (A['acct.reconciled']) values[A['acct.reconciled']] = V.date(ctx.clock.today());
    }
    if (req.apr !== undefined && A['acct.apr']) {
      if (req.apr !== null && !Number.isFinite(req.apr)) ctx.fail('INVALID', 'must be a number', { field: 'apr' });
      values[A['acct.apr']] = req.apr === null ? null : V.num(req.apr);
    }
    if (req.limit !== undefined && A['acct.limit']) values[A['acct.limit']] = moneyOrNone(ctx, 'limit', req.limit, cur);
    if (req.minPayment !== undefined && A['acct.min_payment']) values[A['acct.min_payment']] = moneyOrNone(ctx, 'minPayment', req.minPayment, cur);
    if (req.onBudget !== undefined && A['acct.on_budget']) values[A['acct.on_budget']] = V.check(req.onBudget);
    if (req.closed !== undefined && A['acct.closed']) values[A['acct.closed']] = V.check(req.closed);
    update(ctx, a.id, values);
    return { id: a.id };
  },

  finance_category_upsert: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const C = l.roles.cat;
    const old = req.id ? l.catById.get(req.id) : undefined;
    if (req.id && !old) return ctx.fail('NOT_FOUND', 'category not found');
    if (!old && (req.name === undefined || req.group === undefined)) ctx.fail('INVALID', 'a new category needs a name and a group', { field: 'name' });
    const values: Values = {};
    if (req.name !== undefined) {
      const n = name(ctx, 'name', req.name);
      if (l.categories.some((c) => c.id !== old?.id && c.name.toLowerCase() === n.toLowerCase())) ctx.fail('INVALID', 'you already have a category with this name', { field: 'name' });
      values[l.primary.cat] = V.text(n);
    }
    if (req.group !== undefined) {
      const o = optionNamed(ctx, C['cat.group'], req.group);
      if (!o) return ctx.fail('INVALID', 'unknown group', { field: 'group' });
      values[C['cat.group']] = V.sel(o);
      // A new category looks like the others in its group.
      const like = l.categories.find((c) => c.group.toLowerCase() === req.group!.trim().toLowerCase());
      if (!old && like && C['cat.color']) values[C['cat.color']] = V.sel(like.color);
    }
    if (req.target !== undefined) {
      const target = moneyOrNone(ctx, 'target', req.target, set.baseCurrency);
      if (C['cat.target']) values[C['cat.target']] = target;
      if (C['cat.target_type']) values[C['cat.target_type']] = V.sel(target ? 'monthly' : 'none');
    }
    if (req.essential !== undefined && C['cat.essential']) values[C['cat.essential']] = V.check(req.essential);
    if (req.rollover !== undefined && C['cat.rollover']) values[C['cat.rollover']] = V.check(req.rollover);
    if (old) {
      update(ctx, old.id, values);
      return { id: old.id };
    }
    const row = createRow(ctx, set.dbs.categories, { values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Record<Id, CellValue>, silent: true });
    emitChanged(ctx, set.dbs.categories);
    return { id: row.id };
  },

  finance_category_delete: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    if (!l.catById.has(req.id)) return ctx.fail('NOT_FOUND', 'category not found');
    if (req.moveTo !== undefined && (req.moveTo === req.id || !l.catById.has(req.moveTo))) ctx.fail('INVALID', 'choose another category', { field: 'moveTo' });
    const moved = l.txns.filter((t) => t.categoryId === req.id).map((t) => t.id);
    updateTxnRows(ctx, moved.map((id) => ({ id, values: { [l.roles.txn['txn.category']]: V.rel(req.moveTo ? [req.moveTo] : []) } })));
    softDelete(ctx, [req.id]);
    emitChanged(ctx, set.dbs.categories);
    return { ids: [req.id], moved };
  },

  finance_recurring_upsert: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const R = l.roles.rec;
    const old = req.id ? l.recurring.find((r) => r.id === req.id) : undefined;
    if (req.id && !old) return ctx.fail('NOT_FOUND', 'recurring item not found');
    if (!old && (req.name === undefined || req.amount === undefined || req.cadence === undefined || req.nextDue === undefined)) ctx.fail('INVALID', 'a new item needs a name, an amount and a date', { field: 'name' });
    const kind = req.kind ?? old?.kind ?? 'bill';
    if (req.kind !== undefined && !RECURRING_KINDS.includes(req.kind)) ctx.fail('INVALID', 'must be bill, subscription, income or transfer', { field: 'kind' });
    const values: Values = {};
    if (req.name !== undefined) values[l.primary.rec] = V.text(name(ctx, 'name', req.name));
    if (req.amount !== undefined || req.kind !== undefined) {
      const size = Math.abs(req.amount !== undefined ? amountCents(ctx, 'amount', req.amount) : (old?.amount ?? 0));
      if (size === 0) ctx.fail('INVALID', 'must be more than zero', { field: 'amount' });
      values[R['rec.amount']] = V.money(kind === 'income' ? size : -size, set.baseCurrency);
    }
    if (req.cadence !== undefined || req.nextDue !== undefined) {
      if (req.cadence !== undefined && !CADENCES.includes(req.cadence)) ctx.fail('INVALID', 'unknown cadence', { field: 'cadence' });
      const due = req.nextDue !== undefined ? isoDate(ctx, 'nextDue', req.nextDue) : (old?.dtstart ?? ctx.clock.today());
      values[R['rec.schedule']] = V.rec(req.cadence !== undefined ? cadenceRule(req.cadence, due, twoDays(ctx, req.cadence, req.monthDays)) : old!.rrule.replace(/;BY(?:MONTHDAY|DAY)=[^;]*/g, ''), due);
    }
    if (req.kind !== undefined || !old) values[R['rec.kind']] = V.sel(kind);
    if (!old && R['rec.reminder_days']) values[R['rec.reminder_days']] = V.num(3);
    const account = (field: 'accountId' | 'toAccountId', role: string) => {
      const id = req[field];
      if (id === undefined || !R[role]) return;
      if (id !== null && !l.acctById.has(id)) ctx.fail('INVALID', 'unknown account', { field });
      values[R[role]] = id === null ? null : V.rel([id]);
    };
    account('accountId', 'rec.account');
    account('toAccountId', 'rec.to_account');
    if (kind === 'transfer' && req.toAccountId && req.toAccountId === (req.accountId ?? old?.accountId)) ctx.fail('INVALID', 'choose two different accounts', { field: 'toAccountId' });
    if (req.categoryId !== undefined && R['rec.category']) {
      if (req.categoryId !== null && !l.catById.has(req.categoryId)) ctx.fail('INVALID', 'unknown category', { field: 'categoryId' });
      values[R['rec.category']] = req.categoryId === null ? null : V.rel([req.categoryId]);
    }
    if (old) {
      update(ctx, old.id, values);
      return { id: old.id };
    }
    const row = createRow(ctx, set.dbs.recurring, { values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Record<Id, CellValue>, silent: true });
    emitChanged(ctx, set.dbs.recurring);
    return { id: row.id };
  },

  finance_txn_link_transfer: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const col = l.roles.txn['txn.transfer'];
    const t = openTransaction(ctx, l, req.id);
    if (req.accountId === null) {
      const sides = [t.id, ...(t.transferId ? [t.transferId] : [])];
      if (t.transferId) updateTxnRows(ctx, sides.map((id) => ({ id, values: { [col]: V.rel([]) } })));
      return { id: null, created: false };
    }
    if (t.transferId) ctx.fail('INVALID', 'this is a transfer already', { field: 'id' });
    const other = l.acctById.get(req.accountId);
    if (!other) return ctx.fail('INVALID', 'unknown account', { field: 'accountId' });
    if (other.id === t.accountId) ctx.fail('INVALID', 'choose another account', { field: 'accountId' });
    const mine = (t.accountId && l.acctById.get(t.accountId)?.currency) || set.baseCurrency;
    if ((other.currency || set.baseCurrency) !== mine) ctx.fail('INVALID', 'these accounts keep different currencies', { field: 'accountId' });
    const match = l.txns
      .filter((c) => c.accountId === other.id && c.amount === -t.amount && !isTransfer(l, c) && !c.hasSplits && !c.splitParent && daysApart(c.date, t.date) <= TRANSFER_DAYS)
      .sort((x, y) => daysApart(x.date, t.date) - daysApart(y.date, t.date) || (x.id < y.id ? -1 : 1))[0];
    const id = match?.id ?? mirror(ctx, set, l, t, other.id);
    updateTxnRows(ctx, [{ id: t.id, values: { [col]: V.rel([id]) } }, ...(match ? [{ id, values: { [col]: V.rel([t.id]) } }] : [])]);
    if (!match) emitChanged(ctx, set.dbs.txns);
    return { id, created: !match };
  },
};
