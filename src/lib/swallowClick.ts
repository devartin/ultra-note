/**
 * Swallow the click that may end a pointer drag, so dropping a card, column or event does not also open or select
 * what is under the pointer.
 *
 * The browser sends that click in the same task as the `pointerup`/`mouseup` that ends the drag, or not at all: WebKit
 * sends none when the pointer is released over another element than the one it was pressed on. A plain
 * `{ once: true }` listener would then stay armed and eat the person's next real click, so the listener is removed on
 * the next task whether or not it fired. Call it from the handler that ends the drag (pointerup, or the keydown that
 * cancels it).
 */
export function swallowDragClick(): void {
  const swallow = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
}
