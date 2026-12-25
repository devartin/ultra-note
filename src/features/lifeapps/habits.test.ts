/**
 * The rules of the Habits app (habits.ts): partly done is not done, a rest day and a met weekly target ask for
 * nothing, what a row and a streak say, and what a suggestion or the form writes.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { HabitsView, HabitView, LifeAppManifest } from "@/backend/types";
import { ageInDays, couldYesterday, dayWord, formOfOption, graceText, habitHints, habitLine, isDone, marksOf, patchHabit, statusFor, streakDays, streakText, streakWords, withEntry, yesterdayEntry } from "./habits";

const habit = (p: Partial<HabitView> = {}): HabitView => ({
  id: "h", name: "Water", type: "quantity", schedule: "daily", perWeek: 3, everyN: null, time: "anytime", target: 8, unit: "glasses", cue: "", due: true, weekDone: 0, today: null, streak: 0, best: 0, rate30: 0, heat: [6, 5, 1, 5, 1], ...p,
});
const view = (...habits: HabitView[]): HabitsView => ({ habitsDatabaseId: "a", logDatabaseId: "b", due: habits.filter((h) => h.due).length, done: habits.filter((h) => h.due && isDone(h.today)).length, week: null, grace: "never_miss_twice", monthCheckins: 0, weekly: [], habits });
const entry = (status: "done" | "partial" | "skipped", value: number | null = null) => ({ rowId: "r", status, value });

describe("what counts", () => {
  test("an amount below the target is partly done, not done", () => {
    expect([statusFor(habit(), 0.5), statusFor(habit(), 8), statusFor(habit({ target: null }), 1)]).toEqual(["partial", "done", "done"]);
    const v = patchHabit(view(habit()), "h", (h) => withEntry(h, entry("partial", 5)));
    expect([v.due, v.done, v.habits[0].weekDone]).toEqual([1, 0, 1]);
    expect([patchHabit(v, "h", (h) => withEntry(h, entry("done", 8))).done, patchHabit(v, "h", (h) => withEntry(h, null)).habits[0].weekDone]).toEqual([1, 0]);
  });
  test("a skipped day asks for nothing, and taking the skip back asks again", () => {
    const skipped = patchHabit(view(habit()), "h", (h) => withEntry(h, entry("skipped")));
    expect([skipped.due, skipped.done]).toEqual([0, 0]);
    expect(patchHabit(skipped, "h", (h) => withEntry(h, null)).due).toBe(1);
  });
  test("a weekly target stays due on the day it is met, and not after", () => {
    const gym = habit({ type: "yes_no", schedule: "x_per_week", target: null, weekDone: 2 });
    const met = withEntry(gym, entry("done"));
    expect([met.weekDone, met.due]).toEqual([3, true]);
    expect(withEntry({ ...gym, weekDone: 3, due: false }, null).due).toBe(false);
  });
});

describe("words", () => {
  test("a row says what was logged of the target, never the target instead of what was logged", () => {
    expect(habitLine(habit(), null)).toBe("8 glasses");
    expect(habitLine(habit(), entry("partial", 1))).toBe("1 of 8 glasses");
    expect(habitLine(habit(), entry("done", 9.1))).toBe("9 glasses");
    expect(habitLine(habit({ target: 1.5, unit: "l" }), entry("partial", 0.75))).toBe("0.8 of 1.5 l");
    expect(habitLine(habit(), entry("done"))).toBe("8 glasses");
    expect(habitLine(habit(), entry("skipped"))).toBe("Skipped");
    expect(habitLine(habit({ type: "yes_no", schedule: "x_per_week", target: null, weekDone: 2 }), null)).toBe("2 of 3 this week");
    expect(habitLine(habit({ type: "yes_no", target: null, cue: "After lunch" }), null)).toBe("After lunch");
  });
  test("a streak says what it counts, and why it stands", () => {
    expect(["daily", "x_per_week", "weekdays", "every_n_days"].map((schedule) => streakText({ streak: 4, schedule: schedule as HabitView["schedule"] }))).toEqual(["-day streak", "-week streak", " in a row", " in a row"]);
    expect(graceText("never_miss_twice")).toBe("One missed day is forgiven. Two missed days in a row start a streak over.");
    // 1 forgiven miss between two kept days; two misses in a row; today is not over yet.
    const h = habit({ heat: [6, 5, 1, 5, 0, 1, 1, 5, 1] });
    expect(h.heat.map((_, i) => dayWord(h, i, "never_miss_twice"))).toEqual(["Before you started", "Done", "Missed, streak kept", "Done", "Not scheduled", "Missed", "Missed", "Done", "Not checked in yet"]);
    expect(dayWord(h, 2, "strict")).toBe("Missed");
  });
  test("a streak in its column, and streaks of days and weeks compared", () => {
    expect([streakWords(147, "daily"), streakWords(1, "daily"), streakWords(12, "x_per_week"), streakWords(8, "weekdays"), streakWords(0, "daily")]).toEqual(["147 days", "1 day", "12 weeks", "8 in a row", "None yet"]);
    expect(streakDays({ streak: 3, schedule: "x_per_week" })).toBeGreaterThan(streakDays({ streak: 20, schedule: "daily" }));
  });
  test("the last days as marks: today as it stands, days before the start and days off left blank", () => {
    const heat = [6, 0, 1, 2, 4, 5, 1];
    expect(marksOf(habit({ heat }))).toEqual([null, null, 0, null, 0.5, 1, 0]);
    expect(marksOf(habit({ heat, today: entry("done") })).at(-1)).toBe(1);
    expect(marksOf(habit({ heat, today: entry("skipped") })).at(-1)).toBeNull();
    expect(marksOf(habit({ heat: [5, 0] })).at(-1)).toBeNull();
    expect(marksOf(habit({ heat }), 3)).toHaveLength(3);
  });
  test("yesterday, from the record", () => {
    expect(yesterdayEntry(habit())).toEqual({ rowId: "", status: "done", value: null });
    expect(yesterdayEntry(habit({ heat: [5, 1, 1] }))).toBeNull();
    expect([couldYesterday(habit({ heat: [6, 1] })), couldYesterday(habit({ heat: [0, 1] })), couldYesterday(habit({ heat: [0, 1], schedule: "x_per_week" })), couldYesterday(habit({ heat: [1, 1] }))]).toEqual([false, false, true, true]);
    expect(ageInDays(habit())).toBe(4);
  });
});

describe("suggestions", () => {
  test("a description gives the kind, the schedule, the target and its unit", () => {
    expect(habitHints("8 glasses · daily")).toEqual({ type: "quantity", schedule: "daily", target: 8, unit: "glasses" });
    expect(habitHints("8000 steps · daily")).toEqual({ type: "count", schedule: "daily", target: 8000, unit: "steps" });
    expect(habitHints("8 h · daily")).toEqual({ type: "duration", schedule: "daily", target: 8, unit: "h" });
    expect(habitHints("yes/no · 3× week")).toEqual({ type: "yes_no", schedule: "x_per_week", perWeek: 3 });
    expect(habitHints("yes/no · weekly")).toEqual({ type: "yes_no", schedule: "x_per_week", perWeek: 1 });
    expect(habitHints("avoid · daily")).toEqual({ type: "avoid", schedule: "daily" });
    expect(habitHints(undefined)).toEqual({});
  });
  test("every suggestion of the app's setup says what it is", () => {
    const m = JSON.parse(readFileSync(new URL("../../../crates/emp-store/lifeapps/habits.json", import.meta.url), "utf8")) as LifeAppManifest;
    const options = m.steps.find((s) => s.id === "pick")!.options!;
    expect(options.length).toBeGreaterThan(10);
    for (const o of options) {
      const f = formOfOption(o);
      expect(o.description, o.label).toBeTruthy();
      expect(habitHints(o.description).type, o.label).toBeDefined();
      expect(habitHints(o.description).schedule, o.label).toBeDefined();
      if (f.type !== "yes_no" && f.type !== "avoid") expect(f.target, o.label).toBeGreaterThan(0);
    }
    expect(formOfOption(options.find((o) => o.label === "Water")!)).toMatchObject({ type: "quantity", target: 8, unit: "glasses", schedule: "daily", time: "anytime" });
  });
});
