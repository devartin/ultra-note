/**
 * The round task check on board and gallery cards (VIS-05/VIS-10). A card gets it only when the database says what
 * "done" means: a checkbox with role task.done, a status with role task.status (its complete group), or a visible
 * checkbox named Done / Completed / Finished. A checkbox such as "Top 3" or "Reviewed" never becomes the task check.
 * Ticking writes the flag and the status together, the pair the Rust task upkeep keeps in step (the status follows the
 * flag; Completed at is filled in there).
 */
import type { CellValue, Id, Property, RowDTO } from '@/backend/types';
import { cellFor } from '../engine/filter';
import { optionsOf } from '../engine/values';

/** What the card's round check completes: a Done flag, a Status, or both (they are kept in step). */
export interface DoneTarget {
  flag?: Property;
  status?: Property;
}

const DONE_NAME = /^(done|completed?|finished)$/i;

/**
 * The property a card's round check stands for. Only a property that means "done" qualifies: a checkbox with role
 * task.done, a status with role task.status, or a visible checkbox named Done / Completed. A checkbox such as "Top 3"
 * or "Reviewed" never becomes the task check.
 */
export function doneTarget(allProps: Property[], visible: Property[]): DoneTarget | null {
  const flag = allProps.find((p) => p.type === 'checkbox' && p.role === 'task.done');
  const status = allProps.find((p) => (p.type === 'status' || p.type === 'select') && p.role === 'task.status' && optionsOf(p).some(isDoneOption));
  if (flag || status) return { flag, status };
  const named = visible.find((p) => p.type === 'checkbox' && DONE_NAME.test(p.name.trim()));
  return named ? { flag: named } : null;
}

function isDoneOption(o: { id: Id; group?: string }) {
  return o.group === 'complete' || o.id === 'done';
}

/** Whether the row counts as done: its flag is ticked or its status is in the complete group (a card dragged to Done
 * reads done at once, before the upkeep ticks the flag). */
export function isDone(row: RowDTO, t: DoneTarget): boolean {
  if (t.flag) {
    const c = cellFor(row, t.flag.id);
    if (c?.t === 'check' && c.v === true) return true;
  }
  if (!t.status) return false;
  const c = cellFor(row, t.status.id);
  const id = c && (c.t === 'status' || c.t === 'select') ? c.v : null;
  const o = id ? optionsOf(t.status).find((x) => x.id === id) : undefined;
  return !!o && isDoneOption(o);
}

/** The cells that complete (or reopen) a row: the flag and the status move together, as the Rust task upkeep expects. */
export function doneCells(t: DoneTarget, on: boolean): Record<Id, CellValue> {
  const out: Record<Id, CellValue> = {};
  if (t.flag) out[t.flag.id] = { t: 'check', v: on };
  if (t.status) {
    const opts = optionsOf(t.status);
    const target = on
      ? (opts.find((o) => o.id === 'done') ?? opts.find(isDoneOption))
      : (opts.find((o) => o.id === 'next') ?? opts.find((o) => o.name.toLowerCase() === 'next') ?? opts.find((o) => !isDoneOption(o)));
    if (target) out[t.status.id] = t.status.type === 'select' ? { t: 'select', v: target.id } : { t: 'status', v: target.id };
  }
  return out;
}
