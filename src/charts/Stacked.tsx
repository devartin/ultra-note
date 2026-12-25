import { useMemo, useRef, type ReactNode } from "react";
import { xColumnLabel } from "./a11y";
import { axisWidth, MASK, tickFormatter, valueFormatter, X_AXIS_HEIGHT, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { deviceRatio, linePath, track, type Curve } from "./geometry";
import { gridPaths, labelTicks, TOP, valueScale, type PlotBox } from "./lineDrawing";
import { Crosshair, Grid, ScrubLayer, ScrubTip, SeriesKey, Surface, useScrub, vars, XTicks, YTicks } from "./Plot";
import { resolveColor, seriesColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface StackSeries {
  key: string;
  label: string;
  color?: string;
}

export interface StackedAreaChartProps<T extends Record<string, unknown>> {
  data: T[];
  x: keyof T & string;
  series: StackSeries[];
  height?: number;
  format?: ValueFormat;
  currency?: string;
  xFormat?: (v: unknown) => string;
  summary: string;
  loading?: boolean;
  header?: ReactNode;
  marker?: { x: unknown; label: string };
  curve?: Curve;
  /** The names of the layers under the chart (default on: nothing else says which is which). */
  legend?: boolean;
}

/** Parts of a whole over time (debts paid off, what a balance is made of): soft layers in the content colours, each under its own line. */
export function StackedAreaChart<T extends Record<string, unknown>>({ data, x, series, height = 240, format = "money", currency, xFormat = (v) => String(v), summary, loading, header, marker, curve = "monotoneX", legend = true }: StackedAreaChartProps<T>) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const live = useRef(xFormat);
  live.current = xFormat;
  const sig = series.map((s) => s.key).join("\u0001");
  const sums = useMemo(() => {
    const run = new Float64Array(data.length);
    return series.map((s) => {
      for (let i = 0; i < data.length; i++) run[i] += Math.max(0, Number(data[i][s.key]) || 0);
      return run.slice();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, sig]);
  const colorOf = (i: number) => resolveColor(series[i].color) ?? seriesColor(t, i);
  const markAt = marker ? data.findIndex((d) => d[x] === marker.x) : -1;

  const cache = useRef<{ key: unknown[]; out: ReturnType<typeof build> } | null>(null);
  const build = (width: number, ratio: number) => {
    const top = sums[sums.length - 1];
    const { domain, ticks } = valueScale([top ?? Float64Array.of(0, 1)], { includeZero: true, count: height < 140 ? 3 : 4 });
    const labels = ticks.map(tickFormatter(format, currency, t.privacy));
    const box: PlotBox = { x0: 0, x1: Math.max(1, width - axisWidth(labels, t.fontFamily)), y0: TOP, y1: Math.max(TOP + 1, height - X_AXIS_HEIGHT) };
    const step = data.length > 1 ? (box.x1 - box.x0) / (data.length - 1) : 0;
    const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
    const y = (v: number) => box.y1 - (v - domain[0]) * ky;
    const xs = Float64Array.from(data, (_, i) => box.x0 + i * step);
    const lines = sums.map((s) => linePath(track(xs, s.map(y), curve)));
    return {
      box,
      step,
      y,
      lines,
      // Painted from the top sum down, each layer covers the part of the one above it that is not its own.
      layers: lines.map((d) => (d ? `${d}V${box.y1}H${box.x0}z` : "")),
      ...gridPaths(ticks.map((v) => ({ v, at: y(v) })), box, ratio),
      yTicks: ticks.map((v, i) => ({ at: y(v), label: labels[i] })),
      xTicks: labelTicks(data.length, (i) => live.current(data[i][x]), (i) => box.x0 + i * step, width, t.fontFamily),
    };
  };
  const drawn = (width: number) => {
    const ratio = deviceRatio();
    const key = [sums, width, height, curve, t.fontFamily, t.privacy, format, currency, ratio];
    if (cache.current && cache.current.key.every((k, i) => k === key[i])) return cache.current.out;
    const out = build(width, ratio);
    cache.current = { key, out };
    return out;
  };
  const value = (i: number, s: number) => Number(data[i]?.[series[s].key]) || 0;
  const total = (i: number) => sums[sums.length - 1]?.[i] ?? 0;

  return (
    <ChartFrame
      height={height}
      summary={summary}
      loading={loading}
      empty={data.length < 2}
      header={header}
      footer={legend ? <SeriesKey items={series.map((s, i) => ({ key: s.key, label: s.label, color: colorOf(i) }))} /> : undefined}
      table={() => ({ columns: [xColumnLabel(String(x)), ...series.map((s) => s.label)], rows: data.map((d) => [xFormat(d[x]), ...series.map((s) => fmt(Number(d[s.key]) || 0))]), sensitiveCols: series.map((_, i) => i + 1) })}
    >
      {(size) => {
        const d = drawn(size.width);
        const at = (i: number) => d.box.x0 + i * d.step;
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              <Grid grid={d.grid} base={d.base} />
              <XTicks ticks={d.xTicks} height={size.height} />
              <YTicks ticks={d.yTicks} side="right" box={d.box} width={size.width} />
              {series
                .map((s, i) => (
                  <g key={s.key} className="recharts-area emp-reveal">
                    <path className="ch-layer" d={d.layers[i]} style={vars({ "--c": colorOf(i) })} />
                    <path className="ch-line" data-thin="" d={d.lines[i]} stroke={colorOf(i)} />
                  </g>
                ))
                .reverse()}
              {markAt >= 0 && marker ? (
                <>
                  <path className="ch-now" d={`M${Math.floor(at(markAt))} ${d.box.y0}V${d.box.y1}`} />
                  <text className="ch-tick ch-halo" data-tone="secondary" x={at(markAt) - 6} y={d.box.y0 + 8} textAnchor="end">
                    {marker.label}
                  </text>
                </>
              ) : null}
              <Crosshair scrub={scrub} box={d.box} at={at} />
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={d.box}
              count={data.length}
              start={0}
              find={(px) => (d.step ? Math.round(px / d.step) : 0)}
              label={summary.split(/[.:]/)[0]}
              say={(i) => (t.privacy ? `${xFormat(data[i][x])}: values hidden` : `${xFormat(data[i][x])}: total ${fmt(total(i))}, ${series.map((s, k) => `${s.label} ${fmt(value(i, k))}`).join(", ")}`)}
            />
            <ScrubTip scrub={scrub} box={d.box} width={size.width} at={at}>
              {(i) => (
                <ChartTooltip
                  privacy={t.privacy}
                  title={xFormat(data[i]?.[x])}
                  total={t.privacy ? MASK : fmt(total(i))}
                  rows={series.map((s, k) => ({ key: s.key, label: s.label, value: fmt(value(i, k)), color: colorOf(k) })).reverse()}
                />
              )}
            </ScrubTip>
          </div>
        );
      }}
    </ChartFrame>
  );
}
