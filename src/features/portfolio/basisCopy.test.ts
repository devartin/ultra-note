/** The cost-basis method in words (r3-fin-basis review): labels and the rebalance planner's tax note. */
import { describe, expect, it } from "vitest";
import { basisLabel, basisSaleNote } from "./data";

describe("cost-basis copy", () => {
  it("names the method, both when accounts differ, and the setup's when there are no accounts", () => {
    expect(basisLabel(["fifo"])).toBe("first in, first out");
    expect(basisLabel(["average", "average"])).toBe("average cost");
    expect(basisLabel(["fifo", "average"])).toBe("first in, first out and average cost");
    expect(basisLabel([], "average")).toBe("average cost");
    expect(basisLabel([])).toBe("first in, first out");
  });

  it("says in plain words which shares a sale counts", () => {
    expect(basisSaleNote(["fifo"])).toBe("The tax estimate assumes your oldest shares are sold first (first in, first out).");
    expect(basisSaleNote(["average"])).toBe("The tax estimate assumes each share sold costs the average price you paid (average cost).");
    expect(basisSaleNote(["fifo", "average"])).toContain("each account's method");
    // No taxable account: the method chosen in setup, not FIFO.
    expect(basisSaleNote([], "average")).toContain("average price you paid");
  });
});
