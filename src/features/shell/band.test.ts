import { describe, expect, test } from "vitest";
import { bandFolds, tabsOnTheLine } from "./PageBand";

describe("the app header on one line", () => {
  const money = { title: 60, tabs: 385, actions: 230 };
  test("title, tabs and actions share the line while they fit, gaps included", () => {
    expect(bandFolds({ ...money, room: 60 + 385 + 230 + 40 })).toBe(false);
    expect(bandFolds({ ...money, room: 60 + 385 + 230 + 39 })).toBe(true);
  });
  test("without actions there is one gap less, and without tabs nothing folds", () => {
    expect(bandFolds({ title: 60, tabs: 385, actions: 0, room: 465 })).toBe(false);
    expect(bandFolds({ title: 600, tabs: 0, actions: 300, room: 500 })).toBe(false);
  });
  test("stays put once folded: the narrower tabs of the second line do not ask for the first one back", () => {
    // Money at 800 wide with a count on its tab: 399 wide on the line, 379 under it, in 736.
    const wide = { title: 61, actions: 248, room: 736 };
    expect(bandFolds({ ...wide, tabs: tabsOnTheLine(399, 5, false) })).toBe(true);
    expect(bandFolds({ ...wide, tabs: tabsOnTheLine(379, 5, true) })).toBe(true);
  });
});
