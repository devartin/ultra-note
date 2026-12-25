/** Shared axis/format helpers for Recharts wrappers (§13.5). */
import { createElement } from "react";
import { formatCompact, formatNumber, formatPercent, niceTicks } from "@/lib/format";
import type { ChartTheme } from "./theme";

export type ValueFormat = "money" | "number" | "percent" | ((n: number) => string);

export const MARGIN = { top: 8, right: 0, bottom: 0, left: 0 } as const;
export const X_AXIS_HEIGHT = 26;
export const MASK = "•••";

/**
 * Formatter for "View as table" cells: money keeps its cents on every row, so a column reads at one precision
 * ($678.30 above $1,454.00, never above $1,454); other kinds as `valueFormatter`.
 */
export function tableFormatter(kind: ValueFormat, currency?: string): (n: number) => string {
  return valueFormatter(kind, currency, true);
}

/** Compact tick formatter ($12.4k, 4.2%), masked under Hide numbers. */
export function tickFormatter(kind: ValueFormat, currency = "USD", privacy = false): (n: number) => string {
  if (privacy) return () => MASK;
  if (typeof kind === "function") return kind;
  if (kind === "money") return (n) => formatCompact(n, { currency });
  if (kind === "percent") return (n) => formatCompact(n, { percent: true });
  return (n) => formatCompact(n);
}

/** Full-precision formatter for tooltips / readouts; `cents` keeps the cents on amounts of 1,000 and more too (tables). */
export function valueFormatter(kind: ValueFormat, currency = "USD", cents = false): (n: number) => string {
  if (typeof kind === "function") return kind;
  if (kind === "money") {
    return (n) => {
      const abs = Math.abs(n);
      const digits = cents || abs < 1000 ? 2 : 0;
      const s = formatNumber(abs, { style: "currency", currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: digits, minimumFractionDigits: digits });
      return (n < 0 ? "−" : "") + s;
    };
  }
  if (kind === "percent") return (n) => formatPercent(n, { digits: 1 });
  return (n) => formatNumber(n, { maximumFractionDigits: 2 });
}

/** 4–5 nice ticks covering the values (optionally including zero). */
export function niceDomain(values: readonly number[], opts: { includeZero?: boolean; count?: number } = {}): { domain: [number, number]; ticks: number[] } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return { domain: [0, 1], ticks: [0, 1] };
  if (opts.includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  const ticks = niceTicks(lo, hi, opts.count ?? 5);
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks };
}

export function tickStyle(t: ChartTheme) {
  return { fontSize: 12, fill: t.textTertiary, fontFamily: t.fontFamily } as const;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** The width of `label` in the tick font (12px), or an estimate where there is no canvas (tests). Never touches layout. */
export function labelWidth(label: string, font: string): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = `12px ${font}`;
    const w = measureCtx.measureText(label).width;
    if (Number.isFinite(w) && w > 0) return w;
  }
  // Wide glyphs ("−", "$", tabular digits) run about 7px at 12px.
  return label.length * 7;
}

/** A label cut to `max` px with an ellipsis; one that would keep fewer than two letters is left out. */
export function fitLabel(label: string, max: number, font: string): string {
  const w = labelWidth(label, font);
  if (w <= max) return label;
  const keep = Math.floor((label.length * (max - 9)) / w);
  return keep < 2 ? "" : `${label.slice(0, keep).trimEnd()}…`;
}

/** A value-axis width that fits its widest label, with 12px between the plot and the label and 3px to spare. */
export function axisWidth(labels: readonly string[], font: string): number {
  const widest = labels.reduce((m, s) => Math.max(m, labelWidth(s, font)), 0);
  return Math.max(28, Math.ceil(widest + 12 + 3));
}

/** Any colour at an alpha: rgba() for a plain colour (a canvas needs one), color-mix() for a var(). */
export function withAlpha(color: string, a: number): string {
  const c = color.trim();
  if (c.startsWith("var(")) return `color-mix(in oklab, ${c} ${Math.round(a * 1000) / 10}%, transparent)`;
  if (c.startsWith("#")) {
    let h = c.slice(1);
    if (h.length === 3) h = h.split("").map((x) => x + x).join("");
    const n = parseInt(h.slice(0, 6), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (m) {
    const [r, g, b] = m[1].split(",").map((x) => parseFloat(x));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return c;
}

/**
 * A tick drawn as a plain SVG `<text>` (3c perf): Recharts' own tick text measures every label word with
 * `getStringSize` when the axis passes its width, which forces a page layout per new label (30-50 ms each in the desktop
 * webview, on a chart's first render). Value axes (Y) need no wrapping, so their labels are drawn as they are.
 */
export function plainTick(t: ChartTheme, format: (v: unknown) => string) {
  const style = tickStyle(t);
  return function PlainTick(p: { x?: number | string; y?: number | string; payload?: { value?: unknown }; textAnchor?: string }) {
    const anchor = p.textAnchor === "start" || p.textAnchor === "middle" || p.textAnchor === "end" ? p.textAnchor : "end";
    return createElement("text", { x: Number(p.x ?? 0), y: Number(p.y ?? 0), dy: "0.355em", textAnchor: anchor, ...style }, format(p.payload?.value));
  };
}

/**
 * X-axis tick that keeps edge labels inside the SVG: a centred label that would spill past the left/right edge is
 * anchored to that edge instead (otherwise "Nov '23" at x=0 is clipped to "ov '23").
 */
export function edgeAwareTick(t: ChartTheme, format: (v: unknown) => string, width: number) {
  const style = tickStyle(t);
  return function EdgeTick(p: { x?: number | string; y?: number | string; payload?: { value?: unknown }; visibleTicksCount?: number }) {
    const label = format(p.payload?.value);
    const half = (label.length * style.fontSize * 0.56) / 2;
    const spacing = width / Math.max(1, p.visibleTicksCount ?? 1);
    // Room to slide the label inward before it would collide with its neighbour.
    const room = spacing - 2 * half - 6;
    let x = Number(p.x ?? 0);
    let anchor: "start" | "middle" | "end" = "middle";
    if (x - half < 0) {
      if (half - x > room) return createElement("g");
      anchor = "start";
      x = 0;
    } else if (x + half > width) {
      if (x + half - width > room) return createElement("g");
      anchor = "end";
      x = width;
    }
    return createElement("text", { x, y: Number(p.y ?? 0), dy: "0.71em", textAnchor: anchor, ...style }, label);
  };
}
