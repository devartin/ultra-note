/**
 * Where the focus goes back to when a layer closes (r4-sh-focus a, b): the first candidate still able to take it, else
 * the content region, never <body>. The desktop spec shell-fix2 checks the real dialogs and toasts.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { canTakeFocus, returnFocus } from "./focusReturn";

/** A minimal focusable element. */
class FakeEl {
  focused = 0;
  constructor(
    readonly isConnected = true,
    readonly disabled = false,
    readonly underInert = false,
    readonly shown = true,
  ) {}
  closest(_sel: string) {
    return this.underInert ? this : null;
  }
  getClientRects() {
    return this.shown ? [{}] : [];
  }
  focus() {
    this.focused++;
  }
}
type Fake = HTMLElement & { focused: number };
const el = (...a: ConstructorParameters<typeof FakeEl>) => new FakeEl(...a) as unknown as Fake;

afterEach(() => vi.unstubAllGlobals());

describe("returnFocus", () => {
  test("an element gone from the page, disabled, under an inert layer or hidden cannot take the focus back", () => {
    expect(canTakeFocus(el())).toBe(true);
    expect(canTakeFocus(el(false))).toBe(false);
    expect(canTakeFocus(el(true, true))).toBe(false);
    expect(canTakeFocus(el(true, false, true))).toBe(false);
    expect(canTakeFocus(el(true, false, false, false))).toBe(false);
    expect(canTakeFocus(null)).toBe(false);
  });

  test("the first candidate that can take the focus gets it", () => {
    const content = el();
    vi.stubGlobal("document", { querySelector: () => content });
    const gone = el(false);
    const opener = el();
    const later = el();
    expect(returnFocus(gone, opener, later)).toBe(opener);
    expect(opener.focused).toBe(1);
    expect(later.focused + gone.focused + content.focused).toBe(0);
  });

  test("with no candidate left, the content region takes it (not <body>)", () => {
    const content = el();
    vi.stubGlobal("document", { querySelector: (sel: string) => (sel.includes('data-region="content"') ? content : null) });
    expect(returnFocus(null, el(false), undefined)).toBe(content);
    expect(content.focused).toBe(1);
  });
});
