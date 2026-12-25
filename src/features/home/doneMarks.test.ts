/** Today's ticks for the day band (doneMarks.ts). */
import { describe, expect, test, vi } from "vitest";
import type { HabitView } from "@/backend/types";
import { doneThings, habitDone, marksOf, withMark } from "./doneMarks";

vi.mock("@/backend", () => ({ api: {}, default: {} }));

const habit = (id: string, time: HabitView["time"], status: "done" | "partial" | "skipped" | null) => ({ id, name: `Habit ${id}`, time, today: status ? { rowId: "r", status, value: null } : null }) as HabitView;
const H = 3_600_000;

describe("done marks", () => {
  test("only today's are read, and anything unreadable is nothing", () => {
    const raw = { day: "2026-11-26", at: { a: 10, b: "x", c: 30 }, names: { a: "Call mum", c: 7 } };
    expect(marksOf(raw, "2026-11-26")).toEqual({ a: { at: 10, title: "Call mum" }, c: { at: 30, title: "" } });
    expect(marksOf(raw, "2026-11-27")).toEqual({});
    for (const bad of [null, undefined, 3, "x", {}, { day: "2026-11-26" }]) expect(marksOf(bad, "2026-11-26")).toEqual({});
  });

  test("ticking adds one, unticking takes it back, ticking again moves it", () => {
    const one = withMark({}, "t", { at: 5, title: "Tax" });
    expect(one).toEqual({ t: { at: 5, title: "Tax" } });
    expect(withMark(one, "t", { at: 9, title: "Tax" })).toEqual({ t: { at: 9, title: "Tax" } });
    expect(withMark(one, "t", null)).toEqual({});
  });

  test("habits checked in elsewhere stand in their part of the day, never after now, and are not counted twice", () => {
    const list = [habit("m", "morning", "done"), habit("e", "evening", "partial"), habit("s", "anytime", "skipped"), habit("here", "morning", "done")];
    expect(list.map(habitDone)).toEqual([true, true, false, true]);
    const marks = { here: { at: 9 * H, title: "Habit here" }, task: { at: 9.5 * H, title: "Call mum" } };
    expect(doneThings(marks, list, 0, 10.5 * H)).toEqual([
      // No time was kept for these: they are drawn in their part of the day, and named without one.
      { at: 8 * H, title: "Habit m", exact: false },
      { at: 9 * H, title: "Habit here", exact: true },
      { at: 9.5 * H, title: "Call mum", exact: true },
      { at: 10.5 * H, title: "Habit e", exact: false },
    ]);
  });
});
