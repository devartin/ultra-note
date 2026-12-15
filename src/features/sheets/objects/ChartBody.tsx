/**
 * Draws a sheet chart with the src/charts kit (bar, line, area, pie) and the kit's frame, theme and axis helpers for
 * scatter, which the kit has no wrapper for. Charts are still at rest: the kit's one first-load reveal, no idle motion.
 */
import { useMemo } from 'react';
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ReferenceLine, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import type { SheetChartData, SheetChartSpec } from '@/backend/types';
import { niceDomain, tickStyle, MARGIN, X_AXIS_HEIGHT } from '@/charts/axis';
import { BarChart } from '@/charts/Bar';
import { AreaChart } from '@/charts/Area';
import { ChartFrame } from '@/charts/ChartFrame';
import { Donut, topSlices } from '@/charts/Donut';
import { LineChart } from '@/charts/Line';
import { defaultSeriesColor, seriesColor, useChartTheme, type ChartTheme } from '@/charts/theme';
import { assignCategorical } from '@/lib/hash';
import { ChartTooltip } from '@/charts/Tooltip';
import { categoryLabel, chartName, chartRows, dataSummary, emptyReason, hasPoints, pieLayout, pieSlices, scatterPoints, seriesKeys, tickFormat, valueFormat, type ChartRow } from './chartModel';
import type { ChartFit } from './geometry';

export interface ChartBodyProps {
  spec: SheetChartSpec;
  data: SheetChartData | null;
  width: number;
  height: number;
  /** What the chart's box has room for (`chartFit`): `tiny` draws the shape alone, without axes. */
  fit?: ChartFit;
}

/** How tall a value-axis label needs to be apart from the next (the kit's ticks are 11 px). */
const AXIS_LABEL_PX = 14;

/** Whether a value axis with these ticks fits a plot `h` px tall without its labels piling up (the kit's charts keep
 *  their top margin and the category axis out of the value range). */
export function valueAxisFits(h: number, ticks: readonly number[]): boolean {
  return ticks.length < 2 || (h - MARGIN.top - X_AXIS_HEIGHT) / (ticks.length - 1) >= AXIS_LABEL_PX;
}

