/** Repeats as people type them: which day, where they end, how they count (power-day#1). Reference: Thu 2026-12-24, 10:00. */
import { describe, expect, test } from "vitest";
import { describeRecurrence, parseNatural, repeatMode, toRrule } from "./nlp";

const REF = new Date(2026, 11, 24, 10, 0);
const day = (d?: Date) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null);
const read = (s: string) => {
  const r = parseNatural(s, REF);
  return { title: r.title, day: day(r.start), time: r.hasTime ? r.start!.getHours() : null, rule: r.recurrence ? toRrule(r.recurrence) : null, words: r.recurrence ? describeRecurrence(r.recurrence, REF) : null, end: day(r.end) };
};

describe("a repeat is read whole, before any date", () => {
  test.each([
    // typed, title, first day, hour, rule, in words
    ["gym every other day at 7am until march", "gym", "2026-12-25", 7, "FREQ=DAILY;INTERVAL=2;UNTIL=20270301", "Every 2 days until Mar 1"],
    ["take pills every day for 2 weeks", "take pills", "2026-12-24", null, "FREQ=DAILY;UNTIL=20270106", "Every day until Jan 6"],
    ["review budget last friday of every month", "review budget", "2026-12-25", null, "FREQ=MONTHLY;BYDAY=-1FR", "Last Friday of every month"],
    ["team lunch first monday of the month", "team lunch", "2027-01-04", null, "FREQ=MONTHLY;BYDAY=1MO", "First Monday of every month"],
    ["pay rent every 1st", "pay rent", "2027-01-01", null, "FREQ=MONTHLY;BYMONTHDAY=1", "Every month on the 1st"],
    ["pay staff every 1st and 15th", "pay staff", "2027-01-01", null, "FREQ=MONTHLY;BYMONTHDAY=1,15", "Every month on the 1st and 15th"],
    ["pay the card on the 24th of every month", "pay the card", "2026-12-24", null, "FREQ=MONTHLY;BYMONTHDAY=24", "Every month on the 24th"],
    ["close the books last day of every month", "close the books", "2026-12-31", null, "FREQ=MONTHLY;BYMONTHDAY=-1", "Every month on the last day"],
    ["back up every 31st", "back up", "2026-12-31", null, "FREQ=MONTHLY;BYMONTHDAY=-1", "Every month on the last day"],
    ["bins every 2nd tuesday", "bins", "2026-12-29", null, "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU", "Every 2 weeks on Tue"],
    ["book club every last friday at 7pm", "book club", "2026-12-25", 19, "FREQ=MONTHLY;BYDAY=-1FR", "Last Friday of every month"],
    ["water the lawn every second day", "water the lawn", "2026-12-24", null, "FREQ=DAILY;INTERVAL=2", "Every 2 days"],
    ["deep clean every 3rd week until july", "deep clean", "2026-12-24", null, "FREQ=WEEKLY;INTERVAL=3;UNTIL=20270701", "Every 3 weeks until Jul 1"],
    ["send invoices first of every month", "send invoices", "2027-01-01", null, "FREQ=MONTHLY;BYMONTHDAY=1", "Every month on the 1st"],
    ["submit expenses every quarter", "submit expenses", "2026-12-24", null, "FREQ=MONTHLY;INTERVAL=3", "Every 3 months"],
    ["clean the filter every fortnight", "clean the filter", "2026-12-24", null, "FREQ=WEEKLY;INTERVAL=2", "Every 2 weeks"],
    ["water ferns every 3 days after completion", "water ferns", "2026-12-24", null, "FREQ=DAILY;INTERVAL=3", "Every 3 days after it’s done"],
    ["physio every monday 10 times", "physio", "2026-12-28", null, "FREQ=WEEKLY;BYDAY=MO;UNTIL=20270301", "Every Monday until Mar 1"],
    ["yoga every tue and thu for 3 weeks", "yoga", "2026-12-24", null, "FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270113", "Every Tue, Thu until Jan 13"],
    ["stretch daily until friday", "stretch", "2026-12-24", null, "FREQ=DAILY;UNTIL=20261225", "Every day until Dec 25"],
    ["practice every weekday until the end of january", "practice", "2026-12-24", null, "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20270131", "Every weekday until Jan 31"],
    ["save receipts every week until 2028", "save receipts", "2026-12-24", null, "FREQ=WEEKLY;UNTIL=20280101", "Every week until Jan 1, 2028"],
    ["swim every friday from jan 4", "swim", "2027-01-08", null, "FREQ=WEEKLY;BYDAY=FR", "Every Friday"],
    ["swim every friday from jan 4 until feb 1", "swim", "2027-01-08", null, "FREQ=WEEKLY;BYDAY=FR;UNTIL=20270201", "Every Friday until Feb 1"],
    // One that has passed is the next one, never late from its first day
    ["birthday dad every year on 10 dec", "birthday dad", "2027-12-10", null, "FREQ=YEARLY", "Every year"],
    ["birthday mum every year on 14 may", "birthday mum", "2027-05-14", null, "FREQ=YEARLY", "Every year"],
    ["clean gutters every 6 months", "clean gutters", "2026-12-24", null, "FREQ=MONTHLY;INTERVAL=6", "Every 6 months"],
    ["stand up every mon, wed and fri at 9", "stand up", "2026-12-25", 9, "FREQ=WEEKLY;BYDAY=MO,WE,FR", "Every Mon, Wed, Fri"],
    ["read 20 pages every evening", "read 20 pages", "2026-12-24", 19, "FREQ=DAILY", "Every day"],
  ])("%s", (typed, title, first, time, rule, words) => {
    expect(read(typed)).toEqual({ title, day: first, time, rule, words, end: null });
  });

  test("counted from the day it is ticked", () => {
    expect(repeatMode(parseNatural("water ferns every 3 days after completion", REF).recurrence!)).toBe("completion");
    expect(repeatMode(parseNatural("water ferns every 3 days after I finish it", REF).recurrence!)).toBe("completion");
    expect(repeatMode(parseNatural("water ferns every 3 days", REF).recurrence!)).toBe("schedule");
  });

  test("words that are no ending stay in the title", () => {
    expect(read("water plants every day until christmas is over")).toMatchObject({ title: "water plants until christmas is over", rule: "FREQ=DAILY" });
    expect(read("feed the cat every day after dinner")).toMatchObject({ title: "feed the cat after dinner", rule: "FREQ=DAILY" });
    // Before the repeat it is the length of the thing itself.
    expect(read("book a cabin for 2 weeks every year")).toMatchObject({ title: "book a cabin for 2 weeks", rule: "FREQ=YEARLY" });
    expect(read("thank every 1st place winner")).toMatchObject({ title: "thank every 1st place winner", day: null, rule: null });
  });

  test("how long is not when", () => {
    expect(read("book a hotel for 2 weeks")).toMatchObject({ title: "book a hotel for 2 weeks", day: null });
  });

  test("a time range on a repeat keeps its hours, and an end is not a range of days", () => {
    const r = parseNatural("shift every monday 9am-5pm until march", REF);
    expect([r.title, day(r.start), r.start?.getHours(), day(r.end), r.end?.getHours(), toRrule(r.recurrence!)]).toEqual(["shift", "2026-12-28", 9, "2026-12-28", 17, "FREQ=WEEKLY;BYDAY=MO;UNTIL=20270301"]);
  });

  test("day first regions: until 1/3 is 1 March", () => {
    const r = parseNatural("gym every day until 1/3", REF, { dayFirst: true });
    expect([r.title, toRrule(r.recurrence!)]).toEqual(["gym", "FREQ=DAILY;UNTIL=20270301"]);
    expect(toRrule(parseNatural("gym every day until 1.3.", REF).recurrence!)).toBe("FREQ=DAILY;UNTIL=20270301");
  });
});
