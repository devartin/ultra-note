import { describe, expect, it } from "vitest";
import { commonName, isMoneyPrice } from "./data";
import { chartFormat, quotePrice } from "./QuoteTile";

describe("a price as its kind is written", () => {
  it("gives a share, a fund and a coin their currency", () => {
    expect(quotePrice("EMPX:XNAS", 283.53, "USD")).toBe("$283.53");
    expect(quotePrice("BTC:CRYPTO", 132905.2, "USD")).toBe("$132,905.20");
  });
  it("never puts a dollar sign on an index: it is points", () => {
    expect(quotePrice("EMP500:INDEX", 6201.07, "USD")).toBe("6,201.07");
    expect(isMoneyPrice("EMP500:INDEX")).toBe(false);
  });
  it("never puts one on a currency pair: it is a rate, to four places", () => {
    expect(quotePrice("EURUSD:FX", 1.0768, "USD")).toBe("1.0768");
    expect(quotePrice("EURUSD:FX", 1.1, "USD")).toBe("1.1000");
  });
  it("writes a chart’s scale the same way", () => {
    expect(chartFormat("EMP500:INDEX")!(6224.3)).toBe("6,224");
    expect(chartFormat("EURUSD:FX")!(1.0768)).toBe("1.0768");
    // A share keeps the chart's own money format.
    expect(chartFormat("EMPX:XNAS")).toBeUndefined();
  });
  it("calls what stands for an index by the index’s name", () => {
    expect(commonName("SPY:ARCX")).toBe("US 500");
    expect(commonName("EMPX:XNAS")).toBe("EMPX");
  });
});
