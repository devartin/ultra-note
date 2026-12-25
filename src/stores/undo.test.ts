/** The app's undo stack (§13.4): ⌘Z takes back the last thing done, and a toast never offers what is already undone. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const shown: { id: string; title: string; undo?: () => void }[] = [];
const dismissed: string[] = [];
vi.mock('@/ui/Toast', () => {
  const toast = (o: { title: string; action?: { onClick: () => void } }) => {
    const id = `t${shown.length + 1}`;
    shown.push({ id, title: o.title, undo: o.action?.onClick });
    return id;
  };
  for (const k of ['info', 'success', 'warning', 'error'] as const) Object.assign(toast, { [k]: (title: string) => toast({ title }) });
  return { toast: Object.assign(toast, { dismiss: (id: string) => dismissed.push(id) }) };
});

import { offerUndo, undoable, useUndo } from './undo';

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('undo', () => {
  beforeEach(() => {
    shown.length = 0;
    dismissed.length = 0;
    useUndo.getState().clear();
  });

  it('⌘Z takes back what was offered last, not something older (newcomer: a completed task, then a page came back)', async () => {
    const log: string[] = [];
    await undoable({ label: 'Move to Trash', do: () => log.push('trash'), undo: () => log.push('restore') }, { toast: 'Moved to Trash' });
    offerUndo({ label: 'Complete task', do: () => log.push('done'), undo: () => log.push('open') }, 'Task completed');
    expect(await useUndo.getState().undo()).toBe(true);
    expect(log).toEqual(['trash', 'open']);
    // Its own toast goes; the older one still tells the truth.
    expect(dismissed).toEqual(['t2']);
    await useUndo.getState().undo();
    expect(log).toEqual(['trash', 'open', 'restore']);
  });

  it('the toast’s Undo and ⌘Z are one and the same: done once', async () => {
    let open = 0;
    offerUndo({ label: 'Add task', do: () => undefined, undo: () => void open++ }, 'Added to Tasks');
    shown[0].undo?.();
    await settle();
    expect(open).toBe(1);
    expect(await useUndo.getState().undo()).toBe(false);
    expect(open).toBe(1);
  });

  it('names what it undid, so nothing changes silently', async () => {
    useUndo.getState().push({ label: 'Complete task', do: () => undefined, undo: () => undefined });
    expect(useUndo.getState().last()).toBe('Complete task');
    await useUndo.getState().undo();
    expect(useUndo.getState().last()).toBeNull();
  });

  it('forgets a command its own screen has already taken back', async () => {
    const cmd = { label: 'Complete task', do: () => undefined, undo: vi.fn() };
    offerUndo(cmd, 'Task completed');
    useUndo.getState().drop(cmd);
    expect(dismissed).toEqual(['t1']);
    expect(await useUndo.getState().undo()).toBe(false);
    expect(cmd.undo).not.toHaveBeenCalled();
  });
});
