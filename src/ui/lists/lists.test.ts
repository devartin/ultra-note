/** The pure parts of keyboard lists: where the cursor goes, which key was pressed, what an app made. */
import { describe, expect, test } from "vitest";
import type { PageMeta } from "@/backend/types";
import { pressed, pressedIn } from "./keys";
import { madeBy } from "./made";
import { moveBy, placeOf, rangeOf } from "./rowMoves";

const ids = ["a", "b", "c", "d"];

describe("moving", () => {
  test("stays inside the list, starts at an end", () => {
    expect(moveBy(ids, "a", 1)).toBe("b");
    expect(moveBy(ids, "a", -1)).toBe("a");
    expect(moveBy(ids, "c", 10)).toBe("d");
    expect(moveBy(ids, null, 1)).toBe("a");
    expect(moveBy(ids, "gone", -1)).toBe("d");
    expect(moveBy([], null, 1)).toBeNull();
  });
});

describe("the row that takes the place", () => {
  test("the next one still there, else the one before", () => {
    expect(placeOf("b", ids, ["a", "c", "d"])).toBe("c");
    expect(placeOf("d", ids, ["a", "b", "c"])).toBe("c");
    expect(placeOf("b", ids, ["a", "d"])).toBe("d");
    expect(placeOf("a", ["a"], [])).toBeNull();
  });
  test("a ticked task that moved to the end of the list", () => {
    expect(placeOf("a", ids, ["b", "c", "d", "a"])).toBe("b");
    expect(placeOf("a", ["a"], ["a"])).toBeNull();
  });
  test("a list that was replaced altogether keeps the place", () => {
    expect(placeOf("b", ids, ["x", "y", "z"])).toBe("y");
    expect(placeOf("d", ids, ["x"])).toBe("x");
  });
});

test("a range in either direction", () => {
  expect(rangeOf(ids, "b", "d")).toEqual(["b", "c", "d"]);
  expect(rangeOf(ids, "d", "b")).toEqual(["b", "c", "d"]);
  expect(rangeOf(ids, "gone", "b")).toEqual(["b"]);
});

describe("which key", () => {
  const ev = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  test("letters by what they type, combinations by where they are", () => {
    expect(pressed(ev("n", "KeyN"), "n")).toBe(true);
    // AZERTY: the key that types "a" sits where Q is.
    expect(pressed(ev("a", "KeyQ"), "a")).toBe(true);
    expect(pressed(ev("q", "KeyA"), "a")).toBe(false);
    // Russian: no Latin letter at all, so by its place.
    expect(pressed(ev("т", "KeyN"), "n")).toBe(true);
    // Option+Shift+S types "Í" on a Mac.
    expect(pressed(ev("Í", "KeyS", { altKey: true, shiftKey: true }), "alt+shift+s")).toBe(true);
  });
  test("modifiers count", () => {
    expect(pressed(ev("T", "KeyT", { shiftKey: true }), "shift+t")).toBe(true);
    expect(pressed(ev("T", "KeyT", { shiftKey: true }), "t")).toBe(false);
    expect(pressed(ev("n", "KeyN", { metaKey: true }), "n")).toBe(false);
    expect(pressed(ev("/", "Slash"), "/")).toBe(true);
    expect(pressed(ev(".", "Period"), ".")).toBe(true);
    expect(pressed(ev("1", "Numpad1"), "1")).toBe(true);
    expect(pressedIn(ev("w", "KeyW"), { t: 1, w: 2 })).toBe(2);
    expect(pressedIn(ev("q", "KeyQ"), { t: 1 })).toBeUndefined();
  });
});

test("what an app made, by kind, without templates and what is in Trash", () => {
  const page = (id: string, kind: PageMeta["kind"], more: Partial<PageMeta> = {}) => ({ id, kind, title: id, flags: {}, deletedAt: null, ...more }) as unknown as PageMeta;
  const pages = [page("how", "doc"), page("txns", "database"), page("accounts", "database"), page("sheet", "sheet"), page("tpl", "doc", { flags: { template: true } as PageMeta["flags"] }), page("old", "doc", { deletedAt: 5 })];
  const tree = { byId: new Map(pages.map((p) => [p.id, p])), children: new Map([["hub", pages.map((p) => p.id)]]) };
  const made = madeBy("hub", tree, "accounts");
  expect(made.guides.map((p) => p.id)).toEqual(["how"]);
  expect(made.databases.map((p) => p.id)).toEqual(["accounts", "txns"]);
  expect(made.sheets.map((p) => p.id)).toEqual(["sheet"]);
  expect(madeBy(null, tree)).toEqual({ guides: [], databases: [], sheets: [] });
});
