/**
 * Typing fast never edits stale text (r3-x-studioflake). The formula bar and F2 / double-click start from the active
 * cell's input, which loads after the selection moves. A commit (Enter, ⌘↵) writes the cell while that loaded input
 * still says what was there before: F2 (or ↑ then F2) right after must edit what was just typed, never the old text,
 * or Enter would put the old text back. Here the backend answers writes late and reads at once (as the desktop one can
 * under a heavy recalculation), so a read that overlaps a write returns what was there before it.
 */
import { describe, expect, it, vi } from 'vitest';

/** Writes (set cells) answer this much later (or the next of `writes`, one per write); reads answer after `readMs`. */
const hold = { writeMs: 0, writes: [] as number[], readMs: 0 };

vi.mock('@/backend', async (orig) => {
  const real = await orig<typeof import('@/backend')>();
  const { mockApi } = await import('@/test/helpers');
  const { api } = await mockApi();
  const set = api.sheet.setCells.bind(api.sheet);
  api.sheet.setCells = async (req) => {
    const ms = hold.writes.length ? (hold.writes.shift() ?? 0) : hold.writeMs;
    if (ms) await new Promise((r) => setTimeout(r, ms));
    return set(req);
  };
  const get = api.sheet.getCell.bind(api.sheet);
  api.sheet.getCell = async (req) => {
    if (hold.readMs) await new Promise((r) => setTimeout(r, hold.readMs));
    return get(req);
  };
  return { ...real, api, default: api };
});
vi.mock('@/stores/toasts', () => {
  const quiet = () => 'id';
  return { notify: { success: quiet, info: quiet, warning: quiet, error: quiet, fromError: quiet, undo: quiet, dismiss: quiet } };
});

const visible = { r0: 0, c0: 0, r1: 60, c1: 20 };
const until = async (ok: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!ok() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 10));
};

async function sheet() {
  const { api } = await import('@/backend');
  const { GridController } = await import('./GridController');
  const [ws] = await api.workspace.list();
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: ws.id, parentId: null, title: 'Typing' });
  const sheetId = sheets[0].id;
  await api.sheet.setCells({ sheetId, visible, edits: [{ row: 3, col: 1, input: '360' }, { row: 0, col: 10, input: 'old' }] });
  const ctrl = new GridController(page.id, sheetId);
  await ctrl.load();
  const input = async (r: number, c: number) => (await api.sheet.getCell({ sheetId, row: r, col: c })).input;
  return { ctrl, input };
}

/** One key typed into the open editor, as the textarea does it: at the caret. */
function press(ctrl: { edit: { text: string; caret: number } | null; setEditText: (t: string, c: number) => void }, keys: string) {
  for (const k of keys) {
    const e = ctrl.edit;
    if (!e) throw new Error('no editor');
    ctrl.setEditText(e.text.slice(0, e.caret) + k + e.text.slice(e.caret), e.caret + 1);
  }
}

function reset() {
  hold.writeMs = 0;
  hold.writes = [];
  hold.readMs = 0;
}

/** Type like a person: the first character opens the editor, the rest follow. */
function type(ctrl: { beginEdit: (o: { mode: 'enter'; text: string }) => void; setEditText: (t: string, c: number) => void }, text: string) {
  ctrl.beginEdit({ mode: 'enter', text: text.slice(0, 1) });
  for (let i = 2; i <= text.length; i++) ctrl.setEditText(text.slice(0, i), i);
}

describe('the active cell edits what was just typed (r3-x-studioflake)', () => {
  it('⌘↵ then F2 at once edits the new formula, not the old text', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    hold.writeMs = 80;
    type(ctrl, '=B4');
    const commit = ctrl.commitEdit(null);
    // F2 while the write is on its way: never the old text, whatever a read meanwhile returns.
    ctrl.beginEdit({ mode: 'edit' });
    expect(ctrl.edit?.text).not.toBe('old');
    await commit;
    await until(() => ctrl.edit?.text === '=B4');
    expect(ctrl.edit?.text).toBe('=B4');
    ctrl.cancelEdit();
    expect(await input(0, 10)).toBe('=B4');
    hold.writeMs = 0;
    ctrl.dispose();
  });

  it('Enter, ↑ and F2 right away edit the formula just typed', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    hold.writeMs = 80;
    type(ctrl, '=B4');
    const commit = ctrl.commitEdit('down');
    ctrl.move(-1, 0);
    ctrl.beginEdit({ mode: 'edit' });
    expect(ctrl.edit?.text).not.toBe('old');
    await commit;
    await until(() => ctrl.edit?.text === '=B4');
    expect(ctrl.edit?.text).toBe('=B4');
    // Enter keeps it (it does not write the old text back).
    await ctrl.commitEdit('down');
    expect(await input(0, 10)).toBe('=B4');
    hold.writeMs = 0;
    ctrl.dispose();
  });

  it('something typed into the editor before the input loads is kept', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    hold.writeMs = 80;
    type(ctrl, '=B4');
    const commit = ctrl.commitEdit(null);
    ctrl.beginEdit({ mode: 'edit' });
    ctrl.setEditText('new', 3);
    await commit;
    await new Promise((r) => setTimeout(r, 200));
    expect(ctrl.edit?.text).toBe('new');
    await ctrl.commitEdit(null);
    expect(await input(0, 10)).toBe('new');
    hold.writeMs = 0;
    ctrl.dispose();
  });
});

