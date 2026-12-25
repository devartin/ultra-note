import type { Id, Property } from '@/backend/types';

/** The most properties a row shows at once before the rest wait behind one line, and how many stand above it then. */
export const ALL_UP_TO = 9;
export const FIRST_FEW = 7;

/**
 * Which properties a row's page shows at once and which wait behind "10 more properties". `order`: the ids that come
 * first (the view the row was opened from); `empty`: ids to leave out because they hold nothing. A row with nothing
 * filled in still shows the first few, so there is something to fill.
 */
export function splitRowProps(props: readonly Property[], order: readonly Id[], empty: ReadonlySet<Id>): { first: Property[]; more: Property[] } {
  const at = (p: Property) => (order.includes(p.id) ? order.indexOf(p.id) : order.length);
  const sorted = props
    .map((p, i) => ({ p, i }))
    .sort((a, b) => at(a.p) - at(b.p) || a.i - b.i)
    .map((x) => x.p);
  const full = sorted.filter((p) => !empty.has(p.id));
  const base = full.length ? full : sorted.slice(0, FIRST_FEW);
  const first = base.length > ALL_UP_TO ? base.slice(0, FIRST_FEW) : base;
  const up = new Set(first.map((p) => p.id));
  return { first, more: sorted.filter((p) => !up.has(p.id)) };
}
