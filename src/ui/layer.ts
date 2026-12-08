import { createContext, useContext, useEffect, useRef } from "react";

/** True inside dialogs/sheets so floating content portals above them (z 70, §3.7). */
export const OverlayLayer = createContext(false);
export const useInOverlay = () => useContext(OverlayLayer);
export const floatingZ = (inOverlay: boolean) => (inOverlay ? { zIndex: 70 } : undefined);

/**
 * Layers that float over every sheet, dialog and popover without belonging to one: the toaster (`data-emp-top-layer`)
 * and the editor's menus and popovers, which portal to the document body (`data-floating-keep`). A press, a focus move
 * or Escape there is not meant for the sheet behind, so it never closes it (r3-sh-toastclick).
 */
export const TOP_LAYER_ATTR = "data-emp-top-layer";
const TOP_LAYER = `[${TOP_LAYER_ATTR}], [data-floating-keep]`;

export function inTopLayer(target: EventTarget | null): boolean {
  return typeof Element !== "undefined" && target instanceof Element && !!target.closest(TOP_LAYER);
}

/** True inside the toaster (not an editor menu). */
export function inToaster(target: EventTarget | null): boolean {
  return typeof Element !== "undefined" && target instanceof Element && !!target.closest(`[${TOP_LAYER_ATTR}]`);
}

/** For Radix `onInteractOutside`, `onPointerDownOutside` and `onEscapeKeyDown`: keep the layer open for a top layer. */
export function keepOpenForTopLayer(e: Event): void {
  if (inTopLayer(e.target)) e.preventDefault();
}

/**
 * True when `target` sits in a layer opened after `panel`, a floating panel portalled straight into the body: anything
 * after it in document order lives in a portal mounted later (the Command palette or Settings opened over it, a picker
 * opened from it). Escape from there belongs to that newer layer, not to the panel behind it.
 */
export function inNewerLayer(panel: Element | null, target: EventTarget | null): boolean {
  const node = asNode(target);
  return !!panel && !!node && !panel.contains(node) && (panel.compareDocumentPosition(node) & 4) !== 0; // DOCUMENT_POSITION_FOLLOWING
}

/** An event target as a DOM node (events from the window or a non-DOM target are not one). */
function asNode(target: EventTarget | null): Node | null {
  return target && typeof (target as Node).nodeType === "number" ? (target as Node) : null;
}

/**
 * Escape closes the innermost open layer first (r3-sh-peekesc). Radix layers (dialogs, sheets, popovers, menus) take
 * turns through Radix's own stack, which listens on the document. A layer that is not a Radix one and leaves the focus
 * where it was (the editor's slash, mention and page-link menus keep the caret in the text) registers here while it is
 * open: the newest one gets Escape first, on the window, before any sheet or dialog around it sees the key. The
 * listeners exist only while such a layer is open.
 *
 * A layer registered with a `scope` (the editor it belongs to) takes Escape only when the key comes from inside that
 * scope, and it closes as soon as the focus or a press moves outside the scope (other than into a top layer, such as
 * the menu itself or a toast). So opening the Command palette, Settings or a sidebar menu over an open slash menu
 * closes the slash menu, and the first Escape then closes the palette, dialog or menu (r3-sh-peekesc regression).
 *
 * A toast is pressed without leaving the scope: a mouse press on the toaster keeps the focus where it was, so the menu
 * still answers its keys, and an Escape while nothing has the focus (a focused toast button was removed, which drops
 * the focus to the page) goes to the newest scoped layer too. A focused toast keeps its own Escape (it dismisses it).
 */
type EscapeLayer = { close: () => void; scope: Element | null };
const escapeLayers: EscapeLayer[] = [];
const LEAVE_EVENTS = ["focusin", "pointerdown", "mousedown"] as const;

function inScope(layer: EscapeLayer, target: EventTarget | null): boolean {
  const node = asNode(target);
  return !layer.scope || (!!node && layer.scope.contains(node));
}

/** True when no element has the focus: the keys go to the page itself. */
function nothingFocused(target: EventTarget | null): boolean {
  return typeof document !== "undefined" && !!target && (target === document.body || target === document.documentElement);
}

function onEscapeKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
  const unfocused = nothingFocused(e.target);
  for (let i = escapeLayers.length - 1; i >= 0; i--) {
    const layer = escapeLayers[i];
    if (!unfocused && !inScope(layer, e.target)) continue;
    e.preventDefault();
    e.stopPropagation();
    layer.close();
    return;
  }
}

/** True when the focus is inside the scope of an open scoped layer (the caret is in the editor whose menu is open). */
function scopeHasFocus(): boolean {
  const active = typeof document !== "undefined" ? document.activeElement : null;
  return escapeLayers.some((layer) => !!layer.scope && !!active && inScope(layer, active));
}

/**
 * Focus or a press outside a scoped layer's scope (and outside every top layer) closes that layer. A mouse press on the
 * toaster while the scope has the focus keeps it there (the button still gets its click).
 */
function onLeave(e: Event): void {
  if (inTopLayer(e.target)) {
    if (e.type === "mousedown" && inToaster(e.target) && scopeHasFocus()) e.preventDefault();
    return;
  }
  for (const layer of escapeLayers.slice()) {
    if (layer.scope && !inScope(layer, e.target)) layer.close();
  }
}

function listen(on: boolean): void {
  const method = on ? "addEventListener" : "removeEventListener";
  window[method]("keydown", onEscapeKey as EventListener, true);
  for (const type of LEAVE_EVENTS) window[method](type, onLeave, true);
}

/**
 * Register an open layer that Escape should close before anything else; returns the function that unregisters it.
 * With a `scope`, the layer belongs to that element (see above).
 */
export function pushEscapeLayer(close: () => void, scope: Element | null = null): () => void {
  const entry: EscapeLayer = { close, scope };
  if (!escapeLayers.length) listen(true);
  escapeLayers.push(entry);
  return () => {
    const i = escapeLayers.indexOf(entry);
    if (i < 0) return;
    escapeLayers.splice(i, 1);
    if (!escapeLayers.length) listen(false);
  };
}

/**
 * `pushEscapeLayer` for as long as `open` is true. `close` may change between renders without re-registering; a new
 * `scope` re-registers.
 */
export function useEscapeLayer(open: boolean, close: () => void, scope: Element | null = null): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => (open ? pushEscapeLayer(() => latest.current(), scope) : undefined), [open, scope]);
}
