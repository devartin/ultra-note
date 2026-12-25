/**
 * New records. "New" makes the record at once and opens it with its title ready to type; left as it came, it goes away
 * by itself, as an empty document does. A change that is still being saved is waited for first.
 */
import { api } from '@/backend';
import type { CellValue, Id, RowDTO, TipTapDoc } from '@/backend/types';
import { usePhoneNav } from '../nav/store';

/** What each new record held when it was made. */
const fresh = new Map<Id, string>();
const saves = new Set<Promise<unknown>>();

/** Only what a person can fill in: ids, dates and formulas change by themselves. */
const own = (values: Record<Id, CellValue>): string =>
  JSON.stringify(
    Object.entries(values)
      .filter(([, c]) => c.t !== 'computed' && c.t !== 'ts' && c.t !== 'uid')
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

export function markFresh(row: RowDTO): void {
  fresh.set(row.id, own(row.values));
}
export const isFresh = (id: Id): boolean => fresh.has(id);

/** Remember a save until it is in. */
export function saving<T>(p: Promise<T>): Promise<T> {
  saves.add(p);
  void p.catch(() => undefined).finally(() => saves.delete(p));
  return p;
}

const isOpen = (id: Id): boolean => Object.values(usePhoneNav.getState().stacks).some((s) => s.some((r) => r.t === 'row' && r.id === id));

export function emptyDoc(doc: TipTapDoc | null | undefined): boolean {
  const blocks = doc?.content ?? [];
  return blocks.every((b) => b.type === 'paragraph' && !b.content?.length);
}

/** Take back the new records nobody filled in and nobody is looking at. */
export async function dropBlank(): Promise<void> {
  if (!fresh.size) return;
  await Promise.allSettled([...saves]);
  for (const [id, was] of [...fresh]) {
    if (isOpen(id)) continue;
    fresh.delete(id);
    try {
      const r = await api.db.rowGet({ id });
      if (own(r.row.values) === was && emptyDoc(r.doc)) await api.db.rowsDelete({ ids: [id] });
    } catch {
      // Gone already.
    }
  }
}
