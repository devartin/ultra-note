/** The Task / Note / Expense choice (captureKind.ts) over the real capture grammar. */
import { describe, expect, test, vi } from "vitest";
import { parseCapture } from "@/features/search/capture";
import { exampleExpense, kindOf, readAs } from "./captureKind";

vi.mock("@/backend", () => ({ api: {}, default: {}, listen: () => () => undefined }));

const REF = new Date(2026, 10, 26, 10, 30);

describe("capture kinds", () => {
  test("left alone, the choice follows what is typed", () => {
    const kind = (t: string) => kindOf(readAs(t, null, (x) => parseCapture(x, REF, { plain: true, money: true }))!);
    expect(kind("water the plants")).toBe("task");
    expect(kind("-12.50 coffee")).toBe("money");
    expect(kind("−12.50")).toBe("money");
    expect(kind("n gate code 4417")).toBe("note");
    expect(readAs("   ", null, () => null)).toBeNull();
  });

  test("an amount of money is an expense without its minus sign, once Money is there (newcomer: “$12 lunch” became a task)", () => {
    const read = (t: string, money = true) => readAs(t, null, (x) => parseCapture(x, REF, { plain: true, money }), money);
    expect(read("$12 lunch")).toMatchObject({ kind: "money", amount: "-12", payee: "lunch" });
    expect(read("€ 7,50 croissants")).toMatchObject({ kind: "money", amount: "-7.50", payee: "croissants" });
    expect(read("12.50 coffee")).toMatchObject({ kind: "money", amount: "-12.50", payee: "coffee" });
    expect(read("1,250.00 rent")).toMatchObject({ kind: "money", amount: "-1250.00", payee: "rent" });
    // A plain number is a number of things, a time is a time, and words stay words.
    for (const t of ["12 roses for mum", "2 eggs", "9:30 dentist", "1.5 km run", "$ales report", "$12"]) expect(read(t)?.kind, t).toBe("task");
    expect(read("$12 lunch", false)?.kind).toBe("task");
  });

  test("the example is written as the region writes amounts, and reads back as one", () => {
    expect(exampleExpense("en-US")).toBe("12.50 coffee");
    expect(exampleExpense("de-DE")).toBe("12,50 coffee");
    expect(readAs(exampleExpense("de-DE"), "money", (x) => parseCapture(x, REF, { plain: true, money: true }))).toMatchObject({ kind: "money", amount: "-12.50" });
  });

  test("a chosen kind reads the line as that, whatever it looks like", () => {
    const read = (t: string, k: "task" | "note" | "money") => readAs(t, k, (x) => parseCapture(x, REF, { plain: true, money: true }));
    expect(read("gate code 4417", "note")).toEqual({ kind: "note", text: "gate code 4417" });
    expect(read("n gate code 4417", "note")).toEqual({ kind: "note", text: "gate code 4417" });
    expect(read("-12.50 coffee", "note")).toEqual({ kind: "note", text: "-12.50 coffee" });
    expect(read("water the plants", "task")).toMatchObject({ kind: "task", title: "water the plants" });
    expect(read("-3 kg by June", "task")?.kind).toBe("task");
    for (const t of ["12.50 coffee", "$12.50 coffee", "coffee 12.50", "coffee $12.50", "-12.50 coffee"]) expect(read(t, "money"), t).toMatchObject({ kind: "money", amount: "-12.50", payee: "coffee" });
    expect(read("+250 refund", "money")).toMatchObject({ kind: "money", amount: "250" });
    expect(read("coffee", "money")).toMatchObject({ kind: "error", target: "money" });
  });
});
