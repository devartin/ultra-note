/** Workspace (§11.3 Workspaces): the open workspace, favourites, recents and installed life apps. */
import { create } from 'zustand';
import { api } from '@/backend';
import type { Id, LifeAppInstance, Route, Ts, Workspace, WorkspaceDefaults } from '@/backend/types';
import { notify } from './toasts';
import { useTree } from './tree';

interface WorkspaceState {
  workspace: Workspace | null;
  workspaces: Workspace[];
  /**
   * Recent pages of the loaded tree, most recent first: what Home, the palette, the `@` menu and the page pickers
   * list. Pages in Trash are not in it, so a list that takes the first few takes live pages only.
   */
  recents: Id[];
  /** The workspace's stored recents, pages in Trash included: a restored page is back in `recents` in its place. */
  storedRecents: Id[];
  /** When each recent page was last opened (ms), where known. */
  recentAt: Record<Id, Ts>;
  lifeapps: LifeAppInstance[];
  lastRoute: Route | null;
  loading: boolean;

  /** workspace_list → workspace_open(first) and load the tree. */
  openDefault(): Promise<Workspace | null>;
  open(id: Id): Promise<void>;
  reset(): void;

  isFavorite(pageId: Id): boolean;
  toggleFavorite(pageId: Id): Promise<void>;
  /** The template new daily notes start from; null: the built-in layout. */
  setDailyTemplate(id: Id | null): Promise<void>;
  reorderFavorites(ids: Id[]): Promise<void>;
  /** The person opened this page, spreadsheet or database: first in recents, here and in the backend. */
  touchRecent(pageId: Id): void;
  rename(name: string): Promise<void>;
  setDefaults(defaults: Partial<WorkspaceDefaults>): Promise<void>;
  refreshLifeapps(): Promise<void>;
}

const RECENTS_MAX = 50;
/** kv `ui.nav`: the workspace to open next time. */
const LAST_WORKSPACE = 'lastWorkspace';

/** `ids` without pages the loaded tree of `workspaceId` doesn't have (left for Trash), each once. */
function livePages(workspaceId: Id, ids: Id[]): Id[] {
  const tree = useTree.getState();
  const loaded = tree.workspaceId === workspaceId && tree.byId.size > 0;
  return Array.from(new Set(ids)).filter((id) => !loaded || tree.byId.has(id));
}

/** `prev` when it holds the same ids in the same order (subscribers re-render only when the list changes). */
function sameOr(prev: Id[], next: Id[]): Id[] {
  return prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next;
}

export const useWorkspace = create<WorkspaceState>()((set, get) => {
  const patch = async (p: Parameters<typeof api.workspace.update>[0]['patch'], optimistic: Partial<Workspace>) => {
    const ws = get().workspace;
    if (!ws) return;
    set({ workspace: { ...ws, ...optimistic } });
    try {
      const saved = await api.workspace.update({ id: ws.id, patch: p });
      set((s) => ({ workspace: saved, workspaces: s.workspaces.map((w) => (w.id === saved.id ? saved : w)) }));
    } catch (e) {
      set({ workspace: ws });
      notify.fromError(e, "Couldn’t update the workspace");
    }
  };

  return {
    workspace: null,
    workspaces: [],
    recents: [],
    storedRecents: [],
    recentAt: {},
    lifeapps: [],
    lastRoute: null,
    loading: false,

    async openDefault() {
      const [list, last] = await Promise.all([api.workspace.list(), api.kv.get({ ns: 'ui.nav', key: LAST_WORKSPACE }).catch(() => null)]);
      set({ workspaces: list });
      // The workspace used last, if it is still there.
      const first = list.find((w) => w.id === last) ?? list[0];
      if (!first) return null;
      await get().open(first.id);
      return get().workspace;
    },

    async open(id) {
      set({ loading: true });
      try {
        const res = await api.workspace.open({ id });
        useTree.getState().load(res.workspace.id, res.pages);
        set({
          workspace: res.workspace,
          recents: livePages(res.workspace.id, res.recents),
          storedRecents: res.recents,
          recentAt: res.recentAt ?? {},
          lifeapps: res.lifeapps,
          lastRoute: res.lastRoute ?? null,
        });
        void useTree.getState().loadExpanded();
        void Promise.resolve()
          .then(() => api.kv.set({ ns: 'ui.nav', key: LAST_WORKSPACE, value: res.workspace.id }))
          .catch(() => undefined);
      } finally {
        set({ loading: false });
      }
    },

    reset: () => set({ workspace: null, workspaces: [], recents: [], storedRecents: [], recentAt: {}, lifeapps: [], lastRoute: null }),

    isFavorite: (pageId) => !!get().workspace?.favorites.includes(pageId),

    setDailyTemplate: (id) => patch({ dailyTemplateId: id }, { dailyTemplateId: id ?? undefined }),

    async toggleFavorite(pageId) {
      const ws = get().workspace;
      if (!ws) return;
      const favorites = livePages(ws.id, ws.favorites.includes(pageId) ? ws.favorites.filter((f) => f !== pageId) : [...ws.favorites, pageId]);
      await patch({ favorites }, { favorites });
    },

    async reorderFavorites(ids) {
      const ws = get().workspace;
      if (!ws) return;
      const favorites = livePages(ws.id, ids);
      await patch({ favorites }, { favorites });
    },

    touchRecent(pageId) {
      set((s) => {
        const storedRecents = [pageId, ...s.storedRecents.filter((r) => r !== pageId)].slice(0, RECENTS_MAX);
        const recentAt: Record<Id, Ts> = { [pageId]: Date.now() };
        for (const id of storedRecents) if (id !== pageId && s.recentAt[id] !== undefined) recentAt[id] = s.recentAt[id];
        const wsId = s.workspace?.id;
        const recents = sameOr(s.recents, wsId ? livePages(wsId, storedRecents) : storedRecents);
        return { recents, storedRecents, recentAt };
      });
      // Stored so Recent is the same after a restart (sheets and databases included). Best effort: a locked or
      // closing workspace simply doesn't record it.
      api.workspace.touchRecent({ pageId }).catch(() => undefined);
    },

    async rename(name) {
      await patch({ name }, { name });
    },

    async setDefaults(defaults) {
      const ws = get().workspace;
      if (!ws) return;
      const next = { ...ws.defaults, ...defaults };
      await patch({ defaults: next }, { defaults: next });
    },

    async refreshLifeapps() {
      const ws = get().workspace;
      if (!ws) return;
      try {
        const lifeapps = await api.lifeapp.instances({ workspaceId: ws.id });
        set({ lifeapps });
      } catch {
        /* life apps not available */
      }
    },
  };
});

