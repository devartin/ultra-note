/**
 * What one sidebar section shows. At rest: at most five of its own pages, the ones you used last first, then "8 more",
 * which opens in place and stays open (never "1 more": six pages show four and "2 more"). A section the
 * person has put in order keeps that order. A page in Favorites is not listed again at the top level of its own section
 * while Favorites is open, unless that would leave the section with nothing but a pointer to Favorites.
 *
 * Pure: the rows come from the page tree (`selectSectionRows`) with their open children, and a child always travels
 * with the page above it.
 */
import type { Id, PageMeta } from "@/backend/types";
import type { TreeRow } from "@/stores/tree";

/** Top-level pages a section lists before "n more". */
export const REST_ROWS = 5;

export type SectionOrder = "recent" | "own";

export interface SectionViewOptions {
  order: SectionOrder;
  /** When each top-level page (or a page inside it) was last used (ms); pages it does not know count as new. */
  usedAt: ReadonlyMap<Id, number>;
  /** The favourites, while the Favorites section is open and lists them. */
  favorites: ReadonlySet<Id> | null;
  /** "n more" was opened. */
  all: boolean;
  /** The open page: the row that holds it is always listed. */
  keep: Id | null;
}

export interface SectionView {
  rows: TreeRow[];
  /** Top-level pages behind "n more" (0 when everything is listed). */
  more: number;
  /** Whether "n more" / "Show fewer" has anything to do here. */
  foldable: boolean;
}

export function sectionView(rows: readonly TreeRow[], o: SectionViewOptions): SectionView {
  const all: TreeRow[][] = [];
  for (const r of rows) {
    if (r.depth === 0) all.push([r]);
    else all[all.length - 1]?.push(r);
  }
  const own = o.favorites ? all.filter((g) => !o.favorites?.has(g[0].id)) : all;
  let groups = own.length ? own : all;
  if (o.order === "recent") {
    const at = (g: TreeRow[]) => o.usedAt.get(g[0].id) ?? g[0].meta.createdAt;
    groups = groups
      .map((g, i) => ({ g, i, at: at(g) }))
      .sort((a, b) => b.at - a.at || a.i - b.i)
      .map((x) => x.g);
  }
  const foldable = groups.length > REST_ROWS;
  const rest = Math.min(REST_ROWS, groups.length - 2);
  const more = foldable && !o.all ? groups.length - rest : 0;
  if (more) {
    const kept = groups.findIndex((g) => g.some((r) => r.id === o.keep));
    const shown = groups.slice(0, rest);
    // The page you are on is never the one left out: it takes the last place.
    if (kept >= rest) shown[rest - 1] = groups[kept];
    groups = shown;
  }
  return { rows: groups.flat(), more, foldable };
}

/**
 * Whether a favourite is on screen in its own section as well: a page inside another one, or a top-level page of a section
 * whose pages are all favourites (`sectionView` lists them all the same). Its section then opens the pages inside it and
 * lights the open one; the row in Favorites stays folded until its own arrow is pressed, and lights nothing under it.
 */
export function listedTwice(page: Pick<PageMeta, "id" | "parentId">, sectionRoots: readonly Id[], favorites: ReadonlySet<Id>): boolean {
  return page.parentId !== null || (sectionRoots.includes(page.id) && sectionRoots.every((id) => favorites.has(id)));
}

/**
 * When each top-level page was last used: its own time or that of the latest page inside it (opened, else edited).
 * Read once per workspace and kept (recentOrder.ts), so rows never trade places under the pointer while you work.
 */
export function lastUsedByRoot(byId: ReadonlyMap<Id, PageMeta>, recentAt: Readonly<Record<Id, number>>): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const m of byId.values()) {
    if (m.parentId === null) out.set(m.id, Math.max(out.get(m.id) ?? 0, m.updatedAt));
  }
  for (const [id, at] of Object.entries(recentAt)) {
    let cur = byId.get(id);
    const seen = new Set<Id>();
    while (cur?.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
    }
    if (cur && cur.parentId === null) out.set(cur.id, Math.max(out.get(cur.id) ?? 0, at));
  }
  return out;
}

/**
 * Whether the top-level pages still sit in the order they were made in (new pages are added at the end), so nobody has
 * put them in an order of their own. A little slack: pages made together can carry times a moment apart.
 */
export function inCreationOrder(roots: readonly Pick<PageMeta, "createdAt">[]): boolean {
  for (let i = 1; i < roots.length; i++) if (roots[i].createdAt + 5_000 < roots[i - 1].createdAt) return false;
  return true;
}
