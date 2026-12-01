/// <reference types="node" />
/**
 * Numbers roll only after the person's own edit (1.0 brief §4: "markUserEdit() must be wired"; MOT-02). The roll
 * decision is armed by markUserEdit() for 1.2s; without it a changed value is rewritten in place. The decision and the
 * overlay it renders are tested here; the last part checks that the edit points arm it. The mounted component is
 * checked on the desktop app (scripts/e2e/specs/motion.mjs: ticking a task rolls the Tasks header count, opening the
 * page again does not).
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { markUserEdit, Overlay, overlayPlan, rollFor, wantsRoll } from "./RollingNumber";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RollingNumber rolls only after markUserEdit()", () => {
  test("no roll without markUserEdit(); a roll within 1.2s after it; none once the window has passed", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(10_000);
    expect(wantsRoll("edit")).toBe(false);
    expect(wantsRoll(undefined)).toBe(false);
    markUserEdit();
    now.mockReturnValue(10_400);
    expect(wantsRoll("edit")).toBe(true);
    expect(wantsRoll(undefined)).toBe(true);
    expect(wantsRoll("never")).toBe(false);
    now.mockReturnValue(11_300);
    expect(wantsRoll("edit")).toBe(false);
  });

  test('roll="always" rolls regardless; roll="never" never does', () => {
    vi.spyOn(performance, "now").mockReturnValue(50_000);
    expect(wantsRoll("always")).toBe(true);
    markUserEdit();
    expect(wantsRoll("never")).toBe(false);
  });
});

describe("what a value change shows (the component's decision, then its overlay)", () => {
  const was = { text: "1,201", value: 1201 };
  const now = { text: "1,202", value: 1202 };

  test("a change right after markUserEdit() rolls; the same change without it is rewritten in place", () => {
    const clock = vi.spyOn(performance, "now");
    clock.mockReturnValue(100_000);
    expect(rollFor(was, now, {})).toBeNull();
    markUserEdit();
    clock.mockReturnValue(100_300);
    expect(rollFor(was, now, {})).toEqual({ from: "1,201", to: "1,202", dir: 1 });
    expect(rollFor(now, was, {})).toEqual({ from: "1,202", to: "1,201", dir: -1 });
    // Same text (a refresh with the same value): nothing to roll.
    expect(rollFor(was, was, {})).toBeNull();
    // Scrubbing, Hide numbers and reduced motion never roll, even right after an edit.
    expect(rollFor(was, now, { scrubbing: true })).toBeNull();
    expect(rollFor(was, now, { masked: true })).toBeNull();
    expect(rollFor(was, now, { reduced: true })).toBeNull();
    // A tab switch 2s later is not an edit.
    clock.mockReturnValue(102_400);
    expect(rollFor(was, now, {})).toBeNull();
  });

  test("the overlay rolls only the digits that changed, right-aligned, and is hidden from assistive tech", () => {
    expect(overlayPlan("1,201", "1,202").filter((g) => g.roll)).toEqual([{ roll: true, from: 1, to: 2, key: "d0" }]);
    // A new leading digit has nothing under it: it appears as a static glyph, the rest roll where they changed.
    const grow = overlayPlan("999", "1,000");
    expect(grow.filter((g) => g.roll).map((g) => g.roll && [g.from, g.to])).toEqual([
      [9, 0],
      [9, 0],
      [9, 0],
    ]);
    const html = renderToStaticMarkup(createElement(Overlay, { from: "$1,201", to: "$1,202", dir: 1 }));
    expect(html).toContain('class="emp-roll-overlay" aria-hidden="true"');
    expect(html.match(/emp-roll-col/g)).toHaveLength(1);
    expect(html.match(/emp-roll-sym/g)).toHaveLength(5);
  });
});

describe("the edit points arm it", () => {
  const sites: [string, RegExp][] = [
    ["src/ui/NumberField.tsx", /markUserEdit\(\)[\s\S]{0,40}onChange\(v\)/],
    ["src/ui/NumberField.tsx", /markUserEdit\(\);\s*onChange\(next\)/],
    ["src/ui/Checkbox.tsx", /markUserEdit\(\);\s*onCheckedChange\?\./],
    ["src/features/databases/views/TableView.tsx", /markUserEdit\(\);[^\n]*\n\s*void controller\.updateCells/],
    ["src/features/databases/properties/RowProperties.tsx", /markUserEdit\(\);[^\n]*\n\s*onChange\(editing\.prop\.id/],
    ["src/features/sheets/GridController.ts", /async commitEdit[\s\S]{0,300}markUserEdit\(\)/],
    ["src/features/finance/MoneyHQ/Budget.tsx", /const assign = async[\s\S]{0,120}markUserEdit\(\)/],
    ["src/features/finance/MoneyHQ/Goals.tsx", /goalUpsert[\s\S]{0,80}markUserEdit\(\)/],
  ];
  test.each(sites)("%s calls markUserEdit() at its commit", (file, re) => {
    expect(readFileSync(file, "utf8")).toMatch(re);
  });
});
