/** Where a page can be moved to from its menu ("Move to…"): the top level, a project, or inside a document. Pure. */
import type { Id, PageMeta } from "@/backend/types";
import { isAppOwned, isProject, isTreeVisible, type AppIndex } from "@/stores/tree";

export interface MoveTargets {
  /** It is inside something, so it can come out. */
  top: boolean;
  projects: PageMeta[];
  documents: PageMeta[];
}

/** Top-level pages first, then nested ones, each in tree order. The page itself and everything inside it is left out. */
export function moveTargets(s: { byId: ReadonlyMap<Id, PageMeta>; children: ReadonlyMap<Id | null, readonly Id[]> }, pageId: Id, apps: AppIndex): MoveTargets {
  const page = s.byId.get(pageId);
  const levels: PageMeta[][] = [[], []];
  const seen = new Set<Id>([pageId]);
  const walk = (parent: Id | null, depth: number) => {
    for (const id of s.children.get(parent) ?? []) {
      const m = s.byId.get(id);
      if (!m || seen.has(id) || !isTreeVisible(m) || isAppOwned(m, apps) || apps.hubs.has(id)) continue;
      seen.add(id);
      if (m.kind === "doc") levels[Math.min(depth, 1)].push(m);
      walk(id, depth + 1);
    }
  };
  walk(null, 0);
  const all = levels.flat();
  return {
    top: !!page?.parentId,
    projects: all.filter(isProject),
    // An app is one row of its own: it lives at the top level or in a project.
    documents: apps.hubs.has(pageId) ? [] : all.filter((m) => !isProject(m)),
  };
}
