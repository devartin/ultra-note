import { describe, expect, it } from "vitest";
import type { BudgetLine, SpendingSlice } from "@/backend/types";
import { chartMonths, chartValues, fromFirstSpending, REST, shownCategories, UNCATEGORIZED, type MonthSpending } from "./months";

const usd = (amount: number) => ({ amount: amount.toFixed(2), currency: "USD" });
const slice = (key: string, amount: number): SpendingSlice => ({ key, label: key, amount: amount.toFixed(2), pct: 0 });
const line = (id: string, assigned: number, spent: number, group = "Needs", carried = 0): BudgetLine =>
  ({ categoryId: id, name: id, group, color: "", assigned: usd(assigned), activity: usd(-spent), available: usd(assigned + carried - spent), pace: 0.5 }) as unknown as BudgetLine;
const month = (m: string, ...s: [string, number][]): MonthSpending => ({ month: m, slices: s.map(([k, a]) => slice(k, a)) });
const base = { hues: new Map(), scheduled: new Set<string>() };

describe("the months shown", () => {
  it("is a year up to this month, also when an earlier one is chosen", () => {
    expect(chartMonths("2026-11", "2026-11")).toHaveLength(12);
    expect(chartMonths("2026-11", "2026-11").at(-1)).toBe("2026-11");
    expect(chartMonths("2026-02", "2026-11")[0]).toBe("2025-12");
    const old = chartMonths("2024-03", "2026-11");
    expect(old).toContain("2024-03");
    expect(old.at(-1)! < "2026-11").toBe(true);
  });
});

describe("a young budget", () => {
  it("starts with its first spending, but never with fewer than six months", () => {
    const year = (from: number) => Array.from({ length: 12 }, (_, i) => month(`2026-${String(i + 1).padStart(2, "0")}`, ...(i >= from ? ([["food", 10]] as [string, number][]) : [])));
    expect(fromFirstSpending(year(4))).toHaveLength(8);
    expect(fromFirstSpending(year(11))).toHaveLength(6);
    expect(fromFirstSpending(year(12))).toHaveLength(6);
    expect(fromFirstSpending(year(0))).toHaveLength(12);
  });
});

describe("the categories beside the chart", () => {
  const months = [month("2026-10", ["rent", 2000], ["food", 500], ["fun", 90], ["gas", 80], ["gifts", 300]), month("2026-11", ["rent", 2000], ["food", 420], ["fun", 131], ["gas", 30], [UNCATEGORIZED, 60])];
  const budget = [line("rent", 2000, 2000), line("food", 600, 420), line("fun", 100, 131), line("gas", 100, 30), line("saved", 500, 500, "Savings & Debt"), line("pay", 0, -4000, "Income")];

  it("puts the biggest first, says what is over, paid and left, and never lists savings or income", () => {
    const rows = shownCategories({ ...base, months, month: "2026-11", budget, scheduled: new Set(["rent"]) });
    expect(rows.map((r) => [r.key, r.state])).toEqual([["rent", "paid"], ["food", "left"], ["gifts", "spent"], ["fun", "over"], ["gas", "left"], [UNCATEGORIZED, "spent"]]);
    expect(rows.find((r) => r.key === "food")).toMatchObject({ spent: 420, budget: 600, left: 180 });
    expect(rows.find((r) => r.key === "fun")).toMatchObject({ left: -31 });
  });
  it("keeps what is over in sight when there is no room for all, and the rest adds up", () => {
    const rows = shownCategories({ ...base, months, month: "2026-11", budget, max: 4 });
    expect(rows.map((r) => r.key)).toEqual(["rent", "fun", UNCATEGORIZED, REST]);
    const rest = rows.at(-1)!;
    expect(rest).toMatchObject({ spent: 450, budget: 700, left: 250, state: "left" });
    // Nothing is lost between the list and the month's total.
    expect(rows.reduce((a, r) => a + r.spent, 0)).toBe(2000 + 420 + 131 + 30 + 60);
    const drawn = chartValues(months[1], rows);
    expect(Object.values(drawn).reduce((a, v) => a + v, 0)).toBe(2641);
    expect(drawn[REST]).toBe(450);
  });
  it("counts what was carried over as there to spend", () => {
    const [r] = shownCategories({ ...base, months: [month("2026-11", ["travel", 120])], month: "2026-11", budget: [line("travel", 100, 120, "Wants", 300)] });
    expect(r).toMatchObject({ budget: 400, left: 280, state: "left" });
  });
  it("leaves carried money out of the rest, so the list adds up to what is left this month", () => {
    const rows = shownCategories({ ...base, months: [month("2026-11", ["rent", 900], ["travel", 20], ["gifts", 10])], month: "2026-11", budget: [line("rent", 1000, 900), line("travel", 100, 20, "Wants", 500), line("gifts", 50, 10, "Wants", 60)], max: 2 });
    expect(rows.at(-1)).toMatchObject({ key: REST, spent: 30, budget: 150, left: 120 });
    expect(rows.reduce((a, r) => a + r.left, 0)).toBe(1150 - 930);
  });
  it("without a budget it is what each one cost", () => {
    const rows = shownCategories({ ...base, months: [month("2026-11", ["food", 84.2])], month: "2026-11", budget: [line("food", 0, 84.2)] });
    expect(rows).toEqual([expect.objectContaining({ key: "food", spent: 84.2, budget: null, state: "spent" })]);
  });
});
