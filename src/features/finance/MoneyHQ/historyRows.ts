/** The rows of "12 months": categories under their groups, with sums that add up to the cent. */
import type { FinanceCategoryHistory, Id } from "@/backend/types";
import { num, toMoney } from "../shared/format";

export interface HistoryLine {
  key: string;
  name: string;
  categoryId?: Id;
  amounts: number[];
  total: number;
  average: number;
}
export interface HistoryGroup extends HistoryLine {
  rows: HistoryLine[];
}

/** A plain decimal ("250.05"), which every spreadsheet reads as a number. */
const plain = (n: number): string => toMoney(n).amount;
const add = (a: number, b: number) => (Math.round(a * 100) + Math.round(b * 100)) / 100;

export function historyGroups(h: FinanceCategoryHistory): HistoryGroup[] {
  const out: HistoryGroup[] = [];
  for (const r of h.rows) {
    const line: HistoryLine = { key: r.categoryId ?? "none", name: r.name, ...(r.categoryId ? { categoryId: r.categoryId } : {}), amounts: r.amounts.map(num), total: num(r.total), average: num(r.average) };
    const name = r.group || r.name;
    let g = out.find((x) => x.name === name);
    if (!g) out.push((g = { key: `group:${name}`, name, amounts: h.months.map(() => 0), total: 0, average: 0, rows: [] }));
    g.rows.push(line);
    g.amounts = g.amounts.map((a, i) => add(a, line.amounts[i]));
    g.total = add(g.total, line.total);
    g.average = add(g.average, line.average);
  }
  return out;
}

/** The whole table as tab-separated text, for a spreadsheet: every category, plain numbers. */
export function historyText(months: string[], groups: HistoryGroup[], total: HistoryLine): string {
  const row = (name: string, group: string, l: HistoryLine) => [name, group, ...l.amounts.map(plain), plain(l.average), plain(l.total)].map((x) => x.replace(/[\t\n]/g, " ")).join("\t");
  return [["Category", "Group", ...months, "Average", "Total"].join("\t"), ...groups.flatMap((g) => g.rows.map((r) => row(r.name, g.name, r))), row(total.name, "", total)].join("\n");
}
