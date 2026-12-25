/**
 * Numbers as people type them into a field, in the workspace's region, and back to text for editing.
 *
 * A separator is never just dropped: "12,50" typed in the US is 12.50, not 1,250, and "1.234,50" is 1,234.50 anywhere.
 * What cannot be read as one number ("3/4", "1 2", "12abc3") is refused (null), so a field can keep the amount it had.
 */
import { numberFormat } from "./format";

const MINUS_SIGN = /[-−‒–]/;
const GROUP_SPACE = /[\s'’]/;

/** The region's decimal mark, "." or "," (Arabic "٫" is read as "."). */
export function decimalMark(): "." | "," {
  return numberFormat({}).formatToParts(1.5).find((p) => p.type === "decimal")?.value === "," ? "," : ".";
}

/** Digits of any script as 0-9, and the Arabic marks as "." and ",". */
function latinDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");
}

/** Thousands (1.234.567) or the Indian 2-2-3 (12,34,567) between `mark`s. */
const grouped = (s: string, mark: string) => {
  const parts = s.split(mark);
  const last = parts.pop() ?? "";
  return parts.length > 0 && last.length === 3 && /^\d{1,3}$/.test(parts[0]) && parts.slice(1).every((p) => /^\d{2,3}$/.test(p));
};

/** The digits of one unsigned number as "1234.50", or null. */
function plainNumber(body: string, decimal: "." | ","): string | null {
  let s = body;
  if (GROUP_SPACE.test(s)) {
    if (!/^\d{1,3}(?:[\s'’]\d{3})+(?:[.,]\d*)?$/.test(s)) return null;
    s = s.replace(/[\s'’]/g, "");
    return s.replace(",", ".");
  }
  if (!/^[\d.,]+$/.test(s)) return null;
  const at = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (at < 0) return s;
  const mark = s[at];
  const other = mark === "." ? "," : ".";
  const whole = s.slice(0, at);
  const frac = s.slice(at + 1);
  if (whole.includes(other)) {
    // Both marks: the last one is the decimal, and the groups before it have to be groups.
    return !whole.includes(mark) && grouped(whole, other) ? `${whole.split(other).join("")}.${frac}` : null;
  }
  if (whole.includes(mark)) return grouped(s, mark) ? s.split(mark).join("") : null;
  if (mark !== decimal && grouped(s, mark) && !whole.startsWith("0")) return whole + frac;
  return `${whole || "0"}.${frac}`;
}

export interface TypedNumber {
  /** "-1234.50": the digits as typed, "." as the decimal mark. */
  plain: string;
  /** What follows the number, trimmed and lower case ("%", "k", "eur"); empty for nothing. */
  unit: string;
}

/** Reads one number with an optional sign or parentheses and a currency sign, code or unit beside it. */
export function readTypedNumber(text: string, decimal: "." | "," = decimalMark()): TypedNumber | null {
  const s = latinDigits(text.trim());
  const first = s.search(/\d/);
  if (first < 0) return null;
  // ".5" starts at its mark; the dot of "Rs.500" belongs to the word before it.
  const start = first > 0 && /[.,]/.test(s[first - 1]) && !/\p{L}/u.test(s[first - 2] ?? "") ? first - 1 : first;
  let end = s.length;
  while (!/\d/.test(s[end - 1])) end--;
  if (/[.,]/.test(s[end] ?? "")) end++;
  const before = s.slice(0, start);
  const after = s.slice(end).trim();
  let body = s.slice(start, end);
  let exponent = "";
  const e = /^([\d.,]+)[eE]([+-]?\d{1,3})$/.exec(body);
  if (e) [body, exponent] = [e[1], `e${e[2]}`];
  const digits = plainNumber(body.replace(/[.,]$/, ""), decimal);
  if (digits === null) return null;
  const negative = MINUS_SIGN.test(before) || MINUS_SIGN.test(after[0] ?? "") || (before.includes("(") && after.includes(")"));
  const plain = exponent ? String(Number(digits + exponent)) : digits;
  return { plain: (negative ? "-" : "") + plain, unit: after.replace(/[)\-−‒–]/g, "").trim().toLowerCase() };
}

/** Text to number, or null when it is not one. */
export function parseTypedNumber(text: string): number | null {
  const t = readTypedNumber(text);
  const n = t ? Number(t.plain) : NaN;
  return Number.isFinite(n) ? n || 0 : null;
}

/** The text a number is edited as: the region's decimal mark, no grouping, never an exponent ("1234,5", "0.0000005"). */
export function editableNumber(n: number): string {
  return numberFormat({ useGrouping: false, maximumFractionDigits: 20, numberingSystem: "latn" }).format(n || 0).replace(/−/g, "-");
}
