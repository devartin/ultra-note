/** What an app made, sorted for its More menu (MadeMenu.tsx). Pure. */
import type { Id, PageMeta } from "@/backend/types";

export interface Made {
  /** Pages to read and fill in: how it works, reviews, checklists. */
  guides: PageMeta[];
  databases: PageMeta[];
  sheets: PageMeta[];
}

export function madeBy(root: Id | null | undefined, tree: { byId: ReadonlyMap<Id, PageMeta>; children: ReadonlyMap<Id | null, readonly Id[]> }, first?: Id | null): Made {
  const out: Made = { guides: [], databases: [], sheets: [] };
  if (!root) return out;
  for (const id of tree.children.get(root) ?? []) {
    const m = tree.byId.get(id);
    if (!m || m.deletedAt || m.flags.template || m.flags.inline) continue;
    (m.kind === "database" ? out.databases : m.kind === "sheet" ? out.sheets : out.guides).push(m);
  }
  if (first) out.databases.sort((a, b) => Number(b.id === first) - Number(a.id === first));
  return out;
}
