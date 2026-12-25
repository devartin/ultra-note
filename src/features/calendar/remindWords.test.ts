import { describe, expect, test } from "vitest";
import { nextOccurrence } from "@/features/lifeapps/engine/recurrence";
import { clockOf, nextClock, repeatFrom, repeatKeyOf } from "./remindRules";
import { readRemind, remindAt, remindNote } from "./remindWords";

const now = new Date(2026, 11, 24, 15, 10);

describe("the words that ask for a reminder", () => {
  test.each([
    ["remind me to call mum at 5pm", "call mum at 5pm"],
    ["Remind me about the dentist on friday", "the dentist on friday"],
    ["please remind me that rent is due tomorrow", "rent is due tomorrow"],
    ["remind me tomorrow at 5pm to call mum", "call mum tomorrow at 5pm"],
    ["remind me in 20 minutes to check the oven", "check the oven in 20 minutes"],
    ["remind me every friday to send the timesheet", "send the timesheet every friday"],
    ["remind me to ", ""],
  ])("%s", (text, rest) => expect(readRemind(text, now)).toBe(rest));

  test.each(["call mum at 5pm", "remind mum to call", "remind me what to buy", "remind me about this", "reminder for the team", "remind me"])("%s is not one", (text) => expect(readRemind(text, now)).toBeNull());
});

describe("when a typed task reminds", () => {
  const at = (h: number, m = 0, d = 24) => new Date(2026, 11, d, h, m);
  test("at its time, asked or not", () => {
    expect(remindAt({ start: at(17), hasTime: true }, now)).toEqual(at(17));
    expect(remindNote({ start: at(17), hasTime: true }, now)).toBe("reminds you");
  });
  test("a day without a time only when asked, at nine", () => {
    expect(remindAt({ start: at(12, 0, 25), hasTime: false }, now)).toBeNull();
    expect(remindNote({ start: at(12, 0, 25), hasTime: false }, now)).toBeNull();
    expect(remindAt({ start: at(12, 0, 25), hasTime: false, remind: true }, now)).toEqual(at(9, 0, 25));
    expect(remindNote({ start: at(12, 0, 25), hasTime: false, remind: true }, now)).toBe("reminds you at 9:00 AM");
  });
  test("later today when nine has gone", () => expect(remindAt({ start: at(12), hasTime: false, remind: true }, now)).toEqual(at(16)));
  test("without a day it says what is missing; a time that has passed says so", () => {
    expect(remindNote({ hasTime: false, remind: true }, now)).toBe("Add a day or time to be reminded");
    expect(remindNote({ hasTime: false }, now)).toBeNull();
    expect(remindNote({ start: at(9), hasTime: true, remind: true }, now)).toBe("That time has passed, no reminder");
  });
});

describe("how often a reminder comes back", () => {
  const at = new Date(2026, 11, 26, 7, 30); // a Saturday
  test("each choice is a rule that reads back as itself", () => {
    for (const key of ["day", "weekdays", "week", "month"] as const) expect(repeatKeyOf(repeatFrom(key, at)!.repeat)).toBe(key);
    expect(repeatFrom("never", at)).toBeNull();
    expect(repeatKeyOf(undefined)).toBe("never");
  });
  test("weekdays start on the Monday", () => expect(repeatFrom("weekdays", at)!.repeat.dtstart).toBe("2026-12-28T07:30"));
  test("the last days of a month are never left out", () => {
    const next = (day: string) => {
      const d = new Date(`${day}T08:00`);
      return nextOccurrence(repeatFrom("month", d)!.repeat.rrule, day);
    };
    expect(next("2027-01-31")).toBe("2027-02-28");
    expect(next("2027-01-30")).toBe("2027-02-28");
    expect(next("2027-03-30")).toBe("2027-04-30");
    expect(next("2027-01-29")).toBe("2027-02-28");
    expect(next("2027-01-15")).toBe("2027-02-15");
  });
  test("a plain monthly or yearly rule leaves out the months without its day", () => {
    expect([nextOccurrence("FREQ=MONTHLY", "2027-01-31"), nextOccurrence("FREQ=MONTHLY", "2027-01-15"), nextOccurrence("FREQ=YEARLY", "2028-02-29"), nextOccurrence("FREQ=MONTHLY;INTERVAL=2", "2026-12-31")]).toEqual(["2027-03-31", "2027-02-15", "2032-02-29", "2027-08-31"]);
  });
  test("the rule is on the clock of Settings, and reads back on this one", () => {
    // 11 PM on a Friday in Los Angeles is Saturday in Tokyo: there the first weekday is the Monday.
    const t = new Date(Date.UTC(2026, 11, 26, 7, 0));
    expect(repeatFrom("day", t, "Asia/Tokyo")!.repeat.dtstart).toBe("2026-12-26T16:00");
    expect(repeatFrom("weekdays", t, "Asia/Tokyo")!.repeat.dtstart).toBe("2026-12-28T16:00");
    const zone = "Asia/Tokyo";
    const morning = new Date(2026, 11, 24, 7, 30);
    expect(clockOf(repeatFrom("day", morning, zone)!.repeat, zone)).toBe("07:30");
    expect(clockOf(repeatFrom("day", morning)!.repeat)).toBe("07:30");
  });
  test("a clock time is today or tomorrow", () => {
    expect(nextClock("16:00", now)).toEqual(new Date(2026, 11, 24, 16));
    expect(nextClock("08:00", now)).toEqual(new Date(2026, 11, 25, 8));
  });
});
