/**
 * Home's Task / Note / Expense choice on top of the one capture grammar (search/capture.ts). Left alone, the choice
 * follows what is typed; once a person picks one, what they type is that, whatever it looks like. The parser still does
 * all the reading: a chosen kind only puts its prefix in front.
 */
import type { Capture } from "@/features/search/capture";
import { numberFormat } from "@/lib/format";

export type CaptureKind = "task" | "note" | "money";

/** The example expense as the region writes it: "12.50 coffee", "12,50 coffee". */
export const exampleExpense = (locale?: string): string => `${numberFormat({ minimumFractionDigits: 2 }, locale).format(12.5)} coffee`;

type Parse = (text: string) => Capture | null;

/** The kind a parsed line is; a line that can't be read is the kind it was trying to be. */
export const kindOf = (c: Capture): CaptureKind => (c.kind === "error" ? c.target : c.kind);

const SIGN = /^[−‒–+-]/;
const AMOUNT = String.raw`\d[\d.,]*`;
const AMOUNT_FIRST = new RegExp(`^\\p{Sc}?\\s*(${AMOUNT})\\s*\\p{Sc}?(\\s.*)?$`, "su");
const AMOUNT_LAST = new RegExp(`^(\\S.*?)\\s+\\p{Sc}?(${AMOUNT})\\s*\\p{Sc}?$`, "su");

/** "12.50 coffee", "$12.50 coffee" and "coffee 12.50" are all the expense "−12.50 coffee"; null without an amount. */
export function expenseText(text: string): string | null {
  const t = text.trim();
  if (SIGN.test(t)) return t;
  const first = AMOUNT_FIRST.exec(t);
  if (first) return `-${first[1]}${first[2] ?? ""}`;
  const last = AMOUNT_LAST.exec(t);
  return last ? `-${last[2]} ${last[1]}` : null;
}

/** An unmistakable amount, then what it was for: "$12 lunch", "12.50 coffee". "12 roses" is a number of things. */
const LOOKS_PAID = /^(?:\p{Sc}\s*\d[\d.,]*|\d[\d.,]*[.,]\d{2})\s+\S/u;

/**
 * Reads `text` as `kind`, or as whatever it looks like when no kind was chosen; `money` says there is somewhere to
 * put an expense.
 */
export function readAs(text: string, kind: CaptureKind | null, parse: Parse, money = false): Capture | null {
  if (!text.trim()) return null;
  const plain = parse(text);
  if (!kind && money && plain?.kind === "task" && LOOKS_PAID.test(text.trim())) {
    const paid = parse(`-${text.trim().replace(/^\p{Sc}\s*/u, "")}`);
    if (paid?.kind === "money") return paid;
  }
  if (!kind || (plain && kindOf(plain) === kind)) return plain;
  if (kind === "money") {
    const t = expenseText(text);
    return t ? parse(t) : { kind: "error", target: "money", message: `Add the amount, like “${exampleExpense()}”`, text };
  }
  return parse(`${kind === "note" ? "n" : "t"} ${text.trim()}`);
}
