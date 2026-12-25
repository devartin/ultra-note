/** How Investments says its figures: a return by how long it has been running, chart days, and why a chart is empty. */
import { dayText } from "@/lib/dates";
import type { PortfolioImportKind, PortfolioImportPreview, PortfolioSummary } from "@/backend/types";
import { periodReturn } from "../finance/shared/definitions";
import { dayLabel, daysBetween, fmtPct } from "../finance/shared/format";

export interface ReturnWords {
  /** "+7.5%", or null while there is nothing to say yet. */
  value: string | null;
  /** "a year" once the money has been in for a year. */
  yearly: boolean;
  /** What the figure covers, or why it is not there yet. */
  note: string;
}

/**
 * The return since the first money went in. A yearly rate says nothing in the first year ("+22,814% a year" the day
 * after a purchase), so until then it is the gain of the whole time, with the day it began.
 */
export function returnSince(annual: number | undefined, since: string | undefined, today: string): ReturnWords {
  if (!since) return { value: null, yearly: false, note: "" };
  const days = daysBetween(since, today);
  if (days < 1) return { value: null, yearly: false, note: "Your return appears tomorrow" };
  if (annual === undefined) return { value: null, yearly: false, note: `Since ${dayLabel(since)}` };
  const r = periodReturn(annual, days / 365);
  return { value: fmtPct(r.value, 1, true), yearly: r.annualised, note: r.annualised ? "" : `Since ${dayLabel(since)}` };
}

/** Why there is no line to draw yet. */
export function emptyChart(s: Pick<PortfolioSummary, "since" | "holdings"> | undefined, today: string): string {
  if (s?.since && daysBetween(s.since, today) < 1) return "Your chart starts tomorrow.";
  const priced = !!s?.holdings.some((h) => h.price !== null && h.price !== undefined);
  return priced ? "No price history for this range yet." : "No price history for this range yet. It fills in when market data can be reached.";
}

/**
 * Chart days in words, remembered per point: formatting a date builds a formatter, which made scrubbing crawl. The
 * points are midnight UTC of a calendar day, so they are read in UTC: in the Americas they were a day early.
 */
function dayWords(opts: Intl.DateTimeFormatOptions): (v: unknown) => string {
  const seen = new Map<number, string>();
  return (v) => {
    const ms = Number(v);
    let s = seen.get(ms);
    if (s === undefined) {
      if (seen.size > 5000) seen.clear();
      seen.set(ms, (s = dayText(new Date(ms), { ...opts, timeZone: "UTC" })));
    }
    return s;
  };
}
export const chartDay = dayWords({ month: "short", day: "numeric" });
export const chartMonth = dayWords({ month: "short", year: "numeric" });
export const chartFullDay = dayWords({ month: "short", day: "numeric", year: "numeric" });

/** Asset classes as anybody would say them. The stored names stay (the backend matches on them). */
const CLASS_LABEL: Record<string, string> = {
  "US equity": "US stocks",
  "Intl developed": "International stocks",
  Emerging: "Emerging markets",
  Bonds: "Bonds",
  "Inflation-linked": "Inflation-protected bonds",
  REIT: "Real estate funds",
  Cash: "Cash",
  Crypto: "Crypto",
  Other: "Other",
};
export const classLabel = (cls: string): string => CLASS_LABEL[cls] ?? cls;
/** The same inside a sentence: "18% international stocks", "US stocks". */
export const classInline = (cls: string): string => classLabel(cls).replace(/^(?!US )\p{Lu}/u, (x) => x.toLowerCase());
/** "emerging markets and crypto", with a capital when it opens the sentence. */
export const classList = (list: readonly string[]): string => {
  const words = list.map(classInline);
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
};

/** The backend's notes on a plan, said as the screen says things: what one account has no fund for is one sentence, not one each. */
export function sayNotes(notes: readonly string[]): string[] {
  const missing = /^Your (.+) has no fund for (.+), so that part is left for your other accounts$/;
  const by = new Map<string, string[]>();
  const out: string[] = [];
  for (const n of notes) {
    const m = missing.exec(n);
    if (!m) out.push(sayClasses(n));
    else if (by.has(m[1])) by.get(m[1])!.push(m[2]);
    else {
      by.set(m[1], [m[2]]);
      out.push(m[1]);
    }
  }
  return out.map((n) => (by.has(n) ? `Your ${n} has no fund for ${classList(by.get(n)!)}, so ${by.get(n)!.length === 1 ? "that part is" : "those parts are"} left for your other accounts` : n));
}

