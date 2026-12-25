import { memo, useMemo, useRef, type ReactNode } from "react";
import { summarizeParts, xColumnLabel } from "./a11y";
import { axisWidth, fitLabel, labelWidth, tableFormatter, tickFormatter, valueFormatter, X_AXIS_HEIGHT, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { barPath, deviceRatio, type Bar as Box } from "./geometry";
import { gridPaths, TOP, valueScale, type PlotBox, type Tick } from "./lineDrawing";
import { Grid, ScrubLayer, ScrubTip, Surface, useScrub, useScrubIndex, vars, XTicks, YTicks, type Scrub } from "./Plot";
import { defaultSeriesColor, resolveColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";
import type { Datum } from "./Line";

export interface BarSeries {
  key: string;
  label: string;
  color?: string;
  /** Expenses take quiet ink, so the pair reads without a second colour. */
  kind?: "default" | "expense";
}

export interface BarChartProps<T extends Datum> {
  data: T[];
  x: keyof T & string;
  series: BarSeries[];
  height?: number;
  stacked?: boolean;
  /** Horizontal bars (ranked lists). */
  horizontal?: boolean;
  format?: ValueFormat;
  currency?: string;
  xFormat?: (v: unknown) => string;
  /** The x column's name in "View as table" (default: a name for the key, see `xColumnLabel`). */
  xLabel?: string;
  yAxis?: "left" | "right" | "none";
  /** Colour each bar by its sign (gain/loss) — single series only. */
  colorBySign?: boolean;
  summaryLabel?: string;
  /** The accessible summary, when the caller describes its numbers better than the default one does. */
  summary?: string;
  loading?: boolean;
  empty?: boolean | string;
  cached?: boolean | string;
  header?: ReactNode;
  className?: string;
  onBarClick?: (row: T, index: number) => void;
}

interface Placed extends Box {
  /** Row and series this bar belongs to. */
  i: number;
  s: number;
  v: number;
}

interface BarDrawing {
  box: PlotBox;
  band: number;
  bars: Placed[];
  xTicks: Tick[];
  yTicks: Tick[];
  grid: string;
  base: string;
  /** The zero line, in px along the value direction. */
  zero: number;
  labels: Tick[];
  ends: Tick[];
  /** Some name did not fit in full: the tooltip has to say it. */
  cut: boolean;
}

/** Bars thinner than this many are one element each (they can grow in one by one); a chart with more is one path a series. */
const FEW = 160;
const WIDEST = 36;
const ROW_BAR = 6;
/** Between the parts of a stacked bar. */
const GAP = 2;

function place(o: {
  rows: Float64Array[];
  count: number;
  stacked: boolean;
  horizontal: boolean;
  yAxis: "left" | "right" | "none";
  width: number;
  height: number;
  font: string;
  ratio: number;
  names: (i: number) => string;
  tick: (v: number) => string;
  value: (v: number) => string;
}): BarDrawing {
  const { rows, count, stacked, horizontal, width, height, font } = o;
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < count; i++) {
    let up = 0;
    let down = 0;
    for (const r of rows) {
      const v = r[i] || 0;
      if (stacked) {
        if (v >= 0) up += v;
        else down += v;
      } else {
        up = Math.max(up, v);
        down = Math.min(down, v);
      }
    }
    hi = Math.max(hi, up);
    lo = Math.min(lo, down);
  }
  const bars: Placed[] = [];
  const groups = stacked ? 1 : rows.length;

  if (horizontal) {
    const single = rows.length === 1 || stacked;
    const total = (i: number) => rows.reduce((a, r) => a + (r[i] || 0), 0);
    const ends = single ? Array.from({ length: count }, (_, i) => o.value(total(i))) : [];
    const endW = ends.reduce((m, s) => Math.max(m, labelWidth(s, font)), 0);
    const names = Array.from({ length: count }, (_, i) => o.names(i));
    const nameW = Math.min(width * 0.42, names.reduce((m, s) => Math.max(m, labelWidth(s, font)), 0) + 14);
    const box: PlotBox = { x0: Math.ceil(nameW), x1: Math.max(nameW + 8, width - (single ? endW + 14 : 2)), y0: 0, y1: height };
    const band = height / Math.max(1, count);
    const span = hi - lo || 1;
    const k = (box.x1 - box.x0) / span;
    const zero = box.x0 - lo * k;
    const thick = Math.max(3, Math.min(ROW_BAR, (band * 0.7) / groups - 2));
    for (let i = 0; i < count; i++) {
      let up = zero;
      let down = zero;
      const top = i * band + band / 2 - (groups * (thick + 2) - 2) / 2;
      rows.forEach((r, s) => {
        const v = r[i];
        if (!v || v !== v) return;
        const w = Math.abs(v) * k;
        const x = v >= 0 ? (stacked ? up : zero) : (stacked ? down : zero) - w;
        if (stacked) {
          if (v >= 0) up += w;
          else down -= w;
        }
        bars.push({ i, s, v, x: x + (stacked && x > zero + 0.5 ? GAP / 2 : 0), y: stacked ? top : top + s * (thick + 2), w: Math.max(1, w - (stacked && w > 4 ? GAP / 2 : 0)), h: thick, up: thick / 2, down: thick / 2 });
      });
    }
    const mid = (i: number) => i * band + band / 2;
    // A value label never sits closer than a line of text to the next.
    const every = Math.max(1, Math.ceil(13 / band));
    return {
      box,
      band,
      bars,
      zero,
      xTicks: [],
      yTicks: [],
      grid: "",
      base: "",
      labels: names.map((n, i) => ({ at: mid(i), label: fitLabel(n, nameW - 12, font) })).filter((_, i) => i % every === 0),
      ends: ends.map((label, i) => ({ at: mid(i), label })).filter((_, i) => i % every === 0),
      cut: every > 1 || names.some((n) => labelWidth(n, font) > nameW - 12),
    };
  }

  const { domain, ticks } = valueScale([Float64Array.of(lo, hi)], { includeZero: true, count: height < 140 ? 3 : 4 });
  const yLabels = ticks.map(o.tick);
  const yw = o.yAxis === "none" ? 0 : axisWidth(yLabels, font);
  const box: PlotBox = { x0: o.yAxis === "left" ? yw : 0, x1: o.yAxis === "right" ? width - yw : width, y0: TOP, y1: Math.max(TOP + 1, height - X_AXIS_HEIGHT) };
  const band = (box.x1 - box.x0) / Math.max(1, count);
  const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
  const zero = box.y1 + domain[0] * ky;
  const between = groups > 1 ? (band > 40 ? 3 : 2) : 0;
  const w = Math.max(1, Math.min(groups > 1 ? 22 : WIDEST, (band * 0.68 - between * (groups - 1)) / groups));
  const round = w >= 6 ? 3 : w >= 3 ? 1.5 : 0;
  for (let i = 0; i < count; i++) {
    let up = zero;
    let down = zero;
    const left = box.x0 + i * band + (band - (w * groups + between * (groups - 1))) / 2;
    const from = bars.length;
    rows.forEach((r, s) => {
      const v = r[i];
      if (!v || v !== v) return;
      const h = Math.abs(v) * ky;
      const y = v >= 0 ? (stacked ? up : zero) - h : stacked ? down : zero;
      if (stacked) {
        if (v >= 0) up -= h;
        else down += h;
      }
      const last = !stacked;
      // The outer end is rounded; where a bar stands on the line it is square.
      bars.push({ i, s, v, x: stacked ? left : left + s * (w + between), y, w, h, up: v >= 0 && last ? round : 0, down: v < 0 && last ? round : 0 });
    });
    if (stacked) {
      // Parts stand a hair apart, and only the last one of each direction has the rounded end.
      const mine = bars.slice(from);
      for (const up of [true, false]) {
        const side = mine.filter((b) => b.v >= 0 === up);
        side.forEach((b, k) => {
          const end = k === side.length - 1;
          const soft = Math.min(1.5, round);
          const gap = end ? 0 : Math.min(GAP, b.h / 2);
          b.h -= gap;
          if (up) b.y += gap;
          b.up = up ? (end ? round : soft) : k ? soft : 0;
          b.down = up ? (k ? soft : 0) : end ? round : soft;
        });
      }
    }
  }
  // Names: every one, cut to its column, while the columns are wide enough to say something; otherwise every nth in full.
  const names = Array.from({ length: count }, (_, i) => o.names(i));
  const widest = names.reduce((m, s) => Math.max(m, labelWidth(s, font)), 0);
  const cut = widest + 8 > band && band >= 54;
  const every = cut || widest + 8 <= band ? 1 : Math.ceil((widest + 14) / band);
  const xTicks = names
    .map((n, i) => ({ at: box.x0 + (i + 0.5) * band, label: cut ? fitLabel(n, band - 8, font) : n, i }))
    .filter((t) => t.i % every === 0 && t.at + labelWidth(t.label, font) / 2 <= width + 2 && t.at - labelWidth(t.label, font) / 2 >= -2);
  const at = ticks.map((v, i) => ({ v, at: box.y1 - (v - domain[0]) * ky, label: yLabels[i] }));
  return { box, band, bars, zero, xTicks, ...gridPaths(at, box, o.ratio), yTicks: o.yAxis === "none" ? [] : at, labels: [], ends: [], cut };
}

/** The bars at rest: memoised, so reading a value never redraws them. */
const Bars = memo(function Bars({ d, paint, ratio, horizontal, sign }: { d: BarDrawing; paint: string[]; ratio: number; horizontal: boolean; sign: readonly [string, string] | null }) {
  const cls = `recharts-bar-rectangle ${horizontal ? "emp-grow-x" : "emp-grow"}`;
  if (d.bars.length <= FEW)
    return (
      <>
        {d.bars.map((b) => (
          <path key={`${b.s}:${b.i}`} className={cls} style={vars({ "--i": b.i })} d={barPath([b], ratio)} fill={sign ? sign[b.v >= 0 ? 0 : 1] : paint[b.s]} />
        ))}
      </>
    );
  return (
    <>
      {paint.flatMap((p, s) => {
        const mine = d.bars.filter((b) => b.s === s);
        if (!sign) return [<path key={s} className="emp-reveal" d={barPath(mine, ratio)} fill={p} />];
        return [true, false].map((up) => <path key={`${s}${up}`} className="emp-reveal" d={barPath(mine.filter((b) => b.v >= 0 === up), ratio)} fill={sign[up ? 0 : 1]} />);
      })}
    </>
  );
});

/** While one group is read the others go pale; the group itself is drawn again over them. */
function Focused({ scrub, d, paint, ratio, sign, children }: { scrub: Scrub; d: BarDrawing; paint: string[]; ratio: number; sign: readonly [string, string] | null; children: ReactNode }) {
  const i = useScrubIndex(scrub);
  return (
    <>
      <g className={i === null ? undefined : "ch-dim"}>{children}</g>
      {i === null
        ? null
        : d.bars.filter((b) => b.i === i).map((b) => <path key={b.s} d={barPath([b], ratio)} fill={sign ? sign[b.v >= 0 ? 0 : 1] : paint[b.s]} />)}
    </>
  );
}

/**
 * Bar chart (docs/design/LOOK.md §6): flat bars with a softly rounded end standing on a line, at most three gridlines behind
 * them. One series is the accent, several take the content colours, parts of a stack stand 2px apart. A ranked list is a 6px
 * bar a row with its value at the end of the row. Bars grow from zero on the first data load only.
 */
export function BarChart<T extends Datum>({
  data,
  x,
  series,
  height = 220,
  stacked,
  horizontal,
  format = "money",
  currency,
  xFormat = (v) => String(v),
  xLabel,
  yAxis = "left",
  colorBySign,
  summaryLabel = "Bar chart",
  summary: summaryOverride,
  loading,
  empty,
  cached,
  header,
  className,
  onBarClick,
}: BarChartProps<T>) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const live = useRef({ xFormat, series, fmt, tableFmt: tableFormatter(format, currency) });
  live.current = { xFormat, series, fmt, tableFmt: tableFormatter(format, currency) };
  const sig = series.map((s) => [s.key, s.label, s.color, s.kind].join("\u0000")).join("\u0001");
  const rows = useMemo(() => live.current.series.map((s) => Float64Array.from(data, (d) => Number(d[s.key]) || 0)), [data, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const paint = useMemo<string[]>(
    () => live.current.series.map((s, i, all) => (s.kind === "expense" ? "var(--ch-quiet)" : (resolveColor(s.color) ?? defaultSeriesColor(t, i, all.length)))),
    [sig, t], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const sign = useMemo(() => (colorBySign ? ([t.gain, t.loss] as const) : null), [colorBySign, t]);

  const summary = useMemo(
    () => summaryOverride ?? summarizeParts(summaryLabel, data.map((d) => ({ name: xFormat(d[x]), value: series.reduce((sum, s) => sum + (Number(d[s.key]) || 0), 0) })), fmt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, sig, summaryLabel, summaryOverride],
  );
  const table = useMemo(
    () => () => {
      const { xFormat: xf, series: all, tableFmt } = live.current;
      return { columns: [xColumnLabel(String(x), xLabel), ...all.map((s) => s.label)], rows: data.map((d) => [xf(d[x]), ...all.map((s) => (d[s.key] == null ? "" : tableFmt(Number(d[s.key]))))]), sensitiveCols: all.map((_, i) => i + 1) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, sig, xLabel],
  );

  const cache = useRef<{ key: unknown[]; d: BarDrawing } | null>(null);
  const draw = (width: number, ratio: number): BarDrawing => {
    const key = [rows, stacked, horizontal, yAxis, width, height, t.fontFamily, t.privacy, ratio, format, currency];
    const hit = cache.current;
    if (hit && hit.key.every((k, i) => k === key[i])) return hit.d;
    const tick = tickFormatter(format, currency, t.privacy);
    const d = place({ rows, count: data.length, stacked: !!stacked, horizontal: !!horizontal, yAxis, width, height, font: t.fontFamily, ratio, names: (i) => live.current.xFormat(data[i][x]), tick, value: tick });
    cache.current = { key, d };
    return d;
  };
  const words = (i: number) => {
    const name = xFormat(data[i]?.[x]);
    if (t.privacy) return `${name}: values hidden`;
    return `${name}: ${series.map((s) => `${series.length > 1 ? `${s.label} ` : ""}${data[i]?.[s.key] == null ? "none" : fmt(Number(data[i][s.key]))}`).join(", ")}`;
  };

  return (
    <ChartFrame height={height} summary={summary} title={summaryLabel} loading={loading} empty={empty ?? data.length === 0} cached={cached} table={table} header={header} className={className}>
      {(size) => {
        const ratio = deviceRatio();
        const d = draw(size.width, ratio);
        const px = 1 / ratio;
        const zero = Math.round(d.zero * ratio) / ratio;
        const layer: PlotBox = horizontal ? { x0: 0, x1: size.width, y0: 0, y1: height } : d.box;
        const mid = (i: number) => (horizontal ? d.box.x0 : d.box.x0 + (i + 0.5) * d.band);
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              {horizontal ? (
                <>
                  <g className="recharts-yAxis recharts-yAxis-tick-labels">
                    {d.labels.map((l) => (
                      <text key={l.at} className="ch-tick" data-tone="secondary" x={0} y={l.at + 4}>
                        {l.label}
                      </text>
                    ))}
                  </g>
                  {d.ends.map((l) => (
                    <text key={l.at} className="ch-tick" data-tone="strong" x={size.width} y={l.at + 4} textAnchor="end">
                      {l.label}
                    </text>
                  ))}
                </>
              ) : (
                <>
                  <Grid grid={d.grid} base={d.base} />
                  <XTicks ticks={d.xTicks} height={size.height} anchor="middle" />
                  <YTicks ticks={d.yTicks} side={yAxis} box={d.box} width={size.width} />
                </>
              )}
              <Focused scrub={scrub} d={d} paint={paint} ratio={ratio} sign={sign}>
                <Bars d={d} paint={paint} ratio={ratio} horizontal={!!horizontal} sign={sign} />
              </Focused>
              {horizontal ? (
                d.box.x0 < zero - 1 ? <path className="ch-base" d={`M${zero + px / 2} 0V${height}`} /> : null
              ) : null}
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={layer}
              count={data.length}
              vertical={horizontal}
              find={(px0, py) => Math.floor((horizontal ? py : px0) / d.band)}
              start={0}
              label={summaryLabel}
              say={words}
              onPick={onBarClick ? (i) => onBarClick(data[i], i) : undefined}
            />
            {horizontal && series.length === 1 && !d.cut ? null : (
              <ScrubTip scrub={scrub} box={d.box} width={size.width} at={mid} top={horizontal ? (i) => Math.max(0, Math.min(height - 48, i * d.band - 8)) : 0}>
                {(i) => (
                  <ChartTooltip
                    privacy={t.privacy}
                    title={xFormat(data[i]?.[x])}
                    rows={series.map((s, k) => ({ key: s.key, label: s.label, value: data[i]?.[s.key] == null ? "—" : fmt(Number(data[i][s.key])), color: sign ? sign[Number(data[i][s.key]) >= 0 ? 0 : 1] : series.length > 1 ? paint[k] : undefined }))}
                  />
                )}
              </ScrubTip>
            )}
          </div>
        );
      }}
    </ChartFrame>
  );
}
