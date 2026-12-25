/** Home's one sentence (status.ts): every state of a day, in the words a person reads. */
import { afterEach, describe, expect, test } from "vitest";
import { setDatePrefs } from "@/lib/dates";
import { span, statusFor, timeWord, type StatusEvent, type StatusInput } from "./status";

const at = (h: number, m = 0) => new Date(2026, 10, 26, h, m).getTime();
const ev = (title: string, start: number, end: number): StatusEvent => ({ title, start, end });
const base = { from: at(0), to: at(24), events: [], due: 0, late: 0, habitsLeft: 0, finished: 0 };
const say = (now: number, over: Partial<StatusInput> = {}) => {
  const s = statusFor({ ...base, now, ...over });
  return s.then ? `${s.lead} ${s.then}` : s.lead;
};

afterEach(() => setDatePrefs({ clock: 12 }));

const REVIEW = ev("Copy review", at(10, 30), at(11, 15));
const SYNC = ev("Website relaunch sync", at(15, 30), at(16, 15));
const DINNER = ev("Thanksgiving dinner", at(16), at(20));

describe("in something", () => {
  test("minutes left, then what comes after", () => {
    expect(say(at(10, 42), { events: [REVIEW, SYNC] })).toBe("33 minutes left in Copy review, then free until 3:30");
    expect(say(at(11, 14), { events: [REVIEW] })).toBe("1 minute left in Copy review, then free for the rest of the day");
    // Back to back, with less than ten minutes between.
    expect(say(at(10, 42), { events: [REVIEW, ev("1:1 with Maya", at(11, 20), at(12))] })).toBe("33 minutes left in Copy review, then 1:1 with Maya");
  });
  test("overlapping events: the one that ends first, then the one still on", () => {
    expect(say(at(16, 5), { events: [SYNC, DINNER] })).toBe("10 minutes left in Website relaunch sync, then Thanksgiving dinner until 8:00");
  });
  test("a long one says when it ends; one into tomorrow says so without a countdown", () => {
    expect(say(at(9), { events: [ev("Offsite", at(8), at(17))] })).toBe("In Offsite until 5:00, then free for the rest of the day");
    const shift = statusFor({ ...base, now: at(23), events: [ev("Night shift", at(22), at(30))] });
    expect(shift).toEqual({ lead: "In Night shift until 6:00", changesAt: null });
  });
  test("an event over the whole day is not something you are in", () => {
    expect(say(at(9), { events: [ev("Conference", at(-5), at(40))] })).toBe("Nothing planned today");
  });
  test("a very long title is cut at a word", () => {
    const s = say(at(10, 42), { events: [ev("Quarterly planning with everyone from design, research and engineering", at(10), at(11))] });
    expect(s).toBe("18 minutes left in Quarterly planning with everyone from design…, then free for the rest of the day");
  });
});

describe("between things", () => {
  test("free until the next one, and a countdown in the last hour", () => {
    expect(say(at(11, 20), { events: [REVIEW, SYNC], late: 2 })).toBe("Free until 3:30, then Website relaunch sync");
    expect(say(at(15, 5), { events: [SYNC] })).toBe("Website relaunch sync starts in 25 minutes");
    expect(say(at(15, 29, ), { events: [SYNC] })).toBe("Website relaunch sync starts now");
    expect(say(at(9), { events: [ev("Lunch", at(12), at(13))] })).toBe("Free until noon, then Lunch");
  });
  test("24-hour clock, and AM only when half a day away", () => {
    setDatePrefs({ clock: 24 });
    expect(say(at(11, 20), { events: [SYNC] })).toBe("Free until 15:30, then Website relaunch sync");
    setDatePrefs({ clock: 12 });
    expect(timeWord(at(33, 30), at(20))).toBe("9:30 AM");
    expect(timeWord(at(33, 30), at(22))).toBe("9:30");
  });
});

