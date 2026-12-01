import { useEffect, useRef } from "react";
import { motionMs, motionOutMs, REDUCED_FADE_MS } from "./register";
import { css } from "./tokens";
import { isReducedMotion } from "./useReducedEffects";

let enabled = true;
/** Mirror of VaultSettings.celebrations (Settings → Celebrations). */
export function setCelebrationsEnabled(on: boolean): void {
  enabled = on;
}

const CHECK =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

export interface CelebrateOptions {
  /** Show the check badge (default true). Without it, celebrate() does nothing. */
  badge?: boolean;
  /** @deprecated particles are retired (no confetti in v3). */
  particles?: number;
  /** @deprecated glows are retired. */
  glow?: boolean;
}

function originOf(at: HTMLElement | { x: number; y: number }) {
  if (at instanceof HTMLElement) {
    const r = at.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return at;
}

/** The badge's whole life: fade in, hold, fade out (motion: confirmation; the hold is not motion). */
export const CELEBRATE_TOTAL_MS = 900;

/**
 * The badge's two fades (register confirmation): in over 180ms (scale .9 → 1), out over 180ms ending at 900ms; under
 * reduced motion both are 80ms opacity fades. Two plain animations rather than one 900ms effect with keyframe offsets:
 * WAAPI applies an effect's easing to the whole iteration, which moved the offsets (with ease-out the 180ms fade-out
 * took about 500ms, 370ms under reduced motion).
 */
export function celebrateTimeline(reduced: boolean): { frames: Keyframe[]; options: KeyframeAnimationOptions }[] {
  const fadeIn = motionMs("confirmation", false);
  const fadeOut = motionOutMs("confirmation", false);
  const inMs = reduced ? Math.min(REDUCED_FADE_MS, fadeIn) : fadeIn;
  const outMs = reduced ? Math.min(REDUCED_FADE_MS, fadeOut) : fadeOut;
  return [
    {
      frames: reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "scale(.9)" }, { opacity: 1, transform: "scale(1)" }],
      options: { duration: inMs, easing: css.easeOut, fill: "backwards" },
    },
    {
      frames: [{ opacity: 1 }, { opacity: 0 }],
      // motion: confirmation (the out fade starts after the hold, so it ends at CELEBRATE_TOTAL_MS)
      options: { duration: outMs, delay: CELEBRATE_TOTAL_MS - outMs, easing: css.easeOut, fill: "forwards" },
    },
  ];
}

/**
 * A quiet confirmation (register.ts C2): an ink check badge fades in over the element (180ms), holds, then fades out.
 * v3 retired the mini-slab confetti and the ray burst; the three signature moments (vault unlock, life-app build,
 * reconcile success) own their own scenes. Disabled via Settings → Celebrations; ≤ 80ms fades under reduced motion.
 */
export function celebrate(at: HTMLElement | { x: number; y: number }, opts: CelebrateOptions = {}): void {
  if (!enabled || typeof document === "undefined" || opts.badge === false) return;
  const { x, y } = originOf(at);
  const h = document.createElement("div");
  h.setAttribute("aria-hidden", "true");
  h.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:0;height:0;z-index:95;pointer-events:none;`;
  document.body.appendChild(h);
  const b = document.createElement("span");
  b.innerHTML = CHECK;
  b.className = "emp-celebrate-badge";
  h.appendChild(b);
  const anims = celebrateTimeline(isReducedMotion()).map((a) => b.animate(a.frames, a.options));
  void Promise.all(anims.map((a) => a.finished))
    .catch(() => undefined)
    .finally(() => h.remove());
  window.setTimeout(() => h.remove(), CELEBRATE_TOTAL_MS + 600);
}

/** @deprecated the ray burst is retired (register.ts: "the 8-ray burst" removed). A no-op. */
export function burst(_at: HTMLElement | { x: number; y: number }, _opts: { rays?: number; radius?: number; color?: string } = {}): void {
  void _at;
  void _opts;
}

/** @deprecated confetti is retired (no confetti for chores, or at all). A no-op. */
export function confetti(_at: HTMLElement | { x: number; y: number }, _particles?: number): void {
  void _at;
  void _particles;
}

/** Declarative trigger: renders nothing; fires `celebrate` at its parent element whenever `fire` changes (not on mount). */
export function Celebrate({ fire, badge = true }: { fire: unknown; badge?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!fire) return;
    const parent = ref.current?.parentElement;
    if (parent) celebrate(parent, { badge });
  }, [fire, badge]);
  return <span ref={ref} hidden />;
}

/** @deprecated confetti is retired: renders nothing and fires nothing. */
export function Confetti({ fire }: { fire: unknown }) {
  return <Celebrate fire={fire} badge={false} />;
}
