/** Mock of Money's reports and payee names: `finance_category_history` (Rust finance/history.rs) and `finance_payee_rename` (finance/payees.rs). */
import type { CellValue, Id } from '../../types';
import type { MockHandlers } from '../ctx';
import { centsToStr, V } from '../seed/finance';
import { addMonths, carriesName, isSavingCat, isTransfer, readLedger, resolveSet, updateTxnRows } from './finance';

export const handlers: MockHandlers = {
  finance_category_history: (req, ctx) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(req.month)) ctx.fail('INVALID', 'expected YYYY-MM', { field: 'month' });
    if (!Number.isInteger(req.months) || req.months < 1 || req.months > 36) ctx.fail('INVALID', 'must be 1 to 36', { field: 'months' });
    const set = resolveSet(ctx, req.instanceId);
    const l = readLedger(ctx, set);
    const months = Array.from({ length: req.months }, (_, k) => addMonths(req.month, k + 1 - req.months));
    const running = ctx.clock.today().slice(0, 7);
    const first = l.txns.reduce((a, t) => (t.date < a ? t.date : a), '9999').slice(0, 7);
    let finished = months.map((m) => m < running && m >= first);
    if (!finished.includes(true)) finished = months.map((m) => m === running);
    const averageOver = finished.filter(Boolean).length;
    const byCat = new Map<Id | '', number[]>();
    for (const t of l.txns) {
      const at = months.indexOf(t.date.slice(0, 7));
      if (at < 0 || t.hasSplits || isTransfer(l, t)) continue;
      const c = t.categoryId ? l.catById.get(t.categoryId) : undefined;
      if (c?.income || isSavingCat(c) || (!c && t.amount > 0)) continue;
      const row = byCat.get(c?.id ?? '') ?? byCat.set(c?.id ?? '', months.map(() => 0)).get(c?.id ?? '')!;
      row[at] -= t.amount;
    }
    const rows = [...l.categories.map((c) => ({ id: c.id as Id | '', name: c.name, group: c.group })), { id: '' as const, name: 'No category yet', group: '' }].flatMap((c) => {
      const a = byCat.get(c.id);
      if (!a || a.every((x) => x === 0)) return [];
      const usual = a.reduce((s, x, i) => s + (finished[i] ? x : 0), 0);
      return [{ ...(c.id ? { categoryId: c.id } : {}), name: c.name, group: c.group, amounts: a.map(centsToStr), total: centsToStr(a.reduce((s, x) => s + x, 0)), average: centsToStr(averageOver ? Math.round(usual / averageOver) : 0) }];
    });
    const totals = months.map((_, i) => centsToStr([...byCat.values()].reduce((s, a) => s + a[i], 0)));
    return { currency: set.baseCurrency, months, rows, totals, averageOver };
  },

  finance_payee_rename: (req, ctx) => {
    const from = req.from.trim();
    const to = req.to.trim();
    if (!from) ctx.fail('INVALID', 'must not be empty', { field: 'from' });
    if (!to || to.length > 500) ctx.fail('INVALID', to ? 'is too long' : 'must not be empty', { field: 'to' });
    const l = readLedger(ctx, resolveSet(ctx, req.instanceId));
    const title = l.primary.txn;
    const undo: { id: Id; values: Record<Id, CellValue | null> }[] = [];
    const updates: { id: Id; values: Record<Id, CellValue | null> }[] = [];
    let renamed = 0;
    // The preview keeps the payee in the title: the bank's text stays in its own column, and the next import finds the new
    // name through it (`previewRows`' alias table).
    const put = (id: Id, was: string) => {
      undo.push({ id, values: { [title]: V.text(was) } });
      updates.push({ id, values: { [title]: V.text(to) } });
    };
    for (const t of l.txns) {
      if (!carriesName(t, from) || t.payee === to) continue;
      put(t.id, t.payee);
      for (const part of l.txns) if (part.splitParent === t.id) put(part.id, part.payee);
      renamed++;
    }
    updateTxnRows(ctx, updates);
    return { renamed, undo };
  },
};
