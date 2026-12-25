/**
 * S6 landing hand-off. The build stage lives inside the wizard, which unmounts with the route it was opened from, so
 * the last frame of the stage (its layer-3 veil and the app tile) is handed to a plain DOM layer that survives the
 * route change. As soon as the new screen's own title is on the page the veil lifts (opacity, 500ms) and the tile fades.
 * The layer watches for that title itself: Money, Investments and Taxes have routes of their own, so no one page could
 * be trusted to say "I am here" (they stayed covered until the timer below).
 *
 *   beginHandoff({ appId, tile, veil })   // just before navigate()
 *
 * Whatever happens it lifts after 2.4s, so nothing can be left covering the app.
 */
import { motionOutMs } from "@/ui/motion/register";
import { isReducedMotion } from "@/ui/motion/useReducedEffects";

interface Pending {
  veil: HTMLDivElement | null;
  tile: HTMLElement | null;
  timer: number;
}

let pending: Pending | null = null;
/** The title of a screen, whichever header it has. */
const TITLE = ".emp-band h1, .fh-head h1";

function lift(p: Pending) {
  window.clearTimeout(p.timer);
  if (pending === p) pending = null;
  const reduced = isReducedMotion();
  const veil = p.veil;
  if (veil) {
    // motion: lifeAppBuild (the signature's last step: 90 + 500 ms, inside the C3 600 ms budget; reduced: an 80 ms fade)
    const veilAnim = veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? motionOutMs("lifeAppBuild", true) : 500, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards", delay: reduced ? 0 : 90 });
    veilAnim.finished.catch(() => undefined).finally(() => veil.remove());
  }
  const tile = p.tile;
  if (!tile) return;
  tile.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? motionOutMs("lifeAppBuild", true) : motionOutMs("rowRemove"), fill: "forwards" }).finished.catch(() => undefined).finally(() => tile.remove());
}

/**
 * Freeze a tile (and, for installs, the stage's veil) into a layer that outlives the route. Call right before
 * navigating.
 */
export function beginHandoff({ tile, veil: v }: { tile: HTMLElement | null; veil?: { rect: DOMRect; app: string } }): void {
  if (typeof document === "undefined") return;
  if (pending) lift(pending);
  const before = document.querySelector(TITLE);
  let veil: HTMLDivElement | null = null;
  if (v) {
    veil = document.createElement("div");
    veil.className = "la-handoff la-stage-veil layer-3";
    veil.setAttribute("aria-hidden", "true");
    veil.style.cssText = `left:${v.rect.left}px;top:${v.rect.top}px;width:${v.rect.width}px;height:${v.rect.height}px;--app:${v.app};`;
    document.body.appendChild(veil);
  }
  let clone: HTMLElement | null = null;
  if (tile) {
    const r = tile.getBoundingClientRect();
    clone = tile.cloneNode(true) as HTMLElement;
    clone.classList.add("la-handoff-tile");
    clone.style.left = `${r.left}px`;
    clone.style.top = `${r.top}px`;
    clone.style.width = `${r.width}px`;
    clone.style.height = `${r.height}px`;
    clone.style.removeProperty("transform");
    clone.removeAttribute("id");
    document.body.appendChild(clone);
  }
  const p: Pending = { veil, tile: clone, timer: 0 };
  p.timer = window.setTimeout(() => lift(p), 2400);
  pending = p;
  const watch = () => {
    if (pending !== p) return;
    const now = document.querySelector(TITLE);
    // One frame more, so the title is painted when the veil starts to go.
    if (now && now !== before) requestAnimationFrame(() => pending === p && lift(p));
    else requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
}
