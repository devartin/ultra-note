/**
 * Chart theme (§13.5): every colour is read from CSS custom properties on <html> and recomputed when
 * data-theme / data-accent / data-numbers / data-contrast change. Charts never hard-code hex values.
 */
import { useSyncExternalStore } from "react";
import { subscribeRootAttrs } from "@/ui/motion/useReducedEffects";

export interface ChartTheme {
  dark: boolean;
  text: string;
  textSecondary: string;
  textTertiary: string;
  grid: string;
  border: string;
  borderSubtle: string;
  surface1: string;
  surface2: string;
  canvas: string;
  overlay: string;
  accent: string;
  accentSoft: string;
  gain: string;
  loss: string;
  gainSoft: string;
  lossSoft: string;
  warning: string;
  info: string;
  categorical: string[];
  other: string;
  areaTop: number;
  /** Ink for single-series trend lines (§5.6) and its area-fill top stop. */
  chartLine: string;
  chartFillTop: string;
  /** Label inks on filled marks (`--chart-ink-light` / `--chart-ink-dark`, the same in every theme): see `inkOn`. */
  inkLight: string;
  inkDark: string;
  fontFamily: string;
  privacy: boolean;
  reducedMotion: boolean;
}

let cached: ChartTheme | null = null;
let cacheKey = "";

function read(): ChartTheme {
  const root = document.documentElement;
  const key = ["data-theme", "data-accent", "data-numbers", "data-contrast", "data-privacy", "data-motion"].map((a) => root.getAttribute(a)).join("|");
  if (cached && key === cacheKey) return cached;
  const cs = getComputedStyle(root);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  const theme = root.getAttribute("data-theme");
  cached = {
    dark: theme === "dark" || theme === "midnight",
    text: v("--text-primary"),
    textSecondary: v("--text-secondary"),
    textTertiary: v("--text-tertiary"),
    grid: v("--chart-grid"),
    border: v("--border"),
    borderSubtle: v("--border-subtle"),
    surface1: v("--bg-surface-1"),
    surface2: v("--bg-surface-2"),
    canvas: v("--bg-canvas"),
    overlay: v("--bg-overlay"),
    accent: v("--accent-solid"),
    accentSoft: v("--accent-soft"),
    gain: v("--gain"),
    loss: v("--loss"),
    gainSoft: v("--gain-soft"),
    lossSoft: v("--loss-soft"),
    warning: v("--warning"),
    info: v("--info"),
    categorical: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--cat-${i}`)),
    other: v("--cat-other"),
    areaTop: parseFloat(v("--chart-area-top")) || 0.22,
    chartLine: v("--chart-line") || v("--text-primary"),
    chartFillTop: v("--chart-fill-top") || "rgba(16,16,24,.13)",
    inkLight: v("--chart-ink-light"),
    inkDark: v("--chart-ink-dark"),
    fontFamily: v("--font-ui") || "IBM Plex Sans Variable, ui-sans-serif, system-ui, sans-serif",
    privacy: root.getAttribute("data-privacy") === "on",
    reducedMotion: root.getAttribute("data-motion") === "reduced",
  };
  cacheKey = key;
  return cached;
}

export function getChartTheme(): ChartTheme {
  return read();
}

/** Subscribe to theme changes; stable object identity until an attribute changes. */
export function useChartTheme(): ChartTheme {
  return useSyncExternalStore(subscribeRootAttrs, read, read);
}

/** Series colour for index i (categorical order, §3.5). */
export function seriesColor(t: ChartTheme, i: number): string {
  return i < 0 ? t.other : t.categorical[i % 8];
}

/**
 * Default colour for an uncoloured series: a single series is ink (--chart-line, DESIGN §2.3 — the app is monochrome
 * and a lone series has nothing to be told apart from); the categorical palette only starts at 2+ series.
 */
export function defaultSeriesColor(t: ChartTheme, i: number, count: number): string {
  return count <= 1 ? t.chartLine : seriesColor(t, i);
}

/** Parse `#rgb`, `#rrggbb` or `rgb()/rgba()` into 0–255 channels; undefined for anything else (color-mix, names). */
export function parseRgb(c: string): [number, number, number] | undefined {
  const s = c.trim();
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (h) {
    const x = h[1].length === 3 ? [...h[1]].map((d) => d + d).join("") : h[1];
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as [number, number, number];
  }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: [number, number, number]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
/** WCAG contrast ratio of two opaque colours. */
export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * Text colour for a label sitting on `fill` drawn at `opacity` over `under` (the card surface): of `inks` (light, dark —
 * the theme's `inkLight` / `inkDark`), the one with the higher contrast. The categorical hues are mid-tone in every
 * theme, so white text alone fails 4.5:1 on most of them (fix1 walk-enc#11). A fill that is not a plain colour gets the
 * first ink.
 */
export function inkOn(fill: string, under: string, opacity: number, inks: readonly [string, string]): string {
  const f = parseRgb(fill);
  const [light, dark] = inks.map(parseRgb);
  if (!f || !light || !dark) return inks[0];
  const u = parseRgb(under) ?? f;
  const mixed = f.map((c, i) => c * opacity + u[i] * (1 - opacity)) as [number, number, number];
  return contrastRatio(mixed, light) >= contrastRatio(mixed, dark) ? inks[0] : inks[1];
}

/** Sequential palette: accent at .12/.28/.48/.70/1 (zero → surface-2). */
export const SEQUENTIAL_ALPHAS = [0.12, 0.28, 0.48, 0.7, 1] as const;
export function sequentialColor(t: ChartTheme, level: number): string {
  if (level <= 0) return t.surface2;
  const a = SEQUENTIAL_ALPHAS[Math.min(SEQUENTIAL_ALPHAS.length - 1, level - 1)];
  return `color-mix(in oklab, ${t.accent} ${a * 100}%, transparent)`;
}

/** Diverging palette: loss 1/.6/.3, surface-2 midpoint, gain .3/.6/1 — `x` in [-1, 1]. */
export function divergingColor(t: ChartTheme, x: number): string {
  if (!Number.isFinite(x) || Math.abs(x) < 0.05) return t.surface2;
  const steps = [0.3, 0.6, 1];
  const a = steps[Math.min(2, Math.floor(Math.abs(x) * 3 - 1e-9))];
  return `color-mix(in oklab, ${x > 0 ? t.gain : t.loss} ${a * 100}%, transparent)`;
}

/** Apply alpha to any CSS colour. */
export function alpha(color: string, a: number): string {
  return `color-mix(in oklab, ${color} ${Math.round(a * 1000) / 10}%, transparent)`;
}

/** Resolve `var(--token)` strings to concrete colours (SVG presentation attributes can't use var()). */
export function resolveColor(c: string | undefined): string | undefined {
  if (!c || !c.startsWith("var(")) return c;
  const m = /var\((--[\w-]+)/.exec(c);
  if (!m || typeof document === "undefined") return c;
  return getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || c;
}