describe('a fast typist never loses keys (fix round 3 r2, r3-x-studioflake)', () => {
  it('Enter, ↑, F2 and more typing right away adds to what was just typed', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    hold.writeMs = 80;
    type(ctrl, 'abc');
    const first = ctrl.commitEdit('down');
    ctrl.move(-1, 0);
    // F2 opens on what the commit on its way writes, at once (not an empty editor waiting for it).
    ctrl.beginEdit({ mode: 'edit' });
    expect(ctrl.edit?.text).toBe('abc');
    expect(ctrl.edit?.wait).toBeUndefined();
    press(ctrl, 'd');
    const second = ctrl.commitEdit('down');
    await Promise.all([first, second]);
    expect(await input(0, 10)).toBe('abcd');
    reset();
    ctrl.dispose();
  });

  it('two commits to one cell are stored in the order they were made, however long each write takes', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    // The first write is slow, the second quick: sent side by side, the first would land last.
    hold.writes = [150, 0];
    type(ctrl, 'one');
    const first = ctrl.commitEdit(null);
    type(ctrl, 'two');
    const second = ctrl.commitEdit(null);
    await Promise.all([first, second]);
    expect(await input(0, 10)).toBe('two');
    reset();
    ctrl.dispose();
  });

  it('F2 before the input loads: keys typed meanwhile go after it, and Enter before it loads keeps them', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    hold.readMs = 120;
    ctrl.select({ r: 0, c: 10 });
    ctrl.beginEdit({ mode: 'edit' });
    expect(ctrl.edit?.wait).toEqual({ eat: 0 });
    press(ctrl, 'd');
    await ctrl.commitEdit(null);
    expect(await input(0, 10)).toBe('oldd');
    reset();
    ctrl.dispose();
  });

  it('the input fills in after what was typed, with Backspace taking off its last character', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    hold.readMs = 60;
    ctrl.select({ r: 0, c: 10 });
    ctrl.beginEdit({ mode: 'edit' });
    press(ctrl, 'X');
    await until(() => !ctrl.edit?.wait);
    expect(ctrl.edit?.text).toBe('oldX');
    expect(ctrl.edit?.caret).toBe(4);
    ctrl.cancelEdit();
    // Backspace before the input (360) is in.
    ctrl.select({ r: 3, c: 1 });
    ctrl.beginEdit({ mode: 'edit' });
    expect(ctrl.edit?.wait).toEqual({ eat: 0 });
    ctrl.eatWaiting();
    press(ctrl, '5');
    await ctrl.commitEdit(null);
    expect(await input(3, 1)).toBe('365');
    reset();
    ctrl.dispose();
  });

  it('Delete right after a commit: F2 does not bring the deleted text back', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    hold.writeMs = 80;
    type(ctrl, 'abc');
    const commit = ctrl.commitEdit(null);
    const cleared = ctrl.clear('contents');
    ctrl.beginEdit({ mode: 'edit' });
    expect(ctrl.edit?.text).not.toBe('abc');
    press(ctrl, 'z');
    const last = ctrl.commitEdit(null);
    await Promise.all([commit, cleared, last]);
    expect(await input(0, 10)).toBe('z');
    reset();
    ctrl.dispose();
  });

  it('⌘Z right after Enter undoes that commit', { timeout: 30_000 }, async () => {
    const { ctrl, input } = await sheet();
    ctrl.select({ r: 0, c: 10 });
    await until(() => ctrl.activeInput === 'old');
    hold.writeMs = 120;
    type(ctrl, 'new');
    const commit = ctrl.commitEdit(null);
    const undo = ctrl.undo();
    await Promise.all([commit, undo]);
    expect(await input(0, 10)).toBe('old');
    reset();
    ctrl.dispose();
  });
});
