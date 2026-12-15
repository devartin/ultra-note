/**
 * Motion helper for the editor's block drag and drop (docs/DESIGN.md §7, C2 drag and drop): a dropped block travels
 * from where the drag ghost was to its slot. Transform only; nothing moves under reduced motion (the block is simply
 * in its new place).
 */
import { css } from '@/ui/motion/tokens';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';

/** v3 (docs/DESIGN.md §7): no overshoot outside the three C3 moments; travel is capped at the C2 budget (220ms). */
const C2_MAX = 220;

/** A dropped element travels from where the drag ghost was to its slot (C2 drag and drop, 220ms, no squash). */
export function landFrom(el: HTMLElement, from: { left: number; top: number } | null): void {
  if (isReducedMotion() || !from || typeof el.animate !== 'function') return;
  const r = el.getBoundingClientRect();
  const dx = from.left - r.left;
  const dy = from.top - r.top;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: C2_MAX, easing: css.easeOut });
}
