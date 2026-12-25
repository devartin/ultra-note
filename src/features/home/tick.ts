/**
 * A tick on Home as one change on the app's undo stack, so ⌘Z takes back what was just ticked and never something
 * older that is out of sight. No toast: the row itself shows it.
 */
import { useUndo } from "@/stores/undo";

const LABEL = { task: ["Complete task", "Reopen task"], todo: ["Complete to-do", "Reopen to-do"], habit: ["Check in habit", "Uncheck habit"] } as const;

/** `set` has already run with `done`; it is called again, either way, by undo and redo. */
export function ticked(what: keyof typeof LABEL, done: boolean, set: (done: boolean) => unknown): void {
  useUndo.getState().push({ label: LABEL[what][done ? 0 : 1], do: () => set(done), undo: () => set(!done) });
}
