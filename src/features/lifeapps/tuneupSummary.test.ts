import { describe, expect, it } from "vitest";
import type { GenerationPlan, PlanDiff } from "@/backend/types";
import { tuneupRows } from "./tuneupSummary";

const plan = (items: [string, string][]) => ({ items: items.map(([key, title]) => ({ key, title })) }) as unknown as GenerationPlan;
const diff = (d: Partial<PlanDiff>) => ({ add: [], update: [], keep: [], ...d }) as PlanDiff;

describe("tune-up done rows name what changed (fv-ee#8)", () => {
  const p = plan([
    ["mileage", "Mileage log"],
    ["daily", "Daily planning"],
    ["weekly", "Weekly review"],
  ]);

  it("one row per kind of change, by title", () => {
    const rows = tuneupRows(
      diff({
        add: [{ key: "mileage", title: "Mileage log" }] as PlanDiff["add"],
        update: [
          { key: "daily", fields: ["content"], conflict: false },
          { key: "weekly", fields: ["content"], conflict: true },
        ],
      }),
      p,
    );
    expect(rows).toEqual(["Added Mileage log", "Updated Daily planning", "Kept your edits to Weekly review"]);
  });

  it("lists two names, then counts the rest", () => {
    const add = ["A", "B", "C", "D"].map((t) => ({ key: t, title: t })) as PlanDiff["add"];
    expect(tuneupRows(diff({ add: add.slice(0, 2) }), p)).toEqual(["Added A and B"]);
    expect(tuneupRows(diff({ add: add.slice(0, 3) }), p)).toEqual(["Added A, B and C"]);
    expect(tuneupRows(diff({ add }), p)).toEqual(["Added A, B and 2 more"]);
  });

  it("says when nothing needed changing, and never shows a key", () => {
    expect(tuneupRows(diff({}), p)).toEqual(["Nothing needed changing"]);
    expect(tuneupRows(diff({ update: [{ key: "hub_x", fields: ["title"], conflict: false }] }), p)).toEqual(["Updated a page set up earlier"]);
    expect(tuneupRows(null, p)).toEqual([]);
  });
});
