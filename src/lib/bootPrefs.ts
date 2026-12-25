/**
 * Boot preference cache (D-23). The ONLY module allowed to touch Web Storage (§9.11):
 * `localStorage['emp.boot']` holds `{theme, accent, motion, density, textSize}` and nothing else.
 * Device settings (Rust) are the source of truth; callers mirror them here after `settings_get`/`settings_set_device`.
 *
 * The inline snippet in index.html performs the same resolution before first paint; keep the two in sync.
 */

import { withoutTransitions } from "@/ui/motion/themeTransition";

export type ThemePref = "system" | "light" | "dark" | "midnight";
export type ResolvedTheme = "light" | "dark" | "midnight";
export type AccentName = "graphite" | "iris" | "ocean" | "jade" | "amber" | "ruby" | "orchid";
export type MotionPref = "system" | "reduced" | "full";
export type Density = "comfortable" | "compact";
export type TextSize = "s" | "m" | "l" | "xl";
export type ContrastPref = "system" | "more";
export type NumberColors = "standard" | "cvd" | "eastasian" | "mono";

export interface BootPrefs {
  theme: ThemePref;
  accent: AccentName;
  motion: MotionPref;
  density: Density;
  textSize: TextSize;
}

export const ACCENTS: readonly AccentName[] = ["graphite", "iris", "ocean", "jade", "amber", "ruby", "orchid"] as const;
export const DEFAULT_BOOT: BootPrefs = { theme: "system", accent: "graphite", motion: "system", density: "comfortable", textSize: "m" };

const KEY = "emp.boot";
const THEMES: readonly ThemePref[] = ["system", "light", "dark", "midnight"];
const MOTIONS: readonly MotionPref[] = ["system", "reduced", "full"];
const DENSITIES: readonly Density[] = ["comfortable", "compact"];
const SIZES: readonly TextSize[] = ["s", "m", "l", "xl"];

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function readBootPrefs(): BootPrefs {
  let raw: unknown = null;
  try {
    const s = window.localStorage.getItem(KEY);
    raw = s ? JSON.parse(s) : null;
  } catch {
    raw = null;
  }
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    theme: pick(o.theme, THEMES, DEFAULT_BOOT.theme),
    accent: pick(o.accent, ACCENTS, DEFAULT_BOOT.accent),
    motion: pick(o.motion, MOTIONS, DEFAULT_BOOT.motion),
    density: pick(o.density, DENSITIES, DEFAULT_BOOT.density),
    textSize: pick(o.textSize, SIZES, DEFAULT_BOOT.textSize),
  };
}

export function writeBootPrefs(patch: Partial<BootPrefs>): BootPrefs {
  const next = { ...readBootPrefs(), ...patch };
  try {
    // Whitelist the five keys explicitly — never persist anything else here.
    const { theme, accent, motion, density, textSize } = next;
    window.localStorage.setItem(KEY, JSON.stringify({ theme, accent, motion, density, textSize }));
  } catch {
    /* storage unavailable (private mode) — attributes still apply for this session */
  }
  return next;
}

const mq = (q: string): boolean => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(q).matches;

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === "system") return mq("(prefers-color-scheme: dark)") ? "dark" : "light";
  return pref;
}

export function resolveMotion(pref: MotionPref): "full" | "reduced" {
  if (pref === "system") return mq("(prefers-reduced-motion: reduce)") ? "reduced" : "full";
  return pref;
}

/**
 * Decorative effects (`data-effects`: highlight sweeps, pulsing dots, particles). Ultranote 1.0 has no effects
 * setting (brief §2.4; there is no glass any more): they follow reduce motion and the OS "reduce transparency".
 */
export function resolveEffects(motion: MotionPref): "full" | "reduced" {
  return resolveMotion(motion) === "reduced" || mq("(prefers-reduced-transparency: reduce)") ? "reduced" : "full";
}

