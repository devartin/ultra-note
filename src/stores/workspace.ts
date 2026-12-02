/** Workspace (§11.3 Workspaces): the open workspace, favourites, recents and installed life apps. */
import { create } from 'zustand';
import { api } from '@/backend';
import type { Id, LifeAppInstance, Route, Ts, Workspace, WorkspaceDefaults } from '@/backend/types';
import { notify } from './toasts';
import { useTree } from './tree';

interface WorkspaceState {
  workspace: Workspace | null;
  workspaces: Workspace[];
  recents: Id[];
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
  reorderFavorites(ids: Id[]): Promise<void>;
  /** The person opened this page, spreadsheet or database: first in recents, here and in the backend. */
  touchRecent(pageId: Id): void;
  rename(name: string): Promise<void>;
  setDefaults(defaults: Partial<WorkspaceDefaults>): Promise<void>;
  refreshLifeapps(): Promise<void>;
}

const RECENTS_MAX = 50;

/** `ids` without pages the loaded tree of `workspaceId` doesn't have (left for Trash), each once. */
function livePages(workspaceId: Id, ids: Id[]): Id[] {
  const tree = useTree.getState();
  const loaded = tree.workspaceId === workspaceId && tree.byId.size > 0;
  return Array.from(new Set(ids)).filter((id) => !loaded || tree.byId.has(id));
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
      notify.fromError(e, "Couldn't update the workspace");
    }
  };

  return {
    workspace: null,
    workspaces: [],
    recents: [],
    recentAt: {},
    lifeapps: [],
    lastRoute: null,
    loading: false,

    async openDefault() {
      const list = await api.workspace.list();
      set({ workspaces: list });
      const first = list[0];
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
          recents: res.recents,
          recentAt: res.recentAt ?? {},
          lifeapps: res.lifeapps,
          lastRoute: res.lastRoute ?? null,
        });
        void useTree.getState().loadExpanded();
      } finally {
        set({ loading: false });
      }
    },

    reset: () => set({ workspace: null, workspaces: [], recents: [], recentAt: {}, lifeapps: [], lastRoute: null }),

    isFavorite: (pageId) => !!get().workspace?.favorites.includes(pageId),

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
        const recents = [pageId, ...s.recents.filter((r) => r !== pageId)].slice(0, RECENTS_MAX);
        const recentAt: Record<Id, Ts> = { [pageId]: Date.now() };
        for (const id of recents) if (id !== pageId && s.recentAt[id] !== undefined) recentAt[id] = s.recentAt[id];
        return { recents, recentAt };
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
 * empties the list.
 */
useTree.subscribe((next, prev) => {
  if (next.byId === prev.byId || next.workspaceId !== prev.workspaceId) return;
  const ws = useWorkspace.getState().workspace;
  if (!ws || ws.id !== next.workspaceId || !ws.favorites.length) return;
  const favorites = ws.favorites.filter((id) => !(prev.byId.has(id) && !next.byId.has(id)));
  if (favorites.length !== ws.favorites.length) useWorkspace.setState({ workspace: { ...ws, favorites } });
});
