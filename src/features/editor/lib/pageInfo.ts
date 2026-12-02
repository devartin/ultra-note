/** Page titles/icons for mentions, sub-page and link blocks: tree store first, then a cached `page_get_meta`. */
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import type { Id, PageMeta } from '@/backend/types';
import { useTree } from '@/stores/tree';

const fetched = new Map<Id, PageMeta | null>();
const inflight = new Map<Id, Promise<PageMeta | null>>();
const listeners = new Set<() => void>();

export function pageInfo(id: Id | null | undefined): PageMeta | null | undefined {
  if (!id) return null;
  const fromTree = useTree.getState().byId.get(id);
  if (fromTree) return fromTree;
  if (fetched.has(id)) return fetched.get(id) ?? null;
  if (!inflight.has(id)) {
    const p = api.page
      .getMeta({ ids: [id] })
      .then((list) => {
        const m = list[0] && !list[0].deletedAt ? list[0] : null;
        fetched.set(id, m);
        return m;
      })
      .catch(() => {
        fetched.set(id, null);
        return null;
      })
      .finally(() => {
        inflight.delete(id);
        listeners.forEach((l) => l());
      });
    inflight.set(id, p);
  }
  return undefined;
}

/** Subscribe to title/icon changes (tree updates and late fetches). */
export function subscribePageInfo(fn: () => void): () => void {
  listeners.add(fn);
  const unsub = useTree.subscribe((s, prev) => {
    if (s.byId !== prev.byId) fn();
  });
  return () => {
    listeners.delete(fn);
    unsub();
  };
}

export function rememberPage(meta: PageMeta): void {
  fetched.set(meta.id, meta);
}

/**
 * A page's details for a link to it, also when the page is in Trash (the sidebar tree leaves those out): the tree's
 * entry, else a fresh `page_get_meta`. Undefined while it is read, null when there is no such page.
 */
export function usePageMeta(id: Id | null | undefined): PageMeta | null | undefined {
  const fromTree = useTree((s) => (id ? s.byId.get(id) : undefined));
  const [read, setRead] = useState<{ id: Id; meta: PageMeta | null } | null>(null);
  useEffect(() => {
    if (!id || fromTree) return;
    let live = true;
    void api.page
      .getMeta({ ids: [id] })
      .then((list) => list.find((m) => m.id === id) ?? null)
      .catch(() => null)
      .then((meta) => {
        if (live) setRead({ id, meta });
      });
    return () => {
      live = false;
    };
  }, [id, fromTree]);
  if (!id) return null;
  if (fromTree) return fromTree;
  return read?.id === id ? read.meta : undefined;
}
