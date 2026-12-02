/**
 * Draws a sheet chart with the src/charts kit (bar, line, area, pie) and the kit's frame, theme and axis helpers for
 * scatter, which the kit has no wrapper for. Charts are still at rest: the kit's one first-load reveal, no idle motion.
 */
import { useMemo } from 'react';
import { CartesianGrid, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import type { SheetChartData, SheetChartSpec } from '@/backend/types';
import { niceDomain, tickStyle, MARGIN, X_AXIS_HEIGHT } from '@/charts/axis';
import { BarChart } from '@/charts/Bar';
import { AreaChart } from '@/charts/Area';
import { ChartFrame } from '@/charts/ChartFrame';
import { Donut } from '@/charts/Donut';
import { LineChart } from '@/charts/Line';
import { defaultSeriesColor, seriesColor, useChartTheme, type ChartTheme } from '@/charts/theme';
import { ChartTooltip } from '@/charts/Tooltip';
import { categoryLabel, chartName, chartRows, dataSummary, emptyReason, hasPoints, pieLayout, pieSlices, scatterPoints, seriesKeys, tickFormat, valueFormat } from './chartModel';

export interface ChartBodyProps {
  spec: SheetChartSpec;
  data: SheetChartData | null;
  width: number;
  height: number;
}

/** Series colours as the kit draws them: ink for a lone line or bar series, else the categorical palette. */
export function seriesColors(t: ChartTheme, spec: SheetChartSpec, count: number): string[] {
  return Array.from({ length: count }, (_, i) => (spec.type === 'area' || spec.type === 'scatter' ? seriesColor(t, i) : defaultSeriesColor(t, i, count)));
}

/** The legend swatch for series `i` (objects.css maps it to the same token: `ink` → --chart-line, `n` → --cat-n). */
export function swatchOf(spec: SheetChartSpec, i: number, count: number): string {
  return spec.type !== 'area' && spec.type !== 'scatter' && count <= 1 ? 'ink' : String((i % 8) + 1);
}

export function ChartBody({ spec, data, width, height }: ChartBodyProps) {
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
  const h = Math.max(48, Math.floor(height));
  if (width <= 0) return null;
  const loading = data === null;
  const drawable = !!data && hasPoints(spec.type, data);
  const empty = loading ? false : drawable ? false : emptyReason(spec.type, data);
  // Nothing to draw: the frame's empty state alone (its summary says why, not "total 0").
  if (empty) return <ChartFrame height={h} summary={summary} title={label} empty={empty}>{() => null}</ChartFrame>;

  switch (spec.type) {
    case 'bar':
      return <BarChart data={rows} x="x" xFormat={xLabel} series={series} height={h} stacked={!!spec.stacked} format={fmt} yAxis="left" summaryLabel={label} summary={summary} loading={loading} />;
    case 'line':
    case 'area': {
      const Comp = spec.type === 'area' ? AreaChart : LineChart;
      const one = drawable && rows.length < 2 ? 'A line needs two or more points' : false;
      return <Comp data={rows} x="x" xFormat={xLabel} series={series} height={h} curve="linear" format={fmt} yAxis="left" includeZero={spec.type === 'area'} startReference={false} colorBySign={false} summaryLabel={label} summary={summary} loading={loading} empty={one} />;
    }
    case 'pie': {
      if (loading) return <ChartFrame height={h} summary={summary} title={label} loading>{() => null}</ChartFrame>;
      const slices = data ? pieSlices(data) : [];
      // The legend where it was asked for when it fits the box, else on the other side, else left out: the ring never
      // shrinks to a dot and the list never runs past the box.
      const fit = pieLayout(width, h, slices.length, spec.legend ?? 'right');
      return <Donut data={slices} size={fit.size} format={fmt} centerLabel="Total" legend={fit.legend} summaryLabel={label} />;
    }
    case 'scatter':
      return <ScatterBody spec={spec} data={data} height={h} fmt={fmt} ticks={ticks} colors={colors} summary={summary} loading={loading} />;
    default:
      return null;
  }
}

function ScatterBody({ spec, data, height, fmt, ticks, colors, summary, loading }: { spec: SheetChartSpec; data: SheetChartData | null; height: number; fmt: (n: number) => string; ticks: (n: number) => string; colors: string[]; summary: string; loading: boolean }) {
  const t = useChartTheme();
  const points = useMemo(() => (data ? scatterPoints(data) : []), [data]);
  const xs = points.flat().map((p) => p.x);
  const ys = points.flat().map((p) => p.y);
  const xd = niceDomain(xs);
  const yd = niceDomain(ys);
  const yW = Math.max(28, Math.max(...yd.ticks.map((v) => ticks(v).length)) * 6.6 + 10);
  const names = data?.series.map((s) => s.name) ?? [];
  return (
    <ChartFrame height={height} summary={summary} title={spec.title?.trim() || 'Chart'} loading={loading}>
      {(size) => (
        <ScatterChart width={size.width} height={size.height} margin={{ ...MARGIN, right: 8 }} accessibilityLayer>
          <CartesianGrid stroke={t.grid} strokeDasharray="1 3" vertical={false} />
          <XAxis type="number" dataKey="x" domain={xd.domain} ticks={xd.ticks} tickLine={false} axisLine={false} tick={tickStyle(t)} tickFormatter={(v: number) => String(v)} height={X_AXIS_HEIGHT} tickMargin={8} interval={0} />
          <YAxis type="number" dataKey="y" domain={yd.domain} ticks={yd.ticks} width={yW} tickLine={false} axisLine={false} tick={tickStyle(t)} tickFormatter={ticks} interval={0} />
          <ZAxis range={[36, 36]} />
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
