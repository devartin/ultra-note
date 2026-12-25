import { describe, expect, it } from "vitest";
import { categoryHues } from "./categoryColor";

const cat = (id: string, group: string, color = "") => ({ id, group, color });

describe("category colours", () => {
  it("keeps the colours people chose", () => {
    const m = categoryHues([cat("rent", "Bills", "blue"), cat("food", "Bills", "orange"), cat("fun", "Fun", "purple"), cat("gifts", "Fun", "red")]);
    expect([...m.values()]).toEqual(["blue", "amber", expect.any(String), "coral"]);
  });
  it("tells the categories of a new budget apart, and the same way every time", () => {
    const list = [cat("pay", "Income", "green"), ...["rent", "power", "food", "car", "gym", "phone", "care"].map((id) => cat(id, "Needs", "blue"))];
    const m = categoryHues(list);
    expect(new Set(["rent", "power", "food", "car", "gym"].map((id) => m.get(id))).size).toBe(5);
    // Grey is what has no category yet, and coral is over: nobody is given either.
    expect([...m.values()].filter((h) => h === "slate" || h === "coral")).toEqual([]);
    expect(categoryHues(list)).toEqual(m);
    expect(m.get("pay")).toBe("green");
  });
  it("tells a 50/30/20 budget apart: setup mixes two of its colours into one group", () => {
    const list = [
      ...["rent", "power", "phone", "internet", "insurance"].map((id) => cat(id, "Needs", "blue")),
      ...["food", "car", "medical"].map((id) => cat(id, "Needs", "yellow")),
      ...["dining", "coffee", "movies"].map((id) => cat(id, "Wants", "pink")),
    ];
    const got = [...categoryHues(list).values()];
    // No two neighbours alike, and all five colours in use before one comes round again.
    expect(new Set(got.slice(0, 5)).size).toBe(5);
    got.forEach((h, i) => i && expect(h).not.toBe(got[i - 1]));
  });
  it("keeps a colour two categories of a group share by choice", () => {
    const m = categoryHues([cat("a", "Fun", "red"), cat("b", "Fun", "red"), cat("c", "Fun", "blue")]);
    expect([...m.values()]).toEqual(["coral", "coral", "blue"]);
  });
});
