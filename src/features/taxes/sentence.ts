/**
 * What Taxes has to say first, and the short list of what comes next (calm plan E1): plain rules over the plan and the
 * records, tested without a screen. Amounts are numbers in the sentence, so Hide numbers can cover them.
 */
import { dayLabel, daysBetween, num } from "../finance/shared/format";
import type { DocRow } from "./data";
import { documentCount, filingDeadline, isPriorReturn, type Words } from "./model";

export interface Due {
  period: string;
  date: string;
  status: string;
  suggested: string;
}

/** The first of these that applies: borrowed or old rules, a late payment, the next one, last year's tax missing, nothing. */
export function taxSentence(o: { year: number; today: string; balance: number | null; due: readonly Due[]; needsLastYear: boolean; borrowed: string | null; stale: boolean }): Words {
  if (o.borrowed) return [`${o.borrowed}, so treat the figures as a first guess.`];
  if (o.stale) return ["These rules were checked more than 13 months ago, so treat the figures as a first guess."];
  const late = o.due.find((d) => d.status === "late" && num(d.suggested) > 0.5);
  if (late) return [`The ${late.period} payment of `, num(late.suggested), " is late."];
  const next = o.due.filter((d) => d.status !== "paid" && d.date >= o.today).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  if (next && num(next.suggested) > 0.5) return ["Your next payment is ", num(next.suggested), ` by ${dayLabel(next.date)}.`];
  if (o.needsLastYear && (o.balance ?? 0) > 0.5 && next) return ["Add last year’s tax to see whether a payment is due before you file."];
  const file = dayLabel(filingDeadline(o.year));
  if (o.balance === null) return [];
  if (o.balance < -0.5) return [`Nothing to pay. Your refund comes after you file, by ${file}.`];
  return [o.balance > 0.5 ? `Nothing to pay until ${file}.` : "Nothing to pay."];
}

export type NextPlace = "documents" | "deductions" | "quarterly" | "estimator";
export interface NextStep {
  key: string;
  words: Words;
  /** At the right: when, or how much of it is left. */
  when: string;
  late?: boolean;
  go: NextPlace;
}

/** After how many days a form that has not come is late. */
const LATE_AFTER = 14;
export const isLateDoc = (d: Pick<DocRow, "name" | "status" | "expected">, today: string): boolean => d.status === "expected" && !!d.expected && !isPriorReturn(d.name) && daysBetween(d.expected, today) > LATE_AFTER;

/** At most five things: late first, then what can be done now, then by date. Only what needs the person gets a row. */
export function nextSteps(o: { year: number; today: string; due: readonly Due[]; docs: readonly DocRow[]; noReceipt: number; selfEmployed: boolean; paid: boolean }): NextStep[] {
  const out: NextStep[] = [];
  for (const d of o.due) if (d.status === "late" && num(d.suggested) > 0.5) out.push({ key: d.period, words: [`${d.period} payment, `, num(d.suggested)], when: `Late since ${dayLabel(d.date)}`, late: true, go: "quarterly" });
  const late = o.docs.filter((d) => isLateDoc(d, o.today));
  if (late.length) out.push({ key: "late-docs", words: [late.length === 1 ? `${late[0].name}${late[0].issuer ? ` from ${late[0].issuer}` : ""}` : `${late.length} documents`], when: "Late", late: true, go: "documents" });
  if (o.selfEmployed && !o.paid) out.push({ key: "se", words: ["Self-employment income usually means paying four times a year"], when: "See the plan", go: "quarterly" });
  if (o.noReceipt) out.push({ key: "receipts", words: [`${o.noReceipt} ${o.noReceipt === 1 ? "deduction needs" : "deductions need"} a receipt`], when: "Now", go: "deductions" });
  const next = o.due.filter((d) => d.status !== "paid" && d.status !== "late" && num(d.suggested) > 0.5 && d.date >= o.today).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  if (next) out.push({ key: next.period, words: [`${next.period} payment, `, num(next.suggested)], when: dayLabel(next.date), go: "quarterly" });
  const { waiting } = documentCount(o.docs);
  const open = waiting - late.length;
  const first = o.docs.filter((d) => d.status === "expected" && d.expected && !isPriorReturn(d.name) && !isLateDoc(d, o.today)).map((d) => d.expected!).sort()[0];
  if (open > 0) out.push({ key: "docs", words: [`${open} ${open === 1 ? "document" : "documents"} still to come`], when: first ? `From ${dayLabel(first)}` : "", go: "documents" });
  out.push({ key: "file", words: ["Federal return"], when: dayLabel(filingDeadline(o.year)), go: "estimator" });
  return out.slice(0, 5);
}
