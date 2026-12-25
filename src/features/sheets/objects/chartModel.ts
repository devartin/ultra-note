/**
 * Sheet chart data (`sheet_chart_data`) → what the src/charts kit draws: rows keyed by series, pie slices, scatter
 * points, the value formatter (the cells' own number format) and the accessible summary. Pure; tested in
 * objects.test.ts.
 */
import { regionShown } from '../region';
import type { SheetChartData, SheetChartSpec, SheetChartType } from '@/backend/types';
import { formatValue } from '../engine/numfmt';

export interface ChartRow {
  x: string;
  [series: string]: string | number | null;
}

export interface ChartSeriesKey {
  key: string;
  label: string;
}

export const TYPE_LABEL: Record<SheetChartType, string> = { bar: 'Column', line: 'Line', area: 'Area', pie: 'Pie', scatter: 'Scatter' };

/** What one chart reads at most (the backends' `MAX_CHART_POINTS` and `MAX_SERIES`). */
export const MAX_POINTS = 5_000;
export const MAX_SERIES = 24;

/**
 * A computed value that is zero to the cells' precision (a loan's last balance of -3e-10) is drawn as 0, so the axis
 * doesn't grow a negative step for it. `scale` is the largest magnitude in the chart.
 */
export function snapZero(v: number, scale: number): number {
  return Math.abs(v) <= scale * 1e-9 ? 0 : v;
}

function scaleOf(data: SheetChartData): number {
  let m = 0;
  for (const s of data.series) for (const v of s.values) if (typeof v === 'number' && Number.isFinite(v)) m = Math.max(m, Math.abs(v));
  return m;
}

export function seriesKeys(data: SheetChartData): ChartSeriesKey[] {
  return data.series.map((s, i) => ({ key: `s${i}`, label: s.name }));
}

/**
 * One row per category with each series' value under `s<i>` (null where a cell is empty or not a number). `x` is the
 * row's position, not its label: labels repeat (two "Feb" rows are two points), and the axis would fold equal labels
 * into one place. `categoryLabel` turns `x` back into the label for ticks and tooltips.
 */
export function chartRows(data: SheetChartData): ChartRow[] {
  const scale = scaleOf(data);
  return data.categories.map((_, i) => {
    const row: ChartRow = { x: String(i) };
    data.series.forEach((s, j) => {
      const v = s.values[i];
      row[`s${j}`] = v === undefined || v === null || !Number.isFinite(v) ? null : snapZero(v, scale);
    });
    return row;
  });
}

/** The label of a `chartRows` row from its `x`. */
export function categoryLabel(data: SheetChartData | null): (x: unknown) => string {
  return (x) => {
    const i = Number(x);
    return data && Number.isInteger(i) ? (data.categories[i] ?? '') : String(x ?? '');
  };
}

/** Pie slices: the first series, one slice per category (non-positive values can't be drawn as a slice). */
export function pieSlices(data: SheetChartData): { id: string; label: string; value: number }[] {
  const s = data.series[0];
  if (!s) return [];
  const scale = scaleOf(data);
  const out: { id: string; label: string; value: number }[] = [];
  data.categories.forEach((label, i) => {
    const raw = s.values[i];
    const v = typeof raw === 'number' && Number.isFinite(raw) ? snapZero(raw, scale) : null;
    if (v !== null && v > 0) out.push({ id: `${i}:${label}`, label: label || `${i + 1}`, value: v });
  });
  return out;
}

/** Legend rows of the kit's Donut (28 px each, at most 8: the top 7 and "Other"). */
const PIE_ROW = 28;
const PIE_MIN = 96;
const PIE_LIST = 150;

/**
 * How a pie fits a `width` × `height` box: the ring's size and where its legend goes. The legend goes where it was
 * asked for when it fits (a list under the ring needs its rows' height; one beside it, 150 px of width and its rows'
 * height), else on the other side when that fits, else it is left out. Asked for at the bottom, a wide short box still
 * puts it on the right when the ring would come out much smaller (that's how Insert chart's default looks right).
 */
