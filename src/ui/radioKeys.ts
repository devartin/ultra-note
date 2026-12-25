/**
 * The keyboard of a group of choices drawn as plain buttons (`role="radio"` inside `role="radiogroup"`): one Tab stop, and the
 * arrows move to the next choice and take it, as with any radio buttons. Put `onKeyDown={radioKeys}` on the group and
 * `tabIndex={radioTab(selected)}` on each choice.
 */
import type { KeyboardEvent } from "react";

export function radioKeys(e: KeyboardEvent<HTMLElement>): void {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]:not(:disabled)")];
  const at = all.indexOf((e.target as HTMLElement).closest<HTMLElement>("[role=radio]") as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const next = all[(at + step + all.length) % all.length];
  next.focus();
  next.click();
}

/** `none`: nothing is chosen yet and this is the first choice, so Tab can still reach the group. */
export const radioTab = (selected: boolean, none = false): 0 | -1 => (selected || none ? 0 : -1);
