/**
 * The cash-flow chart's shape: sources, one middle bar, groups, categories (`finance_cashflow_sankey` folded so every
 * label has room). Kept apart from the Overview card so the arithmetic can be tested: what the chart draws adds up to
 * what the transactions say.
 */
import type { SankeyData } from "@/backend/types";
import { SANKEY_FROM_SAVINGS, sankeyWithHub } from "./definitions";

/** What a node is, whatever it is called: two nodes may share a name ("Uncategorised" is a group and its only category). */
export type CashflowRole = "source" | "hub" | "group" | "saved" | "category";

export interface CashflowNode {
  name: string;
  role: CashflowRole;
  /** The node a category hangs from. */
  parent?: number;
}

export interface CashflowShape {
  nodes: CashflowNode[];
  links: SankeyData["links"];
  /** Index of the middle bar, -1 when there is nothing to draw. */
  hub: number;
}

const SAVED = "Saved & paid down";
/** A flow smaller than this share of the month is folded into its neighbours. */
const TINY = 0.06;
const TINY_GROUP = 0.04;

/**
 * Small income sources merge, and each group keeps its three largest categories. The middle bar is "Income" while the
 * month paid for itself; a month that used savings too reads "Money used", because it is more than was earned; a month
 * without any income is "Spent", with nothing before it.
 */
export function cashflowShape(raw: SankeyData): CashflowShape {
  const d = sankeyWithHub(raw);
  const hub = d.nodes.findIndex((n, i) => n.name === "Income" && d.links.some((l) => l.target === i));
  if (hub < 0) return { nodes: [], links: [], hub: -1 };
  const name = (i: number) => (d.nodes[i]?.name === "Uncategorised" ? "No category yet" : (d.nodes[i]?.name ?? ""));
  const nodes: CashflowNode[] = [];
  const links: SankeyData["links"] = [];
  const add = (n: CashflowNode) => nodes.push(n) - 1;
  const flow = (source: number, target: number, value: number) => {
    if (value > 0) links.push({ source, target, value });
  };

  const sources = d.links.filter((l) => l.target === hub).sort((a, b) => b.value - a.value);
  const total = sources.reduce((a, l) => a + l.value, 0) || 1;
  const drawn = sources.find((l) => name(l.source) === SANKEY_FROM_SAVINGS);
  const earned = sources.filter((l) => l !== drawn);
  const big = earned.filter((l, i) => i === 0 || l.value / total >= TINY);
  const small = earned.filter((l) => !big.includes(l)).reduce((a, l) => a + l.value, 0);
  // Nothing came in: the month is what was spent, and nobody said that it came from savings.
  const middle = { name: !earned.length ? "Spent" : drawn ? "Money used" : "Income", role: "hub" as const };
  const ins = big.map((l, i) => {
    const merge = small > 0 && big.length > 1 && i === big.length - 1;
    return { node: add({ name: merge ? `${name(l.source)} & other` : name(l.source), role: "source" }), value: l.value + (merge ? small : 0) };
  });
  if (small > 0 && big.length === 1) ins.push({ node: add({ name: "Other income", role: "source" }), value: small });
  if (drawn && earned.length) ins.push({ node: add({ name: SANKEY_FROM_SAVINGS, role: "source" }), value: drawn.value });
  const mid = add(middle);
  for (const x of ins) flow(x.node, mid, x.value);

  for (const g of d.links.filter((l) => l.source === hub)) {
    const label = name(g.target);
    const saved = label === SAVED;
    const at = add({ name: label, role: saved ? "saved" : "group" });
    flow(mid, at, g.value);
    const kids = d.links.filter((l) => l.source === g.target).sort((a, b) => b.value - a.value);
    // A group that is one category of the same name says everything already; a tiny one has no room for labels.
    if ((kids.length === 1 && name(kids[0].target) === label) || (!saved && g.value / total < TINY_GROUP)) continue;
    const keep = saved ? kids : kids.filter((k, i) => i < 3 && k.value / total >= TINY_GROUP);
    const rest = kids.filter((k) => !keep.includes(k)).reduce((a, k) => a + k.value, 0);
    for (const k of keep) flow(at, add({ name: name(k.target), role: "category", parent: at }), k.value);
    if (rest > 0 && keep.length) flow(at, add({ name: `Other ${label.toLowerCase()}`, role: "category", parent: at }), rest);
  }
  return { nodes, links, hub: mid };
}
