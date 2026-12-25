/**
 * What the quick-add fields read out of a sentence: dates and repeats, with no word left hanging and none taken that
 * was only a word ("sun cream", "Ask April"). Thursday, 26 November 2026.
 */
import { describe, expect, test } from "vitest";
import { describeRecurrence, parseNatural, toRrule } from "./nlp";

const REF = new Date(2026, 10, 26, 10, 0);
const iso = (d?: Date) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null);
const at = (d?: Date) => (d ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` : null);
const read = (s: string) => {
  const r = parseNatural(s, REF);
  return [r.title, iso(r.start), r.hasTime ? at(r.start) : null, r.recurrence ? toRrule(r.recurrence) : null];
};

describe("a day by its name with a bare hour", () => {
  test.each([
    ["Dentist Friday at 3", "Dentist", "2026-11-27", "15:00"],
    ["Dentist on Monday at 5 with Jonas", "Dentist with Jonas", "2026-11-30", "17:00"],
    ["Dentist tomorrow at 3", "Dentist", "2026-11-27", "15:00"],
    ["Pick up the kids at 5", "Pick up the kids", "2026-11-26", "17:00"],
  ])("%s", (s, title, day, time) => {
    expect(read(s).slice(0, 3)).toEqual([title, day, time]);
  });
});

describe("words that only look like dates stay words", () => {
  test.each([
    "buy sun cream",
    "Sat down with Bob",
    "march to the store",
    "Ask April for the file",
    "Watch Friday Night Lights",
    "Buy March issue of Wired",
    "Call May about the lease",
    "Walk in the sun",
    "Reply to April",
    "Buy a second monitor",
    "Order Black Friday deals",
    "Plan Good Friday lunch",
    "Print Monday's slides",
    "Finish today's report",
    "Write weekly report",
    "Read the daily news",
    "Read notes from Friday",
  ])("%s", (s) => {
    expect(read(s)).toEqual([s, null, null, null]);
  });
});

describe("the word that joins a date goes with it", () => {
  test.each([
    ["Finish report by Friday", "Finish report", "2026-11-27", null],
    ["Report due Friday", "Report", "2026-11-27", null],
    ["Report due on Friday", "Report", "2026-11-27", null],
    ["Pack before Monday", "Pack", "2026-11-30", null],
    ["Launch on Dec 24", "Launch", "2026-12-24", null],
    ["Reply to Mark at noon", "Reply to Mark", "2026-11-26", "12:00"],
    ["Renew passport in March", "Renew passport", "2027-03-01", null],
    ["Call the bank tomorrow 3pm", "Call the bank", "2026-11-27", "15:00"],
    ["Hotel from Dec 3 to Dec 5", "Hotel", "2026-12-03", null],
    ["Lunch with Ann on wed", "Lunch with Ann", "2026-12-02", null],
    ["Meet April on friday at 3pm", "Meet April", "2026-11-27", "15:00"],
    ["Call mum fri", "Call mum", "2026-11-27", null],
    ["Long run sat", "Long run", "2026-11-28", null],
  ])("%s", (s, title, day, time) => {
    expect(read(s)).toEqual([title, day, time, null]);
  });
});

describe("a date typed alone is a date", () => {
  test.each([
    ["sat", "2026-11-28"],
    ["sun", "2026-11-29"],
    ["wed", "2026-12-02"],
    ["march", "2027-03-01"],
    ["may", "2027-05-01"],
    ["3 may", "2027-05-03"],
    ["next fri", "2026-12-04"],
    ["tomorrow", "2026-11-27"],
    ["in 3 weeks", "2026-12-17"],
  ])("%s", (s, day) => {
    expect(iso(parseNatural(s, REF).start)).toBe(day);
  });
});

describe("repeats", () => {
  test.each([
    ["Pay rent every month", "Pay rent", "2026-11-26", null, "FREQ=MONTHLY"],
    ["Pay rent every month on the 1st", "Pay rent", "2026-12-01", null, "FREQ=MONTHLY"],
    ["Water plants every monday", "Water plants", "2026-11-30", null, "FREQ=WEEKLY;BYDAY=MO"],
    ["Water plants every other week", "Water plants", "2026-11-26", null, "FREQ=WEEKLY;INTERVAL=2"],
    ["Change sheets every other day", "Change sheets", "2026-11-26", null, "FREQ=DAILY;INTERVAL=2"],
    ["Gym every mon and wed", "Gym", "2026-11-30", null, "FREQ=WEEKLY;BYDAY=MO,WE"],
    ["Gym every mon, wed and fri", "Gym", "2026-11-27", null, "FREQ=WEEKLY;BYDAY=MO,WE,FR"],
    ["Gym every mon and wed at 6pm", "Gym", "2026-11-30", "18:00", "FREQ=WEEKLY;BYDAY=MO,WE"],
    ["Standup every weekday at 9:30", "Standup", "2026-11-27", "9:30", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"],
    ["Take vitamins daily", "Take vitamins", "2026-11-26", null, "FREQ=DAILY"],
    ["Back up the laptop weekly", "Back up the laptop", "2026-11-26", null, "FREQ=WEEKLY"],
    ["Pay the gardener monthly", "Pay the gardener", "2026-11-26", null, "FREQ=MONTHLY"],
    ["Clean the oven every weekend", "Clean the oven", "2026-11-28", null, "FREQ=WEEKLY;BYDAY=SA,SU"],
    ["Meditate every morning", "Meditate", "2026-11-27", "9:00", "FREQ=DAILY"],
    ["Stretch every evening", "Stretch", "2026-11-26", "19:00", "FREQ=DAILY"],
  ])("%s", (s, title, day, time, rule) => {
    expect(read(s)).toEqual([title, day, time, rule]);
  });
  test("said in words", () => {
    expect(describeRecurrence(parseNatural("Gym every mon and wed", REF).recurrence!)).toBe("Every Mon, Wed");
    expect(describeRecurrence(parseNatural("Clean every weekend", REF).recurrence!)).toBe("Every weekend");
  });
});
