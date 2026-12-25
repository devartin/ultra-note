/** Home's one list (today.ts): the order, and the seven rows that show at rest. */
import { describe, expect, test } from "vitest";
import { atRest, inOrder, moreLabel, TODAY_ROWS, type ListItem } from "./today";

const h = (n: number) => n * 3_600_000;
const event = (key: string, at: number, past = false): ListItem => ({ key, kind: "event", at, past });
const task = (key: string, over: Partial<ListItem> = {}): ListItem => ({ key, kind: "task", at: null, ...over });
const keys = (l: readonly ListItem[]) => l.map((i) => i.key);

describe("order", () => {
  test("all day, then by time (an event before a task at the same time), then late, then the rest, then ticked", () => {
    const list = inOrder([
      task("someday"),
      task("late-1", { late: true }),
      task("nine", { at: h(9.5) }),
      event("standup", h(9.5)),
      event("birthday", h(12), false),
      { ...event("deadline", h(0)), allDay: true },
      task("done", { checked: true, at: h(8) }),
      task("late-2", { late: true }),
    ]);
    expect(keys(list)).toEqual(["deadline", "standup", "nine", "birthday", "late-1", "late-2", "someday", "done"]);
  });
});

describe("late tasks", () => {
  const list = [task("16:00", { at: h(16) }), task("undated"), task("yesterday", { late: true })];
  test("stand first when the headline starts with them: nothing is on the calendar any more", () => {
    expect(keys(inOrder(list, true))).toEqual(["yesterday", "16:00", "undated"]);
    expect(keys(inOrder([...list, { ...event("holiday", 0), allDay: true }], true))).toEqual(["holiday", "yesterday", "16:00", "undated"]);
  });
  test("stand after the hours while there is an event to come", () => {
    expect(keys(inOrder([...list, event("sync", h(15))]))).toEqual(["sync", "16:00", "yesterday", "undated"]);
  });
});

describe("at rest", () => {
  // A full day: one meeting over, six to come, five tasks, two of them late.
  const day = inOrder([
    event("standup", h(9.5), true),
    ...[10.5, 15.5, 16, 18.5].map((t) => event(`e${t}`, h(t))),
    task("copy", { at: h(9.5) }),
    task("drafts", { at: h(13.5) }),
    task("run", { at: h(18) }),
    task("dentist", { late: true }),
    task("invoice", { late: true }),
    task("shoes"),
  ]);

  test("a full day shows seven rows: what comes next, and always two late tasks", () => {
    const s = atRest(day);
    expect(s.rows).toHaveLength(TODAY_ROWS);
    expect(keys(s.rows)).toEqual(["copy", "e10.5", "drafts", "e15.5", "e16", "dentist", "invoice"]);
    expect(s).toMatchObject({ more: 3, earlier: 1, done: 0 });
    expect(moreLabel(s)).toBe("3 more");
    expect(moreLabel(s, 12)).toBe("15 more");
  });

  test("a short day is shown whole, the past included, and needs no line under it", () => {
    const s = atRest([event("a", h(9), true), event("b", h(15))]);
    expect(keys(s.rows)).toEqual(["a", "b"]);
    expect(moreLabel(s)).toBeNull();
    expect(atRest([])).toEqual({ rows: [], more: 0, earlier: 0, done: 0 });
  });

  test("25 events: seven rows; once they are over, one line", () => {
    const many = Array.from({ length: 25 }, (_, i) => event(`e${i}`, h(8) + i, i < 5));
    expect(keys(atRest(many).rows)).toEqual(["e5", "e6", "e7", "e8", "e9", "e10", "e11"]);
    expect(moreLabel(atRest(many))).toBe("13 more");
    const over = atRest(many.map((e) => ({ ...e, past: true })));
    expect(over.rows).toEqual([]);
    expect(moreLabel(over)).toBe("25 earlier");
  });

  test("only late tasks fill the rows; a task ticked just now keeps its place until it has left", () => {
    const late = Array.from({ length: 9 }, (_, i) => task(`t${i}`, { late: true }));
    expect(atRest(late).rows).toHaveLength(7);
    const ticked = late.map((t, i) => (i === 1 ? { ...t, checked: true } : t));
    expect(keys(atRest(ticked, new Set(["t1"])).rows)).toContain("t1");
    expect(keys(atRest(ticked).rows)).not.toContain("t1");
  });

  test("what you just added is in sight, however full the day is", () => {
    const day = Array.from({ length: 10 }, (_, i): ListItem => ({ key: `t${i}`, kind: "task", at: null }));
    const typed: ListItem = { key: "typed", kind: "task", at: null, added: true };
    const r = atRest([...day, typed]);
    expect(r.rows.map((x) => x.key)).toEqual(["t0", "t1", "t2", "t3", "t4", "t5", "t6", "typed"]);
    expect(r.more).toBe(3);
    // A burst of them does not turn the short list into a long one: the newest three.
    const many = Array.from({ length: 5 }, (_, i): ListItem => ({ key: `n${i}`, kind: "task", at: null, added: true }));
    expect(atRest([...day, ...many]).rows.slice(7).map((x) => x.key)).toEqual(["n2", "n3", "n4"]);
  });
});
