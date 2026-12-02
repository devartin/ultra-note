/** Chart block (§7.1, §13.5): a live chart over a database, sheet range or life-app metric, built on charts/*. */
import type { NodeViewProps } from '@tiptap/react';
import { Settings2, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { ChartData, ChartSpec } from '@/backend/types';
import { AreaChart } from '@/charts/Area';
import { BarChart } from '@/charts/Bar';
import { Donut } from '@/charts/Donut';
import { LineChart } from '@/charts/Line';
import { categoricalVar } from '@/lib/hash';
import { Skeleton } from '@/ui/Skeleton';
import { IconButton } from '@/ui/IconButton';
import { blockNote, BlockProblem, focusFor, isSource, loadMetric, loadSchema, loadSheetChart, sheetChartProblem, SourceSetup, humanMetric, useSourceBook, useSourceVersion, type BlockNote, type BlockSource, type SetupFocus } from './sources';
import { captionSeries } from '../lib/sheetRange';

function metricToData(value: unknown, label: string): ChartData | null {
  if (Array.isArray(value)) {
    const pts = value
      .map((v, i) => (typeof v === 'number' ? { x: String(i + 1), y: v } : v && typeof v === 'object' ? { x: String((v as Record<string, unknown>).x ?? (v as Record<string, unknown>).label ?? i + 1), y: Number((v as Record<string, unknown>).y ?? (v as Record<string, unknown>).value) } : null))
      .filter((p): p is { x: string; y: number } => !!p && Number.isFinite(p.y));
    if (pts.length) return { x: pts.map((p) => p.x), series: [{ key: 'v', label, values: pts.map((p) => p.y) }] };
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === 'number') as [string, number][];
    if (entries.length) return { x: entries.map(([k]) => k), series: [{ key: 'v', label, values: entries.map(([, v]) => v) }] };
  }
  return null;
}