export function resolveContrast(pref: ContrastPref): "normal" | "more" {
  if (pref === "system") return mq("(prefers-contrast: more)") ? "more" : "normal";
  return pref;
}

/** Map a motion preference to motion's MotionConfig `reducedMotion` (§4.3). */
export function motionConfigValue(pref: MotionPref): "user" | "always" | "never" {
  return pref === "system" ? "user" : pref === "reduced" ? "always" : "never";
}

let current: BootPrefs = DEFAULT_BOOT;
let contrastPref: ContrastPref = "system";

function setAttr(name: string, value: string) {
  const el = document.documentElement;
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** Whether setting these attributes would change any of them (a colour change, when they are colour attributes). */
function changes(attrs: Record<string, string | undefined>): boolean {
  const el = document.documentElement;
  return Object.entries(attrs).some(([k, v]) => v !== undefined && el.hasAttribute(k) && el.getAttribute(k) !== v);
}

/** Apply boot prefs to <html> data-* attributes (§3). Idempotent. */
export function applyBootPrefs(p: BootPrefs): void {
  current = p;
  const theme = resolveTheme(p.theme);
  const apply = () => {
    setAttr("data-theme", theme);
    setAttr("data-accent", p.accent);
    setAttr("data-motion", resolveMotion(p.motion));
    setAttr("data-effects", resolveEffects(p.motion));
    setAttr("data-density", p.density);
    setAttr("data-text-size", p.textSize);
    document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
  };
  // Theme and accent changes apply at once, with no hover transition catching them (brief §4, register themeSwitch).
  if (changes({ "data-theme": theme, "data-accent": p.accent })) withoutTransitions(apply);
  else apply();
}

/** Device-setting attributes that are not part of the boot cache. */
export function applyAppearance(opts: {
  contrast?: ContrastPref;
  numberColors?: NumberColors;
  readableFont?: boolean;
  letterSpacing?: boolean;
}): void {
  if (opts.contrast) contrastPref = opts.contrast;
  const contrast = resolveContrast(contrastPref);
  const apply = () => {
    setAttr("data-effects", resolveEffects(current.motion));
    setAttr("data-contrast", contrast);
    if (opts.numberColors) setAttr("data-numbers", opts.numberColors);
    if (opts.readableFont !== undefined) setAttr("data-readable", opts.readableFont ? "on" : "off");
    if (opts.letterSpacing !== undefined) setAttr("data-letter-spacing", opts.letterSpacing ? "wide" : "normal");
  };
  // Contrast and number colours are colour changes too: at once, like the theme.
  if (changes({ "data-contrast": contrast, "data-numbers": opts.numberColors })) withoutTransitions(apply);
  else apply();
}

export function getBootPrefs(): BootPrefs {
  return current;
}

/** Persist + apply in one step (what settings UIs should call after a successful `settings_set_device`). */
export function updateBootPrefs(patch: Partial<BootPrefs>): BootPrefs {
  const next = writeBootPrefs(patch);
  applyBootPrefs(next);
  return next;
}

let watching = false;
/** Keep `system` values live when the OS appearance changes. Call once at startup. */
export function watchSystemPrefs(): () => void {
  if (watching || typeof window === "undefined" || !window.matchMedia) return () => {};
  watching = true;
  const queries = [
    "(prefers-color-scheme: dark)",
    "(prefers-reduced-motion: reduce)",
    "(prefers-contrast: more)",
    "(prefers-reduced-transparency: reduce)",
  ].map((q) => window.matchMedia(q));
  const onChange = () => {
    applyBootPrefs(current);
    applyAppearance({});
  };
  queries.forEach((m) => m.addEventListener("change", onChange));
  return () => {
    watching = false;
    queries.forEach((m) => m.removeEventListener("change", onChange));
  };
}

/** Read prefs, apply everything and start watching. Safe to call more than once. */
export function initAppearance(): BootPrefs {
  const p = readBootPrefs();
  applyBootPrefs(p);
  applyAppearance({});
  watchSystemPrefs();
  return p;
}
