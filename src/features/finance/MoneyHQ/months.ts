/**
 * What the Overview's chart and the list beside it show (docs/design/LOOK.md §6): spending by month in the person's own
 * categories, and this month's budget for the same ones. The list is the chart's key, so both come from here. Plain rules,
 * tested without a screen (months.test.ts).
 */
import type { BudgetLine, SpendingSlice } from "@/backend/types";
import type { Hue } from "@/charts/hue";
import { isIncomeGroup, isSavingGroup } from "../shared/figures";
import { addMonths } from "../shared/format";

const n = (s: string | number | undefined): number => Number(s) || 0;
const cents = (v: number): number => Math.round(v * 100) / 100;

export const UNCATEGORIZED = "uncategorized";
export const REST = "__rest";

export interface MonthSpending {
  /** `YYYY-MM` */
  month: string;
  slices: readonly SpendingSlice[];
}

export interface ShownPart {
  key: string;
  label: string;
  /** The category's colour; the rest and what has no category stay quiet. */
  hue: Hue | undefined;
}

export interface ShownRow extends ShownPart {
  spent: number;
  /** What there is for it this month: assigned, plus what it carried over. Null when no amount is set. */
  budget: number | null;
  left: number;
  /** "left": still some. "paid": a bill, paid. "over". "spent": no amount set, only what went out. */
  state: "left" | "paid" | "over" | "spent";
}

/** Months before the first spending say nothing; half a year stays, so a young budget still reads as a chart of months. */
export function fromFirstSpending(months: readonly MonthSpending[], least = 6): readonly MonthSpending[] {
  const first = months.findIndex((m) => m.slices.some((s) => n(s.amount) > 0.004));
  return months.slice(Math.max(0, Math.min(first < 0 ? months.length : first, months.length - least)));
}

/** The months of the chart, oldest first: a year up to this month, or a year around an earlier one. */
export function chartMonths(chosen: string, thisMonth: string, count = 12): string[] {
  const last = chosen > addMonths(thisMonth, -count) ? thisMonth : addMonths(chosen, Math.floor(count / 2));
  return Array.from({ length: count }, (_, i) => addMonths(last, i - count + 1));
}


/**
 * At most `max` rows: every category over its budget, then the ones most money goes to over the year (so the list keeps
 * its order from one month to the next), what has no category yet, and the rest in one row. The biggest comes first, and
 * lies at the foot of the chart's columns.
 */
export function shownCategories(o: {
  months: readonly MonthSpending[];
  /** The month in full colour. */
  month: string;
  budget: readonly BudgetLine[];
  hues: ReadonlyMap<string, Hue>;
  /** Categories with a bill, subscription or loan payment on a schedule. */
  scheduled: ReadonlySet<string>;
  max?: number;
}): ShownRow[] {
  const max = o.max ?? 7;
  const total = new Map<string, number>();
  const label = new Map<string, string>();
  for (const m of o.months)
    for (const s of m.slices) {
      total.set(s.key, (total.get(s.key) ?? 0) + n(s.amount));
      label.set(s.key, s.label);
    }
  const now = new Map((o.months.find((m) => m.month === o.month)?.slices ?? []).map((s) => [s.key, n(s.amount)]));
  const lines = new Map<string, BudgetLine>();
  for (const b of o.budget) {
    if (isIncomeGroup(b.group) || isSavingGroup(b.group)) continue;
    if (n(b.assigned.amount) > 0.004) lines.set(b.categoryId, b);
    label.set(b.categoryId, b.name);
    if (!total.has(b.categoryId) && n(b.assigned.amount) > 0.004) total.set(b.categoryId, 0);
  }
  const row = (key: string): ShownRow => {
    const b = lines.get(key);
    // The budget's own movement when there is one (refunds, rows on budget accounts), else what the month shows.
    const spent = cents(b ? -n(b.activity.amount) : (now.get(key) ?? 0));
    const left = cents(b ? n(b.available.amount) : 0);
    const budget = b ? cents(left + spent) : null;
    const over = !!b && left < -0.004;
    const paid = !!b && !over && o.scheduled.has(key) && budget! > 0 && spent >= budget! * 0.93;
    return { key, label: label.get(key) ?? "", hue: o.hues.get(key), spent, budget, left, state: !b ? "spent" : over ? "over" : paid ? "paid" : "left" };
  };
  const keys = [...total.keys()].filter((k) => k !== UNCATEGORIZED).sort((a, b) => total.get(b)! - total.get(a)! || (a < b ? -1 : 1));
  const loose = now.get(UNCATEGORIZED) ?? 0;
  const room = max - (loose > 0.004 ? 1 : 0);
  const over = keys.filter((k) => row(k).state === "over").sort((a, b) => row(a).left - row(b).left);
  const all = keys.length <= room;
  const picked = new Set(all ? keys : over.slice(0, Math.min(3, room - 1)));
  for (const k of keys) if (picked.size < (all ? room : room - 1)) picked.add(k);
  const out = keys.filter((k) => picked.has(k)).map(row);
  if (loose > 0.004) out.push({ key: UNCATEGORIZED, label: "No category yet", hue: undefined, spent: cents(loose), budget: null, left: 0, state: "spent" });
  const rest = keys.filter((k) => !picked.has(k)).map(row);
  if (rest.length) {
    // This month's own money, without what some of them carry over: that way the list adds up to the figure above it.
    const spent = cents(rest.reduce((a, r) => a + r.spent, 0));
    const budget = cents(rest.reduce((a, r) => a + n(lines.get(r.key)?.assigned.amount), 0));
    const left = cents(budget - spent);
    out.push({ key: REST, label: "Everything else", hue: undefined, spent, budget: budget > 0 ? budget : null, left, state: budget <= 0 ? "spent" : left < -0.004 ? "over" : "left" });
  }
  return out;
}

/** The chart's amounts for the shown rows: what is not shown by name is in "Everything else". */
export function chartValues(m: MonthSpending, rows: readonly { key: string }[]): Record<string, number> {
  const named = new Set(rows.map((r) => r.key));
  const out: Record<string, number> = {};
  for (const s of m.slices) {
    const k = named.has(s.key) ? s.key : REST;
    out[k] = cents((out[k] ?? 0) + n(s.amount));
  }
  return out;
}
