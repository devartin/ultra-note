/**
 * Overlay layering (r3-sh-toastclick, r3-sh-peekesc): a press, focus or Escape in a top layer (the toaster, an editor
 * menu) is never "outside" the sheet or dialog behind it, and Escape goes to the newest open non-Radix layer first.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { inTopLayer, keepOpenForTopLayer, pushEscapeLayer } from "./layer";

/** A minimal DOM element: `closest` answers for the selectors the layer module asks about. */
class FakeElement {
  constructor(private readonly marks: string[]) {}
  closest(selector: string) {
    return selector.split(",").some((s) => this.marks.includes(s.trim())) ? this : null;
  }
}

const escape = (extra: Partial<{ key: string; isComposing: boolean }> = {}) =>
  Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", isComposing: false, ...extra });

afterEach(() => vi.unstubAllGlobals());

describe("top layers", () => {
  test("the toaster and editor menus are top layers; anything else is not", () => {
    vi.stubGlobal("Element", FakeElement);
    expect(inTopLayer(new FakeElement(["[data-emp-top-layer]"]) as unknown as Element)).toBe(true);
    expect(inTopLayer(new FakeElement(["[data-floating-keep]"]) as unknown as Element)).toBe(true);
    expect(inTopLayer(new FakeElement([".emp-sidebar"]) as unknown as Element)).toBe(false);
    expect(inTopLayer(null)).toBe(false);
  });

  test("an outside event from a toast is kept from closing the layer; one from elsewhere is not", () => {
    vi.stubGlobal("Element", FakeElement);
    const from = (target: unknown) => {
      const e = new Event("pointerdown", { cancelable: true });
      Object.defineProperty(e, "target", { value: target });
      keepOpenForTopLayer(e);
      return e.defaultPrevented;
    };
    expect(from(new FakeElement(["[data-emp-top-layer]"]))).toBe(true);
    expect(from(new FakeElement(["main"]))).toBe(false);
  });
});

describe("Escape goes to the innermost layer", () => {
  test("the newest layer closes first and the key goes no further; with none open, nothing is intercepted", () => {
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    const closed: string[] = [];
    const reached: string[] = [];
    const popSlash = pushEscapeLayer(() => closed.push("slash"));
    const popMention = pushEscapeLayer(() => closed.push("mention"));
    // Stands in for a sheet's own Escape handling further along (Radix listens on the document, which a stopped
    // event never reaches).
    win.addEventListener("keydown", (e) => {
      if (!e.cancelBubble) reached.push("sheet");
    });
    const first = escape();
    win.dispatchEvent(first);
    expect(closed).toEqual(["mention"]);
    expect(first.defaultPrevented).toBe(true);
    expect(reached).toEqual([]);

    popMention();
    win.dispatchEvent(escape());
    expect(closed).toEqual(["mention", "slash"]);

    popSlash();
    const last = escape();
    win.dispatchEvent(last);
    expect(closed).toEqual(["mention", "slash"]);
    expect(last.defaultPrevented).toBe(false);
    expect(reached).toEqual(["sheet"]);
  });

  test("other keys and Escape while composing text pass through", () => {
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    const closed: string[] = [];
    const pop = pushEscapeLayer(() => closed.push("menu"));
    win.dispatchEvent(escape({ key: "Enter" }));
    win.dispatchEvent(escape({ isComposing: true }));
    expect(closed).toEqual([]);
    pop();
  });
});
