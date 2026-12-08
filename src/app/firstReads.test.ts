/**
 * Reads asked ahead for Home's first frame (r5-perf-unlock): the hook asking the same question takes the answer once,
 * only while it is fresh and before the first `emp:route-ready`; a failed read never surfaces unless it is taken.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { dropFirstReads, firstReadKey, primeFirstRead, takeFirstRead } from "./firstReads";
import { ROUTE_READY_EVENT } from "./routeReady";

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  dropFirstReads();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("first reads", () => {
  test("the answer asked ahead is taken once; the next take asks again", async () => {
    const read = vi.fn(() => Promise.resolve({ todos: 3 }));
    primeFirstRead("k", read);
    expect(read).toHaveBeenCalledTimes(1);
    await expect(takeFirstRead("k")).resolves.toEqual({ todos: 3 });
    expect(takeFirstRead("k")).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("a key nobody asked ahead is the caller's to ask", () => {
    primeFirstRead("a", () => Promise.resolve(1));
    expect(takeFirstRead("b")).toBeUndefined();
  });

  test("an answer older than its freshness window is not used", () => {
    vi.useFakeTimers();
    primeFirstRead("k", () => Promise.resolve(1));
    vi.advanceTimersByTime(3001);
    expect(takeFirstRead("k")).toBeUndefined();
  });

  test("the first route-ready forgets every answer not taken", () => {
    primeFirstRead("a", () => Promise.resolve(1));
    primeFirstRead("b", () => Promise.resolve(2));
    expect(takeFirstRead("a")).toBeDefined();
    window.dispatchEvent(new Event(ROUTE_READY_EVENT));
    expect(takeFirstRead("b")).toBeUndefined();
    // Asked again after that (a later boot), it is kept until the next route-ready.
    primeFirstRead("b", () => Promise.resolve(2));
    expect(takeFirstRead("b")).toBeDefined();
  });

  test("a failed read rejects only for the one who takes it; a throwing read becomes a rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    primeFirstRead("gone", () => Promise.reject(new Error("locked")));
    primeFirstRead("thrown", () => {
      throw new Error("bad args");
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(unhandled).not.toHaveBeenCalled();
    await expect(takeFirstRead("thrown")).rejects.toThrow("bad args");
    process.off("unhandledRejection", unhandled);
  });

  test("a lock or a workspace switch drops them", () => {
    primeFirstRead("k", () => Promise.resolve(1));
    dropFirstReads();
    expect(takeFirstRead("k")).toBeUndefined();
  });

  test("keys name the command and each argument that changes the answer", () => {
    expect(firstReadKey.lifeosToday("i1", "2026-12-08")).not.toBe(firstReadKey.lifeosToday("i1", "2026-12-09"));
    expect(firstReadKey.habitsView("h", "2026-12-08", 0)).not.toBe(firstReadKey.habitsView("h", "2026-12-08", 90));
    expect(firstReadKey.page("p1")).not.toBe(firstReadKey.glance("p1"));
  });
});
