import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocRow } from "./data";
import { nextSteps, taxSentence, type Due } from "./sentence";

const due = (period: string, date: string, status: string, suggested = "0"): Due => ({ period, date, status, suggested });
const base = { year: 2026, today: "2026-11-26", balance: 1292, due: [] as Due[], needsLastYear: false, borrowed: null, stale: false };
const doc = (name: string, expected: string | null, status = "expected") => ({ id: name, name, expected, status, issuer: "", purpose: "", notes: "" }) as unknown as DocRow;

// A date near today needs no year ("Jan 15"), so today is fixed.
beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-11-26T12:00:00") }));
afterEach(() => void vi.useRealTimers());

describe("the first sentence of Taxes", () => {
  it("says what is late before anything else", () => {
    expect(taxSentence({ ...base, due: [due("Q3", "2026-09-15", "late", "900"), due("Q4", "2027-01-15", "upcoming", "900")] })).toEqual(["The Q3 payment of ", 900, " is late."]);
  });
  it("says the next payment, or that there is none until the return", () => {
    expect(taxSentence({ ...base, due: [due("Q4", "2027-01-15", "upcoming", "450.40")] })).toEqual(["Your next payment is ", 450.4, " by Jan 15."]);
    expect(taxSentence({ ...base, due: [due("Q4", "2027-01-15", "upcoming")] })).toEqual(["Nothing to pay until Apr 15, 2027."]);
    expect(taxSentence({ ...base, balance: -1778 })).toEqual(["Nothing to pay. Your refund comes after you file, by Apr 15, 2027."]);
  });
  it("does not promise nothing is due while last year's tax is unknown", () => {
    expect(taxSentence({ ...base, needsLastYear: true, due: [due("Q4", "2027-01-15", "upcoming")] })[0]).toMatch(/^Add last year’s tax/);
  });
  it("owns up to rules borrowed from another year", () => {
    expect(taxSentence({ ...base, borrowed: "Using 2026 rules until 2027 figures are added" })[0]).toMatch(/first guess/);
  });
});

describe("what is next", () => {
  const o = { year: 2026, today: "2027-02-20", due: [], docs: [doc("W-2", "2027-01-31"), doc("1099-INT", "2027-02-28"), doc("Last year’s tax return", null)], noReceipt: 2, selfEmployed: false, paid: true };
  it("puts late forms first, then what can be done now, then the dates", () => {
    expect(nextSteps(o).map((x) => [x.key, x.late ?? false])).toEqual([["late-docs", true], ["receipts", false], ["docs", false], ["file", false]]);
    expect(nextSteps(o)[2].words).toEqual(["1 document still to come"]);
  });
  it("gives no row to a quarter with nothing to pay", () => {
    expect(nextSteps({ ...o, docs: [], noReceipt: 0, due: [due("Q4", "2027-03-15", "upcoming")] }).map((x) => x.key)).toEqual(["file"]);
  });
});
