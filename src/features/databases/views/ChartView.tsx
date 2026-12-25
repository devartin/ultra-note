/**
 * Chart view (§8.3): vertical/horizontal bar, line, area, donut and waterfall from grouped data (`db_chart_data`).
 * X is a property (date bucket day/week/month/quarter/year for dates), Y is count or sum/avg/min/max/median of a
 * property, optional series property; stacked, cumulative, smooth and omit-zero options. Rendered via src/charts.
 */
import { useEffect, useMemo, useState } from 'react';
import { api, latestRequest, listen } from '@/backend';
import type { ChartData, ChartSpec, Property } from '@/backend/types';
import { hue } from '@/charts/hue';
import { BarChart } from '@/charts/Bar';
import { Donut } from '@/charts/Donut';
import { AreaChart } from '@/charts/Area';
import { LineChart } from '@/charts/Line';
import { Waterfall } from '@/charts/Waterfall';
import { cn } from '@/lib/cn';
// Money totals under a million show exactly (the summary below the chart does too; DB-26).
import { formatCompact, formatCurrency } from '@/lib/format';
import { useDbView } from '../context';
import { optionsOf } from '../engine/values';
import { CHART_AGGS, DEFAULT_CHART } from '../view/ChartSettings';

/** "Deal value" inside a sentence, but "ARR" stays. */
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

export function ChartView() {
  const { schema, view, databaseId, openPanel, readOnly, inline } = useDbView();
  const spec: ChartSpec = view.chart ?? DEFAULT_CHART;
  const [data, setData] = useState<ChartData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const latest = useMemo(() => latestRequest(), []);
  const specKey = JSON.stringify(spec) + JSON.stringify(view.filter ?? null);
  useEffect(() => listen('db:changed', (e) => e.databaseId === databaseId && setTick((t) => t + 1)), [databaseId]);
  useEffect(() => {
    const id = latest.next();
    setLoading(true);
    api.db
      .chartData({ databaseId, viewId: view.id, spec, maxPoints: 120 })
      .then((d) => latest.isLatest(id) && setData(d))
      .catch(() => latest.isLatest(id) && setData({ x: [], series: [] }))
      .finally(() => latest.isLatest(id) && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey, databaseId, view.id, tick]);

  const xProp = spec.x.prop === '$created' ? undefined : schema.properties.find((p) => p.id === spec.x.prop);
  const yProp = spec.y[0]?.prop ? schema.properties.find((p) => p.id === spec.y[0].prop) : undefined;
  const format = data?.currency ? 'money' : yProp?.type === 'progress' || (yProp?.type === 'number' && yProp.config.format === 'percent' && spec.y[0]?.agg !== 'sum') ? 'percent' : 'number';

  const rows = useMemo(() => (data ? data.x.map((x, i) => ({ x: String(x), ...Object.fromEntries(data.series.map((s) => [s.key, s.values[i] ?? 0])) })) : []), [data]);
  const seriesProp = spec.series ? schema.properties.find((p) => p.id === spec.series!.prop) : undefined;
  // A status or choice keeps its own colour in the chart.
  const own = (p: Property | undefined, label: string) => {
    const o = p && (p.type === 'select' || p.type === 'status' || p.type === 'multi_select') ? optionsOf(p).find((x) => x.name === label) : undefined;
    return o ? hue(o.color) : undefined;
  };
  const series = (data?.series ?? []).map((s) => ({ key: s.key, label: s.label, color: own(seriesProp, s.label) }));
  const total = data ? data.series.reduce((sum, s) => sum + s.values.reduce<number>((a, b) => a + (b ?? 0), 0), 0) : 0;
  const empty = !loading && (!data || !data.x.length || total === 0);
  const agg = spec.y[0]?.agg ?? 'count';
  const spread = agg === 'avg' || agg === 'median' || agg === 'min' || agg === 'max';
  const word = CHART_AGGS.find((a) => a.value === agg)?.label ?? '';
  const yLabel = agg === 'count' || !yProp ? 'Rows' : agg === 'sum' ? yProp.name : agg === 'avg' ? `Average ${lower(yProp.name)}` : `${word.replace(/ of$/, '')} ${lower(yProp.name)}`;
  const heading = `${yLabel} by ${xProp?.name ?? 'created time'}`;
  const figure = data?.currency && Math.abs(total) < 1e6 ? formatCurrency(total, data.currency) : formatCompact(total, { currency: data?.currency });

  const chart = (() => {
    const h = inline ? 260 : 340;
    if (spec.type === 'donut') {
      const s0 = data?.series[0];
      return (
        <div className="edb-chart-donut">
          <Donut data={(data?.x ?? []).map((x, i) => ({ id: String(x), label: String(x), value: s0?.values[i] ?? 0, color: own(xProp, String(x)) }))} size={inline ? 200 : 240} format={format} currency={data?.currency} centerLabel={yLabel} summaryLabel={view.name} loading={loading && !data} />
        </div>
      );
    }
    if (spec.type === 'waterfall') {
      const s0 = data?.series[0];
      const steps = (data?.x ?? []).map((x, i) => ({ label: String(x), value: s0?.values[i] ?? 0 }));
      return <Waterfall steps={[...steps, { label: 'Total', value: 0, total: true }]} height={h} format={format} currency={data?.currency} summaryLabel={view.name} loading={loading && !data} />;
    }
    if (spec.type === 'line' || spec.type === 'area' || spec.type === 'stacked_area') {
      const C = spec.type === 'line' ? LineChart : AreaChart;
      return <C data={rows} x="x" series={series} height={h} curve={spec.smooth ? 'monotoneX' : 'linear'} format={format} currency={data?.currency} yAxis="left" includeZero colorBySign={false} startReference={false} summaryLabel={view.name} loading={loading && !data} empty={empty ? 'Add a few rows with values to see this chart' : false} />;
    }
    return (
      <BarChart
        data={rows}
        x="x"
        series={series}
        height={spec.type === 'hbar' ? Math.max(h, rows.length * 30 + 40) : h}
        horizontal={spec.type === 'hbar'}
        stacked={!!spec.stacked && series.length > 1}
        format={format}
        currency={data?.currency}
        yAxis="left"
        summaryLabel={view.name}
        loading={loading && !data}
        empty={empty ? 'Add a few rows with values to see this chart' : false}
      />
    );
  })();

  return (
    <div className={cn('edb-chart-wrap', inline && 'is-inline')}>
      <div className="edb-chart-head">
        <h2 className="edb-chart-title">
          {readOnly ? (
            heading
          ) : (
            <button type="button" title="Change this chart" onClick={() => openPanel('view')}>
              {heading}
            </button>
          )}
        </h2>
        {data && !spread && !empty ? (
          <span className="edb-chart-total tabular-nums" data-sensitive="">
            {figure} in total
          </span>
        ) : null}
      </div>
      <div className="edb-chart-body">
        {chart}
        {series.length > 1 && spec.type !== 'donut' && spec.type !== 'waterfall' ? (
          <div className="edb-chart-legend" aria-hidden>
            {series.map((s0, i) => (
              <span key={s0.key} className="edb-chart-legend-item">
                <span className="edb-chart-legend-dot" style={{ background: s0.color ?? (i < 8 ? `var(--cat-${i + 1})` : 'var(--cat-other)') }} />
                {s0.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
