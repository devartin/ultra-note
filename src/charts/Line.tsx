import { memo, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { easeOut } from "./ease";
import { motionMs } from "@/ui/motion/register";
import { spanLabel, summarizeSeries, xColumnLabel } from "./a11y";
import { fitLabel, tableFormatter, tickFormatter, valueFormatter, type ValueFormat } from "./axis";
import { ChartFrame, type ChartTable } from "./ChartFrame";
import { areaPath, deviceRatio, linePath, sampler, track, type Curve } from "./geometry";
import { drawLines, type LineDrawing } from "./lineDrawing";
import { Crosshair, Grid, LineEnds, ScrubLayer, ScrubTip, SeriesKey, Surface, useScrub, useScrubIndex, XTicks, YTicks, type Scrub } from "./Plot";
import { defaultSeriesColor, isNeutral, resolveColor, seriesColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export type Datum = Record<string, unknown>;

export interface SeriesDef {
  key: string;
  label: string;
  color?: string;
  /** What the chart is compared with (a benchmark, last year, what was paid in): a thin quiet line behind the others. */
  dashed?: boolean;
  /** A flat fill under this series (defaults to chart-level `area`). */
  area?: boolean;
  /** Words at the end of the line instead of the label ("You put in $168,680"), when `legend` is on. */
  endLabel?: string;
  /** Show in the tooltip only (no line). */
  hidden?: boolean;
}

export interface LineChartProps<T extends Datum> {
  data: T[];
  x: keyof T & string;
  series: SeriesDef[];
  height?: number;
  /** monotoneX: net worth & projections · linear: prices · stepAfter: balances (§13.5). */
  curve?: Curve;
  format?: ValueFormat;
  currency?: string;
  /** Formats x values for ticks and tooltip titles. */
  xFormat?: (v: unknown) => string;
  xTooltipFormat?: (v: unknown) => string;
  /** The x column's name in "View as table" (default: a name for the key, see `xColumnLabel`). */
  xLabel?: string;
  /** Right for price / net-worth series, left for categories (§13.5). */
  yAxis?: "left" | "right" | "none";
  area?: boolean;
  /** Colour a single series by the sign of last − first. Default: the accent; the change in words above the chart says the rest. */
  colorBySign?: boolean;
  /** The one hero chart of a screen: the value axis fits the data even with a fill under the line. */
  hero?: boolean;
  /** A dashed level line at the first value, to read above and below from. */
  startReference?: boolean;
  /** @deprecated live halos are retired (charts are still at rest); accepted and ignored. */
  live?: boolean;
  includeZero?: boolean;
  tooltip?: boolean;
  /** Name the series at the ends of their lines (on a narrow chart: one line of names under it). Off when they are named elsewhere. */
  legend?: boolean;
  /** Fires with the hovered/keyboard-scrubbed index (null on leave) — header readout pattern. */
  onScrub?: (index: number | null) => void;
  summaryLabel?: string;
  /** The accessible summary, when the caller describes its numbers better than the default one does. */
  summary?: string;
  loading?: boolean;
  empty?: boolean | string;
  cached?: boolean | string;
  header?: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Extra SVG inside the plot (the chart's own pixels). */
  children?: ReactNode;
  /** Additional values to include when computing the y-domain (bands). */
  extraDomainValues?: number[];
}

const numbers = <T extends Datum>(data: readonly T[], key: string): Float64Array => {
  const out = new Float64Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const v = data[i][key];
    // A missing value (a blank cell) is a gap, not a 0.
    out[i] = v === null || v === undefined || v === "" ? NaN : Number(v);
  }
  return out;
};

interface Mark {
  color: string;
  /** Thin and quiet: what the others are compared with. */
  compare?: boolean;
  /** A comparison in a colour of its own keeps its dashes, so it is not told apart by hue alone. */
  dashed?: boolean;
}
const markSig = (ms: readonly Mark[]) => ms.map((m) => `${m.color}${m.compare ? "-" : ""}${m.dashed ? "." : ""}`).join("|");

/** Every line and fill of the chart, at rest: memoised, so a scrub, a tooltip or a header readout never redraws it. */
const Drawn = memo(function Drawn({ d, marks, areas, morph }: { d: LineDrawing; marks: Mark[]; areas: readonly number[]; morph: number }) {
  const root = useRef<SVGGElement>(null);
  useMorph(root, d, morph);
  // What the chart is compared with lies under the rest.
  const order = marks.map((_, s) => s).sort((a, b) => Number(!!marks[b].compare) - Number(!!marks[a].compare) || b - a);
  return (
    <g ref={root}>
      {areas.map((s, k) => (
        <path key={`a${s}`} data-fill={s} className="ch-fill recharts-area emp-reveal" d={d.fills[k]} fill={marks[s].color} />
      ))}
      {d.reference ? <path className="ch-ref" d={d.reference} /> : null}
      {order.map((s) => (
        <path key={s} data-line={s} className="ch-line recharts-line emp-reveal" data-compare={marks[s].compare ? "" : undefined} data-dashed={marks[s].dashed ? "" : undefined} data-many={marks.length > 1 && s > 0 ? "" : undefined} d={d.lines[s]} stroke={marks[s].color} />
      ))}
    </g>
  );
});

/** The latest value: a ringed dot, away while another point is being read. */
function EndDot({ scrub, x, y, color }: { scrub: Scrub; x: number; y: number; color: string }) {
  return useScrubIndex(scrub) === null ? (
    <g className="emp-end-dot">
      <circle className="ch-dot" cx={x} cy={y} r={5} fill={color} />
    </g>
  ) : null;
}

/**
 * A new range or new numbers glide into place once (register chartMorph, 200 ms): the drawn heights are sampled every few
 * pixels and mixed, so a chart of 60 points can become one of 1,800. The final paths are the exact ones React rendered.
 */
function useMorph(root: React.RefObject<SVGGElement | null>, d: LineDrawing, ms: number) {
  const shown = useRef<{ d: LineDrawing; lines: Float64Array[]; floor: number } | null>(null);
  useLayoutEffect(() => {
    const step = 3;
    const n = Math.max(2, Math.floor((d.box.x1 - d.box.x0) / step) + 1);
    const xs = Float64Array.from({ length: n }, (_, k) => d.box.x0 + k * step);
    const take = (t: LineDrawing["tracks"][number]) => {
      const y = sampler(t);
      return Float64Array.from(xs, (x) => y(x));
    };
    const was = shown.current;
    const g = root.current;
    const same = was && was.d !== d && was.d.box.x1 === d.box.x1 && was.d.box.y1 === d.box.y1 && was.d.tracks.length === d.tracks.length;
    if (!ms || !same || !g) {
      // Sampling is only worth its half millisecond once a change can follow: the next one starts from these pixels.
      shown.current = { d, lines: [], floor: d.floor };
      return;
    }
    const from = was.lines.length === d.tracks.length && was.lines[0]?.length === n ? was.lines : was.d.tracks.map(take);
    const to = d.tracks.map(take);
    const now = to.map((a) => a.slice());
    shown.current = { d, lines: now, floor: d.floor };
    const lines = d.tracks.map((_, s) => g.querySelector(`[data-line="${s}"]`));
    const fills = [...g.querySelectorAll("[data-fill]")];
    const f0 = was.floor;
    let frame = 0;
    let begin = 0;
    const paint = (time: number) => {
      begin ||= time;
      const u = Math.min(1, (time - begin) / ms);
      const k = easeOut(u);
      for (let s = 0; s < to.length; s++) for (let i = 0; i < n; i++) now[s][i] = from[s][i] + (to[s][i] - from[s][i]) * k;
      if (u < 1) {
        const tracks = now.map((ys) => track(xs, ys));
        tracks.forEach((t, s) => lines[s]?.setAttribute("d", linePath(t)));
        fills.forEach((el) => el.setAttribute("d", areaPath(tracks[Number(el.getAttribute("data-fill"))], f0 + (d.floor - f0) * k)));
        frame = requestAnimationFrame(paint);
      } else rest();
    };
    const rest = () => {
      lines.forEach((el, s) => el?.setAttribute("d", d.lines[s]));
      fills.forEach((el, k) => el.setAttribute("d", d.fills[k]));
    };
    paint(performance.now());
    return () => {
      cancelAnimationFrame(frame);
      rest();
    };
  }, [root, d, ms]);
}

/** Room for names at the line ends: below this width they go on a line under the chart. */
const ENDS_FROM = 460;

/**
 * Time-series line chart (docs/design/LOOK.md §6). One series is a 2.25px accent line, optionally over a flat 9% fill; several
 * take the content colours; what they are compared with is a thin quiet line. At most three gridlines, no gradient. The lines
 * reveal on the first data load only (≤ 220 ms, CSS); a new range glides for 200 ms; nothing moves at rest. Pointer, touch
 * drag and arrow keys read any point; `onScrub` feeds the header figure.
 */
export function LineChart<T extends Datum>({
  data,
  x,
  series,
  height = 240,
  curve = "monotoneX",
  format = "money",
  currency,
  xFormat = (v) => String(v),
  xTooltipFormat,
  xLabel,
  yAxis = "right",
  area = false,
  colorBySign,
  startReference,
  hero,
  includeZero,
  tooltip = true,
  legend,
  onScrub,
  summaryLabel = "Chart",
  summary: summaryOverride,
  loading,
  empty,
  cached,
  header,
  footer,
  className,
  children,
  extraDomainValues,
}: LineChartProps<T>) {
  const t = useChartTheme();
  const scrub = useScrub();
  // Callers pass inline lambdas and arrays: read through a ref, compared by content, so they never redraw the chart.
  const fmt = valueFormatter(format, currency);
  const live = useRef({ xFormat, xTooltipFormat, fmt, tableFmt: tableFormatter(format, currency), onScrub, series });
  live.current = { xFormat, xTooltipFormat, fmt, tableFmt: tableFormatter(format, currency), onScrub, series };
  const sig = series.map((s) => [s.key, s.label, s.color, s.dashed, s.area, s.hidden, s.endLabel].join("\u0000")).join("\u0001");
  const visible = useMemo(() => live.current.series.filter((s) => !s.hidden), [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = useMemo(() => {
    const areas = visible.map((s, i) => ((s.area ?? area) ? i : -1)).filter((i) => i >= 0);
    // A fill says "how much", so its axis starts at zero, except where the story is the change since the first value.
    const byStart = startReference ?? colorBySign ?? visible.length === 1;
    return { areas, fromZero: areas.length > 0 && !byStart && !hero };
  }, [visible, area, startReference, colorBySign, hero]);

  const values = useMemo(() => visible.map((s) => numbers(data, s.key)), [data, visible]);
  const first = values[0]?.[0] ?? NaN;
  const last = values[0]?.[values[0].length - 1] ?? NaN;
  const markOf = (s: SeriesDef, i: number): Mark => {
    if (colorBySign === true) return { color: last >= first ? t.gain : t.loss };
    const compare = !!s.dashed;
    if (compare && isNeutral(s.color)) return { color: t.compare, compare };
    return { color: resolveColor(s.color) ?? defaultSeriesColor(t, i, visible.length), compare, dashed: compare };
  };
  const marks = visible.map(markOf);
  const marksRef = useRef(marks);
  if (markSig(marksRef.current) !== markSig(marks)) marksRef.current = marks;

  // Only a real change of numbers glides: callers often rebuild equal rows (a refetch, a recomputed plan).
  const seen = useRef<{ values: Float64Array[]; version: number }>({ values, version: 0 });
  if (seen.current.values !== values) {
    const a = seen.current.values;
    const equal = a.length === values.length && a.every((v, s) => v.length === values[s].length && v.every((n, i) => Object.is(n, values[s][i])));
    const real = !equal && (a[0]?.length ?? 0) >= 2;
    seen.current = { values, version: seen.current.version + (real ? 1 : 0) };
  }
  const morph = seen.current.version > 0 && !t.reducedMotion ? motionMs("chartMorph") : 0;

  const extra = extraDomainValues?.join(",");
  const cache = useRef<{ key: unknown[]; d: LineDrawing } | null>(null);
  // With names at the line ends the values move to the left, so the two never share a side.
  const named = (width: number) => !!legend && visible.length > 1 && width >= ENDS_FROM;
  const sideOf = (width: number) => (named(width) && yAxis === "right" ? "left" : yAxis);
  const draw = (width: number): LineDrawing => {
    const ratio = deviceRatio();
    const ends = named(width) ? visible.map((s) => fitLabel(s.endLabel ?? s.label, 140, t.fontFamily)) : undefined;
    const key = [values, plan, width, height, curve, includeZero, extra, yAxis, t.privacy, format, currency, x, ratio, t.fontFamily, startReference, ends?.join("\u0000")];
    const hit = cache.current;
    if (hit && hit.key.every((k, i) => k === key[i])) return hit.d;
    const d = drawLines({
      values,
      areas: plan.areas,
      fromZero: includeZero || plan.fromZero,
      reference: startReference ? values[0]?.[0] : undefined,
      curves: visible.map(() => curve),
      extra: extraDomainValues,
      yAxis: sideOf(width),
      ends,
      width,
      height,
      font: t.fontFamily,
      ratio,
      formatY: tickFormatter(format, currency, t.privacy),
      labelAt: (i) => live.current.xFormat(data[i][x]),
    });
    cache.current = { key, d };
    return d;
  };

  const summary = useMemo(() => {
    if (summaryOverride) return summaryOverride;
    const s = visible[0];
    if (!s) return summaryLabel;
    // The span names years when the range needs them ("from Dec 2025 to Nov 2026"), not the axis's short labels.
    const span = data.length ? spanLabel(data[0][x], data[data.length - 1][x], (v) => xFormat(v)) : "";
    return summarizeSeries(summaryLabel, Array.from(values[0]), fmt, undefined, undefined, span);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, summaryLabel, summaryOverride]);

  // Built lazily — only when "View as table" is opened (formatting every row × series on each render is costly).
  const table = useMemo(
    () => (): ChartTable => {
      const { xFormat: xf, xTooltipFormat: xtf, tableFmt: f, series: all } = live.current;
      return {
        columns: [xColumnLabel(String(x), xLabel), ...all.map((s) => s.label)],
        rows: data.map((d) => [(xtf ?? xf)(d[x]), ...all.map((s) => (d[s.key] == null ? "" : f(Number(d[s.key]))))]),
        sensitiveCols: all.map((_, i) => i + 1),
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, sig, x, xLabel],
  );

  const words = (i: number) => {
    const row = data[i];
    if (!row) return "";
    const when = (live.current.xTooltipFormat ?? live.current.xFormat)(row[x]);
    if (t.privacy) return `${when}: values hidden`;
    const parts = series.map((s) => (row[s.key] == null ? "" : `${series.length > 1 ? `${s.label} ` : ""}${live.current.fmt(Number(row[s.key]))}`)).filter(Boolean);
    return `${when}: ${parts.join(", ")}`;
  };

  const names = <SeriesKey items={visible.map((s, i) => ({ key: s.key, label: s.label, color: marks[i].color, dashed: s.dashed }))} />;
  return (
    <ChartFrame height={height} summary={summary} title={summaryLabel} loading={loading} empty={empty ?? data.length < 2} cached={cached} table={table} header={header} footer={footer} below={legend ? (width) => (named(width) ? null : names) : undefined} className={className} hero={hero}>
      {(size) => {
        const d = draw(size.width);
        const step = d.count > 1 ? (d.box.x1 - d.box.x0) / (d.count - 1) : 0;
        const at = (i: number) => d.box.x0 + i * step;
        const end = values[0]?.[d.count - 1];
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              <Grid grid={d.grid} base={d.base} />
              <XTicks ticks={d.xTicks} height={size.height} />
              <YTicks ticks={d.yTicks} side={sideOf(size.width)} box={d.box} width={size.width} />
              <Drawn d={d} marks={marksRef.current} areas={plan.areas} morph={morph} />
              {children}
              <LineEnds ends={d.ends} x={d.box.x1 + 13} />
              {end === end && d.count > 0 ? <EndDot scrub={scrub} x={d.box.x1} y={d.yOf(end)} color={marks[0]?.color} /> : null}
              <Crosshair scrub={scrub} box={d.box} at={at} dots={(i) => visible.map((_, s) => ({ y: d.yOf(values[s][i]), color: marks[s].compare && !marks[s].dashed ? t.textTertiary : marks[s].color }))} />
            </Surface>
            <ScrubLayer scrub={scrub} box={d.box} count={d.count} find={(px) => (step ? Math.round(px / step) : 0)} label={summaryLabel} say={words} onIndex={(i) => live.current.onScrub?.(i)} />
            {tooltip ? (
              <ScrubTip scrub={scrub} box={d.box} width={size.width} at={at}>
                {(i) => (
                  <ChartTooltip
                    privacy={t.privacy}
                    title={(live.current.xTooltipFormat ?? live.current.xFormat)(data[i]?.[x])}
                    rows={series.map((s, k) => {
                      const v = data[i]?.[s.key];
                      const m = marks[visible.indexOf(s)];
                      return { key: s.key, label: s.label, value: v == null ? "—" : fmt(Number(v)), color: series.length > 1 ? (m?.color ?? seriesColor(t, k)) : undefined, dashed: s.dashed, muted: !!m?.compare };
                    })}
                  />
                )}
              </ScrubTip>
            ) : null}
          </div>
        );
      }}
    </ChartFrame>
  );
}
