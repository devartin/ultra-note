/**
 * The order of the sidebar's sections: most recently used first, unless the person has ordered the pages (dragged one,
 * or chose "My order" in the section's menu). See sectionView.ts for what each section then lists.
 *
 * "Most recently used" is read once when a workspace opens, and again when you come back after a long break, never
 * while you work: a row does not jump to the top because you just clicked it.
 */
import { useSyncExternalStore } from "react";
import type { Id } from "@/backend/types";
import { useTree, type SidebarSection, type TreeRow } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { setSidebarPref, useSidebarPref } from "./prefs";
import { inCreationOrder, lastUsedByRoot, type SectionOrder } from "./sectionView";

/** Away at least this long: the order is read again on return. */
const BREAK_MS = 30 * 60_000;

let read: { workspaceId: Id; usedAt: Map<Id, number> } | null = null;
let hiddenAt = 0;
const listeners = new Set<() => void>();
const EMPTY: ReadonlyMap<Id, number> = new Map();

function onVisibility() {
  if (document.visibilityState !== "visible") {
    hiddenAt = Date.now();
    return;
  }
  if (!hiddenAt || Date.now() - hiddenAt < BREAK_MS) return;
  hiddenAt = 0;
  read = null;
  for (const f of listeners) f();
}

const subscribe = (f: () => void) => {
  if (!listeners.size) document.addEventListener("visibilitychange", onVisibility);
  listeners.add(f);
  return () => {
    listeners.delete(f);
    if (!listeners.size) document.removeEventListener("visibilitychange", onVisibility);
  };
};

function usedAt(): ReadonlyMap<Id, number> {
  const ws = useWorkspace.getState();
  const tree = useTree.getState();
  const id = ws.workspace?.id;
  if (!id || tree.workspaceId !== id) return EMPTY;
  if (read?.workspaceId !== id) read = { workspaceId: id, usedAt: lastUsedByRoot(tree.byId, ws.recentAt) };
  return read.usedAt;
}

/** When each top-level page was last used, as read when this workspace opened. */
export function useUsedAt(): ReadonlyMap<Id, number> {
  return useSyncExternalStore(subscribe, usedAt);
}

const orderKey = (workspaceId: Id | undefined, section: SidebarSection) => `emp.sb.order.${workspaceId ?? ""}.${section}`;

export function setSectionOrder(section: SidebarSection, order: SectionOrder): void {
  setSidebarPref(orderKey(useWorkspace.getState().workspace?.id, section), order);
}

/** The section's order: the person's choice, else their own order if they have made one, else most recent first. */
export function useSectionOrder(section: SidebarSection, rows: readonly TreeRow[]): SectionOrder {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const stored = useSidebarPref(orderKey(workspaceId, section));
  if (stored === "own" || stored === "recent") return stored;
  return inCreationOrder(rows.filter((r) => r.depth === 0).map((r) => r.meta)) ? "recent" : "own";
}
