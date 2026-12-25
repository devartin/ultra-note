/** One task, live: its row, its database by role, and its notes. What is changed here shows at once. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, hasCode } from '@/backend';
import type { DbRowGetResult, Id, Rev, RowDTO, TipTapDoc } from '@/backend/types';
import { useDbEvents, type AppDb } from '@/features/lifeapps/data';
import { notify } from '@/stores/toasts';
import { dbOf, writeCells, type Cells } from './actions';
import { notesDoc } from './notes';

export type TaskState = { t: 'loading' } | { t: 'gone' } | { t: 'failed'; message: string } | { t: 'ready'; row: RowDTO; db: AppDb; doc: TipTapDoc | null; docRev: Rev };

export interface TaskData {
  state: TaskState;
  retry(): void;
  /** Writes cells and shows them before the answer comes. */
  change(cells: Cells, label: string): void;
  saveNotes(text: string): void;
}

export function useTask(rowId: Id, initial?: DbRowGetResult): TaskData {
  const [state, setState] = useState<TaskState>({ t: 'loading' });
  const seq = useRef(0);
  const load = useCallback(
    async (first?: DbRowGetResult) => {
      const n = ++seq.current;
      try {
        const got = first ?? (await api.db.rowGet({ id: rowId }));
        const db = dbOf(await api.db.getSchema({ id: got.databaseId }));
        if (n === seq.current) setState({ t: 'ready', row: got.row, db, doc: got.doc, docRev: got.docRev });
      } catch (e) {
        if (n !== seq.current) return;
        // Deleted while it is open: the sheet says so. Anything else keeps what is on screen.
        setState((s) => (hasCode(e, 'NOT_FOUND') ? { t: 'gone' } : s.t === 'ready' ? s : { t: 'failed', message: errorMessage(e) }));
      }
    },
    [rowId],
  );
  useEffect(() => void load(initial), [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useDbEvents(state.t === 'ready' ? state.db.id : null, () => void load());

  const now = useRef(state);
  now.current = state;
  const change = useCallback(
    (cells: Cells, label: string) => {
      const s = now.current;
      if (s.t !== 'ready') return;
      seq.current++;
      const values = { ...s.row.values };
      for (const [id, v] of Object.entries(cells)) {
        if (v) values[id] = v;
        else delete values[id];
      }
      setState({ ...s, row: { ...s.row, values } });
      void writeCells(s.row, cells, label).catch((e) => {
        notify.fromError(e, 'Couldn’t save the task');
        void load();
      });
    },
    [load],
  );
  const saveNotes = useCallback(
    (text: string) => {
      const s = now.current;
      if (s.t !== 'ready') return;
      const doc = notesDoc(text);
      void api.page.saveDoc({ ownerId: rowId, ownerKind: 'row', doc, baseRev: s.docRev }).then(
        ({ rev }) => setState((x) => (x.t === 'ready' ? { ...x, doc, docRev: rev } : x)),
        (e) => {
          notify.fromError(e, 'Couldn’t save the notes');
          void load();
        },
      );
    },
    [rowId, load],
  );
  return { state, retry: () => void load(), change, saveNotes };
}
