/**
 * What Investments has to say in one line (calm plan B2): written from the rule and the figures on the screen, in plain
 * words, never from the advisor's own title. The first note is the sentence under the band, the others open below it.
 */
import type { Insight, PortfolioSummary } from "@/backend/types";
import { fmtPct } from "../finance/shared/format";
import { ticker } from "../markets/data";
import { unpriced } from "./data";
import { classLabel } from "./words";

export interface Note {
  key: string;
  text: string;
  /** Where its one action goes: a tab of Investments, or a holding. */
  go?: { label: string; tab: string };
  /** The advisor's insight behind it, which can be hidden for a while. */
  insight?: Insight;
}

const share = (f: number) => fmtPct(f, f > 0 && f < 0.1 ? 1 : 0);

export function notesOf(s: PortfolioSummary | undefined, insights: readonly Insight[]): Note[] {
  if (!s?.holdings.length) return [];
  const by = new Map(insights.map((i) => [i.ruleId, i]));
  const out: Note[] = [];
  if (unpriced(s).all) out.push({ key: "unpriced", text: "No prices yet, so your holdings are shown at what they cost." });
  else if (by.has("stale-prices")) out.push({ key: "stale-prices", text: "Some prices are more than 3 days old.", insight: by.get("stale-prices") });
  // The class furthest from its target speaks for the mix.
  const off = s.allocation.filter((a) => a.status === "outside_band").sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift))[0];
  if (off) {
    const name = classLabel(off.assetClass);
    out.push({ key: "drift-band", text: `${name} ${/s$/.test(name) ? "are" : "is"} ${share(off.current / 100)} of your investments; your target is ${share(off.target / 100)}.`, go: { label: "See a plan", tab: "rebalance" }, insight: by.get("drift-band") });
  }
  const big = s.holdings.filter((h) => h.weight > 0.1 && !/ETF|Fund|Index/i.test(h.name)).sort((a, b) => b.weight - a.weight)[0];
  if (big) out.push({ key: "concentration-10", text: `${ticker(big.symbol)} alone is ${share(big.weight)} of your investments.`, go: { label: `Open ${ticker(big.symbol)}`, tab: `holding:${big.symbol}` }, insight: by.get("concentration-10") });
  if (by.has("high-er")) out.push({ key: "high-er", text: "One of your funds costs a lot in yearly fees.", go: { label: "See holdings", tab: "holdings" }, insight: by.get("high-er") });
  const cash = s.allocation.find((a) => a.assetClass === "Cash");
  if (cash && cash.current > 5 && cash.current > cash.target) out.push({ key: "cash-drag", text: `${share(cash.current / 100)} of your investments is waiting in cash.`, go: { label: "See a plan", tab: "rebalance" }, insight: by.get("cash-drag") });
  if (by.has("harvest-review")) out.push({ key: "harvest-review", text: "Some holdings in taxable accounts are worth less than they cost, which can matter for tax.", go: { label: "See holdings", tab: "holdings" }, insight: by.get("harvest-review") });
  if (by.has("ips-review")) out.push({ key: "ips-review", text: "It is time to read your investing rules again.", go: { label: "Open", tab: "ips" }, insight: by.get("ips-review") });
  return out.length ? out : [{ key: "fine", text: "Your mix is close to your targets." }];
}
