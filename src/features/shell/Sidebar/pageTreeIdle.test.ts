/// <reference types="node" />
/**
 * MOT-01 (1.0 brief §4 "No idle loops", §5 "no idle CPU"): the sidebar tree never polls. Before 1.0 an empty section's
 * PageTree rendered no list, so its measurement retried itself through requestAnimationFrame every frame (62 calls/s
 * per empty section, ~2% CPU on an idle Home).
 *
 * The measurement is `watchListMargin` (listMargin.ts); these tests run it against stand-in elements and count the
 * frames and observers it schedules. There is no DOM in this test environment, so the mounted component is checked on
 * the desktop app instead: scripts/e2e/specs/motion-idle.mjs opens Home on a fresh workspace, whose empty Projects and
 * Spreadsheets sections mount a PageTree with no rows, and asserts 0 animation frames over 3s.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { watchListMargin, type MarginList, type MarginScroller } from "./listMargin";

let frames = 0;
let observers: FakeObserver[] = [];

class FakeObserver {
  observed: unknown[] = [];
  disconnected = false;
  constructor(readonly cb: () => void) {
    observers.push(this);
  }
  observe(el: unknown) {
    this.observed.push(el);
  }
  disconnect() {
    this.disconnected = true;
  }
}

beforeEach(() => {
  frames = 0;
  observers = [];
  vi.stubGlobal("requestAnimationFrame", () => ++frames);
  vi.stubGlobal("ResizeObserver", FakeObserver);
});
afterEach(() => vi.unstubAllGlobals());

function scroller(): MarginScroller & { child: object } {
  const child = {};
  return { scrollTop: 0, firstElementChild: child as Element, contains: (x) => x === child || x === sc, getBoundingClientRect: () => ({ top: 100 }), child } as MarginScroller & { child: object };
}
let sc: MarginScroller;

describe("the sidebar tree's measurement schedules no frames", () => {
  test("an empty section (no list element yet): nothing measured, no frame, no observer", () => {
    sc = scroller();
    const set = vi.fn();
    const stop = watchListMargin(null, sc, set);
    stop();
    expect(set).not.toHaveBeenCalled();
    expect(frames).toBe(0);
    expect(observers).toHaveLength(0);
  });

  test("no scroll container yet: nothing either", () => {
    const set = vi.fn();
    watchListMargin({ offsetTop: 10, offsetParent: null, getBoundingClientRect: () => ({ top: 0 }) }, null, set)();
    expect(set).not.toHaveBeenCalled();
    expect(frames).toBe(0);
  });

  test("with a list: measured once at once, again only on resize, never through a frame callback", () => {
    sc = scroller();
    const list: MarginList = { offsetTop: 64, offsetParent: sc as unknown as Element, getBoundingClientRect: () => ({ top: 164 }) };
    let margin = 0;
    const set = (f: (m: number) => number) => {
      margin = f(margin);
    };
    const stop = watchListMargin(list, sc, set);
    expect(margin).toBe(64);
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toEqual([sc, (sc as unknown as { child: object }).child]);
    // A section above grows: the resize observer re-measures.
    list.offsetTop = 92;
    observers[0].cb();
    expect(margin).toBe(92);
    stop();
    expect(observers[0].disconnected).toBe(true);
    expect(frames).toBe(0);
  });

  test("PageTree measures through it, keyed on the list element (a section that gains its first row measures then)", () => {
    const src = readFileSync("src/features/shell/Sidebar/PageTree.tsx", "utf8");
    expect(src).toMatch(/useEffect\(\(\) => watchListMargin\(listEl, scrollEl\(\), setMargin\), \[scrollEl, listEl\]\)/);
    expect(src).toMatch(/ref=\{attachList\}/);
  });
});
