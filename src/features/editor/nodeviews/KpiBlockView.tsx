/** KPI block (§7.1, §5.10): one live number (database aggregate, sheet total or life-app metric) as a KPI tile. */
import type { NodeViewProps } from '@tiptap/react';
import { Gauge, Settings2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/backend';
import type { AggFn, ChartSpec } from '@/backend/types';
import { formatNumber } from '@/lib/format';
import { IconButton } from '@/ui/IconButton';
import { KpiTile } from '@/ui/KpiTile';
import { blockNote, BlockProblem, focusFor, isSource, loadMetric, loadSheetData, SourceSetup, humanMetric, useSourceBook, useSourceVersion, type BlockNote, type BlockSource, type SetupFocus } from './sources';

interface Reading {
  value: number | null;
  display?: string;
  spark?: number[];
  currency?: string;
  delta?: number;
}

const ADDITIVE: AggFn[] = ['count', 'sum', 'count_values', 'not_empty', 'empty', 'checked', 'unchecked'];

function combine(agg: AggFn, values: number[]): number | null {
  // Nothing to count is a count of 0 (an empty database), not a value that is still loading.
  if (!values.length) return ADDITIVE.includes(agg) ? 0 : null;
  if (ADDITIVE.includes(agg)) return values.reduce((s, v) => s + v, 0);
  if (agg === 'min') return Math.min(...values);
  if (agg === 'max') return Math.max(...values);
  return values[values.length - 1];
}

export default function KpiBlockView({ node, updateAttributes, editor }: NodeViewProps) {
  const source = node.attrs.source as BlockSource | null;
  const agg = (node.attrs.agg as AggFn) || 'count';
  const label = String(node.attrs.label || '');
  const [reading, setReading] = useState<Reading | null>(null);
  /** Why there is no number (its spreadsheet is in Trash, its database is gone), in words, with the fix. */
  const [error, setError] = useState<BlockNote | null>(null);
  /** The settings are open, and where their focus goes (the button that opened them is gone). */
  const [editing, setEditing] = useState<SetupFocus | false>(false);
  // A spreadsheet source follows its spreadsheet: moving it to Trash or restoring it reads the number again.
  const book = useSourceBook(source);
  // Any change to the spreadsheet (a removed sheet, new numbers) reads it again, keeping the number until then.
  const version = useSourceVersion(source);
  const key = JSON.stringify([source, agg, node.attrs.format, book]);
  const shownKey = useRef<string | null>(null);

  useEffect(() => {
    if (!isSource(source)) return;
    let live = true;
    if (shownKey.current !== key) {
      shownKey.current = key;
      setError(null);
    }
    const run = async (): Promise<Reading> => {
      if (source.kind === 'metric') {
        const m = await loadMetric(source);
        if (!m) throw new BlockProblem('This app number isn’t available any more.');
        const n = typeof m.value === 'number' ? m.value : Number((m.value as { amount?: string } | null)?.amount ?? NaN);
        const spark = Array.isArray(m.value) ? (m.value as unknown[]).filter((v): v is number => typeof v === 'number') : undefined;
        return { value: Number.isFinite(n) ? n : null, display: m.display, spark };
      }
      if (source.kind === 'sheet') {
        const d = await loadSheetData(source);
        const vals = (d.series[0]?.values ?? []).filter((v): v is number => v != null);
        return { value: combine('sum', vals), spark: vals };
      }
      const spec: ChartSpec = { type: 'line', x: { prop: '$created', bucket: 'month' }, y: [agg === 'count' ? { agg: 'count' } : { agg, prop: (source as { prop?: string }).prop }] };
      const d = await api.db.chartData({ databaseId: source.databaseId, viewId: source.viewId, spec, maxPoints: 24 });
      const vals = (d.series[0]?.values ?? []).map((v) => v ?? 0);
      const last = vals[vals.length - 1];
      const prev = vals[vals.length - 2];
      return { value: combine(agg, vals), spark: vals, currency: d.currency, delta: prev ? (last - prev) / Math.abs(prev) : undefined };
    };
    run()
      .then((r) => {
        if (!live) return;
        setError(null);
        setReading(r);
      })
      .catch((e) => live && setError(blockNote(e, source.kind, 'number')));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  if (!isSource(source) || editing) {
    return (
      <div className="emp-chart-setup">
        {!editing ? (
          <div className="emp-embed-caption">
            <Gauge size={14} />
            <span>Key number</span>
          </div>
        ) : null}
        {editor.isEditable ? (
          <SourceSetup
            mode="kpi"
            initial={isSource(source) ? { source, agg, prop: (source as { prop?: string }).prop } : null}
            focus={editing || undefined}
            onCancel={editing ? () => setEditing(false) : undefined}
            onDone={(v) => {
              updateAttributes({ source: v.source.kind === 'db' && v.prop ? { ...v.source, prop: v.prop } : v.source, agg: v.agg ?? 'count', label: v.label ?? label, format: 'number' });
              setEditing(false);
            }}
          />
        ) : (
          <div className="emp-source-hint">This key number has no data source yet.</div>
        )}
      </div>
    );
  }

  const title = label || (source.kind === 'metric' ? humanMetric(source.metric) : 'Value');
  if (error) {
    // Said on the page, not only in a tooltip, with the way to fix it (as a chart says it): no endless skeleton.
    return (
      <div className="emp-kpi-block" data-kpi-note="">
        <div className="emp-embed-caption">
          <Gauge size={14} />
          <span className="truncate">{title}</span>
        </div>
        <div className="emp-embed-error" role="status">
          <span>{error.text}</span>
          {editor.isEditable ? (
            <button type="button" className="emp-embed-retry shrink-0" onClick={() => setEditing(focusFor(error.action))}>
              {error.action}
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="emp-kpi-block">
      <KpiTile
        label={title}
        loading={!reading && !error}
        value={reading?.currency && reading.value != null ? { amount: String(reading.value), currency: reading.currency } : reading ? (reading.value ?? 0) : null}
        format={reading && reading.value == null && !reading.display ? () => '—' : reading?.display && !reading.currency ? () => reading.display as string : (n) => formatNumber(n, { maximumFractionDigits: 2 })}
        noCents={(reading?.value ?? 0) >= 1000}
        spark={reading?.spark && reading.spark.length > 1 ? reading.spark : undefined}
        delta={reading?.delta != null && Number.isFinite(reading.delta) ? { value: reading.delta, format: 'percent', label: 'vs last month' } : undefined}
        sensitive={source.kind !== 'sheet'}
      />
      {editor.isEditable ? (
        <span className="emp-kpi-edit">
          <IconButton icon={Settings2} label="Edit key number" size="xs" onClick={() => setEditing('first')} />
        </span>
      ) : null}
    </div>
  );
}
