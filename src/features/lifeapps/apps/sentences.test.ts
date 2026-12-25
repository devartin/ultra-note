/** The sentences under Tasks and Habits (calm plan B2): they add up to what is on screen and never say zero. */
import { describe, expect, test } from "vitest";
import type { LifeOsList } from "@/backend/types";
import { habitsSentence, listsSentence, reviewSentence, tasksSentence } from "./sentences";

describe("Tasks", () => {
  const v = (p: Partial<Parameters<typeof tasksSentence>[0]>) => tasksSentence({ open: 24, overdue: 0, todosTotal: 0, inbox: 0, ...p });
  test("late and today add up to the rows of Today", () => {
    expect(v({ overdue: 2, todosTotal: 7 })).toEqual({ late: "2 late", rest: "5 for today" });
    expect(v({ overdue: 2, todosTotal: 2 })).toEqual({ late: "2 late", rest: undefined });
    expect(v({ todosTotal: 5 })).toEqual({ rest: "5 for today" });
  });
  test("an empty day says what is next to it", () => {
    expect(v({ inbox: 6 }).rest).toBe("Nothing for today, 6 in your Inbox");
    expect(v({}).rest).toBe("Nothing for today");
    expect(v({ open: 0 }).rest).toBe("No open tasks");
  });
});

const list = (p: Partial<LifeOsList>): LifeOsList => ({ id: "l", name: "Move", status: { id: "a", name: "Active", color: "blue" }, outcome: "", deadline: null, areaName: null, done: 0, total: 3, next: null, ...p });
test("Lists: only active lists that are stuck are counted", () => {
  expect(listsSentence([list({}), list({ next: { id: "t", title: "Pack" } }), list({ status: { id: "h", name: "On hold", color: "gray" } })])).toEqual({ rest: "1 list has no next task" });
  expect(listsSentence([list({ next: { id: "t", title: "Pack" } })])).toBeNull();
  // Everything in it is done: nothing is missing.
  expect(listsSentence([list({ done: 3, total: 3 })])).toBeNull();
});

test("Review: when it was last done, in words", () => {
  expect(reviewSentence(null, "2026-11-26").rest).toBe("No review yet");
  expect(reviewSentence(0, "2026-11-26").rest).toBe("Reviewed today");
  expect(reviewSentence(9, "2026-11-26").rest).toBe("Last review 9 days ago, on Nov 17");
  expect(reviewSentence(1, "2026-11-26").rest).toBe("Last review yesterday, on Nov 25");
});

test("Habits: what is left, then that it is done", () => {
  expect(habitsSentence({ due: 6, done: 3, habits: [1] })?.rest).toBe("3 to go today");
  expect(habitsSentence({ due: 6, done: 6, habits: [1] })?.rest).toBe("All done for today");
  expect(habitsSentence({ due: 0, done: 0, habits: [1] })?.rest).toBe("Nothing due today");
  expect(habitsSentence({ due: 0, done: 0, habits: [] })).toBeNull();
});
