/** What a typed search shows at once (ALMANAC §0): the best few of each kind, then one line for the rest. */
import { describe, expect, test } from "vitest";
import type { PageMeta, SearchHit } from "@/backend/types";
import { capResults, FIRST_ASK, hideAmounts, lastPages, narrowFilters, showAllLabel, sortHits } from "./results";

const group = (name: string, n: number, score: number) => ({ score, items: Array.from({ length: n }, (_, i) => `${name}${i + 1}`) });

describe("capResults", () => {
  test("the best group first and longest, a few of each other", () => {
    const r = capResults([group("cmd", 5, 0.5), group("page", 7, 1), group("row", 4, 0.8)], false);
    expect(r.items).toEqual(["page1", "page2", "page3", "page4", "page5", "row1", "row2", "row3", "cmd1", "cmd2", "cmd3"]);
    expect(r).toMatchObject({ total: 16, hidden: 5 });
  });

  test("twelve rows at most", () => {
    const r = capResults(["a", "b", "c", "d", "e", "f"].map((n, i) => group(n, 5, 1 - i / 10)), false);
    expect(r.items).toHaveLength(12);
    expect(r).toMatchObject({ total: 30, hidden: 18 });
  });

  test("never a line that hides a single result", () => {
    expect(capResults([group("page", 6, 1)], false)).toMatchObject({ hidden: 0, total: 6 });
    expect(capResults([group("page", 6, 1)], false).items).toHaveLength(6);
  });

  test("everything once asked for, in the same order", () => {
    const r = capResults([group("cmd", 5, 0.5), group("page", 7, 1)], true);
    expect(r.items.slice(0, 8)).toEqual(["page1", "page2", "page3", "page4", "page5", "page6", "page7", "cmd1"]);
    expect(r.hidden).toBe(0);
  });

  test("nothing at all", () => {
    expect(capResults([group("page", 0, 0), group("cmd", 0, 0)], false)).toEqual({ items: [], total: 0, hidden: 0 });
  });
});

const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit => ({ id, kind: "page", title: id, path: [], score: 1, updatedAt: 0, snippet: { text: "acme rollout", ranges: [] }, ...over });

describe("nothing is left out in silence (power-docs-data#3)", () => {
  test("thirty notes hold the words: a few are listed, the line says thirty, then all thirty are there", () => {
    const hits = Array.from({ length: 30 }, (_, i) => hit(`Note ${i + 1}`));
    const groups = [{ score: 1, items: sortHits("acme rollout", hits, new Set()).text }];
    const first = capResults(groups, false);
    expect(first.items).toHaveLength(5);
    expect(showAllLabel(first.total, hits.length >= FIRST_ASK)).toBe("Show all 30 results");
    expect(capResults(groups, true).items).toHaveLength(30);
  });
  test("thirteen rows of a list likewise, two of them by a near word", () => {
    const rows = Array.from({ length: 13 }, (_, i) => hit(`Client ${i}`, { kind: "row", snippet: i < 11 ? { text: "Maya Chen", ranges: [] } : undefined, missing: i < 11 ? undefined : ["chen"] }));
    const r = sortHits("maya chen", rows, new Set());
    expect(r.items).toHaveLength(13);
    expect(capResults([{ score: 1, items: r.items }], false)).toMatchObject({ total: 13, hidden: 8 });
  });
  test("when the index had more than was asked for, the line does not pretend to know how many", () => {
    expect(showAllLabel(64, true)).toBe("Show all, 64 or more");
  });
  test("each hit is in one place: a page listed by its title is not listed again by its text", () => {
    const r = sortHits("hotels", [hit("a"), hit("b", { snippet: undefined, title: "Hotel list" }), hit("c", { kind: "event" }), hit("d", { kind: "row" })], new Set(["a"]));
    expect([r.text, r.titles, r.events, r.items].map((l) => l.map((h) => h.id))).toEqual([[], ["b"], ["c"], ["d"]]);
  });
  test("narrowed to one kind or to the open page, the index is asked for just that", () => {
    expect(narrowFilters("items", "p")).toEqual({ type: ["row"] });
    expect(narrowFilters("here", "p")).toEqual({ in: "p" });
    expect(narrowFilters("all", "p")).toBeUndefined();
  });
});

test("\u2318P at rest starts with the page before this one, never with the open one", () => {
  const page = (id: string, updatedAt: number) => ({ id, title: id, updatedAt, flags: {} }) as unknown as PageMeta;
  const live = [page("n6", 6), page("n7", 7), page("n8", 8)];
  expect(lastPages(["n8", "n7"], live, "n8").map((p) => p.id)).toEqual(["n7", "n6"]);
  expect(lastPages(["n8", "n7"], live, undefined).map((p) => p.id)).toEqual(["n8", "n7", "n6"]);
});

test("Hide numbers: a row found by its amount does not give it away", () => {
  const text = "2 November 2026 · -4.5 · Checking · 1,204.50";
  const r = hideAmounts({ text, ranges: [[2, 10], [18, 22], [25, 33]] });
  expect(r.text).toBe("2 November 2026 · ••••• · Checking · •••••");
  expect(r.ranges.map(([a, b]) => r.text.slice(a, b))).toEqual(["November", "Checking"]);
  for (const amount of ["−$188.37", "$3,084.20", "12,50 €", "CA$14", "482.15 EUR", "1 204,50"]) expect(hideAmounts({ text: `Rent · ${amount}`, ranges: [] }).text, amount).toBe("Rent · •••••");
  expect(hideAmounts({ text: "Tram 28 tickets", ranges: [[5, 7]] })).toEqual({ text: "Tram 28 tickets", ranges: [[5, 7]] });
});
