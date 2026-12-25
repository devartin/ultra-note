/**
 * Chart theme (docs/design/LOOK.md §2, §6): every colour is a CSS custom property, read again when data-theme / data-accent /
 * data-numbers / data-contrast change. A single series is the accent; several are the content colours; what they are compared
 * with is ink at 34%. SVG paint accepts var() and color-mix(); a canvas needs `resolveVar`.
 */
import { useSyncExternalStore } from "react";
import { hue, hueOf } from "./hue";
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
  /** Now, today, late, over: never decoration. */
  now: string;
  nowText: string;
  gain: string;
  loss: string;
  gainSoft: string;
  lossSoft: string;
  warning: string;
  info: string;
  categorical: string[];
  other: string;
  areaTop: number;
  /** A single series: the accent. */
  chartLine: string;
  /** What a series is compared with (last year, a benchmark, what was paid in). */
  compare: string;
  chartFillTop: string;
  fontFamily: string;
  privacy: boolean;
  reducedMotion: boolean;
}

/** The colour of a lone series (`--area`, which is the accent). */
export const AREA = "var(--area)";
/** Ink at 34%: comparison lines. */
export const COMPARE = "rgba(var(--text-rgb), 0.34)";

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
    accent: AREA,
    accentSoft: "var(--area-wash)",
    now: v("--now"),
    nowText: v("--now-text"),
    gain: v("--gain"),
    loss: v("--loss"),
    gainSoft: v("--gain-soft"),
    lossSoft: v("--loss-soft"),
    warning: v("--warning"),
    info: v("--info"),
    // The content colours, in the order that keeps neighbours apart.
    categorical: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `var(--cat-${i})`),
    other: "var(--cat-other)",
    areaTop: parseFloat(v("--chart-area-top")) || 0,
    chartLine: AREA,
    compare: COMPARE,
    chartFillTop: v("--chart-fill-top") || "transparent",
    fontFamily: v("--font-ui") || "system-ui, sans-serif",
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

/** Default colour for an uncoloured series: a lone series is the accent; the content colours start at two. */
export function defaultSeriesColor(t: ChartTheme, i: number, count: number): string {
  return count <= 1 ? t.chartLine : seriesColor(t, i);
}

/** Apply alpha to any CSS colour. */
export function alpha(color: string, a: number): string {
  return `color-mix(in oklab, ${color} ${Math.round(a * 1000) / 10}%, transparent)`;
}

/** A colour a caller chose, as SVG paint: a stored name ("green") becomes its content colour, `var()` and hex pass through. */
export function resolveColor(c: string | undefined): string | undefined {
  if (!c) return undefined;
  if (/^var\(--(accent(-solid|-text)?|chart-line)\)$/.test(c)) return AREA;
  return hueOf(c) ? hue(c) : c;
}

/** A neutral line colour a caller picked for what its series is compared with. */
export const isNeutral = (c: string | undefined): boolean => c === undefined || /^var\(--(text|border)-/.test(c);

/** The concrete value of a colour where `el` stands, for a canvas: `var(--x)` is read off the element, others returned. */
export function resolveVar(el: Element, c: string): string {
  const m = /^var\((--[\w-]+)/.exec(c);
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() || c : c;
}
