/**
 * Everything a line chart draws, worked out from its numbers in one pass (no DOM, no React): the plot box, the ticks, one
 * path per line and one per fill. Five years of daily values take about a millisecond.
 */
import { axisWidth, labelWidth, niceDomain, X_AXIS_HEIGHT } from "./axis";
import { areaPath, crisp, linePath, thin, track, type Curve, type Track } from "./geometry";
import { niceTicks } from "@/lib/format";
import { spreadLabels } from "./sankeyLayout";

export interface PlotBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Tick {
  at: number;
  label: string;
  /** Where the point is when the label had to move in from the edge. */
  mark?: number;
}

export interface LineSpec {
  /** One array of numbers per drawn series (NaN for a missing value), all of one length. */
  values: Float64Array[];
  /** The series with a flat fill under them. */
  areas: readonly number[];
  /** The axis has to start at zero (a fill says "how much"). */
  fromZero?: boolean;
  /** A level line at this value ("where it started"). */
  reference?: number;
  curves: Curve[];
  /** More values the axis has to cover. */
  extra?: readonly number[];
  yAxis: "left" | "right" | "none";
  /** Words at the end of each line; the plot leaves room for them at the right. */
  ends?: readonly string[];
  width: number;
  height: number;
  font: string;
  ratio: number;
  formatY: (v: number) => string;
  /** The axis label of point i. Called for about a hundred points, never for all of them: date formatting is slow. */
  labelAt: (i: number) => string;
}

export interface LineDrawing {
  box: PlotBox;
  count: number;
  xTicks: Tick[];
  yTicks: Tick[];
  /** Gridlines, and the stronger line the plot stands on. */
  grid: string;
  base: string;
  lines: string[];
  tracks: Track[];
  /** The height of a value, in px. */
  yOf: (v: number) => number;
  /** Where the fills stand, and the fills in the order of `areas`. */
  floor: number;
  fills: string[];
  reference: string;
  /** The words at the line ends, kept apart. */
  ends: Tick[];
}

/** Room above the plot for the line's own thickness and the end dot. */
export const TOP = 8;
/** The end dot with its ring, plus a little air. */
const DOT = 7;
/** Widest name at a line's end, and the smallest distance between two. */
const END_MAX = 148;
const END_LINE = 16;

export function valueScale(values: readonly Float64Array[], opts: { includeZero?: boolean; extra?: readonly number[]; count: number }): { domain: [number, number]; ticks: number[] } {
  let lo = Infinity;
  let hi = -Infinity;
  const take = (v: number) => {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };
  for (const a of values) for (let i = 0; i < a.length; i++) take(a[i]);
  if (opts.extra) for (const v of opts.extra) take(v);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { domain: [0, 1], ticks: [0, 1] };
  if (opts.includeZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (lo === hi) return niceDomain([lo, hi], { includeZero: opts.includeZero, count: opts.count });
  // The marks fill the plot, with a little air where they do not stand on zero; only round values inside it are labelled.
  const air = (hi - lo) * 0.06;
  const domain: [number, number] = [opts.includeZero && lo === 0 ? 0 : lo - air, opts.includeZero && hi === 0 ? 0 : hi + air];
  // Two or three lines orient; more are read one by one. The line at zero is the ground, not one of them.
  const sets: number[][] = [];
  for (let count = 2; count < 10; count++) sets.push(niceTicks(domain[0], domain[1], count).filter((v) => v >= domain[0] && v <= domain[1]));
  const lines = (s: readonly number[]) => s.filter((v) => v !== 0).length;
  for (const wanted of [opts.count - 1, 2, 3]) {
    const ticks = sets.find((s) => lines(s) === wanted);
    if (ticks) return { domain, ticks };
  }
  // Only finer steps fit these values (0 to 9 by twos): every other line of them, so three stay the most.
  const fine = sets.find((s) => lines(s) > 3);
  if (fine) {
    const step = fine[1] - fine[0];
    return { domain, ticks: fine.filter((v) => Math.round(v / step) % 2 === 0) };
  }
  return niceDomain([lo, hi], { includeZero: opts.includeZero, count: opts.count });
}

/** The gridlines of a value axis as one path, and the ground line at zero (or at the foot of the plot). */
export function gridPaths(ticks: readonly { v: number; at: number }[], box: PlotBox, ratio: number, x0 = box.x0, x1 = box.x1): { grid: string; base: string } {
  let grid = "";
  let zero = false;
  let base = "";
  for (const t of ticks) {
    const line = `M${x0} ${crisp(t.at, 1, ratio)}H${x1}`;
    if (t.v === 0) {
      zero = true;
      base = line;
    } else grid += line;
  }
  if (!zero) base = `M${x0} ${crisp(box.y1, 1, ratio)}H${x1}`;
  return { grid, base };
}

/**
 * Where the labels of an axis go: the first point of every distinct label ("Dec", "Jan"), thinned until they have room.
 * Labels are asked for at a sample of points and the exact change is then found by halving, so five years of days cost
 * about a hundred format calls instead of 1,826.
 */
export function labelTicks(count: number, labelAt: (i: number) => string, xOf: (i: number) => number, x1: number, font: string, minGap = 28): Tick[] {
  if (count <= 0) return [];
  const step = Math.max(1, Math.ceil(count / 96));
  const seen: { i: number; prev: number; label: string }[] = [];
  let last: string | null = null;
  let before = 0;
  for (let i = 0; i < count; i += step) {
    const label = labelAt(i);
    if (label !== last) seen.push({ i, prev: before, label });
    last = label;
    before = i;
  }
  const widest = seen.reduce((m, s) => Math.max(m, labelWidth(s.label, font)), 0);
  const room = Math.max(1, xOf(count - 1) - xOf(0));
  // Eight names at most: an axis is there to orient, not to be read.
  const cap = Math.min(8, Math.max(2, Math.floor(room / Math.max(60, widest + minGap))));
  const every = Math.max(1, Math.ceil(seen.length / cap));
  const out: Tick[] = [];
  let free = -Infinity;
  const picked = seen.filter((_, k) => k % every === 0);
  picked.forEach((s, k) => {
    // The first point that carries this label, between the sample before it and the one that showed it.
    let lo = s.prev;
    let hi = s.i;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (labelAt(mid) === s.label) hi = mid;
      else lo = mid;
    }
    const mark = xOf(hi);
    const w = labelWidth(s.label, font);
    // The last name moves in from the edge instead of being cut or dropped.
    const at = Math.min(mark, x1 - w);
    if (at < free) return;
    // A chart that starts late in a month: its first label gives way to the month that follows it.
    const next = picked[k + 1];
    if (k === 0 && next && xOf(next.i) - at < w + 12 && picked.length > 2) return;
    out.push(at < mark ? { at, label: s.label, mark } : { at, label: s.label });
    free = at + w + 12;
  });
  return out;
}

