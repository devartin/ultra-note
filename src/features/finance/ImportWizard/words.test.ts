import { describe, expect, it } from "vitest";
import { importWords } from "./words";

const none = { add: 0, already: 0, alike: 0, transfers: 0, sorted: 0 };

describe("what an import will do, in words", () => {
  it("says only what there is to say", () => {
    expect(importWords({ ...none, add: 12, sorted: 9 })).toBe("12 new transactions to add, 9 with a category.");
    expect(importWords({ ...none, add: 1, sorted: 1 })).toBe("1 new transaction to add, with a category.");
    expect(importWords({ ...none, already: 40 })).toBe("Nothing new to add. 40 are already here and left out.");
  });
  it("calls a suggestion a suggestion", () => {
    expect(importWords({ ...none, add: 95, sorted: 83, suggested: 83 })).toBe("95 new transactions to add, 83 with a suggested category. Change what is wrong.");
    expect(importWords({ ...none, add: 10, sorted: 8, suggested: 3 })).toBe("10 new transactions to add, 8 with a category. 3 of those are suggestions: change what is wrong.");
    expect(importWords({ ...none, add: 1, sorted: 1, suggested: 1 })).toBe("1 new transaction to add, with a suggested category. Change it if it is wrong.");
  });
  it("asks for a look at what may be a duplicate", () => {
    expect(importWords({ add: 1200, already: 1, alike: 2, transfers: 1, sorted: 1300 })).toBe("1,200 new transactions to add, all with a category. 1 is already here and left out. 2 look like one you already have: check them below. 1 is a transfer between your accounts.");
  });
});
