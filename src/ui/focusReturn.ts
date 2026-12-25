/**
 * Where the focus goes back to when a layer closes (r4-sh-focus). A layer that has no Radix trigger (a dialog opened by
 * a shortcut or a route, a toast focused with ⌘⇧.) records what had the focus when it opened and hands it back when it
 * closes, so the focus never drops to <body>. When that element is gone (the menu item that opened it closed), the
 * focus lands on the content region, as it does after a navigation.
 */

/** The control a pointer pressed last, for openers that take no focus when pressed (WebKit buttons). */
let lastPressed: { el: HTMLElement; at: number } | null = null;
/** How long a press counts as "just before" a layer opens. */
const PRESS_FRESH_MS = 1500;
const PRESSABLE = 'button, a[href], [role="menuitem"], [role="option"], [role="tab"], [tabindex]:not([tabindex="-1"])';

if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(PRESSABLE) : null;
      lastPressed = el ? { el, at: performance.now() } : null;
    },
    true,
  );
}

/** The element that has the focus, unless that is nothing (the page itself). */
export function focusedElement(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const a = document.activeElement;
  return a instanceof HTMLElement && a !== document.body && a !== document.documentElement ? a : null;
}

/** What opened a layer that is opening now: the focused element, else the control pressed just before. */
export function openerNow(): HTMLElement | null {
  const focused = focusedElement();
  if (focused) return focused;
  return lastPressed && performance.now() - lastPressed.at <= PRESS_FRESH_MS ? lastPressed.el : null;
}

/** True when `el` can take the focus back: still in the page, shown, enabled, and not under an inert layer. */
export function canTakeFocus(el: HTMLElement | null | undefined): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.closest("[inert], [aria-hidden='true']")) return false;
  return el.getClientRects().length > 0;
}

/** The content region (Shell.tsx), the place the focus lands when nothing better is left. */
export function contentRegion(): HTMLElement | null {
  return typeof document === "undefined" ? null : document.querySelector<HTMLElement>('.emp-content[data-region="content"]');
}

/** Focus the first candidate that can take it, else the content region. Returns the element focused, if any. */
export function returnFocus(...candidates: (HTMLElement | null | undefined)[]): HTMLElement | null {
  const target = candidates.find(canTakeFocus) ?? contentRegion();
  target?.focus({ preventScroll: true });
  return target ?? null;
}