export function pieLayout(width: number, height: number, slices: number, legend: 'bottom' | 'right' | 'none'): { size: number; legend: false | 'bottom' | 'right' } {
  const rows = Math.min(slices, 8);
  const whole = Math.max(0, Math.floor(Math.min(width, height)));
  if (legend === 'none' || rows === 0) return { size: whole, legend: false };
  const right = Math.floor(Math.min(height, width - 24 - PIE_LIST, width * 0.55));
  const rightFits = rows * PIE_ROW <= height && right >= PIE_MIN;
  const bottom = Math.floor(Math.min(width, height - rows * PIE_ROW - 12));
  const bottomFits = bottom >= PIE_MIN;
  const pick = legend === 'right' ? (rightFits ? 'right' : bottomFits ? 'bottom' : null) : bottomFits && (!rightFits || bottom >= right * 0.75) ? 'bottom' : rightFits ? 'right' : null;
  if (pick === 'right') return { size: right, legend: 'right' };
  if (pick === 'bottom') return { size: bottom, legend: 'bottom' };
  return { size: whole, legend: false };
}

/** Scatter points per series: x from the label cells when they are numbers, else 1, 2, 3 … */
export function scatterPoints(data: SheetChartData): { x: number; y: number; label: string }[][] {
  const scale = scaleOf(data);
  return data.series.map((s) =>
    s.values.flatMap((y, i) => {
      const x = data.xs ? data.xs[i] : i + 1;
      if (typeof y !== 'number' || !Number.isFinite(y) || typeof x !== 'number' || !Number.isFinite(x)) return [];
      return [{ x, y: snapZero(y, scale), label: data.categories[i] ?? String(i + 1) }];
    }),
  );
}

/** Values as the cells show them (their number format), so a chart of dollars reads in dollars. */
export function valueFormat(numFmt: string | undefined): (n: number) => string {
  if (!numFmt) return (n) => regionShown(formatValue(n, undefined).text);
  return (n) => regionShown(formatValue(n, numFmt).text);
}

