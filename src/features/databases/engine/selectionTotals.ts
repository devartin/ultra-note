/** The foot of a table while rows are selected: the same calculations, over those rows only. */
import type { AggFn, Id, Property, RowDTO } from '@/backend/types';
import { aggregate } from './aggregate';
import { cellFor } from './filter';

/** More rows than this are counted, not added up: the figures would come late. */
export const TOTALS_MAX = 5000;

export interface SelectionTotal {
  fn: AggFn;
  text: string;
}

/** What each column says about the selected rows: its own calculation, or the sum of a number column without one. */
export function selectionTotals(rows: readonly RowDTO[], props: readonly Property[], aggs: Readonly<Record<Id, AggFn>>): Record<Id, SelectionTotal> {
  const out: Record<Id, SelectionTotal> = {};
  for (const p of props) {
    const fn = aggs[p.id] ?? (p.type === 'number' || p.type === 'money' ? 'sum' : undefined);
    if (!fn) continue;
    const cells = rows.map((r) => cellFor(r, p.id));
    // Dollars and euros do not add up.
    const kinds = p.type === 'money' ? new Set(cells.flatMap((c) => (c?.t === 'money' && c.v ? [c.cur] : []))) : null;
    out[p.id] = { fn, text: kinds && kinds.size > 1 && fn !== 'count' && !fn.startsWith('count_') ? 'Mixed currencies' : aggregate(fn, cells, p) };
  }
  return out;
}
