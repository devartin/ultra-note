/** Moving a page and taking it back: what the tree shows is what the store has (a moved invoice left its project overnight). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageMeta } from '@/backend/types';

const page = (id: string, over: Partial<PageMeta> = {}): PageMeta =>
  ({ id, workspaceId: 'w', parentId: null, kind: 'doc', title: id, sortKey: 'a0', rev: 3, createdAt: 1, updatedAt: 10, flags: {}, hasChildren: false, ...over }) as PageMeta;

/** The store: a move changes the place and the edited time, never the rev; its event reaches the app before the answer. */
let stored: PageMeta;
let clock = 100;
const move = vi.fn(async ({ parentId }: { id: string; parentId: string | null }) => {
  stored = { ...stored, parentId, updatedAt: ++clock };
  useTree.getState().applyChange({ workspaceId: 'w', upserted: [stored], removed: [] });
  return stored;
});
vi.mock('@/backend', () => ({ api: { page: { move: (r: never) => move(r) }, kv: { set: async () => undefined } }, listen: () => () => undefined, hasCode: () => false, isApiError: () => false, errorMessage: String }));
vi.mock('@/ui/Toast', () => {
  const toast = () => 't';
  for (const k of ['info', 'success', 'warning', 'error']) Object.assign(toast, { [k]: () => 't' });
  return { toast: Object.assign(toast, { dismiss: () => undefined }) };
});

import { useTree } from './tree';
import { useUndo } from './undo';

const shown = (id: string) => useTree.getState().byId.get(id);

describe('moving a page', () => {
  beforeEach(() => {
    stored = page('invoice');
    useUndo.getState().clear();
    useTree.getState().load('w', [stored, page('project', { sortKey: 'a1' })]);
  });

  it('undo takes it out of the project on screen too, and redo puts it back', async () => {
    await useTree.getState().move('invoice', 'project');
    expect(shown('invoice')?.parentId).toBe('project');
    expect(await useUndo.getState().undo()).toBe(true);
    expect(stored.parentId).toBeNull();
    expect(shown('invoice')?.parentId).toBeNull();
    expect(useTree.getState().children.get('project') ?? []).toEqual([]);
    await useUndo.getState().redo();
    expect(shown('invoice')?.parentId).toBe('project');
  });

  it('a move the store refuses goes back to where the page was', async () => {
    move.mockRejectedValueOnce(new Error('no'));
    await useTree.getState().move('invoice', 'project');
    expect(shown('invoice')?.parentId).toBeNull();
  });

  it('after a move the page takes changes from elsewhere again', async () => {
    await useTree.getState().move('invoice', 'project');
    stored = { ...stored, title: 'Invoice 7', updatedAt: ++clock };
    useTree.getState().applyChange({ workspaceId: 'w', upserted: [stored], removed: [] });
    expect(shown('invoice')?.title).toBe('Invoice 7');
  });
});