/** Axis ticks: the cells' format without decimals once values are large, so ticks stay short. */
export function tickFormat(numFmt: string | undefined): (n: number) => string {
  const full = valueFormat(numFmt);
  const whole = numFmt ? valueFormat(numFmt.replace(/\.0+(?=[^0#?]|$)/g, '')) : full;
  return (n) => (Math.abs(n) >= 100 && Number.isInteger(Math.round(n)) ? whole(n) : full(n));
}

/** Whether the data has anything a chart can draw. */
export function hasPoints(type: SheetChartType, data: SheetChartData): boolean {
  if (data.error) return false;
  if (type === 'pie') return pieSlices(data).length > 0;
  if (type === 'scatter') return scatterPoints(data).some((p) => p.length > 0);
  return data.series.some((s) => s.values.some((v) => typeof v === 'number' && Number.isFinite(v)));
}

/** What a screen reader hears for the chart box: what it is and which cells it shows. */
export function chartSummary(spec: SheetChartSpec, data: SheetChartData | null): string {
  const name = spec.title?.trim() || 'Untitled chart';
  const kind = `${TYPE_LABEL[spec.type].toLowerCase()} chart`;
  if (!data) return `${name}, ${kind} of ${spec.range}`;
  if (!hasPoints(spec.type, data)) return `${name}, ${kind} of ${spec.range}: nothing to show yet`;
  const n = data.series.length;
  const note = truncatedNote(data);
  return `${name}, ${kind} of ${spec.range}: ${n} series over ${data.categories.length.toLocaleString()} ${data.categories.length === 1 ? 'point' : 'points'}${note ? `. ${note}` : ''}`;
}

/** What a chart's description calls it: its title; an untitled pie, the series it draws (its first); else "Chart". */
export function chartName(spec: SheetChartSpec, data: SheetChartData | null): string {
  return spec.title?.trim() || (spec.type === 'pie' ? data?.series[0]?.name.trim() : '') || 'Chart';
}

/**
 * What the numbers say, for the plot's own summary: each series' first and last value with its low and high (up to
 * three series), a pie's total and largest slices, a scatter's spread. Never a share of a total for a line of values
 * over time (a column chart of 360 payments isn't 360 parts of one thing).
 */
export function dataSummary(spec: SheetChartSpec, data: SheetChartData | null, fmt: (n: number) => string): string {
  const name = chartName(spec, data);
  if (!data) return `${name}: loading`;
  if (!hasPoints(spec.type, data)) return `${name}: ${sentence(emptyReason(spec.type, data))}`;
  const note = truncatedNote(data);
  const tail = note ? ` ${note}.` : '';
  if (spec.type === 'pie') {
    const slices = pieSlices(data);
    const total = slices.reduce((a, s) => a + s.value, 0);
    const top = [...slices].sort((a, b) => b.value - a.value).slice(0, 3);
    return `${name}: total ${fmt(total)}. Largest: ${top.map((s) => `${s.label} ${fmt(s.value)} (${Math.round((s.value / total) * 100)}%)`).join(', ')}.${tail}`;
  }
  if (spec.type === 'scatter') {
    const pts = scatterPoints(data).flat();
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return `${name}: ${pts.length.toLocaleString()} ${pts.length === 1 ? 'point' : 'points'}, x from ${Math.min(...xs)} to ${Math.max(...xs)}, y from ${fmt(Math.min(...ys))} to ${fmt(Math.max(...ys))}.${tail}`;
  }
  const scale = scaleOf(data);
  const parts: string[] = [];
  for (const s of data.series.slice(0, 3)) {
    const pts = s.values.flatMap((v, i) => (typeof v === 'number' && Number.isFinite(v) ? [{ v: snapZero(v, scale), i }] : []));
    if (!pts.length) continue;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const vals = pts.map((p) => p.v);
    const at = (i: number) => data.categories[i] ?? String(i + 1);
    parts.push(pts.length === 1 ? `${s.name} ${fmt(first.v)} (${at(first.i)})` : `${s.name} from ${fmt(first.v)} (${at(first.i)}) to ${fmt(last.v)} (${at(last.i)}), low ${fmt(Math.min(...vals))}, high ${fmt(Math.max(...vals))}`);
  }
  const more = data.series.length - 3;
  return `${name}: ${parts.join('; ')}${more > 0 ? `; and ${more} more series` : ''}.${tail}`;
}

/** The line under a chart that reads only part of its cells (the backends' caps), in rows and columns. */
export function truncatedNote(data: SheetChartData | null): string | null {
  if (!data?.truncated) return null;
  const [pointLine, seriesLine] = data.seriesIn === 'rows' ? ['columns', 'rows'] : ['rows', 'columns'];
  const points = data.categories.length >= MAX_POINTS;
  const series = data.series.length >= MAX_SERIES;
  if (points && series) return `Shows the first ${MAX_POINTS.toLocaleString()} ${pointLine} and ${MAX_SERIES} ${seriesLine} of these cells`;
  if (series) return `Shows the first ${MAX_SERIES} ${seriesLine} of these cells`;
  return `Shows the first ${MAX_POINTS.toLocaleString()} ${pointLine} of these cells`;
}

/** Ends `text` with one full stop (some reasons are two sentences and end with theirs already). */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** The text a chart shows when it has nothing to draw. */
export function emptyReason(type: SheetChartType, data: SheetChartData | null): string {
  if (data?.error) return 'The cells this chart showed were deleted. Pick new cells in Edit chart.';
  if (data?.allHidden) return 'The filter hides every row this chart shows. Show some rows again in the filter to see it.';
  if (type === 'pie') return 'A pie needs positive numbers in its cells';
  return 'Add numbers to the chart’s cells to see it';
}