/** A sentence of the backend's with the stored class names in it ("no fund for Intl developed"), said the same way. */
export function sayClasses(note: string): string {
  return note.replace(/\bfor (US equity|Intl developed|Emerging|Inflation-linked|REIT|Crypto|Bonds|Cash|Other)\b/g, (_, c: string) => `for ${classInline(c)}`);
}

/** The index a chart compares with, by its name: on desktop the fund that follows it has a ticker nobody calls it by. */
export const benchName = (symbol: string): string => ({ "SPY:ARCX": "US 500", "EMP500:INDEX": "US 500", "QQQ:XNAS": "US Tech 100" })[symbol] ?? symbol.split(":")[0];

/** A stored split ratio (new shares per old one) as the two numbers it was written with: 10 is [10, 1], 0.33333333 is [1, 3], 1.5 is [3, 2]. */
export function splitOf(ratio: number): [number, number] {
  for (let old = 1; old <= 1000; old++) {
    const neu = Math.round(ratio * old);
    if (neu > 0 && Math.abs(neu / old - ratio) <= 1e-8) return [neu, old];
  }
  return [ratio, 1];
}

/** "10 shares for every 1", as the start of a sentence about what was held. */
export const splitWords = (neu: number, old: number): string => `${neu.toLocaleString()} new ${neu === 1 ? "share" : "shares"} for every ${old === 1 ? "share" : `${old.toLocaleString()} shares`}`;

/** Brokers whose files are understood as they are; a sheet of one's own goes into an account called Brokerage. */
export const BROKER_NAME: Record<PortfolioImportPreview["broker"], string> = { fidelity: "Fidelity", schwab: "Schwab", vanguard: "Vanguard", robinhood: "Robinhood", trading212: "Trading 212", interactive_brokers: "Interactive Brokers", other: "Brokerage" };

/** What an entry of a broker's file becomes. */
export const IMPORT_LABEL: Record<PortfolioImportKind, string> = { buy: "Buy", sell: "Sell", dividend: "Dividend", interest: "Interest", reinvest: "Reinvested dividend", fee: "Fee or tax", deposit: "Cash added", withdraw: "Cash withdrawn", split: "Stock split", opening: "Shares moved in" };

/** The prices set by hand for `symbol` as points of a chart, per share of today: a split since then divides them. */
export function ownPoints(txns: readonly { id: string; date: string; type: string; symbol: string; qty: number | null; price: number | null }[], symbol: string): { t: number; price: number }[] {
  const mine = txns.filter((t) => t.symbol === symbol);
  // One split a day, however many accounts it was recorded in; on the day of a price, the one recorded first came first.
  const splits = new Map(mine.filter((t) => t.type === "split" && t.qty).map((t) => [t.date, t]));
  return mine
    .filter((t) => t.type === "price" && t.price)
    .map((t) => ({ t: Date.parse(`${t.date}T00:00:00Z`), price: [...splits.values()].reduce((p, x) => (x.date > t.date || (x.date === t.date && x.id > t.id) ? p / x.qty! : p), t.price!) }))
    .sort((a, b) => a.t - b.t);
}

/** The type of a new account by its name in the broker's file: a Roth IRA imported as a taxable account would be taxed on every sale. */
export function accountTypeOf(name: string): string {
  const n = name.toLowerCase();
  if (/\broth\b/.test(n)) return "roth_ira";
  if (/401\s*\(?k/.test(n)) return "401k";
  if (/403\s*\(?b/.test(n)) return "403b";
  if (/\bhsa\b|health savings/.test(n)) return "hsa";
  if (/\b529\b|college|education/.test(n)) return "529";
  if (/\bira\b|rollover/.test(n)) return "ira";
  if (/pension/.test(n)) return "pension";
  if (/crypto/.test(n)) return "crypto";
  return "taxable";
}
