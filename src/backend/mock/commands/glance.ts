/**
 * Mock `finance_glance` (3c perf M2): Money's one line on Home, by the rules of Rust `glance_snapshot` — Budget's
 * "left" (`glanceLeft`), the category most over budget, else a bill (not income) due within
 * 3 days, rows not marked Reviewed (or uncategorised rows when there is no Reviewed column) and when the newest
 * imported row was created. The mock has no cold ledger to avoid, so it always answers fresh (`stale: false`).
 */
import type { FinanceGlance, FinanceOverview, Property, RowDTO } from '../../types';
import { isIncomeGroup, isSavingGroup } from '../../figures';
import type { MockHandlers } from '../ctx';
import { handlers as db } from './db';
import { addDays, handlers as finance, resolveSet } from './finance';

/** Rust `s(d)`: two decimals at most, no trailing zeros. */
const dec = (n: number): string => String(Number(n.toFixed(2)));

/**
 * Rust `glance_left` (fix round 2C, MO-15): the "left" Budget's hero and Overview show, or nothing when the month has
 * no budget to measure yet (Home then shows its first steps). 50/30/20, pay yourself first and track only: left to
 * spend, once anything counts toward it (income to spend, spending against it, or an amount assigned), so spending
 * before the first paycheck reads below zero on Home as on Overview and Budget. Envelopes and zero-based: assigned
 * minus spent, once something is assigned. `assigned` and `spent` cover the spending envelopes only.
 */
export function glanceLeft(o: Pick<FinanceOverview, 'leftToSpend' | 'leftBudget' | 'leftSpent'>, assigned: number, spent: number): string | undefined {
  const nonzero = (m: { amount: string } | undefined) => Math.abs(Number(m?.amount ?? 0)) >= 0.005;
  if (o.leftToSpend) return assigned > 0 || nonzero(o.leftBudget) || nonzero(o.leftSpent) ? dec(Number(o.leftToSpend.amount)) : undefined;
  return assigned > 0 ? dec(assigned - spent) : undefined;
}

export const handlers: MockHandlers = {
  finance_glance: (req, ctx) => {
    const set = resolveSet(ctx, req.instanceId);
    const today = ctx.clock.today();
    const month = today.slice(0, 7);
    const o = finance.finance_overview!({ instanceId: req.instanceId, month }, ctx) as FinanceOverview;
    let assigned = 0;
    let spent = 0;
    let over: { name: string; available: number } | null = null;
    for (const b of o.budget) {
      if (isIncomeGroup(b.group) || isSavingGroup(b.group)) continue;
      assigned += Number(b.assigned.amount) || 0;
      spent -= Number(b.activity.amount) || 0;
      const available = Number(b.available.amount) || 0;
      if (available < 0 && (!over || available < over.available)) over = { name: b.name, available };
    }
    const until = addDays(today, 3);
    const bill = o.upcoming.filter((u) => u.due >= today && u.due <= until).sort((a, b) => a.due.localeCompare(b.due))[0];
    // Rust `glance_snapshot`: with nothing assigned there is no budget to be over (fix1 walk-enc#7).
    const alert: FinanceGlance['alert'] = over && assigned > 0
      ? { kind: 'over', name: over.name, amount: dec(-over.available) }
      : bill
        ? { kind: 'bill', name: bill.name, amount: dec(Math.abs(Number(bill.amount.amount))), due: bill.due }
        : undefined;

    const schema = db.db_get_schema!({ id: set.dbs.txns }, ctx) as { properties: Property[]; database: { roles?: Record<string, string> } };
    const byRole = (role: string, name: string): Property | undefined => {
      const id = schema.database.roles?.[role];
      return schema.properties.find((p) => (id ? p.id === id : p.role === role)) ?? schema.properties.find((p) => p.name === name);
    };
    const reviewed = byRole('txn.reviewed', 'Reviewed');
    const source = byRole('txn.source', 'Source');
    const rows = (db.db_query!({ databaseId: set.dbs.txns, window: { offset: 0, limit: 100_000 }, reqId: 0 }, ctx) as { rows: RowDTO[] }).rows;
    const toReview = reviewed ? rows.filter((r) => !(r.values[reviewed.id]?.t === 'check' && r.values[reviewed.id]?.v === true)).length : o.uncategorized;
    const imported = (source?.config.options as { id: string; name: string }[] | undefined)?.find((x) => x.id === 'import' || x.name.toLowerCase() === 'import')?.id;
    let lastImportAt: number | undefined;
    if (source && imported) {
      for (const r of rows) {
        const v = r.values[source.id];
        if (v && (v.t === 'select' || v.t === 'status') && v.v === imported && (lastImportAt === undefined || r.createdAt > lastImportAt)) lastImportAt = r.createdAt;
      }
    }
    const out: FinanceGlance = {
      currency: o.netWorth.currency,
      month,
      left: glanceLeft(o, assigned, spent),
      toReview,
      reviewKind: reviewed ? 'review' : 'categorise',
      lastImportAt,
      alert,
      stale: false,
    };
    return out;
  },
};
