import { useLayoutEffect, useRef } from "react";

/**
 * One underline that slides under the active tab (1.0 brief §4: "tab underline slide (140 ms)"; register.ts
 * `tabUnderline`). Render it once inside the tab row; it finds the active tab among its siblings (`selector`, searched in
 * its parent element) and moves there with a transform-only transition (translate + scaleX of a 1px bar), so switching
 * tabs never lays anything out. It reads its own parent rather than a ref from the tab row: a child's layout effect runs
 * before the parent's ref is attached.
 *
 * - Measured in a layout effect whenever `active` changes, before paint: no frame shows the bar in the wrong place.
 * - The first placement, and any re-placement caused by a resize (fonts, window, labels), is instant; only a change of
 *   the active tab slides.
 * - No requestAnimationFrame and no polling: a ResizeObserver on the row and on every tab in it (a sibling that grows
 *   moves the active tab without resizing it) is all that runs, and only when something actually changes size.
 * - Reduced motion: the global clamp in theme.css makes the slide instant.
 *
 * Used by ui/Tabs.tsx and databases/ViewTabs.tsx.
 */
export function TabSlider({ active, selector = '.emp-tab[data-state="active"]' }: { active: unknown; selector?: string }) {
  const bar = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const sliding = useRef(false);
  const lastActive = useRef<unknown>(undefined);

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const end = () => {
      sliding.current = false;
    };
    el.addEventListener("transitionend", end);
    el.addEventListener("transitioncancel", end);
    return () => {
      el.removeEventListener("transitionend", end);
      el.removeEventListener("transitioncancel", end);
    };
  }, []);

  useLayoutEffect(() => {
    const el = bar.current;
    const root = el?.parentElement;
    if (!el || !root) return;
    const place = (animate: boolean) => {
      const tab = root.querySelector<HTMLElement>(selector);
      const parent = el.offsetParent as HTMLElement | null;
      if (!tab || !parent || tab.offsetWidth === 0) {
        el.setAttribute("data-hidden", "");
        placed.current = false;
        return;
      }
      const at = offsetWithin(tab, parent);
      const x = at.x;
      const y = at.y + tab.offsetHeight - 2;
      const t = `translate(${x}px, ${y}px) scaleX(${tab.offsetWidth})`;
      // A resize while the bar is still sliding (a panel mounting can change a tab's width) retargets the slide
      // instead of snapping it to the end.
      const slide = (animate || sliding.current) && placed.current && !el.hasAttribute("data-hidden");
      el.removeAttribute("data-hidden");
      if (el.style.transform === t) return;
      if (slide) sliding.current = true;
      if (!slide) {
        el.setAttribute("data-still", "");
        el.style.transform = t;
        void el.offsetWidth; // commit the position without a transition
        el.removeAttribute("data-still");
      } else {
        el.style.transform = t;
      }
      placed.current = true;
    };
    const changed = lastActive.current !== active;
    lastActive.current = active;
    place(changed);
    const ro = new ResizeObserver(() => place(false));
    ro.observe(root);
    // Every tab in the row, not only the active one: a sibling that grows (a count arriving) moves the active tab, or
    // wraps it onto another row of a wrapping tab row, without resizing the row or the active tab itself.
    for (const child of Array.from(root.children)) if (child !== bar.current) ro.observe(child);
    return () => ro.disconnect();
  }, [active, selector]);

  // Laid out but invisible until placed (`data-hidden`): a display:none bar has no offsetParent to measure against.
  return <span ref={bar} className="emp-tab-slider" aria-hidden data-hidden="" />;
}

/** Offset of `el` inside `ancestor` from layout offsets (immune to transforms such as a dialog settling from .98). */
function offsetWithin(el: HTMLElement, ancestor: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== ancestor) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  if (n === ancestor) return { x, y };
  // Different offset chains (an intermediate positioned scroller): fall back to rects.
  const a = el.getBoundingClientRect();
  const b = ancestor.getBoundingClientRect();
  return { x: a.left - b.left - ancestor.clientLeft + ancestor.scrollLeft, y: a.top - b.top - ancestor.clientTop + ancestor.scrollTop };
}
