/** What leaves soon, for Overview's "Coming up" and Bills' headline: one rule, so the two never say two amounts. */
import type { FinanceOverview, Id } from "@/backend/types";
import { daysBetween, num, todayIso } from "../shared/format";
import type { RecurringRow } from "./ledger";

export const isMove = (kind: string | undefined): boolean => kind === "transfer" || kind === "savings";

/**
 * The scheduled payments of the next `days` days (paychecks left out), and what the ones within a week add up to. Money
 * moved to one's own account is listed but is no bill: it is not in the total.
 */
export function comingUp(ov: Pick<FinanceOverview, "upcoming"> | undefined, recurring: readonly Pick<RecurringRow, "id" | "kind">[], days = 14, today = todayIso()) {
  const kind = new Map(recurring.map((r) => [r.id, r.kind]));
  const moves = (id: Id) => isMove(kind.get(id));
  const due = (ov?.upcoming ?? []).filter((u) => kind.get(u.rowId) !== "income" && daysBetween(today, u.due) <= days);
  const week = due.filter((u) => daysBetween(today, u.due) <= 7 && !moves(u.rowId)).reduce((a, u) => a + Math.round(Math.abs(num(u.amount.amount)) * 100), 0) / 100;
  return { due, week, moves };
}
