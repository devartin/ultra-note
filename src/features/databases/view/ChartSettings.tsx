/** A chart's own settings, on the first page of View: type, across, values, split, and the rest behind one line. */
import { AreaChart as AreaIcon, BarChart3, BarChartHorizontal, ChevronDown, LineChart as LineIcon, PieChart, TrendingUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { AggFn, ChartSpec, ChartType, Id } from '@/backend/types';
import { Segmented } from '@/ui/Segmented';
import { Select } from '@/ui/Select';
import { Switch } from '@/ui/Switch';
import { useDbView } from '../context';
import { isDateLike, isNumeric } from '../engine/schema';
import { TypeIcon } from '../properties/meta';

const TYPES: { value: ChartType; label: string; icon: typeof BarChart3 }[] = [
  { value: 'bar', label: 'Bars', icon: BarChart3 },
  { value: 'hbar', label: 'Bars across', icon: BarChartHorizontal },
  { value: 'line', label: 'Line', icon: LineIcon },
  { value: 'area', label: 'Area', icon: AreaIcon },
  { value: 'donut', label: 'Donut', icon: PieChart },
  { value: 'waterfall', label: 'Waterfall', icon: TrendingUp },
];
export const CHART_AGGS: { value: AggFn; label: string }[] = [
  { value: 'count', label: 'Number of rows' },
  { value: 'sum', label: 'Sum of' },
  { value: 'avg', label: 'Average of' },
  { value: 'median', label: 'Median of' },
  { value: 'min', label: 'Lowest' },
  { value: 'max', label: 'Highest' },
];
export const DEFAULT_CHART: ChartSpec = { type: 'bar', x: { prop: '$created', bucket: 'month' }, y: [{ agg: 'count' }] };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="edb-cfg-row">
      <span className="edb-cfg-label">{label}</span>
      <div className="edb-cfg-control flex gap-1.5">{children}</div>
    </div>
  );
}

export function ChartSettings() {
  const { schema, view, patchView } = useDbView();
  const spec = view.chart ?? DEFAULT_CHART;
  const [more, setMore] = useState(false);
  const set = (patch: Partial<ChartSpec>) => patchView({ chart: { ...spec, ...patch } });
  const xProp = spec.x.prop === '$created' ? undefined : schema.properties.find((p) => p.id === spec.x.prop);
  const dateX = spec.x.prop === '$created' || (xProp && isDateLike(xProp));
  const groupable = schema.properties.filter((p) => ['select', 'status', 'multi_select', 'checkbox', 'date', 'created_time', 'updated_time', 'relation', 'text', 'title', 'rating'].includes(p.type));
  const numeric = schema.properties.filter((p) => isNumeric(p));
  const y = spec.y[0];
  return (
    <>
      <Row label="Type">
        <Select size="sm" value={spec.type === 'stacked_area' ? 'area' : spec.type === 'combo' ? 'bar' : spec.type} onValueChange={(t) => set({ type: t as ChartType })} options={TYPES.map((t) => ({ value: t.value, label: t.label, icon: <t.icon size={14} aria-hidden /> }))} />
      </Row>
      <Row label="Across">
        <Select
          size="sm"
          searchable
          value={spec.x.prop}
          onValueChange={(v) => {
            const p = schema.properties.find((x) => x.id === v);
            set({ x: { prop: v as Id, ...(v === '$created' || (p && isDateLike(p)) ? { bucket: spec.x.bucket ?? 'month' } : {}) } });
          }}
          options={[...groupable.map((p) => ({ value: p.id as string, label: p.name, icon: <TypeIcon type={p.type} /> })), { value: '$created', label: 'Created time', icon: <TypeIcon type="created_time" /> }]}
        />
      </Row>
      <Row label="Values">
        <Select size="sm" value={y?.agg ?? 'count'} onValueChange={(a) => set({ y: [{ agg: a, ...(a === 'count' ? {} : { prop: y?.prop ?? numeric[0]?.id }) }] })} options={CHART_AGGS.filter((a) => a.value === 'count' || numeric.length)} />
      </Row>
      {y?.agg && y.agg !== 'count' ? (
        <Row label="">
          <Select size="sm" value={y.prop ?? null} placeholder="Property" onValueChange={(p) => set({ y: [{ agg: y.agg, prop: p }] })} options={numeric.map((p) => ({ value: p.id, label: p.name, icon: <TypeIcon type={p.type} /> }))} />
        </Row>
      ) : null}
      <Row label="Split by">
        <Select size="sm" value={spec.series?.prop ?? '__none'} onValueChange={(v) => set({ series: v === '__none' ? undefined : { prop: v } })} options={[{ value: '__none', label: 'Nothing' }, ...groupable.filter((p) => p.id !== spec.x.prop && !isDateLike(p)).map((p) => ({ value: p.id, label: p.name, icon: <TypeIcon type={p.type} /> }))]} />
      </Row>
      {more ? (
        <div className="edb-chart-toggles">
          {dateX ? (
            <Segmented size="sm" block value={spec.x.bucket ?? 'month'} onValueChange={(b) => set({ x: { ...spec.x, bucket: b } })} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }]} aria-label="Dates by" />
          ) : null}
          {spec.series ? <Switch size="sm" label="Stacked" checked={!!spec.stacked} onCheckedChange={(v) => set({ stacked: v })} /> : null}
          <Switch size="sm" label="Add up over time" checked={!!spec.cumulative} onCheckedChange={(v) => set({ cumulative: v })} />
          {spec.type === 'line' || spec.type === 'area' ? <Switch size="sm" label="Smooth lines" checked={!!spec.smooth} onCheckedChange={(v) => set({ smooth: v })} /> : null}
          <Switch size="sm" label="Hide empty groups" checked={!!spec.omitZero} onCheckedChange={(v) => set({ omitZero: v })} />
        </div>
      ) : (
        <button type="button" className="edb-f-add" data-line="" onClick={() => setMore(true)}>
          <ChevronDown size={14} aria-hidden /> More chart options
        </button>
      )}
    </>
  );
}
