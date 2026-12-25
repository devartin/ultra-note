/**
 * Which row is which in a table. The cell cursor and the open editor belong to a row (its id), never to a position:
 * a sort, a filter or a folded group moves rows under a position, and the next key would change another row.
 */
import type { Filter, Id, View } from '@/backend/types';
import { filterProps } from '../engine/filter';

/** A row on screen. `group`: the section it is drawn in (a row can be in several groups of a multi-select). */
export interface RowRef {
  id: Id;
  group?: string;
}

/** The cell cursor. `id` is null only while the row at `index` is still loading. */
export interface Cursor {
  id: Id | null;
  group?: string;
  /** Column: 0 is the title. */
  c: number;
  /** Where the row was last: where drawing and the arrow keys start when it has left the view. */
  index: number;
}

/** The rows a grouped table draws, top to bottom: none of a folded (`key`) or hidden (`h:key`) group. */
export function groupedRows(groups: readonly { key: string; ids: readonly Id[] }[], collapsed: readonly string[]): RowRef[] {
  const shut = new Set(collapsed);
  return groups.flatMap((g) => (shut.has(g.key) || shut.has(`h:${g.key}`) ? [] : g.ids.map((id) => ({ id, group: g.key }))));
}

/** Index of the first drawn row of each open group, to match `groupedRows`. */
export function groupStarts(rows: readonly RowRef[]): Map<string, number> {
  const out = new Map<string, number>();
  rows.forEach((r, i) => r.group !== undefined && !out.has(r.group) && out.set(r.group, i));
  return out;
}

/** The cursor's row among the drawn rows: in its own group first, then wherever the row went. -1 when it is not drawn. */
export function findRow(rows: readonly RowRef[], at: { id: Id | null; group?: string; index: number }): number {
  if (at.id === null) return -1;
  const hit = rows[at.index];
  if (hit && hit.id === at.id && hit.group === at.group) return at.index;
  const own = rows.findIndex((r) => r.id === at.id && r.group === at.group);
  return own >= 0 ? own : rows.findIndex((r) => r.id === at.id);
}

/** Whether writing `prop` can move or hide the row it is written in (the view sorts, filters or groups by it). */
export function editMovesRow(view: Pick<View, 'sorts' | 'filter' | 'groupBy'>, prop: Id): boolean {
  if (view.groupBy?.prop === prop) return true;
  if (view.sorts.some((s) => s.prop === prop || s.prop === '$updated')) return true;
  const used = filterProps(view.filter as Filter | undefined);
  return used.has(prop) || used.has('$updated');
}
