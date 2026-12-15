/**
 * The page icon and title morph from a sidebar row to the page header (1.0 brief §4 "small" tier; register.ts
 * `pageMorph`, 200ms). WebKitGTK — the Linux desktop webview — has no View Transitions (viewTransition.ts), so this is a
 * FLIP with ghosts: when a sidebar row is clicked, its glyph and label rects are recorded; when the page header mounts,
 * copies of the header's icon and title are placed over it in a fixed layer above the app, transformed back onto the
 * sidebar row, and animated to their real place (transform only, WAAPI). The real icon and title stay hidden for those
 * 200ms, so nothing is drawn twice, and the route's own 120ms content fade runs underneath.
 *
 * Skipped when: reduced motion is on (nothing moves), the row was activated from the keyboard (keyboard navigation is
 * instant), the row is not visible (sidebar hidden or collapsed), the header does not appear within MAX_WAIT_MS (a slow
 * load: the page simply appears), or the header is off screen.
 *
 * No idle cost: the only observer runs between the click and the header's arrival (≤ MAX_WAIT_MS) and is then gone.
 */
import { motionMs } from "./register";
import { css } from "./tokens";
import { isReducedMotion } from "./useReducedEffects";

/** Longest wait for the destination header after the click before giving up (lazy chunk + page meta). */
const MAX_WAIT_MS = 700;

interface Source {
  pageId: string;
  icon: DOMRect | null;
  title: DOMRect;
  titleFontPx: number;
}

let watcher: { stop: () => void } | null = null;

/** Called by a sidebar row on a pointer activation, just before it navigates to `pageId`. */
export function armPageMorph(row: HTMLElement, pageId: string): void {
  watcher?.stop();
  watcher = null;
  if (typeof document === "undefined" || isReducedMotion()) return;
  if (document.documentElement.getAttribute("data-input") === "keyboard") return;
  const label = row.querySelector<HTMLElement>(".label");
  const glyph = row.querySelector<HTMLElement>(".emp-sb-glyph .ico, .emp-sb-glyph");
  if (!label) return;
  const title = label.getBoundingClientRect();
  if (title.width < 1 || title.height < 1 || !inViewport(title)) return;
  const icon = glyph ? glyph.getBoundingClientRect() : null;
  const src: Source = { pageId, icon: icon && icon.width > 0 ? icon : null, title, titleFontPx: parseFloat(getComputedStyle(label).fontSize) || 13 };
  watcher = watchForHeader(src);
}

function inViewport(r: DOMRect): boolean {
  return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

/** The header of the page that has just mounted, if it is the one we are waiting for. */
function findHeader(pageId: string): { title: HTMLElement; icon: HTMLElement | null } | null {
  if (!location.hash.includes(pageId)) return null;
  const routes = document.querySelectorAll<HTMLElement>(".emp-route");
  const route = routes[routes.length - 1];
  if (!route) return null;
  // A document's header (editor PageHeader) or a full-page database's (DatabasePage).
  for (const [head, titleSel, iconSel] of HEADERS) {
    const title = route.querySelector<HTMLElement>(`${head} ${titleSel}`);
    if (title) return { title, icon: route.querySelector<HTMLElement>(`${head} ${iconSel}`) };
  }
  return null;
}

const HEADERS: [string, string, string][] = [
  [".emp-page-head", ".emp-title", ".emp-page-icon"],
  [".edb-page-head", ".edb-page-title", ".edb-page-icon"],
];

function watchForHeader(src: Source): { stop: () => void } {
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    mo.disconnect();
    window.clearTimeout(timer);
  };
  const check = () => {
    const h = findHeader(src.pageId);
    if (!h) return;
    stop();
    if (watcher?.stop === stop) watcher = null;
    run(src, h.title, h.icon);
  };
  const mo = new MutationObserver(check);
  mo.observe(document.body, { subtree: true, childList: true });
  const timer = window.setTimeout(() => {
    stop();
    if (watcher?.stop === stop) watcher = null;
  }, MAX_WAIT_MS);
  return { stop };
}

