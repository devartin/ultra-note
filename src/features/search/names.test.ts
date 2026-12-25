/** Finding commands, places and settings by the words people type (names.ts). */
import { describe, expect, test } from "vitest";
import { asksToDelete, searchNames, type Named } from "./names";

type N = Named & { id: string };
const all: N[] = [
  { id: "bold", title: "Bold", keywords: ["strong", "thick text"] },
  { id: "merge", title: "Merge or unmerge cells", keywords: ["join cells", "combine"] },
  { id: "networth", title: "Net worth history", keywords: ["what I own and owe", "wealth"] },
  { id: "trash", title: "Move page to Trash", keywords: ["delete page", "remove page"], danger: true },
  { id: "move", title: "Move this page to…", keywords: ["move to project"] },
  { id: "theme", title: "Switch between light and dark", keywords: ["dark mode", "night mode"] },
  { id: "rowAbove", title: "Insert row above", keywords: ["add a row", "new line"] },
  { id: "rowBelow", title: "Insert row below", keywords: ["add a row", "new line"] },
  { id: "cal", title: "Calendar", keywords: ["events"] },
  { id: "account", title: "Add account", keywords: ["bank", "credit card"] },
  { id: "csv", title: "Export all rows as CSV…", keywords: ["export", "download", "spreadsheet"] },
];
const find = (q: string, items: N[] = all) => searchNames(q, items).map((h) => h.item.id);

describe("by the words people use", () => {
  test.each([
    ["bold", "bold"],
    ["merge cells", "merge"],
    ["unmerge", "merge"],
    ["net worth history", "networth"],
    ["wealth", "networth"],
    ["delete page", "trash"],
    ["dark mode", "theme"],
    ["dark", "theme"],
    ["how do I add an account", "account"],
    ["export spreadsheet", "csv"],
    ["row above", "rowAbove"],
    ["above row", "rowAbove"],
    ["credit", "account"],
  ])("%s", (typed, id) => expect(find(typed)[0]).toBe(id));

  test("a slip of the keys is forgiven, only when nothing fits", () => {
    expect(find("calender")[0]).toBe("cal");
    expect(find("mereg cells")[0]).toBe("merge");
    expect(find("delte page")[0]).toBe("trash");
    expect(find("zqxvplim")).toEqual([]);
  });

  test("one or two letters go by the title, not by words nobody sees", () => {
    expect(find("bo")).toEqual(["bold"]);
    expect(find("ba")).toEqual([]);
    expect(find("ro")).toEqual(["rowAbove", "rowBelow", "csv"]);
  });
});

describe("order", () => {
  test("a word in the name you see goes before a keyword nobody sees", () => {
    const items: N[] = [
      { id: "import", title: "Import trades", keywords: ["broker file", "csv"] },
      { id: "export", title: "Export as CSV…", keywords: ["download"] },
    ];
    expect(find("csv", items)).toEqual(["export", "import"]);
  });

  test("an exact title, then a title that starts so, then a word in it", () => {
    const items: N[] = [
      { id: "c", title: "Paste values only", keywords: [] },
      { id: "b", title: "Values and more" },
      { id: "a", title: "Values" },
    ];
    expect(find("values", items)).toEqual(["a", "b", "c"]);
  });

  test("the open screen's command before another that fits alike, but not before a much better one", () => {
    const items: N[] = [
      { id: "general", title: "Export the workspace" },
      { id: "here", title: "Export this view as CSV", here: true },
      { id: "weak", title: "Something else", keywords: ["settings for export"], here: true },
      { id: "exact", title: "Settings" },
    ];
    expect(find("export", items).slice(0, 2)).toEqual(["here", "general"]);
    expect(find("settings", items)[0]).toBe("exact");
  });

  test("what deletes goes last unless it was asked for", () => {
    expect(find("move")).toEqual(["move", "trash"]);
    expect(find("move page to trash")[0]).toBe("trash");
    expect(asksToDelete("move")).toBe(false);
    expect(asksToDelete("del")).toBe(true);
    expect(asksToDelete("empty tr")).toBe(true);
    expect(asksToDelete("template")).toBe(false);
  });
});

test("400 commands with 8 words each stay far under a keystroke", () => {
  const words = "sheet row column cell chart budget account list habit task page view export import filter sort group color format date".split(" ");
  const many: N[] = Array.from({ length: 400 }, (_, i) => ({
    id: String(i),
    title: `${words[i % 20]} ${words[(i * 7) % 20]} ${i}`,
    keywords: Array.from({ length: 8 }, (_k, k) => `${words[(i + k) % 20]} ${words[(i * 3 + k) % 20]}`),
  }));
  searchNames("warm", many);
  const queries = ["b", "bu", "bud", "budg", "budge", "budget", "budget a", "budget ac", "zqxv", "exprot"];
  // The best of a few runs each: on a busy machine a run also counts the time it spent waiting. The budget for all that a
  // keystroke does is 8 ms; this part measured 0.1 to 1.1 ms.
  const best = queries.map((q) => {
    let ms = Infinity;
    for (let i = 0; i < 12; i++) {
      const t0 = performance.now();
      searchNames(q, many);
      ms = Math.min(ms, performance.now() - t0);
    }
    return ms;
  });
  expect(Math.max(...best)).toBeLessThan(4);
});
