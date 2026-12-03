/**
 * Where the toaster sits so it never covers an open sheet's or dialog's footer actions (sh-mo#3). The toaster's home is
 * the bottom centre of the window; when a footer is there, it moves to the free space beside the panel (centred in
 * it, same height) when that is wide enough, else just above the footer.
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A footer to keep clear and the panel it belongs to (a sheet or a dialog). */
export interface Footer {
  footer: Box;
  panel: Box;
}

/** The toaster's centre x and its distance from the window's bottom edge, both in CSS px. */
export interface ToasterSpot {
  x: number;
  bottom: number;
}

/** `.emp-toaster`'s width and its margins (components.css). */
export const TOASTER_WIDTH = 380;
export const TOASTER_EDGE = 16;
export const TOASTER_BOTTOM = 18;
/** Space kept between a lifted toaster and the footer under it. */
const CLEARANCE = 8;

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The spot for a toaster `height` px tall in a `vw` × `vh` window, or null for its home (nothing in the way). Footers
 * with an empty box (closed, hidden) are ignored.
 */
export function toasterSpot(vw: number, vh: number, height: number, footers: Footer[]): ToasterSpot | null {
  const width = Math.min(TOASTER_WIDTH, vw - 2 * TOASTER_EDGE);
  const live = footers.filter((f) => f.footer.right > f.footer.left && f.footer.bottom > f.footer.top);
  const boxAt = (x: number, bottom: number): Box => ({ left: x - width / 2, right: x + width / 2, top: vh - bottom - height, bottom: vh - bottom });
  const clear = (x: number, bottom: number) => !live.some((f) => overlaps(boxAt(x, bottom), f.footer));
  const home = vw / 2;
  if (clear(home, TOASTER_BOTTOM)) return null;
  // Beside the panel: the page to its left (a sheet from the right), else to its right (a centred dialog).
  for (const { panel } of live) {
    if (panel.left - 2 * TOASTER_EDGE >= width && clear(panel.left / 2, TOASTER_BOTTOM)) return { x: panel.left / 2, bottom: TOASTER_BOTTOM };
    const room = vw - panel.right;
    if (room - 2 * TOASTER_EDGE >= width && clear(panel.right + room / 2, TOASTER_BOTTOM)) return { x: panel.right + room / 2, bottom: TOASTER_BOTTOM };
  }
  // Above the footers in the way (a footer above another one moves it again), never off the top of the window.
  let bottom = TOASTER_BOTTOM;
  for (let i = 0; i <= live.length; i++) {
    const hit = live.filter((f) => overlaps(boxAt(home, bottom), f.footer));
    if (!hit.length) break;
    bottom = vh - Math.min(...hit.map((f) => f.footer.top)) + CLEARANCE;
  }
  return { x: home, bottom: Math.min(bottom, Math.max(TOASTER_BOTTOM, vh - height - TOASTER_EDGE)) };
}
