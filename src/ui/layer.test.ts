/**
 * Overlay layering (r3-sh-toastclick, r3-sh-peekesc): a press, focus or Escape in a top layer (the toaster, an editor
 * menu) is never "outside" the sheet or dialog behind it, and Escape goes to the newest open non-Radix layer first. A
 * layer that belongs to an editor takes Escape only from inside that editor (or when nothing has the focus), and closes
 * when the focus or a press leaves it, so a palette, dialog or menu opened over it gets the first Escape; a press on a
 * toast leaves the focus in the editor.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { inNewerLayer, inTopLayer, keepOpenForTopLayer, pushEscapeLayer } from "./layer";

/** A minimal DOM element: `closest` answers for the selectors the layer module asks about. */
class FakeElement {
  readonly nodeType = 1;
  constructor(
    private readonly marks: string[],
    readonly parent: FakeElement | null = null,
  ) {}
  closest(selector: string): FakeElement | null {
    if (selector.split(",").some((s) => this.marks.includes(s.trim()))) return this;
    return this.parent ? this.parent.closest(selector) : null;
  }
  contains(other: FakeElement | null): boolean {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
}

/** An event as the window sees it, coming from `target`. */
const from = <E extends Event>(e: E, target: unknown): E => {
  Object.defineProperty(e, "target", { value: target });
  return e;
};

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

describe("a layer that belongs to an editor", () => {
  // Unregistered before the globals are restored (this describe's hooks run first), even when a test fails.
  const pops: (() => void)[] = [];
  afterEach(() => pops.splice(0).forEach((pop) => pop()));
  const setup = () => {
    vi.stubGlobal("Element", FakeElement);
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    const app = new FakeElement(["#root"]);
    const editor = new FakeElement([".ProseMirror"], app);
    const caret = new FakeElement(["p"], editor);
    const palette = new FakeElement(["[role=dialog]"]);
    const sidebarButton = new FakeElement(["button"], app);
    const menu = new FakeElement(["[data-floating-keep]"]);
    const toast = new FakeElement(["[data-emp-top-layer]"]);
    const closed: string[] = [];
    const reached: string[] = [];
    // Stands in for the palette's or dialog's own Escape handling further along; added after the layer, as Radix's
    // document listener comes after the window's capture listener.
    const dialogListens = () =>
      win.addEventListener("keydown", (e) => {
        if (!e.cancelBubble) reached.push("dialog");
      });
    return { win, editor, caret, palette, sidebarButton, menu, toast, closed, reached, dialogListens };
  };

  test("Escape from inside the editor closes the menu; from a palette opened over it, it goes on to the palette", () => {
    const { win, editor, caret, palette, closed, reached, dialogListens } = setup();
    const pop = pushEscapeLayer(() => closed.push("slash"), editor as unknown as Element);
    pops.push(pop);
    dialogListens();
    const outside = from(escape(), palette);
    win.dispatchEvent(outside);
    expect(closed).toEqual([]);
    expect(outside.defaultPrevented).toBe(false);
    expect(reached).toEqual(["dialog"]);

    const inside = from(escape(), caret);
    win.dispatchEvent(inside);
    expect(closed).toEqual(["slash"]);
    expect(inside.defaultPrevented).toBe(true);
    expect(reached).toEqual(["dialog"]);
  });

  test("focus or a press outside the editor closes the menu; inside it, on the menu or on a toast it stays", () => {
    const { win, editor, caret, palette, sidebarButton, menu, toast, closed } = setup();
    const pop = pushEscapeLayer(() => closed.push("slash"), editor as unknown as Element);
    pops.push(pop);
    for (const type of ["focusin", "pointerdown", "mousedown"]) {
      for (const target of [caret, menu, toast]) win.dispatchEvent(from(new Event(type), target));
    }
    expect(closed).toEqual([]);
    win.dispatchEvent(from(new Event("focusin"), palette));
    expect(closed).toEqual(["slash"]);
    win.dispatchEvent(from(new Event("pointerdown"), sidebarButton));
    expect(closed).toEqual(["slash", "slash"]);
    pop();
    // Once unregistered, nothing listens any more.
    win.dispatchEvent(from(new Event("mousedown"), sidebarButton));
    win.dispatchEvent(from(escape(), caret));
    expect(closed).toEqual(["slash", "slash"]);
  });

  test("with nothing focused (a pressed toast button was removed), Escape closes the menu; a focused toast keeps its Escape", () => {
    const { win, editor, toast, closed, reached, dialogListens } = setup();
    const body = new FakeElement(["body"]);
    vi.stubGlobal("document", { body, documentElement: new FakeElement(["html"]), activeElement: body });
    pops.push(pushEscapeLayer(() => closed.push("slash"), editor as unknown as Element));
    dialogListens();
    // The toast's own Escape (it dismisses the toast) is left alone.
    const onToast = from(escape(), toast);
    win.dispatchEvent(onToast);
    expect(closed).toEqual([]);
    expect(onToast.defaultPrevented).toBe(false);
    expect(reached).toEqual(["dialog"]);
    // Then the focus falls to the page: the next Escape closes the menu and goes no further.
    const unfocused = from(escape(), body);
    win.dispatchEvent(unfocused);
    expect(closed).toEqual(["slash"]);
    expect(unfocused.defaultPrevented).toBe(true);
    expect(reached).toEqual(["dialog"]);
  });

  test("a mouse press on a toast keeps the focus in the editor while its menu is open", () => {
    const { win, editor, caret, palette, menu, closed } = setup();
    const toaster = new FakeElement(["[data-emp-top-layer]"]);
    const dismiss = new FakeElement(["button"], toaster);
    const doc = { body: new FakeElement(["body"]), documentElement: new FakeElement(["html"]), activeElement: caret as FakeElement };
    vi.stubGlobal("document", doc);
    const pop = pushEscapeLayer(() => closed.push("slash"), editor as unknown as Element);
    pops.push(pop);
    const press = (type: string, target: FakeElement) => {
      const e = from(new Event(type, { cancelable: true }), target);
      win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    // The mouse press does not take the focus (the click still comes); pointer events and presses on the menu itself
    // are left alone.
    expect(press("mousedown", dismiss)).toBe(true);
    expect(press("pointerdown", dismiss)).toBe(false);
    expect(press("mousedown", menu)).toBe(false);
    expect(closed).toEqual([]);
    // With the focus somewhere else, a press on a toast is an ordinary one.
    doc.activeElement = palette;
    expect(press("mousedown", dismiss)).toBe(false);
    pop();
    doc.activeElement = caret;
    expect(press("mousedown", dismiss)).toBe(false);
  });

  test("a layer without a scope still takes every Escape", () => {
    const { win, palette, closed } = setup();
    pops.push(pushEscapeLayer(() => closed.push("menu")));
    win.dispatchEvent(from(escape(), palette));
    win.dispatchEvent(from(new Event("focusin"), palette));
    expect(closed).toEqual(["menu"]);
  });
});

describe("a floating panel and the layers opened after it", () => {
  // Body children in mount order: the page (1), the panel (2), a palette or dialog opened over it (3).
  const at = (order: number) => ({ nodeType: 1, order }) as unknown as EventTarget;
  const panel = {
    contains: (n: { order: number }) => n.order === 2,
    compareDocumentPosition: (n: { order: number }) => (n.order > 2 ? 4 : 2),
  } as unknown as Element;

  test("Escape from a palette or dialog mounted after the panel belongs to it; from the panel or the page, it does not", () => {
    expect(inNewerLayer(panel, at(3))).toBe(true);
    expect(inNewerLayer(panel, at(2))).toBe(false);
    expect(inNewerLayer(panel, at(1))).toBe(false);
    expect(inNewerLayer(null, at(3))).toBe(false);
    expect(inNewerLayer(panel, null)).toBe(false);
  });
});
