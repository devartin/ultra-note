/**
 * The chart's edit popover: type, cells, title, which way the series run, the heading / label lines, the legend and
 * stacking. Every change applies at once (and is one undo step); the cells and title apply on Enter or when the field
 * loses focus.
 */
import { ChevronRight, ChartArea, ChartColumn, ChartLine, ChartPie, ChartScatter, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import type { SheetChart, SheetChartSpec, SheetChartType } from '@/backend/types';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { Segmented } from '@/ui/Segmented';
import { Switch } from '@/ui/Switch';
import type { GridController } from '../GridController';
import { TYPE_LABEL } from './chartModel';

const TYPES: { value: SheetChartType; icon: typeof ChartColumn }[] = [
  { value: 'bar', icon: ChartColumn },
  { value: 'line', icon: ChartLine },
  { value: 'area', icon: ChartArea },
  { value: 'pie', icon: ChartPie },
  { value: 'scatter', icon: ChartScatter },
];

/** A backend error as one plain sentence. */
function plain(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : '';
  if (/own sheet/i.test(msg)) return 'A chart can only show cells on its own sheet.';
  return 'Type cells like A1:C12 or A:C.';
}

/** "More options" stays as it was left, for as long as the app is open. */
let moreOpen = false;

/** `note`: the chart reads only part of its cells (too many rows or columns): said under the cells field. */
export function ChartEditor({ ctrl, chart, note }: { ctrl: GridController; chart: SheetChart; note?: string | null }) {
  const spec = chart.spec;
  const [range, setRange] = useState(spec.range);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [title, setTitle] = useState(spec.title ?? '');
  useEffect(() => setRange(spec.range), [spec.range]);
  useEffect(() => setTitle(spec.title ?? ''), [spec.title]);
  // The heading / label lines as drawn: left out of the spec (new cells, the other orientation) they are detected,
  // and the boxes keep their last state until the detected ones arrive (no flash of unticked boxes).
  const [lines, setLines] = useState({ seriesIn: spec.seriesIn ?? 'cols', headers: !!spec.headers, labels: !!spec.labels });
  const specKey = JSON.stringify(spec);
  useEffect(() => {
    if (spec.seriesIn !== undefined && spec.headers !== undefined && spec.labels !== undefined) {
      setLines({ seriesIn: spec.seriesIn, headers: spec.headers, labels: spec.labels });
      return;
    }
    let live = true;
    api.sheet
      .chartData({ sheetId: ctrl.sheetId, spec })
      .then((d) => live && setLines({ seriesIn: d.seriesIn, headers: d.headers, labels: d.labels }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [specKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const [more, setMore] = useState(moreOpen);
  const set = (patch: Partial<SheetChartSpec>) => {
    const next = { ...spec, ...patch };
    for (const k of Object.keys(next) as (keyof SheetChartSpec)[]) if (next[k] === undefined) delete next[k];
    void ctrl.updateChart(chart.id, { spec: next });
  };

  const commitRange = async () => {
    const next = range.trim().replace(/^=/, '');
    if (!next || next === spec.range) {
      setRange(spec.range);
      setRangeError(null);
      return;
    }
    // New cells: their heading and label lines are detected again.
    const candidate: SheetChartSpec = { type: spec.type, range: next, title: spec.title, legend: spec.legend, stacked: spec.stacked };
    try {
      await api.sheet.chartData({ sheetId: ctrl.sheetId, spec: candidate });
    } catch (e) {
      setRangeError(plain(e));
      return;
    }
    setRangeError(null);
    set({ range: next, seriesIn: undefined, headers: undefined, labels: undefined });
  };

  const commitTitle = () => {
    const next = title.trim().slice(0, 200);
    if (next === (spec.title ?? '')) return;
    set({ title: next || undefined });
  };

  const rows = (spec.seriesIn ?? lines.seriesIn) === 'rows';
  const scatter = spec.type === 'scatter';
  const pie = spec.type === 'pie';

  return (
    <div className="emp-chart-editor" aria-label="Edit chart">
      <div className="emp-chart-editor-types" role="radiogroup" aria-label="Chart type">
        {TYPES.map(({ value, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={spec.type === value}
            className="emp-chart-type"
            data-on={spec.type === value ? '' : undefined}
            onClick={() => spec.type !== value && set({ type: value })}
          >
            <Icon aria-hidden size={18} strokeWidth={1.75} />
            <span>{TYPE_LABEL[value]}</span>
          </button>
        ))}
      </div>
      <Input
        size="sm"
        label="Title"
        placeholder="No title"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitTitle();
          } else if (e.key === 'Escape' && title !== (spec.title ?? '')) {
            e.preventDefault();
            e.stopPropagation();
            setTitle(spec.title ?? '');
          }
        }}
      />
      <Input
        size="sm"
        label="Cells"
        value={range}
        spellCheck={false}
        autoCapitalize="off"
        error={rangeError ?? undefined}
        helper={rangeError ? undefined : note ? `${note}. Pick fewer cells to see them all.` : 'The cells the chart shows, like A1:C12'}
        onChange={(e) => {
          setRange(e.target.value);
          if (rangeError) setRangeError(null);
        }}
        onBlur={() => void commitRange()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void commitRange();
          } else if (e.key === 'Escape' && range !== spec.range) {
            e.preventDefault();
            e.stopPropagation();
            setRange(spec.range);
            setRangeError(null);
          }
        }}
      />
      <button type="button" className="emp-chart-more" aria-expanded={more} onClick={() => setMore((moreOpen = !more))}>
        <ChevronRight size={14} aria-hidden />
        More options
      </button>
      {more ? (
        <>
          {!pie ? (
            <div className="emp-chart-editor-row">
              <span className="emp-label">One color for each</span>
              <Segmented size="sm" aria-label="One color for each" value={rows ? 'rows' : 'cols'} onValueChange={(v) => set({ seriesIn: v, headers: undefined, labels: undefined })} options={[{ value: 'cols', label: 'Column' }, { value: 'rows', label: 'Row' }]} />
            </div>
          ) : null}
          <div className="emp-chart-editor-checks">
            <Checkbox checked={lines.headers} onCheckedChange={(v) => set({ ...lines, headers: v })} label={rows ? 'First column has the names' : 'First row has the names'} />
            <Checkbox checked={lines.labels} onCheckedChange={(v) => set({ ...lines, labels: v })} label={scatter ? (rows ? 'First row has the x values' : 'First column has the x values') : rows ? 'First row has the labels' : 'First column has the labels'} />
          </div>
          <div className="emp-chart-editor-row">
            <span className="emp-label">Legend</span>
            <Segmented
              size="sm"
              aria-label="Legend"
              value={spec.legend ?? 'bottom'}
              onValueChange={(v) => set({ legend: v })}
              options={[
                { value: 'bottom', label: 'Bottom' },
                { value: 'right', label: 'Right' },
                { value: 'none', label: 'None' },
              ]}
            />
          </div>
          {spec.type === 'bar' ? <Switch size="sm" checked={!!spec.stacked} onCheckedChange={(v) => set({ stacked: v || undefined })} label="Stack the columns" /> : null}
        </>
      ) : null}
      <div className="emp-chart-editor-foot">
        <Button size="sm" variant="destructive-ghost" icon={Trash2} onClick={() => void ctrl.deleteChart(chart.id)}>
          Delete chart
        </Button>
      </div>
    </div>
  );
}
