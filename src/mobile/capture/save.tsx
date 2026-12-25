/**
 * Writes a capture and says so (calm plan §3): "Added to Inbox" with Undo, and pressing the words opens the item. The
 * writes are the desktop's (`commitCapture`); so is the announcement (`emp:captured`), which is how Today keeps a new
 * task without a day in sight.
 */
import { lazy, Suspense } from 'react';
import { api } from '@/backend';
import type { Id } from '@/backend/types';
import type { Captured } from '@/features/search/runCapture';
import { useUndo, type UndoCommand } from '@/stores/undo';
import { toast } from '@/ui/Toast';
import { openSheet } from '../kit/overlays';
import { usePhoneNav } from '../nav/store';
import type { Grammar } from './grammar';
import { localDay } from '@/features/lifeapps/cells';
import { addedWords, type Good } from './read';

const TaskDetail = lazy(() => import('../tasks/TaskDetail'));
const TxnDetail = lazy(() => import('../money/TxnDetail'));

export type Place = { t: 'row'; id: Id } | { t: 'page'; id: Id; blockId?: string };

/** Something that was written, and can be taken back and written again. */
export interface Made {
  place: Place | null;
  undo(): Promise<void>;
}

export interface Saved {
  /** "Added to Inbox", "Added for tomorrow, 5:00 PM". */
  said: string;
  command: UndoCommand;
  /** Shows the item. */
  open(): void;
}

function openPlace(kind: Good['kind'], place: Place | null): void {
  if (!place) return;
  if (place.t === 'page') return usePhoneNav.getState().open(place);
  const Detail = kind === 'money' ? TxnDetail : TaskDetail;
  openSheet((close) => (
    <Suspense fallback={null}>
      <Detail rowId={place.id} variant="sheet" onClose={close} />
    </Suspense>
  ));
}

const LABEL: Record<Good['kind'], string> = { task: 'Add task', note: 'Add note', money: 'Add expense' };

/** Run `make`, announce it, and hand back how to undo it. Throws when it could not be written. */
export async function save(c: Good, make: () => Promise<Made>, tasks: boolean, said = addedWords(c, tasks, localDay())): Promise<Saved> {
  let made = await make();
  const announce = (undone?: true) => {
    const detail: Captured = { kind: c.kind };
    if (c.kind === 'task' && made.place?.t === 'row') Object.assign(detail, { id: made.place.id, title: c.title, dated: !!c.due });
    if (undone) detail.undone = true;
    window.dispatchEvent(new CustomEvent<Captured>('emp:captured', { detail }));
  };
  announce();
  return {
    said,
    open: () => openPlace(c.kind, made.place),
    command: {
      label: LABEL[c.kind],
      do: async () => {
        made = await make();
        announce();
      },
      undo: async () => {
        await made.undo();
        announce(true);
      },
    },
  };
}

/** A task, a line in today's note or an expense, through the shared writers. */
export function writer(g: Grammar, c: Good, accountId: Id | null, categoryId: Id | null): () => Promise<Made> {
  return async () => {
    let place = null as Place | null;
    const done = await g.commitCapture(c, { accountId, view: (r) => void (place = r) });
    // `view` answers with where the new item is; nothing opens until it is asked for.
    done.view();
    // Two categories with one name: the writer files by name, the person chose one of them.
    if (c.kind === 'money' && categoryId && place?.t === 'row') await fileIn(place.id, categoryId);
    return { place, undo: done.undo };
  };
}

async function fileIn(rowId: Id, categoryId: Id): Promise<void> {
  const { row, databaseId } = await api.db.rowGet({ id: rowId });
  const { database } = await api.db.getSchema({ id: databaseId });
  const prop = database.roles?.['txn.category'];
  const now = prop ? row.values[prop] : undefined;
  if (!prop || (now?.t === 'relation' && now.v[0] === categoryId)) return;
  await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [prop]: { t: 'relation', v: [categoryId] } } }] });
}

/** After Save, when the sheet has gone: one toast. Its words open the item. */
export function sayAdded(s: Saved): void {
  useUndo.getState().push(s.command);
  s.command.toastId = toast({
    type: 'success',
    duration: 6000,
    title: (
      <button type="button" className="ph-capture-added" onClick={s.open} aria-label={`${s.said}. Open it.`}>
        {s.said}
      </button>
    ),
    action: { label: 'Undo', onClick: () => void useUndo.getState().undoCommand(s.command) },
  });
}

/** After Return, when the sheet stays: the line in the sheet says it, so no toast. */
export function recordAdded(s: Saved): void {
  useUndo.getState().push(s.command);
}
