/**
 * The sidebar tree's scroll margin: the offset of a section's list inside the sidebar's scroll container (sections
 * above it change height), which the virtualiser needs. MOT-01 (1.0 brief §4 "No idle loops", §5 "no idle CPU"):
 * before 1.0 an empty section rendered no list, so the measurement retried itself through requestAnimationFrame every
 * frame, forever (62 calls/s per empty section). This measures once, then only when the container resizes, and does
 * nothing at all while the list does not exist.
 */

/** Minimal shapes, so the measurement can be exercised without a DOM. */
export interface MarginList {
  offsetTop: number;
  offsetParent: Element | null;
  getBoundingClientRect(): { top: number };
}
export interface MarginScroller {
  scrollTop: number;
  firstElementChild: Element | null;
  contains(other: unknown): boolean;
  getBoundingClientRect(): { top: number };
}

/**
 * Measure `list`'s offset in `scroller` now and on every resize of the scroller (and of its first child), reporting
 * changes through `set`. Returns the cleanup. With no list or no scroller it does nothing and schedules nothing.
 */
export function watchListMargin(list: MarginList | null, scroller: MarginScroller | null, set: (update: (prev: number) => number) => void): () => void {
  if (!list || !scroller) return () => undefined;
  // Layout offsets, not rects: a section above may be mid-collapse, and a rect read would bake its transition into the
  // virtualiser's scroll margin.
  const measure = () => {
    let top = 0;
    let el: MarginList | null = list;
    while (el && (el as unknown) !== scroller) {
      top += el.offsetTop;
      const parent = el.offsetParent as unknown as MarginList | null;
      if (!parent || !scroller.contains(parent)) break;
      el = parent;
    }
    if ((el as unknown) !== scroller) top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    set((m) => (Math.abs(m - top) > 0.5 ? top : m));
  };
  measure();
  const ro = new ResizeObserver(measure);
  ro.observe(scroller as unknown as Element);
  if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
  return () => ro.disconnect();
}
