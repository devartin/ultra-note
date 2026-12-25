/** The rules a typed repeat writes (lib/nlp.ts) step and read the same here as on the desktop (life/recurrence.rs). */
import { describe, expect, test } from "vitest";
import { describeRRule as describeCell } from "@/features/databases/engine/format";
import { describeRRule, nextOccurrence, occurrences } from "./recurrence";

describe("typed repeats", () => {
  test("a rule with an end has no next day after it", () => {
    expect(occurrences("FREQ=DAILY;UNTIL=20270106", "2026-12-24", 40)).toHaveLength(13);
    expect(nextOccurrence("FREQ=DAILY;UNTIL=20270106", "2027-01-05")).toBe("2027-01-06");
    expect(nextOccurrence("FREQ=DAILY;UNTIL=20270106", "2027-01-06")).toBeNull();
  });
  test("a day of the month", () => {
    expect(occurrences("FREQ=MONTHLY;BYDAY=-1FR", "2026-12-25", 4)).toEqual(["2027-01-29", "2027-02-26", "2027-03-26", "2027-04-30"]);
    expect(occurrences("FREQ=MONTHLY;BYDAY=1MO", "2027-01-04", 3)).toEqual(["2027-02-01", "2027-03-01", "2027-04-05"]);
    expect(occurrences("FREQ=MONTHLY;BYMONTHDAY=1,15", "2027-01-01", 3)).toEqual(["2027-01-15", "2027-02-01", "2027-02-15"]);
    expect(occurrences("FREQ=MONTHLY;BYMONTHDAY=-1", "2026-12-31", 2)).toEqual(["2027-01-31", "2027-02-28"]);
    expect(nextOccurrence("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1", "2027-01-01")).toBe("2027-04-01");
  });
  test("said in words", () => {
    expect(describeRRule("FREQ=MONTHLY;BYDAY=-1FR")).toBe("Last Friday of the month");
    expect(describeRRule("FREQ=MONTHLY;BYMONTHDAY=1,15")).toBe("Monthly on the 1st and 15th");
    expect(describeRRule("FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("Monthly on the last day");
    expect(describeRRule("FREQ=DAILY;UNTIL=20200106")).toBe("Every day until Jan 6");
    const cell = (rrule: string) => describeCell({ rrule, dtstart: "2026-12-24", mode: "schedule" });
    expect(cell("FREQ=MONTHLY;BYDAY=-1FR")).toBe("Last Fri of every month");
    expect(cell("FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("Every month on the last day");
    expect(cell("FREQ=WEEKLY;BYDAY=MO;UNTIL=20200106")).toMatch(/^Every week on Mon until /);
  });
});
