/** Keys with which the person moves on from the field themselves (Enter into the text, Tab, Escape, shortcuts). */
const LEAVING = new Set(['Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

/**
 * Focus `el` and keep it there for a moment against focus that comes back on its own. A menu that made the new page
 * (sidebar New, any Radix dropdown) hands focus back to its trigger when its exit animation ends, which can land after
 * the page has mounted and focused its title, so the name typed next went nowhere (DB-20). Anything the person does
 * elsewhere (a click, a key outside `el`) or a key that leaves the field ends the claim at once, as does `ms` passing;
 * typing into `el` keeps it. Returns a function that ends it.
 */
export function claimFocus(el: HTMLElement, ms = 1500): () => void {
  const until = performance.now() + ms;
  let over = false;
  const outside = (e: Event) => !(e.target instanceof Node && el.contains(e.target));
  const onFocusIn = (e: FocusEvent) => {
    if (!el.isConnected || performance.now() > until) return stop();
    if (outside(e)) el.focus({ preventScroll: true });
  };
  const onAct = (e: Event) => {
    if (outside(e)) return stop();
    if (e instanceof KeyboardEvent && (LEAVING.has(e.key) || e.ctrlKey || e.metaKey || e.altKey)) stop();
  };
  const timer = setTimeout(() => stop(), ms);
  function stop() {
    if (over) return;
    over = true;
    clearTimeout(timer);
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('pointerdown', onAct, true);
    document.removeEventListener('keydown', onAct, true);
  }
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('pointerdown', onAct, true);
  document.addEventListener('keydown', onAct, true);
  el.focus({ preventScroll: true });
  return stop;
}
