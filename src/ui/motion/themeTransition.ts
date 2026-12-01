/**
 * Theme and accent switches (1.0 brief §4; register.ts `themeSwitch`, C0): colours change at once, on every platform
 * and in every motion setting. The v2 circular clip-path reveal (480ms) and the 240ms View Transition colour crossfade
 * are retired: neither was opacity/transform, neither was registered, and both ran only on macOS / Windows (WebKitGTK
 * never runs View Transitions), so Linux and the other desktops looked different.
 *
 * "At once" also means no hover transitions catching the change: about sixty elements carry a base
 * `transition: color / background-color / border-color / box-shadow var(--dur-hover-out)` (buttons, sidebar rows,
 * calendar cells, keycaps), so a plain attribute change made them cross-fade over 100–120 ms while the canvas flipped
 * at once. `withoutTransitions` sets `:root[data-color-switch]` (theme.css: `transition: none !important` on every
 * element), applies the change, makes the browser compute the new colours, and drops the attribute on the next frame.
 *
 * The two older helpers keep their signatures so callers (palette, commands, Settings) stay unchanged.
 */

const ATTR = "data-color-switch";
let depth = 0;

/** Run `apply` (a colour change: theme, accent, contrast, number colours) so that nothing transitions to it. */
export function withoutTransitions(apply: () => void): void {
  if (typeof document === "undefined") {
    apply();
    return;
  }
  const end = hold();
  try {
    apply();
  } finally {
    end();
  }
}

/**
 * Suppress transitions from now until the next frame, for a colour change the caller makes right after (synchronously).
 * Returns nothing; the attribute drops itself after the browser has computed the new colours.
 */
function suppressUntilNextFrame(): void {
  if (typeof document === "undefined") return;
  hold()();
}

/** Set the attribute now; the returned function schedules its removal (once) after the new colours are computed. */
function hold(): () => void {
  const root = document.documentElement;
  depth++;
  root.setAttribute(ATTR, "");
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      // Compute styles with the new colours while transitions are still off, so dropping the attribute starts none.
      void root.offsetWidth;
      if (--depth <= 0) {
        depth = 0;
        root.removeAttribute(ATTR);
      }
    };
    // The next frame, or a short timer when the window runs no frames (hidden, minimised).
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(release);
    window.setTimeout(release, 100);
  };
}

/** Apply a colour change at once. `ms` is ignored; without `apply` the caller changes the attributes itself, now. */
export function crossfadeColors(_ms = 0, apply?: () => void): void {
  void _ms;
  if (apply) withoutTransitions(apply);
  else suppressUntilNextFrame();
}

/** Apply a theme change at once. `origin` is accepted for API compatibility. */
export function switchThemeWithReveal(apply: () => void, _origin?: { x: number; y: number } | HTMLElement | null): void {
  void _origin;
  withoutTransitions(apply);
}
