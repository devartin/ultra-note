/**
 * The place at the right end of the top bar where a screen puts its own "…" menu (LOOK.md §5: title, tabs and actions
 * share one band; the menu of the whole screen stands in the bar above it). The shell provides the element around the
 * main route only: anywhere else (a page open at the side) the slot is null and the menu stays at the end of the band.
 */
import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const BarSlot = createContext<HTMLElement | null>(null);

/** The menu in the top bar, or null when there is no bar to put it in (the caller then shows it in place). */
export function useBarMenu(menu: ReactNode): { inBar: ReactNode; inPlace: ReactNode } {
  const slot = useContext(BarSlot);
  if (!menu) return { inBar: null, inPlace: null };
  return slot ? { inBar: createPortal(menu, slot), inPlace: null } : { inBar: null, inPlace: menu };
}
