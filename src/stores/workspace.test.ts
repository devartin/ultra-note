/**
 * Workspace store recents (review fix1-shell r4 #1): `recents` holds only pages of the tree, so a list that takes the
 * first few (the `@` menu takes six) never spends a slot on a page in Trash, in this session or after a relaunch
 * (`workspace_open` returns the pages in Trash in the stored recents so Restore can put them back). A page moved to
 * Trash leaves `recents`, a restored one is back in its old place, and a visit goes first.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageMeta, WorkspaceOpenResult } from '@/backend/types';

const touched: string[] = [];
const written: object[] = [];
let last: string | null = null;
let opened: WorkspaceOpenResult;

vi.mock('@/backend', async (orig) => {
  const real = await orig<typeof import('@/backend')>();
  return {
    ...real,
    api: {
      ...real.api,
      workspace: {
        open: async () => opened,
        list: async () => [{ id: 'first' }, { id: 'w' }],
        update: async ({ patch }: { patch: object }) => {
          written.push(patch);
          return { ...opened.workspace, ...patch };
        },
        touchRecent: async ({ pageId }: { pageId: string }) => {
          touched.push(pageId);
        },
      },
      kv: { get: async ({ key }: { key: string }) => (key === 'lastWorkspace' ? last : null), set: async () => undefined },
    },
  };
});

const { useWorkspace } = await import('./workspace');
const { useTree } = await import('./tree');

const page = (id: string, title = id): PageMeta =>
  ({
    id,
    workspaceId: 'w',
    parentId: null,
    kind: 'doc',
    title,
    sortKey: id,
    createdAt: 1,
    updatedAt: 1,
    rev: 1,
    flags: {},
    hasChildren: false,
  }) as unknown as PageMeta;

describe('workspace recents', () => {
  beforeEach(() => {
    touched.length = 0;
    useWorkspace.getState().reset();
    useTree.getState().reset();
    opened = {
      workspace: { id: 'w', name: 'Personal', favorites: [] },
      // Notes 7, 6 and 5 are in Trash: the stored recents keep their places, the tree leaves them out.
      pages: ['n1', 'n2', 'n3', 'n4', 'gs', 'vault'].map((id) => page(id)),
      recents: ['n1', 'n7', 'n6', 'n5', 'n4', 'n3', 'n2', 'gs', 'vault'],
      recentAt: {},
      lifeapps: [],
    } as unknown as WorkspaceOpenResult;
  });

  it('lists only pages of the tree, so the first six are six live pages', async () => {
    await useWorkspace.getState().open('w');
    const s = useWorkspace.getState();
    expect(s.recents.slice(0, 6)).toEqual(['n1', 'n4', 'n3', 'n2', 'gs', 'vault']);
    expect(s.storedRecents).toEqual(opened.recents);
  });

  it('a page moved to Trash leaves recents and comes back in its place when restored', async () => {
    await useWorkspace.getState().open('w');
    useTree.getState().applyChange({ workspaceId: 'w', upserted: [], removed: ['n3'] });
    expect(useWorkspace.getState().recents).toEqual(['n1', 'n4', 'n2', 'gs', 'vault']);
    // Restoring a page that was in Trash at launch puts it back where it was too.
    useTree.getState().applyChange({ workspaceId: 'w', upserted: [page('n3'), page('n6')], removed: [] });
    expect(useWorkspace.getState().recents).toEqual(['n1', 'n6', 'n4', 'n3', 'n2', 'gs', 'vault']);
  });

  it('a visit goes first, here and in the backend', async () => {
    await useWorkspace.getState().open('w');
    useWorkspace.getState().touchRecent('n2');
    const s = useWorkspace.getState();
    expect(s.recents).toEqual(['n2', 'n1', 'n4', 'n3', 'gs', 'vault']);
    expect(s.storedRecents.slice(0, 3)).toEqual(['n2', 'n1', 'n7']);
    expect(s.recentAt.n2).toBeGreaterThan(0);
    expect(touched).toEqual(['n2']);
  });

  it('a tree change that leaves the recent pages alone keeps the same list', async () => {
    await useWorkspace.getState().open('w');
    const before = useWorkspace.getState().recents;
    useTree.getState().applyChange({ workspaceId: 'w', upserted: [{ ...page('n4', 'Renamed'), rev: 2 }], removed: [] });
    expect(useTree.getState().byId.get('n4')?.title).toBe('Renamed');
    expect(useWorkspace.getState().recents).toBe(before);
  });
});

describe('workspace favourites', () => {
  beforeEach(() => {
    written.length = 0;
    useWorkspace.getState().reset();
    useTree.getState().reset();
    opened = {
      workspace: { id: 'w', name: 'Personal', favorites: ['a', 'b', 'c'] },
      pages: ['a', 'b', 'c', 'd'].map((id) => page(id)),
      recents: [],
      recentAt: {},
      lifeapps: [],
    } as unknown as WorkspaceOpenResult;
  });

  it('a favourite moved to Trash and brought back is a favourite again, in its place', async () => {
    await useWorkspace.getState().open('w');
    useTree.getState().remove(['b', 'd']);
    expect(useWorkspace.getState().workspace?.favorites).toEqual(['a', 'c']);
    useTree.getState().upsert([page('d'), page('b')]);
    expect(useWorkspace.getState().workspace?.favorites).toEqual(['a', 'b', 'c']);
    expect(written).toEqual([{ favorites: ['a', 'b', 'c'] }]);
  });

  it('the workspace used last opens again', async () => {
    const open = vi.spyOn(useWorkspace.getState(), 'open');
    last = 'w';
    await useWorkspace.getState().openDefault();
    last = 'gone';
    await useWorkspace.getState().openDefault();
    expect(open.mock.calls.map((c) => c[0])).toEqual(['w', 'first']);
  });
});