export default function ChartBlockView({ node, updateAttributes, editor }: NodeViewProps) {
  const source = node.attrs.source as BlockSource | null;
  const spec = node.attrs.spec as ChartSpec | null;
  const [data, setData] = useState<ChartData | null>(null);
  const [title, setTitle] = useState('');
  /** The source cannot be read (a database that is gone, an app number no longer kept): said in words. */
  const [error, setError] = useState<BlockNote | null>(null);
  /**
   * The source reads fine but has nothing to plot (a sheet range of words only, a spreadsheet in Trash or deleted, a
   * sheet that is gone): say so, with a way to fix it.
   */
  const [note, setNote] = useState<BlockNote | null>(null);
  /** What the categories are ("Month", "Status"): the first column of "View as table". */
  const [xName, setXName] = useState('');
  /** The settings are open, and where their focus goes (the button that opened them is gone). */
  const [editing, setEditing] = useState<SetupFocus | false>(false);
  // A spreadsheet source follows its spreadsheet: a new title renames the caption, and moving it to Trash or
  // restoring it reads the chart again.
  const book = useSourceBook(source);
  // Any change to the spreadsheet (a removed sheet, new numbers) reads it again, keeping the chart until then.
  const version = useSourceVersion(source);
  const key = JSON.stringify([source, spec, book]);
  const shownKey = useRef<string | null>(null);

  useEffect(() => {
    if (!isSource(source)) return;
    let live = true;
    if (shownKey.current !== key) {
      // Another source or spreadsheet state: nothing of the old reading stays on screen.
      shownKey.current = key;
      setError(null);
      setNote(null);
      setData(null);
    }
    const run = async (): Promise<{ d: ChartData; t: string; note?: BlockNote; xName?: string }> => {
      if (source.kind === 'db') {
        const [schema, d] = await Promise.all([loadSchema(source.databaseId), api.db.chartData({ databaseId: source.databaseId, viewId: source.viewId, spec: spec ?? { type: 'bar', x: { prop: '$created', bucket: 'month' }, y: [{ agg: 'count' }] }, maxPoints: 120 })]);
        const xProp = schema.properties.find((p) => p.id === spec?.x.prop);
        return { d, t: `${schema.database.title || 'Untitled'}${xProp ? ` · by ${xProp.name}` : ''}`, xName: xProp?.name ?? (spec?.x.prop === '$created' ? 'Created' : '') };
      }
      if (source.kind === 'sheet') {
        // Name the data, not its address: "Sales · Revenue by Month", not "Range A1:B4" (walk-plain#12).
        const { book: name, trashed, gone, missingSheet, sheetName, multiSheet, xLabel, noNumbers, ...d } = await loadSheetChart(source);
        const bookName = name || 'Untitled spreadsheet';
        const problem = sheetChartProblem({ book: name, trashed, gone, missingSheet });
        if (problem) return { d, t: gone ? 'Chart' : bookName, note: problem };
        const series = captionSeries(d.series.map((s) => s.label));
        const t = `${bookName}${multiSheet && sheetName ? ` · ${sheetName}` : ''}${series ? ` · ${series}${xLabel ? ` by ${xLabel}` : ''}` : ''}`;
        return { d, t, note: noNumbers ? { text: 'This range has no numbers to chart.', action: 'Change range' } : undefined, xName: xLabel };
      }
      const m = await loadMetric(source);
      const d = m ? metricToData(m.value, humanMetric(source.metric)) : null;
      if (!d) throw new BlockProblem('This app number has no history to chart.');
      return { d, t: humanMetric(source.metric) };
    };
    run()
      .then(({ d, t, note: n, xName: xn }) => {
        if (!live) return;
        setError(null);
        setData(d);
        setTitle(t);
        setNote(n ?? null);
        setXName(xn ?? '');
      })
      .catch((e) => live && setError(blockNote(e, source.kind, 'chart')));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  // The category key names the first column of "View as table" ("Month", not "x").
  const xKey = xName && !data?.series.some((s) => s.key === xName) ? xName : 'Category';
  const rows = useMemo(() => {
    if (!data) return [];
    return data.x.map((x, i) => {
      const r: Record<string, unknown> = { [xKey]: String(x) };
      for (const s of data.series) r[s.key] = s.values[i] ?? null;
      return r;
    });
  }, [data, xKey]);

  if (!isSource(source) || editing) {
    return (
      <div className="emp-chart-setup">
        {!editing ? (
          <div className="emp-embed-caption">
            <TrendingUp size={14} />
            <span>Chart</span>
          </div>
        ) : null}
        {editor.isEditable ? (
          <SourceSetup
            mode="chart"
            initial={isSource(source) ? { source, spec: spec ?? undefined } : null}
            focus={editing || undefined}
            onCancel={editing ? () => setEditing(false) : undefined}
            onDone={(v) => {
              updateAttributes({ source: v.source, spec: v.spec ?? null });
              setEditing(false);
            }}
          />
        ) : (
          <div className="emp-source-hint">This chart has no data source yet.</div>
        )}
      </div>
    );
  }

  const type = spec?.type ?? 'bar';
  const series = (data?.series ?? []).map((s, i) => ({ key: s.key, label: s.label, color: s.color ?? categoricalVar(i) }));
  const format = data?.currency ? 'money' : 'number';
  const empty = data && (!data.x.length || data.series.every((s) => s.values.every((v) => v == null))) ? 'Add 2+ rows to see this chart' : undefined;
  return (
    <div className="emp-chart-block">
      <div className="emp-chart-head">
        <span className="emp-chart-title">{title || 'Chart'}</span>
        {editor.isEditable ? <IconButton icon={Settings2} label="Edit chart" size="xs" onClick={() => setEditing('first')} /> : null}
      </div>
      {error || note ? (
        <div className="emp-embed-error" role="status" data-chart-note="">
          <span>{(error ?? note)?.text}</span>
          {editor.isEditable ? (
            <button type="button" className="emp-embed-retry shrink-0" onClick={() => setEditing(focusFor((error ?? note)?.action))}>
              {(error ?? note)?.action}
            </button>
          ) : null}
        </div>
      ) : !data ? (
        <Skeleton height={220} radius={10} />
      ) : type === 'donut' ? (
        <Donut data={(data.x as (string | number)[]).map((x, i) => ({ id: String(x), label: String(x), value: Math.max(0, data.series[0]?.values[i] ?? 0) }))} format={format} currency={data.currency} size={180} summaryLabel={title} />
      ) : type === 'line' ? (
        <LineChart data={rows} x={xKey} series={series} height={220} format={format} currency={data.currency} yAxis="left" summaryLabel={title} empty={empty} />
      ) : type === 'area' || type === 'stacked_area' ? (
        <AreaChart data={rows} x={xKey} series={series} height={220} format={format} currency={data.currency} yAxis="left" summaryLabel={title} empty={empty} />
      ) : (
        <BarChart data={rows} x={xKey} series={series} height={220} format={format} currency={data.currency} horizontal={type === 'hbar'} stacked={!!spec?.stacked} summaryLabel={title} empty={empty} />
      )}
    </div>
  );
}
