import { describe, expect, it } from "vitest";
import type { Insight, PortfolioSummary } from "@/backend/types";
import { notesOf } from "./sentence";
import { classLabel } from "./words";

const usd = (n: number) => ({ amount: n.toFixed(2), currency: "USD" });
const holding = (symbol: string, name: string, weight: number, price: number | null = 10) => ({ symbol, name, weight, price, value: usd(weight * 1000) });
const cls = (assetClass: string, current: number, target: number) => ({ assetClass, current, target, drift: current - target, status: Math.abs(current - target) > 5 ? "outside_band" : "in_band" });
const sum = (holdings: unknown[], allocation: unknown[]) => ({ holdings, allocation, totalValue: usd(1000) }) as unknown as PortfolioSummary;
const insight = (ruleId: string) => ({ ruleId, id: ruleId, title: "US equity is outside its band", actions: [] }) as unknown as Insight;

describe("the sentence of Investments", () => {
  it("says the biggest difference from the plan, in everyday words", () => {
    const [first, ...rest] = notesOf(sum([holding("AXIS:X", "Axis Total Market ETF", 0.56), holding("EMPX:X", "Empyrean Systems", 0.12)], [cls("US equity", 56, 45), cls("Bonds", 13, 20)]), [insight("drift-band")]);
    expect(first.text).toBe("US stocks are 56% of your investments; your target is 45%.");
    expect(first.go).toEqual({ label: "See a plan", tab: "rebalance" });
    expect(rest.map((n) => n.text)).toEqual(["EMPX alone is 12% of your investments."]);
  });
  it("never shows the advisor's own title, and no fund is called concentrated", () => {
    const notes = notesOf(sum([holding("AXIS:X", "Axis Total Market ETF", 0.9)], [cls("US equity", 46, 45)]), [insight("harvest-review"), insight("ips-review")]);
    expect(notes.some((n) => /band|equity/.test(n.text))).toBe(false);
    expect(notes.map((n) => n.key)).toEqual(["harvest-review", "ips-review"]);
  });
  it("without prices says so first; when all is well says that; with nothing held says nothing", () => {
    expect(notesOf(sum([holding("A:X", "A ETF", 0.5, null)], []), [])[0].text).toMatch(/^No prices yet/);
    expect(notesOf(sum([holding("A:X", "A ETF", 0.5)], [cls("Bonds", 20, 20)]), [])).toEqual([{ key: "fine", text: "Your mix is close to your targets." }]);
    expect(notesOf(sum([], []), [])).toEqual([]);
  });
  it("has a plain name for every class", () => {
    for (const c of ["US equity", "Intl developed", "Emerging", "Inflation-linked", "REIT"]) expect(classLabel(c)).not.toBe(c);
  });
});
