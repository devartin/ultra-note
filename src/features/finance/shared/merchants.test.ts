import { describe, expect, it } from "vitest";
import { recognise } from "./merchants";

/** The same cases as Rust `emp_finance::merchants::tests::what_banks_really_print`. */
describe("well-known shops and words", () => {
  it.each([
    ["NETFLIX.COM 866-579-7172 CA", "Netflix", "Subscriptions"],
    ["SPOTIFY USA 4029357733 CA", "Spotify", "Subscriptions"],
    ["DD DOORDASH CHIPOTLE 855-973-1040 CA", "DoorDash", "Dining out"],
    ["MTA*NYCT PAYGO", "MTA", "Transportation"],
    ["VERIZON WRLS D2150-01 NY", "Verizon", "Phone"],
    ["SHELL OIL 57444321", "Shell", "Fuel"],
    ["TRADER JOE'S #552 BROOKLYN NY", "Trader Joe's", "Groceries"],
    ["UBER *EATS HELP.UBER.COM CA", "Uber Eats", "Dining out"],
    ["UBER *TRIP", "Uber", "Transportation"],
    ["AMZN Mktp US*2K3AB1CD0", "Amazon", "Shopping"],
    ["CITY DENTAL GROUP", undefined, "Medical"],
  ])("%s", (raw, name, category) => {
    const hit = recognise(raw, false);
    expect([hit?.name, hit?.categories[0]]).toEqual([name, category]);
  });
  it("does not guess inside words or the wrong way", () => {
    for (const raw of ["PARENT TEACHER ASSOC", "SHELLFISH SHACK", "PAYROLL SERVICES LLC", ""]) expect(recognise(raw, false)).toBeNull();
    expect(recognise("ACME CORP PAYROLL PPD ID: 9111", true)?.categories[0]).toBe("Paycheck");
  });
  it("follows the person's changes", () => {
    expect(recognise("NETFLIX.COM", false, { netflix: "Fun" })?.categories).toEqual(["Fun"]);
    expect(recognise("SPOTIFY USA", false, { spotify: null })).toEqual({ name: "Spotify", categories: [] });
  });
});