/** The value axis the kit draws for these rows: bars and areas from zero, stacked bars over their sums. */
function valueDomain(spec: SheetChartSpec, rows: ChartRow[], series: readonly { key: string }[]) {
  const stacked = spec.type === 'bar' && !!spec.stacked;
  const values = rows.flatMap((r) => {
    const vs = series.map((s) => r[s.key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (!stacked) return vs;
    const up = vs.filter((v) => v > 0).reduce((a, b) => a + b, 0);
    const down = vs.filter((v) => v < 0).reduce((a, b) => a + b, 0);
    return [up, down];
  });
  return niceDomain(values, { includeZero: spec.type !== 'line' });
}

/** Series colours as the kit draws them: ink for a lone line or bar series, else the categorical palette. */
export function seriesColors(t: ChartTheme, spec: SheetChartSpec, count: number): string[] {
  return Array.from({ length: count }, (_, i) => (spec.type === 'area' || spec.type === 'scatter' ? seriesColor(t, i) : defaultSeriesColor(t, i, count)));
}

/** The legend swatch for series `i` (objects.css maps it to the same token: `ink` → --chart-line, `n` → --cat-n). */
export function swatchOf(spec: SheetChartSpec, i: number, count: number): string {
  return spec.type !== 'area' && spec.type !== 'scatter' && count <= 1 ? 'ink' : String((i % 8) + 1);
}

export function ChartBody({ spec, data, width, height, fit = 'full' }: ChartBodyProps) {
  const t = useChartTheme();
  const rows = useMemo(() => (data ? chartRows(data) : []), [data]);
  const xLabel = useMemo(() => categoryLabel(data), [data]);
  const keys = useMemo(() => (data ? seriesKeys(data) : []), [data]);
  const fmt = useMemo(() => valueFormat(data?.numFmt), [data?.numFmt]);
  const ticks = useMemo(() => tickFormat(data?.numFmt), [data?.numFmt]);
  const colors = seriesColors(t, spec, keys.length);
  const series = useMemo(() => keys.map((k, i) => ({ ...k, color: colors[i] })), [keys, colors.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = chartName(spec, data);
  const summary = useMemo(() => dataSummary(spec, data, fmt), [spec, data, fmt]);
  const values = useMemo(() => valueDomain(spec, rows, keys), [spec, rows, keys]);
  // The plot's own height: the box leaves out the title, legend and axes it has no room for (`fit`), so the chart is
  // never taller than the space it is given and nothing spills out of the box.
  const h = Math.max(16, Math.floor(height));
  if (width <= 0) return null;
  const loading = data === null;
  const drawable = !!data && hasPoints(spec.type, data);
  const empty = loading ? false : drawable ? false : emptyReason(spec.type, data);
  // Nothing to draw: the frame's empty state alone (its summary says why, not "total 0").
  if (empty) return <ChartFrame height={h} summary={summary} title={label} empty={empty}>{() => null}</ChartFrame>;
  // The value axis only where its labels have room (a short plot, under a title and a legend, piles them up).
  const yAxis = fit !== 'tiny' && valueAxisFits(h, values.ticks) ? 'left' : 'none';

  switch (spec.type) {
    case 'bar':
      if (fit === 'tiny') return <MiniBody spec={spec} rows={rows} series={series} domain={values.domain} height={h} summary={summary} label={label} loading={loading} />;
      return <BarChart data={rows} x="x" xFormat={xLabel} series={series} height={h} stacked={!!spec.stacked} format={fmt} yAxis={yAxis} summaryLabel={label} summary={summary} loading={loading} />;
    case 'line':
    case 'area': {
      const one = drawable && rows.length < 2 ? 'A line needs two or more points' : false;
      if (fit === 'tiny' && !one) return <MiniBody spec={spec} rows={rows} series={series} domain={values.domain} height={h} summary={summary} label={label} loading={loading} />;
      const Comp = spec.type === 'area' ? AreaChart : LineChart;
      return <Comp data={rows} x="x" xFormat={xLabel} series={series} height={h} curve="linear" format={fmt} yAxis={yAxis} includeZero={spec.type === 'area'} startReference={false} colorBySign={false} summaryLabel={label} summary={summary} loading={loading} empty={one} />;
    }
    case 'pie': {
      if (loading) return <ChartFrame height={h} summary={summary} title={label} loading>{() => null}</ChartFrame>;
      const slices = data ? pieSlices(data) : [];
      // The legend where it was asked for when it fits the box, else on the other side, else left out: the ring never
      // shrinks to a dot and the list never runs past the box. A small box draws the ring alone.
      if (fit !== 'full') return <MiniPie data={data} height={h} summary={summary} label={label} fmt={fmt} tooltip={fit === 'compact'} />;
      const lay = pieLayout(width, h, slices.length, spec.legend ?? 'right');
      return <Donut data={slices} size={lay.size} format={fmt} centerLabel="Total" legend={lay.legend} summaryLabel={label} />;
    }
    case 'scatter':
      return <ScatterBody spec={spec} data={data} height={h} fmt={fmt} ticks={ticks} colors={colors} summary={summary} loading={loading} axes={fit !== 'tiny'} />;
    default:
      return null;
  }
}

/** A bar, line or area chart with no room for its axes (`fit` tiny): the shape of its numbers alone, as a sparkline
 *  in the series' colours, with the kit's frame (summary, loading). Drawn at rest; its summary describes it. */
function MiniBody({ spec, rows, series, domain, height, summary, label, loading }: { spec: SheetChartSpec; rows: ChartRow[]; series: { key: string; label: string; color: string }[]; domain: [number, number]; height: number; summary: string; label: string; loading: boolean }) {
  const t = useChartTheme();
  const stacked = spec.type === 'bar' && !!spec.stacked;
  return (
    <ChartFrame height={height} summary={summary} title={label} loading={loading}>
      {(size) => (
        <ComposedChart width={size.width} height={size.height} data={rows} margin={{ top: 3, right: 2, bottom: 2, left: 2 }} barCategoryGap="20%" barGap={1}>
          <XAxis dataKey="x" hide />
          <YAxis hide domain={domain} />
          {series.map((s) =>
            spec.type === 'bar' ? (
              <Bar key={s.key} dataKey={s.key} fill={s.color} stackId={stacked ? 'all' : undefined} radius={stacked ? 0 : [2, 2, 0, 0]} maxBarSize={28} isAnimationActive={false} />
            ) : spec.type === 'area' ? (
              <Area key={s.key} type="linear" dataKey={s.key} stroke={s.color} strokeWidth={1.5} fill={s.color} fillOpacity={0.12} dot={false} activeDot={false} isAnimationActive={false} />
            ) : (
              <Line key={s.key} type="linear" dataKey={s.key} stroke={s.color} strokeWidth={1.5} dot={false} activeDot={false} isAnimationActive={false} />
            ),
          )}
          {domain[0] < 0 && domain[1] > 0 ? <ReferenceLine y={0} stroke={t.grid} /> : null}
        </ComposedChart>
      )}
    </ChartFrame>
  );
}

/** A pie with no room for its legend or its total (`fit` compact or tiny): the ring alone, centred and as big as the
 *  box allows, in the colours the full chart gives its slices. Drawn at rest; its summary describes it. With `tooltip`
 *  (compact) a slice says what it is on hover, as the full chart's centre does (r3-ds#1). */
function MiniPie({ data, height, summary, label, fmt, tooltip }: { data: SheetChartData | null; height: number; summary: string; label: string; fmt: (n: number) => string; tooltip: boolean }) {
  const t = useChartTheme();
  const slices = useMemo(() => topSlices(data ? pieSlices(data) : []), [data]);
  const colors = useMemo(() => assignCategorical(slices.filter((s) => s.id !== '__other').map((s) => s.id)), [slices]);
  return (
    <ChartFrame height={height} summary={summary} title={label}>
      {(size) => {
        const outer = Math.max(4, Math.min(size.width, size.height) / 2 - 2);
        return (
          <PieChart width={size.width} height={size.height}>
            <Pie data={slices} dataKey="value" nameKey="label" cx="50%" cy="50%" innerRadius={outer * 0.62} outerRadius={outer} paddingAngle={slices.length > 1 ? 1.5 : 0} startAngle={90} endAngle={-270} stroke="none" isAnimationActive={false}>
              {slices.map((s) => (
                <Cell key={s.id} fill={s.id === '__other' ? t.other : seriesColor(t, colors.get(s.id) ?? 0)} />
              ))}
            </Pie>
            {tooltip ? (
              <Tooltip
                cursor={false}
                isAnimationActive={false}
                offset={14}
                content={(p) => {
                  const pp = p as unknown as { active?: boolean; payload?: { payload?: { id: string; label: string; value: number } }[] };
                  const sl = pp.payload?.[0]?.payload;
                  if (!pp.active || !sl) return null;
                  const color = sl.id === '__other' ? t.other : seriesColor(t, colors.get(sl.id) ?? 0);
                  return <ChartTooltip privacy={t.privacy} rows={[{ key: sl.id, label: sl.label, value: fmt(sl.value), color }]} />;
                }}
              />
            ) : null}
          </PieChart>
        );
      }}
    </ChartFrame>
  );
}

/** A scatter chart; with `axes` off (a tiny box) the points alone, and its value axis only where its labels fit. */
function ScatterBody({ spec, data, height, fmt, ticks, colors, summary, loading, axes }: { spec: SheetChartSpec; data: SheetChartData | null; height: number; fmt: (n: number) => string; ticks: (n: number) => string; colors: string[]; summary: string; loading: boolean; axes: boolean }) {
  const t = useChartTheme();
  const points = useMemo(() => (data ? scatterPoints(data) : []), [data]);
  const xs = points.flat().map((p) => p.x);
  const ys = points.flat().map((p) => p.y);
  const xd = niceDomain(xs);
  const yd = niceDomain(ys);
  const yW = Math.max(28, Math.max(...yd.ticks.map((v) => ticks(v).length)) * 6.6 + 10);
  const yAxis = axes && valueAxisFits(height, yd.ticks);
  const names = data?.series.map((s) => s.name) ?? [];
  return (
    <ChartFrame height={height} summary={summary} title={spec.title?.trim() || 'Chart'} loading={loading}>
      {(size) => (
        <ScatterChart width={size.width} height={size.height} margin={axes ? { ...MARGIN, right: 8, left: yAxis ? 0 : 4 } : { top: 4, right: 4, bottom: 4, left: 4 }} accessibilityLayer>
          {yAxis ? <CartesianGrid stroke={t.grid} strokeDasharray="1 3" vertical={false} /> : null}
          <XAxis type="number" dataKey="x" domain={xd.domain} ticks={xd.ticks} hide={!axes} tickLine={false} axisLine={false} tick={tickStyle(t)} tickFormatter={(v: number) => String(v)} height={X_AXIS_HEIGHT} tickMargin={8} interval={0} />
          <YAxis type="number" dataKey="y" domain={yd.domain} ticks={yd.ticks} hide={!yAxis} width={yW} tickLine={false} axisLine={false} tick={tickStyle(t)} tickFormatter={ticks} interval={0} />
          <ZAxis range={axes ? [36, 36] : [16, 16]} />
          {points.map((pts, i) => (
            <Scatter key={i} name={names[i]} data={pts} fill={colors[i]} isAnimationActive={false} />
          ))}
          <Tooltip
            cursor={false}
            isAnimationActive={false}
            content={(p) => {
              const pp = p as unknown as { active?: boolean; payload?: { payload?: { x: number; y: number; label: string } }[] };
              const pt = pp.payload?.[0]?.payload;
              if (!pp.active || !pt) return null;
              return <ChartTooltip privacy={t.privacy} title={pt.label} rows={[{ key: 'x', label: 'x', value: String(pt.x) }, { key: 'y', label: 'y', value: fmt(pt.y) }]} />;
            }}
          />
        </ScatterChart>
      )}
    </ChartFrame>
  );
}
