/**
 * Tasks quick add: "#name" files a task in a list whose name has spaces ("#Plan the move"), the longest name wins,
 * one-word forms still work, a "#" being typed completes to a list, and typed days count from today in the Settings
 * time zone (as Rust counts due days). The Habits twin of Rust's streak columns gives the desktop app's numbers.
 */
import { describe, expect, test } from "vitest";
import { parseNatural } from "@/lib/nlp";
import { habitColumns } from "./engine/habitMath";
import { localDay } from "./cells";
import { fileInList, listCompletion, readFrom } from "./quickAdd";

const lists = [{ name: "Plan the move" }, { name: "Plan" }, { name: "Garden" }, { name: "Plan the move 2027" }];

describe("fileInList", () => {
  test("a list name with spaces after # files the task and leaves the title", () => {
    const hit = fileInList("Pack books #Plan the move", lists);
    expect(hit?.list.name).toBe("Plan the move");
    expect(parseNatural(hit!.rest).title).toBe("Pack books");
  });
  test("the longest name written wins, ending at a word boundary", () => {
    expect(fileInList("Book van #plan the move 2027 tomorrow", lists)?.list.name).toBe("Plan the move 2027");
    expect(fileInList("Call #Plan the movers", lists)?.list.name).toBe("Plan");
    expect(fileInList("Pack #PLAN   THE  move now", lists)?.list.name).toBe("Plan the move");
  });
  test("words after the name stay in the text (a day is still read)", () => {
    const hit = fileInList("Book movers #Plan the move tomorrow", lists)!;
    const p = parseNatural(hit.rest);
    expect(p.title).toBe("Book movers");
    expect(p.start).toBeDefined();
  });
  test("one-word forms of a name still work", () => {
    expect(fileInList("Book movers #planthemove", lists)?.list.name).toBe("Plan the move");
    expect(fileInList("Book movers #plan-the-move", lists)?.list.name).toBe("Plan the move");
  });
  test("no list: nothing", () => {
    expect(fileInList("Water #plants", lists)).toBeNull();
    expect(fileInList("Issue a#Garden", lists)).toBeNull();
  });
});

describe("listCompletion", () => {
  test("a # being typed completes to the list it starts", () => {
    expect(listCompletion("Pack books #pla", lists)?.list.name).toBe("Plan the move");
    expect(listCompletion("Pack books #Plan the m", lists)?.list.name).toBe("Plan the move");
    const c = listCompletion("Weed #gar", lists)!;
    expect(c.from).toBe(5);
  });
  test("nothing to complete", () => {
    expect(listCompletion("Pack books", lists)).toBeNull();
    expect(listCompletion("Pack #", lists)).toBeNull();
    expect(listCompletion("Pack #zzz", lists)).toBeNull();
  });
});

describe("readFrom", () => {
  test("today in the Settings time zone, at this computer's clock time", () => {
    const now = new Date();
    const local = localDay(now);
    const d = new Date(`${local}T12:00:00`);
    d.setDate(d.getDate() - 1);
    const yesterday = localDay(d);
    expect(localDay(readFrom("Water the plants today", local))).toBe(local);
    expect(localDay(readFrom("Water the plants today", yesterday))).toBe(yesterday);
    expect(localDay(parseNatural("Water the plants today", readFrom("Water the plants today", yesterday)).start!)).toBe(yesterday);
    // "in 2 hours" counts from this moment
    expect(Math.abs(readFrom("call back in 2 hours", yesterday).getTime() - Date.now())).toBeLessThan(5_000);
  });
});

describe("habitColumns (Rust's streak columns)", () => {
  // The reviewer's parity scenario (today 2026-12-01, never-miss-twice) with the desktop app's figures. In the rate a
  // partly done day is half a day, and an unchecked today is not a miss yet.
  const today = "2026-12-01";
  const day = (n: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const log = (done: number[], extra: [number, string][] = []) => [...done.map((n) => ({ date: day(n), status: "done" })), ...extra.map(([n, status]) => ({ date: day(n), status }))];
  test("daily: misses, a skip and a partial", () => {
    const c = habitColumns({ schedule: "daily", perWeek: 3, everyN: null, started: day(-20) }, log([-1, -2, -3, -5, -6, -7, -9, -12, -13], [[-8, "skipped"], [-4, "partial"]]), today, "never_miss_twice");
    expect([c.current, c.best, Math.round(c.rate30 * 1000) / 1000]).toEqual([8, 8, 0.475]);
  });
  test("weekly target: weeks, not check-ins", () => {
    const c = habitColumns({ schedule: "x_per_week", perWeek: 3, everyN: null, started: day(-30) }, log([-1, -3, -6, -8, -9, -10, -15, -22, -23, -24]), today, "never_miss_twice");
    expect([c.current, c.best, Math.round(c.rate30 * 1000) / 1000]).toEqual([2, 2, 0.805]);
  });
  test("weekdays", () => {
    const c = habitColumns({ schedule: "weekdays", perWeek: 3, everyN: null, started: day(-14) }, log([0, -1, -2, -3, -4, -5, -6, -7]), today, "never_miss_twice");
    expect([c.current, c.best, Math.round(c.rate30 * 1000) / 1000]).toEqual([6, 6, 0.545]);
  });
  test("a log older than the start date", () => {
    const c = habitColumns({ schedule: "daily", perWeek: 3, everyN: null, started: day(-2) }, log([-40, -39, -38, -1]), today, "never_miss_twice");
    expect([c.current, c.best, Math.round(c.rate30 * 1000) / 1000]).toEqual([1, 3, 0.034]);
  });
  test("strict grace and skip days", () => {
    const l = log([-4, -3, -1], [[-2, "frozen"]]);
    expect(habitColumns({ schedule: "daily", perWeek: 3, everyN: null, started: day(-4) }, l, today, "strict").current).toBe(1);
    expect(habitColumns({ schedule: "daily", perWeek: 3, everyN: null, started: day(-4) }, l, today, "skip_days").current).toBe(3);
    expect(habitColumns({ schedule: "daily", perWeek: 3, everyN: null, started: null }, [], today, "strict")).toEqual({ current: 0, best: 0, rate30: 0 });
  });
});