describe("nothing more on the calendar", () => {
  test("late and due tasks", () => {
    expect(say(at(9), { late: 2, due: 3 })).toBe("2 tasks are late, and 3 are due today");
    expect(say(at(9), { late: 1 })).toBe("1 task is late");
    expect(say(at(9), { due: 1 })).toBe("1 thing to do today, and nothing on the calendar");
    expect(say(at(12), { events: [REVIEW], due: 3 })).toBe("Free for the rest of the day, with 3 things to do");
  });
  test("a free day and an empty one", () => {
    expect(say(at(12), { events: [REVIEW] })).toBe("Free for the rest of the day");
    expect(say(at(9))).toBe("Nothing planned today");
    expect(say(at(9), { fresh: true })).toBe("Nothing planned yet. Start with one thing below.");
    expect(say(at(20), { fresh: true })).toBe("Nothing planned yet. Start with one thing below.");
    // The first task is for tomorrow: that is a plan (seen in the real Mac app).
    expect(say(at(20), { fresh: true, tomorrow: { ...REVIEW, start: REVIEW.start + 86_400_000, end: REVIEW.end + 86_400_000 } })).toMatch(/^Nothing else today\. Tomorrow starts at/);
    // The name asked for at the start is used here, once.
    expect(say(at(9), { fresh: true, name: " Maya " })).toBe("Nothing planned yet, Maya. Start with one thing below.");
  });
  test("tasks without a day are in the Inbox, as Tasks says, not among today's (newcomer: “2 things left today”, Tasks: “Nothing for today”)", () => {
    expect(say(at(9), { inbox: 2 })).toBe("Nothing due today, 2 in your Inbox");
    expect(say(at(20), { inbox: 1, fresh: true })).toBe("Nothing due today, 1 in your Inbox");
    expect(say(at(20), { inbox: 2, due: 1 })).toBe("1 thing left today");
  });
  test("the evening: what is left, then that it is done, and when tomorrow starts", () => {
    expect(say(at(19), { events: [REVIEW], due: 2, late: 1 })).toBe("3 things left today, 1 of them late");
    expect(say(at(19), { late: 1 })).toBe("1 thing left today, and it is late");
    expect(say(at(19), { habitsLeft: 2 })).toBe("2 habits left today");
    expect(say(at(21), { finished: 4 })).toBe("All done for today");
    expect(say(at(21))).toBe("Nothing else today");
    expect(say(at(21), { finished: 1, tomorrow: ev("Daily stand-up", at(33, 30), at(33, 45)) })).toBe("All done for today. Tomorrow starts at 9:30 AM with Daily stand-up");
  });
});

describe("when it reads differently", () => {
  const change = (now: number, over: Partial<StatusInput>) => statusFor({ ...base, now, ...over }).changesAt;
  test("each minute while it counts down, once when it starts to, at six, and never without a reason", () => {
    expect(change(at(10, 42) + 20_000, { events: [REVIEW] })).toBe(at(10, 43));
    expect(change(at(11, 20), { events: [SYNC] })).toBe(at(14, 30));
    expect(change(at(9), { events: [ev("Offsite", at(8), at(17))] })).toBe(at(14));
    expect(change(at(9), {})).toBe(at(18));
    expect(change(at(20), {})).toBeNull();
  });
  test("the sentence really does change at that moment, and not before", () => {
    const events = [REVIEW, SYNC, DINNER];
    let now = at(7);
    for (let n = 0; n < 400 && now < at(24); n++) {
      const s = statusFor({ ...base, now, events });
      const edges = events.flatMap((e) => [e.start, e.end]).filter((t) => t > now);
      const next = Math.min(s.changesAt ?? Infinity, ...edges);
      if (!Number.isFinite(next)) break;
      expect(next).toBeGreaterThan(now);
      expect(statusFor({ ...base, now: next - 1, events })).toMatchObject({ lead: s.lead });
      now = next;
    }
  });
  test("spans of time in words", () => {
    expect([span(1), span(60_000 * 60), span(60_000 * 61), span(60_000 * 125)]).toEqual(["1 minute", "1 hour", "1 hour 1 minute", "2 hours 5 minutes"]);
  });
});
