/** The charts of Investments ask again when something was recorded, and not with every price: after an import the total said $8,950 over a chart that ended at $4,500. */
import { expect, test } from "vitest";
import type { PortfolioSummary } from "@/backend/types";
import { recorded } from "./data";

const m = (amount: string) => ({ amount, currency: "USD" });
const s = (x: Partial<Record<"qty" | "cost" | "cash" | "put", string>> & { price?: number; own?: string } = {}) =>
  ({ contributed: m(x.put ?? "4000"), cash: m(x.cash ?? "0"), divTtm: m("0"), totalValue: m("1"), holdings: [{ symbol: "P:XNAS", qty: x.qty ?? "100", costBasis: m(x.cost ?? "4000"), price: x.price ?? 45, ...(x.own ? { ownPriceOn: x.own } : {}) }] }) as unknown as PortfolioSummary;

test("a trade, cash and a price set by hand count; a market price does not", () => {
  const base = recorded(s());
  expect(recorded(s({ price: 46 }))).toBe(base);
  for (const x of [{ qty: "110" }, { cost: "4100" }, { cash: "5" }, { put: "4500" }, { own: "2026-09-30" }]) expect(recorded(s(x)), JSON.stringify(x)).not.toBe(base);
  expect(recorded(s({ own: "2026-09-30", price: 46 }))).not.toBe(recorded(s({ own: "2026-09-30" })));
});
