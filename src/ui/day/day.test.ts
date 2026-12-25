/** The day strip's maths (docs/design/LOOK.md §6): the hours shown, and the events of the days people really have. */
import { describe, expect, test } from "vitest";
import { bandRange, blockAt, blocks, dayStart, fraction, hourMarks, minuteOf, type DaySpan } from "./band";

const DAY = "2026-11-26";
const t = (h: number, m = 0) => new Date(2026, 10, 26, h, m).getTime();
const ev = (id: string, a: number, b: number, more: Partial<DaySpan> = {}): DaySpan => ({ id, title: id, start: a, end: b, ...more });

describe("the hours shown", () => {
  test("7 AM to 10 PM, and whole hours more when something falls outside", () => {
    expect(bandRange(DAY, t(10, 30), [])).toEqual({ from: 420, to: 1320 });
    expect(bandRange(DAY, t(2, 20), [])).toEqual({ from: 120, to: 1320 });
    expect(bandRange(DAY, t(10), [ev("flight", t(4, 45), t(7))])).toEqual({ from: 240, to: 1320 });
    expect(bandRange(DAY, t(23, 30), [])).toEqual({ from: 420, to: 1440 });
    // From last night into tomorrow: the whole day, never past its edges.
    expect(bandRange(DAY, null, [ev("shift", t(-3), t(30))])).toEqual({ from: 0, to: 1440 });
  });

  test("an all-day event does not stretch the day to midnight", () => {
    expect(bandRange(DAY, null, [ev("holiday", t(0), t(24), { allDay: true })])).toEqual({ from: 420, to: 1320 });
  });

  test("minutes go by the clock, and days before and after sit at the edges", () => {
    expect(minuteOf(DAY, dayStart(DAY))).toBe(0);
    expect(minuteOf(DAY, t(13, 30))).toBe(810);
    expect(minuteOf(DAY, t(-2))).toBe(0);
    expect(minuteOf(DAY, t(26))).toBe(1440);
    expect(fraction({ from: 420, to: 1320 }, 870)).toBe(0.5);
  });
});

describe("events", () => {
  test("0, 1 and 25 events; past, now and next; all-day ones are not blocks", () => {
    const r = bandRange(DAY, t(10, 30), []);
    expect(blocks(DAY, r, [], t(10, 30))).toEqual([]);
    const [a, b, c, d] = blocks(DAY, r, [ev("later", t(15), t(16)), ev("live", t(10), t(11)), ev("over", t(9), t(10)), ev("all", t(0), t(24), { allDay: true })], t(10, 30));
    expect([a, b, c].map((x) => [x.id, x.state, x.lanes])).toEqual([["over", "past", 1], ["live", "now", 1], ["later", "next", 1]]);
    expect(d).toBeUndefined();
    const many = Array.from({ length: 25 }, (_, i) => ev(`e${i}`, t(7, i * 30), t(7, i * 30 + 25)));
    const drawn = blocks(DAY, r, many, null);
    expect(drawn).toHaveLength(25);
    expect(drawn.every((x) => x.lanes === 1 && x.w > 0 && x.x >= 0 && x.x + x.w <= 1)).toBe(true);
  });

  test("overlapping events share the height, at most three ways; the next group starts afresh", () => {
    const r = bandRange(DAY, null, []);
    const list = blocks(DAY, r, [ev("a", t(9), t(12)), ev("b", t(9, 30), t(10)), ev("c", t(10), t(11)), ev("d", t(13), t(14))], null);
    expect(list.map((x) => [x.id, x.lane, x.lanes])).toEqual([["a", 0, 2], ["b", 1, 2], ["c", 1, 2], ["d", 0, 1]]);
    const pile = blocks(DAY, r, Array.from({ length: 6 }, (_, i) => ev(`p${i}`, t(9), t(10))), null);
    expect(Math.max(...pile.map((x) => x.lane))).toBe(2);
    expect(pile[0].lanes).toBe(3);
  });

  test("pointing finds the event under the pointer, or the nearest one close by", () => {
    const r = bandRange(DAY, null, []);
    const list = blocks(DAY, r, [ev("long", t(9), t(12)), ev("short", t(10), t(10, 5))], null);
    const x = (m: number) => fraction(r, m);
    expect(blockAt(list, x(602), 0.01)?.id).toBe("short");
    expect(blockAt(list, x(660), 0.01)?.id).toBe("long");
    expect(blockAt(list, x(722), 0.01)?.id).toBe("long");
    expect(blockAt(list, x(900), 0.01)).toBeNull();
  });

  test("pointing tells overlapping events apart by their row", () => {
    const r = bandRange(DAY, null, []);
    const list = blocks(DAY, r, [ev("top", t(9), t(12)), ev("bottom", t(9), t(11))], null);
    const x = fraction(r, 600);
    expect(blockAt(list, x, 0.01, 0.2)?.id).toBe("top");
    expect(blockAt(list, x, 0.01, 0.8)?.id).toBe("bottom");
  });
});

describe("hours", () => {
  test("every third one, clear of the edges and of the time under the line", () => {
    const r = { from: 420, to: 1320 };
    expect(hourMarks(r, null).map((m) => m.hour)).toEqual([9, 12, 15, 18, 21]);
    expect(hourMarks(r, fraction(r, 545)).map((m) => m.hour)).toEqual([12, 15, 18, 21]);
    expect(hourMarks({ from: 0, to: 1440 }, null).map((m) => m.hour)).toEqual([3, 6, 9, 12, 15, 18, 21]);
  });
  test("one that is only close says so, for narrow strips to leave it out", () => {
    const r = { from: 420, to: 1320 };
    expect(hourMarks(r, fraction(r, 12 * 60 - 50)).map((m) => [m.hour, m.near])).toEqual([[9, undefined], [12, 1], [15, undefined], [18, undefined], [21, undefined]]);
    expect(hourMarks(r, fraction(r, 12 * 60 - 90)).find((m) => m.hour === 12)?.near).toBe(2);
  });
});
