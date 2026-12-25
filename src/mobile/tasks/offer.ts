/**
 * The Undo of a tick, a move or a delete, and the two actions a row of Today has beside its circle. Light: Today is on
 * screen before the rules of the Tasks app (which bring the date parser) are loaded.
 */
import type { Id } from '@/backend/types';
import { notify } from '@/stores/toasts';
import { useUndo, type UndoCommand } from '@/stores/undo';

/** One toast at a time for ticks and moves: a new one takes the place of the last. */
const TOAST = 'ph-task';

/** Offer the undo of a change that is already on the undo stack, or put it there. */
export function offer(title: string, cmd: UndoCommand | undefined = useUndo.getState().past.at(-1), type: 'info' | 'success' = title.startsWith('Done') ? 'success' : 'info'): void {
  if (!cmd) return;
  if (!useUndo.getState().past.includes(cmd)) useUndo.getState().push(cmd);
  cmd.toastId = notify.undo(title, () => useUndo.getState().undoCommand(cmd).then(() => undefined), { id: TOAST, duration: 5000, type });
}

const act = (run: (m: typeof import('./actions')) => unknown) => void import('./actions').then(run).catch((e) => notify.fromError(e, 'Couldn’t change the task'));

/** By id alone, for a row that is only a title and a time. */
export const later = {
  tomorrow: (id: Id, today: string) =>
    act(async (m) => {
      const { row, db } = await m.loadTask(id);
      await m.moveToTomorrow(row, db, today);
    }),
  nextWeek: (id: Id, today: string) =>
    act(async (m) => {
      const { row, db } = await m.loadTask(id);
      await m.moveToNextWeek(row, db, today);
    }),
  remove: (id: Id) => act((m) => m.deleteTask(id)),
};
