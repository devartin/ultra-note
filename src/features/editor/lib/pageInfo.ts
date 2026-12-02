/** Page titles/icons for mentions, sub-page and link blocks: tree store first, then a cached `page_get_meta`. */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { api, listen } from '@/backend';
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

// Pages leaving the tree (`tree:changed` `removed`: moved to Trash, or deleted for good from Trash). A page in Trash is
// already out of the tree, so deleting it for good changes nothing there: a block showing it counts these instead
// (r4#3). One listener serves every block, and only pages a block shows are counted.
const removals = new Map<Id, { n: number; subs: Set<() => void> }>();
let removalsOff: (() => void) | null = null;

function watchRemovals(id: Id, fn: () => void): () => void {
  let w = removals.get(id);
  if (!w) removals.set(id, (w = { n: 0, subs: new Set() }));
  w.subs.add(fn);
  removalsOff ??= listen('tree:changed', (e) => {
    for (const r of e.removed) {
      const hit = removals.get(r);
      if (!hit) continue;
      hit.n += 1;
      hit.subs.forEach((f) => f());
    }
  });
  const watched = w;
  return () => {
    watched.subs.delete(fn);
    if (!watched.subs.size && removals.get(id) === watched) removals.delete(id);
    if (!removals.size && removalsOff) {
      removalsOff();
      removalsOff = null;
    }
  };
}

/** How many times the page left the tree while shown (moved to Trash, deleted for good): a key to read it again. */
export function usePageRemovals(id: Id | null | undefined): number {
  const subscribe = useCallback((fn: () => void) => (id ? watchRemovals(id, fn) : () => undefined), [id]);
  return useSyncExternalStore(subscribe, () => (id ? (removals.get(id)?.n ?? 0) : 0));
}

/**
 * A page's details for a link to it, also when the page is in Trash (the sidebar tree leaves those out): the tree's
 * entry, else a fresh `page_get_meta`, read again when the page leaves the tree (so a page deleted for good from Trash
 * while shown reads as gone). Undefined while it is read, null when there is no such page.
 */
export function usePageMeta(id: Id | null | undefined): PageMeta | null | undefined {
  const fromTree = useTree((s) => (id ? s.byId.get(id) : undefined));
  const removed = usePageRemovals(id);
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
  }, [id, fromTree, removed]);
  if (!id) return null;
  if (fromTree) return fromTree;
  return read?.id === id ? read.meta : undefined;
}
