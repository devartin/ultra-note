import { describe, expect, it } from "vitest";
import { historyGroups, historyText } from "./historyRows";

const h = {
  currency: "USD",
  months: ["2026-11", "2026-12"],
  averageOver: 1,
  totals: ["330.10", "47.00"],
  rows: [
    { categoryId: "g", name: "Groceries", group: "Needs", amounts: ["250.05", "40.00"], total: "290.05", average: "250.05" },
    { categoryId: "r", name: "Rent", group: "Needs", amounts: ["80.05", "0.00"], total: "80.05", average: "80.05" },
    { name: "No category yet", group: "", amounts: ["0.00", "7.00"], total: "7.00", average: "0.00" },
  ],
};

describe("one category over time", () => {
  it("adds categories up to their group, to the cent", () => {
    const g = historyGroups(h);
    expect(g.map((x) => [x.name, x.amounts, x.total, x.average, x.rows.length])).toEqual([
      ["Needs", [330.1, 40], 370.1, 330.1, 2],
      ["No category yet", [0, 7], 7, 0, 1],
    ]);
  });
  it("copies as a table a spreadsheet understands", () => {
    const g = historyGroups(h);
    const text = historyText(h.months, g, { key: "all", name: "All spending", amounts: [330.1, 47], total: 377.1, average: 330.1 });
    expect(text.split("\n")[1]).toBe("Groceries\tNeeds\t250.05\t40.00\t250.05\t290.05");
    expect(text.split("\n")).toHaveLength(5);
  });
});
