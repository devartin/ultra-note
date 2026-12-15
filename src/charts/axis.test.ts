import { describe, expect, it } from "vitest";
import { tableFormatter, valueFormatter } from "./axis";

describe("tableFormatter", () => {
  it("keeps cents on every money row, so a table column reads at one precision", () => {
    const f = tableFormatter("money", "USD");
    expect([678.3, 1454, -815.56, 0].map(f)).toEqual(["$678.30", "$1,454.00", "−$815.56", "$0.00"]);
    // The chart's own readouts still drop cents on big amounts.
    expect(valueFormatter("money", "USD")(1454)).toBe("$1,454");
  });
  it("formats other kinds as the readouts do", () => {
    expect(tableFormatter("percent")(0.125)).toBe(valueFormatter("percent")(0.125));
    expect(tableFormatter("number")(1234.567)).toBe(valueFormatter("number")(1234.567));
    const custom = (n: number) => `${n}x`;
    expect(tableFormatter(custom)(2)).toBe("2x");
  });
});
