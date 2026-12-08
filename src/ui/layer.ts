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

/** For Radix `onInteractOutside`, `onPointerDownOutside` and `onEscapeKeyDown`: keep the layer open for a top layer. */
export function keepOpenForTopLayer(e: Event): void {
  if (inTopLayer(e.target)) e.preventDefault();
}

/**
 * Escape closes the innermost open layer first (r3-sh-peekesc). Radix layers (dialogs, sheets, popovers, menus) take
 * turns through Radix's own stack, which listens on the document. A layer that is not a Radix one and leaves the focus
 * where it was (the editor's slash, mention and page-link menus keep the caret in the text) registers here while it is
 * open: the newest one gets Escape first, on the window, before any sheet or dialog around it sees the key. The
 * listener exists only while such a layer is open.
 */
const escapeLayers: { close: () => void }[] = [];

function onEscapeKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
  const top = escapeLayers[escapeLayers.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  top.close();
}

/** Register an open layer that Escape should close before anything else; returns the function that unregisters it. */
export function pushEscapeLayer(close: () => void): () => void {
  const entry = { close };
  if (!escapeLayers.length) window.addEventListener("keydown", onEscapeKey, true);
  escapeLayers.push(entry);
  return () => {
    const i = escapeLayers.indexOf(entry);
    if (i >= 0) escapeLayers.splice(i, 1);
    if (!escapeLayers.length) window.removeEventListener("keydown", onEscapeKey, true);
  };
}

/** `pushEscapeLayer` for as long as `open` is true. `close` may change between renders without re-registering. */
export function useEscapeLayer(open: boolean, close: () => void): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => (open ? pushEscapeLayer(() => latest.current()) : undefined), [open]);
}
