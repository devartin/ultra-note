/**
 * Typing fast never edits stale text (r3-x-studioflake). The formula bar and F2 / double-click start from the active
 * cell's input, which loads after the selection moves. A commit (Enter, ⌘↵) writes the cell while that loaded input
 * still says what was there before: F2 (or ↑ then F2) right after must edit what was just typed, never the old text,
 * or Enter would put the old text back. Here the backend answers writes late and reads at once (as the desktop one can
 * under a heavy recalculation), so a read that overlaps a write returns what was there before it.
 */
import { describe, expect, it, vi } from 'vitest';

/** Writes (set cells) answer this much later; reads answer at once. */
const hold = { writeMs: 0 };

vi.mock('@/backend', async (orig) => {
  const real = await orig<typeof import('@/backend')>();
  const { mockApi } = await import('@/test/helpers');
  const { api } = await mockApi();
  const set = api.sheet.setCells.bind(api.sheet);
  api.sheet.setCells = async (req) => {
    if (hold.writeMs) await new Promise((r) => setTimeout(r, hold.writeMs));
    return set(req);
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
