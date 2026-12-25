/** Finger tracking shared by swipe back, swipe rows and sheets: the speed at release, and settling from where it is. */
import { motionMs, type MotionName } from '@/ui/motion/register';
import { css } from '@/ui/motion/tokens';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';

/** The last ~80 ms of movement along one axis. */
export class Velocity {
  private points: { t: number; v: number }[] = [];

  add(v: number, t = performance.now()): void {
    this.points.push({ t, v });
    while (this.points.length > 2 && t - this.points[0].t > 80) this.points.shift();
  }

  /** px per ms; 0 when the finger rested before it lifted. */
  at(t = performance.now()): number {
    const a = this.points[0];
    const b = this.points[this.points.length - 1];
    if (!a || !b || b.t === a.t || t - b.t > 60) return 0;
    return (b.v - a.v) / (b.t - a.t);
  }
}

/** Duration left for `distance` px at `speed` px/ms: at most the registered time, shorter when it was flicked. */
export function settleMs(name: MotionName, distance: number, speed: number): number {
  const full = motionMs(name, isReducedMotion());
  if (!full || Math.abs(distance) < 1) return 0;
  const flick = speed ? Math.abs(distance / speed) : full;
  // motion: phoneSwipe (never shorter than a few frames, never longer than the register)
  return Math.min(full, Math.max(full / 2, flick));
}

/**
 * Animate `el` between two transforms on the compositor and leave it at the end one. Returns a function that stops it
 * where it is (a finger came down on it).
 */
export function glide(el: HTMLElement, from: string, to: string, ms: number, done?: () => void): () => void {
  if (!ms || document.visibilityState === 'hidden') {
    el.style.transform = to;
    done?.();
    return () => undefined;
  }
  el.style.transform = to;
  // motion: phonePush (or phoneSheet, phoneSwipe: `ms` comes from the register)
  const a = el.animate([{ transform: from }, { transform: to }], { duration: ms, easing: css.easeOut });
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    done?.();
  };
  a.onfinish = end;
  a.oncancel = end;
  return () => {
    if (over) return;
    over = true;
    a.onfinish = a.oncancel = null;
    el.style.transform = getComputedStyle(el).transform;
    a.cancel();
  };
}
