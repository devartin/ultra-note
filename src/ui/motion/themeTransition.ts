/**
 * Theme and accent switches (1.0 brief §4; register.ts `themeSwitch`, C0): colours change at once, on every platform
 * and in every motion setting. The v2 circular clip-path reveal (480ms) and the 240ms View Transition colour crossfade
 * are retired: neither was opacity/transform, neither was registered, and both ran only on macOS / Windows (WebKitGTK
 * never runs View Transitions), so Linux and the other desktops looked different.
 *
 * The two helpers keep their signatures so callers (palette, commands, Settings) stay unchanged.
 */

/** Apply a colour change. `ms` is ignored (instant); without `apply` the caller changes the attributes itself. */
export function crossfadeColors(_ms = 0, apply?: () => void): void {
  void _ms;
  apply?.();
}

/** Apply a theme change at once. `origin` is accepted for API compatibility. */
export function switchThemeWithReveal(apply: () => void, _origin?: { x: number; y: number } | HTMLElement | null): void {
  void _origin;
  apply();
}
