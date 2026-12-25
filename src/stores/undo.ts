/**
 * App command stack (§13.4): undo outside the editor. `{label, do(), undo()}` per window, capped at 100.
 * ⌘Z routes to the focused editor first, then the sheet, then this stack (see app/shortcuts.ts).
 *
 *   await undoable({ label: 'Move page', do: () => api.page.move(…), undo: () => api.page.move(…) }, { toast: 'Moved' });
 *
 * Every change a person can see belongs here, with or without a toast: ⌘Z takes back the last thing on this stack, so
 * a change that is missing from it makes ⌘Z undo something older instead, out of sight.
 */
import { create } from 'zustand';
import { notify, type ToastOptions } from './toasts';

export interface UndoCommand {
  label: string;
  do(): unknown | Promise<unknown>;
  undo(): unknown | Promise<unknown>;
  /** The "title · Undo" toast showing for this command: it goes when the command is undone some other way (⌘Z). */
  toastId?: string;
  /** Offer undo only until this time (e.g. life-app install: 10 minutes). */
  expiresAt?: number;
}

interface UndoState {
  past: UndoCommand[];
  future: UndoCommand[];
  busy: boolean;
  /** Record a command whose `do` already ran. */
  push(cmd: UndoCommand): void;
  /** Run `do` and record it. */
  run(cmd: UndoCommand): Promise<void>;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  /** Undo one specific command (from its toast), wherever it sits in the stack. */
  undoCommand(cmd: UndoCommand): Promise<boolean>;
  /** Forget a command that was taken back some other way (a second click on the same check), with its toast. */
  drop(cmd: UndoCommand): void;
  /** What ⌘Z would take back now, in words; null when there is nothing. */
  last(): string | null;
  /** What ⇧⌘Z would do again. */
  next(): string | null;
  clear(): void;
}

export const UNDO_CAP = 100;

/** What it offered is done: a toast that still said "Moved to Trash · Undo" would be untrue, and its Undo dead. */
function dropToast(cmd: UndoCommand) {
  if (cmd.toastId === undefined) return;
  notify.dismiss(cmd.toastId);
  cmd.toastId = undefined;
}

const live = (c: UndoCommand) => !c.expiresAt || c.expiresAt > Date.now();

export const useUndo = create<UndoState>()((set, get) => ({
  past: [],
  future: [],
  busy: false,
  push(cmd) {
    set((s) => ({ past: [...s.past, cmd].slice(-UNDO_CAP), future: [] }));
  },
  async run(cmd) {
    await cmd.do();
    get().push(cmd);
  },
  async undo() {
    if (get().busy) return false;
    const past = get().past.filter(live);
    const cmd = past[past.length - 1];
    if (!cmd) return false;
    set({ busy: true });
    try {
      await cmd.undo();
      dropToast(cmd);
      set((s) => ({ past: s.past.filter((c) => c !== cmd), future: [...s.future, cmd].slice(-UNDO_CAP) }));
      return true;
    } catch (e) {
      notify.fromError(e, `Couldn’t undo ${cmd.label.toLowerCase()}`);
      set((s) => ({ past: s.past.filter((c) => c !== cmd) }));
      return false;
    } finally {
      set({ busy: false });
    }
  },
  async redo() {
    if (get().busy) return false;
    const cmd = get().future[get().future.length - 1];
    if (!cmd) return false;
    set({ busy: true });
    try {
      await cmd.do();
      set((s) => ({ future: s.future.filter((c) => c !== cmd), past: [...s.past, cmd].slice(-UNDO_CAP) }));
      return true;
    } catch (e) {
      notify.fromError(e, `Couldn’t redo ${cmd.label.toLowerCase()}`);
      set((s) => ({ future: s.future.filter((c) => c !== cmd) }));
      return false;
    } finally {
      set({ busy: false });
    }
  },
  async undoCommand(cmd) {
    if (!get().past.includes(cmd) || !live(cmd)) return false;
    try {
      await cmd.undo();
      dropToast(cmd);
      set((s) => ({ past: s.past.filter((c) => c !== cmd), future: [...s.future, cmd].slice(-UNDO_CAP) }));
      return true;
    } catch (e) {
      notify.fromError(e, `Couldn’t undo ${cmd.label.toLowerCase()}`);
      return false;
    }
  },
  drop(cmd) {
    dropToast(cmd);
    set((s) => ({ past: s.past.filter((c) => c !== cmd), future: s.future.filter((c) => c !== cmd) }));
  },
  last: () => get().past.filter(live).at(-1)?.label ?? null,
  next: () => get().future.at(-1)?.label ?? null,
  clear: () => set({ past: [], future: [] }),
}));

/**
 * Record a change that has already been made, and offer its undo in a toast. The toast's Undo and ⌘Z are the same
 * command, so either one uses it up. Returns the toast's id.
 */
export function offerUndo(cmd: UndoCommand, title: string, opts: Partial<ToastOptions> = {}): string {
  useUndo.getState().push(cmd);
  cmd.toastId = notify.undo(title, () => useUndo.getState().undoCommand(cmd).then(() => undefined), opts);
  return cmd.toastId;
}

/**
 * Run a command, record it, and (optionally) show a "title · Undo" toast for 6 s.
 * Returns the value of `do()`.
 */
export async function undoable<T>(
  cmd: Omit<UndoCommand, 'do'> & { do(): T | Promise<T> },
  opts: { toast?: string } = {},
): Promise<T> {
  const result = await cmd.do();
  if (opts.toast) offerUndo(cmd, opts.toast);
  else useUndo.getState().push(cmd);
  return result;
}
