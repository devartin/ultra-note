/// <reference types="node" />
/**
 * Numbers roll only after the person's own edit (1.0 brief §4: "markUserEdit() must be wired"; MOT-02). The roll
 * decision is armed by markUserEdit() for 1.2s; without it a changed value is rewritten in place. The second half checks
 * that the edit points actually arm it.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { markUserEdit, wantsRoll } from "./RollingNumber";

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