export const selectFavorites = (s: WorkspaceState) => s.workspace?.favorites ?? [];
export const selectWorkspaceId = (s: WorkspaceState) => s.workspace?.id ?? null;

/**
 * Favourites follow the page tree (this store is the authority): a page seen leaving the tree (moved to Trash, deleted)
 * leaves the in-memory favourites too. Rust already keeps only live pages in the stored list; without this the store
 * would keep the stale id until the next write. Only pages seen leaving count, so a tree that is (re)loading never
 * empties the list. One that comes back (Undo, ⌘Z, Restore from Trash) is a favourite again, in its old place; Rust
 * dropped it from the stored list with the delete, so that list is written again.
 */
const leftFavorites = new Map<Id, { workspaceId: Id; at: number }>();
useTree.subscribe((next, prev) => {
  if (next.byId === prev.byId || next.workspaceId !== prev.workspaceId) return;
  const ws = useWorkspace.getState().workspace;
  if (!ws || ws.id !== next.workspaceId) return;
  const favorites = ws.favorites.filter((id, at) => {
    if (!prev.byId.has(id) || next.byId.has(id)) return true;
    leftFavorites.set(id, { workspaceId: ws.id, at });
    return false;
  });
  if (favorites.length !== ws.favorites.length) useWorkspace.setState({ workspace: { ...ws, favorites } });
  if (!leftFavorites.size) return;
  const back = [...leftFavorites].filter(([id, was]) => was.workspaceId === ws.id && next.byId.has(id)).sort((a, b) => a[1].at - b[1].at);
  if (!back.length) return;
  for (const [id, was] of back) {
    leftFavorites.delete(id);
    if (!favorites.includes(id)) favorites.splice(Math.min(was.at, favorites.length), 0, id);
  }
  void useWorkspace.getState().reorderFavorites(favorites);
});

/**
 * Recents follow the page tree too (review fix1-shell r4 #1): a page moved to Trash leaves `recents` and a restored one
 * is back in its old place, from `storedRecents`. Lists that take the first few recents (the `@` menu takes six) then
 * never spend a slot on a page in Trash, in this session or after a relaunch (`workspace_open` returns pages in Trash
 * in the stored recents so that Restore can put them back).
 */
useTree.subscribe((next, prev) => {
  if (next.byId === prev.byId) return;
  const s = useWorkspace.getState();
  const ws = s.workspace;
  if (!ws || ws.id !== next.workspaceId) return;
  const recents = sameOr(s.recents, livePages(ws.id, s.storedRecents));
  if (recents !== s.recents) useWorkspace.setState({ recents });
});
