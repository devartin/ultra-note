/**
 * The stall guard behind every seen entrance (steadyFade.ts; MOT-13, first visible frames): the first painted frame is
 * the start of the entrance even when its clock started before the long task that mounted it, a later stalled frame
 * is wound back to one frame after what was last seen, and the kit's CSS menu entrance gets the same treatment from
 * the animationstart listener.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { holdFramesThroughStalls, installEntranceGuard } from "./steadyFade";

type Frame = (t: number) => void;
let queue: Frame[] = [];
let now = 0;
const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};

/** Run the next animation frame at time `t` (ms). */
function frame(t: number) {
  now = t;
  const q = queue;
  queue = [];
  for (const f of q) f(t);
}

beforeEach(() => {
  for (const k of ["requestAnimationFrame", "document", "Element"]) saved[k] = g[k];
  queue = [];
  now = 0;
  g.requestAnimationFrame = (f: Frame) => (queue.push(f), queue.length);
  // performance.now() reads our clock.
  saved.perfNow = performance.now;
  performance.now = () => now;
});

afterEach(() => {
  for (const k of ["requestAnimationFrame", "document", "Element"]) g[k] = saved[k];
  performance.now = saved.perfNow as () => number;
});

/** A fake animation clock that advances with the frames (like a running WAAPI animation started at `start`). */
function clockFrom(start: number) {
  let offset = start;
  const sets: number[] = [];
  return {
    sets,
    clock: {
      get: () => now - offset,
      set: (ms: number) => {
        sets.push(Math.round(ms));
        offset = now - ms;
      },
      done: () => false,
    },
  };
}

describe("holdFramesThroughStalls", () => {
  test("an entrance whose clock started before the long task that mounted it is shown from its start", () => {
    // The clock started at 0 (the frame before a 90ms mount); the guard is created at 90; the first frame paints at 96.
    const c = clockFrom(0);
    now = 90;
    holdFramesThroughStalls(c.clock, 180);
    frame(96);
    expect(c.sets).toEqual([0]);
    expect(c.clock.get()).toBe(0);
    // It then runs on normally.
    frame(112);
    expect(c.clock.get()).toBe(16);
    expect(c.sets).toEqual([0]);
  });

  test("an entrance already near its start at its first frame is left alone", () => {
    const c = clockFrom(0);
    holdFramesThroughStalls(c.clock, 180);
    frame(16);
    expect(c.sets).toEqual([]);
  });

  test("a stalled frame later on is wound back to one frame after what was last seen", () => {
    const c = clockFrom(0);
    holdFramesThroughStalls(c.clock, 180);
    frame(16);
    frame(32);
    frame(132); // a 100ms stall
    expect(c.sets).toEqual([48]);
  });
});

describe("installEntranceGuard (kit menus: .emp-pop emp-pop-in)", () => {
  test("the CSS entrance's first frame is its start", () => {
    class El {
      isConnected = true;
      anim = { animationName: "emp-pop-in", currentTime: 33 as number | null, playState: "running", effect: { getComputedTiming: () => ({ endTime: 120 }) } };
      getAnimations() {
        return [this.anim];
      }
    }
    const listeners: ((e: unknown) => void)[] = [];
    g.Element = El;
    g.document = {
      addEventListener: (_t: string, f: (e: unknown) => void) => listeners.push(f),
      removeEventListener: () => undefined,
    };
    const stop = installEntranceGuard();
    const el = new El();
    now = 50;
    for (const l of listeners) l({ animationName: "emp-pop-in", pseudoElement: "", target: el });
    frame(50);
    expect(el.anim.currentTime).toBe(0);
    // Other animations are not touched.
    const other = new El();
    other.anim.animationName = "emp-fade-in";
    for (const l of listeners) l({ animationName: "emp-fade-in", pseudoElement: "", target: other });
    frame(66);
    expect(other.anim.currentTime).toBe(33);
    stop();
  });
});
