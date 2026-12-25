/**
 * What Budget's buttons do, as plain functions (tested without a screen). None of them lowers an amount you typed: they
 * fill what is short or empty, and the screen offers Undo.
 */
import { amountStr, type GoalRow } from "./ledger";

export interface BudgetRow {
  id: string;
  name: string;
  target: number;
  rollover: boolean;
  assigned: number;
  activity: number;
  available: number;
  carry: number;
}

export interface Assignment {
  categoryId: string;
  amount: string;
}

const EPS = 0.004;
const dec = amountStr;

/** Categories below their target, raised to it. More than the target is a choice (covered overspending): it stays. */
export function toTargets(rows: readonly BudgetRow[]): Assignment[] {
  return rows.filter((r) => r.target > 0 && r.assigned < r.target - EPS).map((r) => ({ categoryId: r.id, amount: dec(r.target) }));
}

/** Overspent categories, raised until nothing is missing. */
export function toCover(rows: readonly BudgetRow[]): Assignment[] {
  return rows.filter((r) => r.available < -EPS).map((r) => ({ categoryId: r.id, amount: dec(r.assigned - r.available) }));
}

/** Amounts from elsewhere (last month, an average) for the categories that have none yet. */
export function toEmpty(rows: readonly BudgetRow[], amounts: ReadonlyMap<string, number>): Assignment[] {
  return rows.flatMap((r) => {
    const v = amounts.get(r.id) ?? 0;
    return Math.abs(r.assigned) <= EPS && v > EPS ? [{ categoryId: r.id, amount: dec(v) }] : [];
  });
}

/** What the changed categories had before, for Undo. */
export function undoOf(rows: readonly BudgetRow[], changed: readonly Assignment[]): Assignment[] {
  const by = new Map(rows.map((r) => [r.id, r.assigned]));
  return changed.map((c) => ({ categoryId: c.categoryId, amount: dec(by.get(c.categoryId) ?? 0) }));
}

/** The bar of a savings row: this month's payments out of what was set aside, else a goal of the same name, else none. */
export function savingsBar(row: BudgetRow, goals: readonly GoalRow[], savedOf: (g: GoalRow) => number): { spent: number; budget: number; kind: "paid" | "goal" } | null {
  if (row.activity < -EPS) return { spent: -row.activity, budget: row.assigned + Math.max(0, row.carry), kind: "paid" };
  const goal = goals.find((g) => g.target > 0 && g.name.trim().toLowerCase() === row.name.trim().toLowerCase());
  return goal ? { spent: Math.max(0, savedOf(goal)), budget: goal.target, kind: "goal" } : null;
}
