import { describe, expect, test } from "vitest";
import type { PageMeta } from "@/backend/types";
import type { TreeRow } from "@/stores/tree";
import { REST_ROWS, inCreationOrder, lastUsedByRoot, listedTwice, sectionView, type SectionViewOptions } from "./sectionView";

const meta = (id: string, createdAt = 0, parentId: string | null = null, updatedAt = createdAt): PageMeta => ({ id, createdAt, updatedAt, parentId, kind: "doc", title: id, flags: {} }) as unknown as PageMeta;
const row = (id: string, depth = 0, createdAt = 0): TreeRow => ({ id, depth, hasChildren: false, expanded: false, meta: meta(id, createdAt) });
const ids = (rows: readonly TreeRow[]) => rows.map((r) => r.id).join(" ");
const base: SectionViewOptions = { order: "own", usedAt: new Map(), favorites: null, all: false, keep: null };
const eight = ["a", "b", "c", "d", "e", "f", "g", "h"].map((x) => row(x));

describe("a sidebar section at rest", () => {
  test("five rows, then how many more", () => {
    const v = sectionView(eight, base);
    expect(v.rows).toHaveLength(REST_ROWS);
    expect(v.more).toBe(3);
    expect(sectionView(eight.slice(0, 5), base)).toMatchObject({ more: 0, foldable: false });
  });

  test("never more than five rows, and never “1 more”: that line is as tall as the row it hides", () => {
    expect(sectionView(eight.slice(0, 6), base)).toMatchObject({ more: 2, foldable: true });
    expect(sectionView(eight.slice(0, 6), base).rows).toHaveLength(4);
    expect(sectionView(eight.slice(0, 7), base)).toMatchObject({ more: 2, foldable: true });
    expect(ids(sectionView(eight.slice(0, 6), { ...base, keep: "f" }).rows)).toBe("a b c f");
  });

  test("a section whose pages are all favourites lists them, rather than only pointing at Favorites", () => {
    const rows = [row("a"), row("a1", 1), row("b")];
    expect(ids(sectionView(rows, { ...base, favorites: new Set(["a", "b"]) }).rows)).toBe("a a1 b");
  });

  test("opened, everything is listed and it can be folded again", () => {
    expect(sectionView(eight, { ...base, all: true })).toMatchObject({ more: 0, foldable: true });
    expect(sectionView(eight, { ...base, all: true }).rows).toHaveLength(8);
  });

  test("the open page is always listed, in the last place, without a sixth row", () => {
    const v = sectionView(eight, { ...base, keep: "g" });
    expect(ids(v.rows)).toBe("a b c d g");
    expect(v.more).toBe(3);
    expect(ids(sectionView(eight, { ...base, keep: "b" }).rows)).toBe("a b c d e");
  });

  test("open children stay with their page and do not count", () => {
    const rows = [row("a"), row("a1", 1), row("a2", 1), row("b"), row("c"), row("d"), row("e"), row("f"), row("f1", 1), row("g")];
    const v = sectionView(rows, { ...base, keep: "f1" });
    expect(ids(v.rows)).toBe("a a1 a2 b c d f f1");
    expect(v.more).toBe(2);
  });

  test("most recently used first; a page made since then is first of all", () => {
    const rows = [row("old", 0, 10), row("mid", 0, 20), row("new", 0, 900)];
    const usedAt = new Map([["old", 500], ["mid", 100]]);
    expect(ids(sectionView(rows, { ...base, order: "recent", usedAt }).rows)).toBe("new old mid");
    expect(ids(sectionView(rows, { ...base, usedAt }).rows)).toBe("old mid new");
  });

  test("favourites leave the top level with their children, and only while Favorites lists them", () => {
    const rows = [row("a"), row("a1", 1), row("b"), row("b1", 1)];
    const v = sectionView(rows, { ...base, favorites: new Set(["a", "b1"]) });
    expect(ids(v.rows)).toBe("b b1");
    expect(ids(sectionView(rows, base).rows)).toBe("a a1 b b1");
  });
});

describe("a favourite and its own section", () => {
  const favs = new Set(["a", "b", "a1"]);
  test("a favourite its section does not list opens and lights its pages itself", () => {
    expect(listedTwice({ id: "a", parentId: null }, ["a", "b", "c"], favs)).toBe(false);
  });
  test("one its section lists too leaves that to the section, so one page is never lit twice", () => {
    // every project is a favourite: the section lists them all the same (sectionView)
    expect(listedTwice({ id: "a", parentId: null }, ["a", "b"], favs)).toBe(true);
    // a page inside another one always stands under it as well
    expect(listedTwice({ id: "a1", parentId: "a" }, ["a", "b", "c"], favs)).toBe(true);
  });
});

describe("what counts as last used", () => {
  test("a page inside counts for the page at the top", () => {
    const byId = new Map([meta("a", 1), meta("a1", 1, "a"), meta("b", 5)].map((m) => [m.id, m]));
    expect([...lastUsedByRoot(byId, { a1: 90, gone: 100 })]).toEqual([["a", 90], ["b", 5]]);
  });

  test("the order pages were made in is nobody's own order", () => {
    expect(inCreationOrder([{ createdAt: 1 }, { createdAt: 2 }, { createdAt: 2 }])).toBe(true);
    expect(inCreationOrder([{ createdAt: 100_000 }, { createdAt: 2 }])).toBe(false);
  });
});