export function drawLines(o: LineSpec): LineDrawing {
  const { values, width, height, ratio, curves } = o;
  const count = values[0]?.length ?? 0;
  const { domain, ticks } = valueScale(values, { includeZero: o.fromZero, extra: o.extra, count: height < 140 ? 3 : 4 });
  const labels = ticks.map(o.formatY);
  const yw = o.yAxis === "none" ? 0 : axisWidth(labels, o.font);
  const endW = o.ends ? Math.min(END_MAX, Math.ceil(o.ends.reduce((m, s) => Math.max(m, labelWidth(s, o.font)), 0))) + 14 : 0;
  const box: PlotBox = {
    x0: o.yAxis === "left" ? yw : 0,
    // The end dot stays inside the chart when no axis stands beside it.
    x1: Math.max(1, width - (o.yAxis === "right" ? yw : endW || DOT)),
    y0: TOP,
    y1: Math.max(TOP + 1, height - X_AXIS_HEIGHT),
  };
  const kx = count > 1 ? (box.x1 - box.x0) / (count - 1) : 0;
  const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
  const xOf = (i: number) => box.x0 + i * kx;
  const yOf = (v: number) => box.y1 - (v - domain[0]) * ky;
  const keep = Math.max(64, Math.round((box.x1 - box.x0) * 1.25));

  const tracks = values.map((vs, s) => {
    const idx = vs.length > keep * 1.2 ? thin(vs, keep) : null;
    const n = idx ? idx.length : vs.length;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const i = idx ? idx[k] : k;
      xs[k] = box.x0 + i * kx;
      const y = box.y1 - (vs[i] - domain[0]) * ky;
      // Steps are long level lines: they sit on the pixel grid.
      ys[k] = curves[s] === "stepAfter" ? crisp(y, 2, ratio) : y;
    }
    return track(xs, ys, curves[s]);
  });

  const at = ticks.map((v) => ({ v, at: yOf(v) }));
  const { grid, base } = gridPaths(at, box, ratio);
  const floor = Math.round(yOf(Math.min(domain[1], Math.max(domain[0], 0))) * ratio) / ratio;
  const ref = o.reference !== undefined && o.reference === o.reference ? `M${box.x0} ${crisp(yOf(o.reference), 1, ratio)}H${box.x1}` : "";

  let ends: Tick[] = [];
  if (o.ends && count) {
    const want = tracks.map((t, s) => ({ s, y: lastOf(t.ys) })).filter((e) => e.y === e.y);
    want.sort((a, b) => a.y - b.y);
    const ys = spreadLabels(want.map((e) => e.y), height, END_LINE, box.y0, box.y1 - 2);
    ends = want.map((e, k) => ({ at: ys[k], label: o.ends![e.s], mark: e.s }));
  }

  return {
    box,
    count,
    xTicks: labelTicks(count, o.labelAt, xOf, o.ends ? box.x1 + 8 : width, o.font),
    yTicks: o.yAxis === "none" ? [] : at.map((t, i) => ({ at: t.at, label: labels[i] })),
    grid,
    base,
    lines: tracks.map(linePath),
    tracks,
    yOf,
    floor,
    fills: o.areas.map((s) => (tracks[s] ? areaPath(tracks[s], floor) : "")),
    reference: ref,
    ends,
  };
}

function lastOf(ys: Float64Array): number {
  for (let i = ys.length - 1; i >= 0; i--) if (ys[i] === ys[i]) return ys[i];
  return NaN;
}