/** Fly ghosts of the header's title (and icon) from the sidebar row to their real place. */
function run(src: Source, title: HTMLElement, icon: HTMLElement | null): void {
  const dest = title.getBoundingClientRect();
  if (dest.width < 1 || !inViewport(dest)) return;
  const ms = motionMs("pageMorph");
  const layer = document.createElement("div");
  layer.className = "emp-morph-layer";
  layer.setAttribute("aria-hidden", "true");
  const hidden: HTMLElement[] = [];
  const anims: Animation[] = [];

  // Title: a one-line copy in the header's own type, scaled down onto the sidebar label.
  const cs = getComputedStyle(title);
  const text = ((title as HTMLTextAreaElement).value ?? title.textContent ?? "") || (title.getAttribute("placeholder") ?? "");
  const ghost = document.createElement("div");
  ghost.className = "emp-morph-ghost emp-morph-title";
  ghost.textContent = text;
  const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
  Object.assign(ghost.style, {
    left: `${dest.left}px`,
    top: `${dest.top}px`,
    width: `${dest.width}px`,
    font: cs.font,
    letterSpacing: cs.letterSpacing,
    color: cs.color,
    paddingLeft: cs.paddingLeft,
    paddingTop: cs.paddingTop,
    lineHeight: cs.lineHeight,
  } satisfies Partial<CSSStyleDeclaration>);
  const s = src.titleFontPx / (parseFloat(cs.fontSize) || 40);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padT = parseFloat(cs.paddingTop) || 0;
  // Line up the text's left edge and the first line's centre with the sidebar label.
  const dx = src.title.left - (dest.left + padL * s);
  const dy = src.title.top + src.title.height / 2 - (dest.top + (padT + lineH / 2) * s);
  layer.appendChild(ghost);
  const fly: Keyframe[] = [{ transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { transform: "none" }];
  anims.push(ghost.animate(fly, { duration: ms, easing: css.easeOut, fill: "both" }));
  hidden.push(title);

  // A title that wraps in the header (two or more lines) cannot come from the one-line sidebar label by a transform
  // alone: a second ghost, wrapped exactly like the header, flies on the same path and takes over from the one-line
  // ghost by an opacity crossfade in the middle of the flight, so the last frame is the real title (no snap, no gap).
  const padB = parseFloat(cs.paddingBottom) || 0;
  if (dest.height - padT - padB > lineH * 1.5) {
    const full = document.createElement("div");
    full.className = "emp-morph-ghost emp-morph-title-wrap";
    full.textContent = text;
    Object.assign(full.style, {
      left: `${dest.left}px`,
      top: `${dest.top}px`,
      width: `${dest.width}px`,
      height: `${dest.height}px`,
      boxSizing: "border-box",
      padding: cs.padding,
      font: cs.font,
      letterSpacing: cs.letterSpacing,
      lineHeight: cs.lineHeight,
      color: cs.color,
      textAlign: cs.textAlign,
      whiteSpace: "pre-wrap",
      overflowWrap: cs.overflowWrap || "break-word",
      wordBreak: cs.wordBreak,
    } satisfies Partial<CSSStyleDeclaration>);
    layer.appendChild(full);
    const swap = { delay: ms * 0.25, duration: ms * 0.5, easing: "linear", fill: "both" as const };
    anims.push(full.animate(fly, { duration: ms, easing: css.easeOut, fill: "both" }));
    anims.push(full.animate([{ opacity: 0 }, { opacity: 1 }], swap));
    anims.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], swap));
  }

  // Icon: a copy of the header icon, scaled down onto the sidebar glyph.
  if (icon && src.icon) {
    const ir = icon.getBoundingClientRect();
    if (ir.width > 0 && ir.height > 0) {
      const copy = icon.cloneNode(true) as HTMLElement;
      copy.removeAttribute("id");
      copy.classList.add("emp-morph-ghost");
      Object.assign(copy.style, { left: `${ir.left}px`, top: `${ir.top}px`, width: `${ir.width}px`, height: `${ir.height}px`, margin: "0" });
      const k = src.icon.height / ir.height;
      const ix = src.icon.left + src.icon.width / 2 - (ir.left + (ir.width * k) / 2);
      const iy = src.icon.top + src.icon.height / 2 - (ir.top + (ir.height * k) / 2);
      layer.appendChild(copy);
      anims.push(copy.animate([{ transform: `translate(${ix}px, ${iy}px) scale(${k})` }, { transform: "none" }], { duration: ms, easing: css.easeOut, fill: "both" }));
      hidden.push(icon);
    }
  }

  for (const el of hidden) el.setAttribute("data-morph-hidden", "");
  document.body.appendChild(layer);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const el of hidden) el.removeAttribute("data-morph-hidden");
    layer.remove();
  };
  void Promise.all(anims.map((a) => a.finished))
    .catch(() => undefined)
    .finally(cleanup);
  // Belt and braces: never leave the real header hidden.
  window.setTimeout(cleanup, ms + 300);
}
