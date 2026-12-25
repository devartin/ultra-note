/** What the Transactions list asks for, from its controls: plain rules, tested without a screen. */
import type { FinanceTxnFilter, Id } from "@/backend/types";
import { monthLabel } from "../shared/format";

export interface TxnScope {
  filter: FinanceTxnFilter;
  search: string;
  /** Only this month (`YYYY-MM`). */
  month: string | null;
  categoryId: Id | null;
}

/** The lanes that list work to do. A search or a link to a category means "find it", wherever it is. */
const LANES = new Set<FinanceTxnFilter>(["review", "uncategorized"]);

/** The filter the list really uses: looking for something looks everywhere, and the lane comes back afterwards. */
export function shownFilter(s: TxnScope): FinanceTxnFilter {
  return (s.search || s.categoryId) && LANES.has(s.filter) ? "all" : s.filter;
}

/** First and last day of a month. */
export function monthDays(month: string): { from: string; to: string } {
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** What an empty list says: what was looked for first, then the lane. */
export function emptyText(s: TxnScope, categoryName: string | undefined): { title: string; body?: string; clear: boolean } {
  const where = [categoryName ? `in ${categoryName}` : null, s.month ? `in ${monthLabel(s.month)}` : null].filter(Boolean).join(" ");
  if (s.search) return { title: `No transactions match “${s.search}”${where ? ` ${where}` : ""}`, clear: true };
  if (where) return { title: `No transactions ${where}`, clear: true };
  switch (s.filter) {
    case "uncategorized":
      return { title: "Nothing uncategorised", clear: false };
    case "review":
      return { title: "Nothing to review", clear: false };
    case "income":
      return { title: "No money has come in yet", clear: false };
    case "receipt":
      return { title: "No receipts yet", body: "Drop a picture or PDF on a transaction to keep it there.", clear: false };
    case "transfers":
      return { title: "No transfers yet", body: "Money moved between two of your own accounts shows here.", clear: false };
    default:
      return { title: "No transactions here", body: "Try another account.", clear: false };
  }
}
