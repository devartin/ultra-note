/**
 * Data sources for chart / KPI blocks (§7.1): `{kind:'db', databaseId, viewId?}`, `{kind:'sheet', workbookId, range,
 * sheetId?}`, `{kind:'metric', instanceId, metric}`. Loading helpers plus the setup form shared by both blocks.
 */
import { BarChart3, Database, LineChart as LineIcon, PieChart, LayoutGrid, AreaChart as AreaIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { AggFn, ChartData, ChartSpec, ChartType, DbSchema, Id, LifeAppMetric, PageMeta, Property } from '@/backend/types';
import { cn } from '@/lib/cn';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { Button } from '@/ui/Button';
import { Segmented } from '@/ui/Segmented';
import { PagePicker } from '../menus/PagePicker';
import { usePageMeta, usePageRemovals } from '../lib/pageInfo';
import { identity } from '@/features/lifeapps/identity';
import { parseRect, splitSheetRef } from '@/features/sheets/engine/addr';
import { isBoxRange, pickRange, resolveRange, SheetPickFields, visibleSheets, type SheetPick } from './sheetSource';
import type { ChartCell } from '../lib/sheetChart';

export type BlockSource =
  | { kind: 'db'; databaseId: Id; viewId?: Id }
  // `sheetId`: the sheet the range was chosen on, so a renamed sheet is still found (sources saved before it name the
  // sheet in `range` only).
  | { kind: 'sheet'; workbookId: Id; range: string; sheetId?: Id }
  | { kind: 'metric'; instanceId: Id; metric: string };

export function isSource(v: unknown): v is BlockSource {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return (s.kind === 'db' && typeof s.databaseId === 'string') || (s.kind === 'sheet' && typeof s.workbookId === 'string') || (s.kind === 'metric' && typeof s.instanceId === 'string' && typeof s.metric === 'string');
}

const schemaCache = new Map<Id, Promise<DbSchema>>();
export function loadSchema(id: Id): Promise<DbSchema> {
  let p = schemaCache.get(id);
  if (!p) {
    p = api.db.getSchema({ id });
    p.catch(() => schemaCache.delete(id));
    schemaCache.set(id, p);
  }
  return p;
}

export const NUMERIC: Property['type'][] = ['number', 'money', 'rating', 'progress', 'formula', 'rollup'];
export const GROUPABLE: Property['type'][] = ['select', 'status', 'multi_select', 'date', 'checkbox', 'created_time', 'title', 'text'];

export function defaultSpec(schema: DbSchema, type: ChartType = 'bar'): ChartSpec {
  const x = schema.properties.find((p) => p.type === 'select' || p.type === 'status') ?? schema.properties.find((p) => p.type === 'date');
  const num = schema.properties.find((p) => NUMERIC.includes(p.type));
  return {
    type,
    x: x ? { prop: x.id, ...(x.type === 'date' ? { bucket: 'month' as const } : {}) } : { prop: '$created', bucket: 'month' },
    y: [num ? { agg: 'sum', prop: num.id } : { agg: 'count' }],
  };
}

export interface MetricOption {
  instanceId: Id;
  appTitle: string;
  metric: string;
}

export function useMetricOptions(enabled: boolean): MetricOption[] | null {
  const instances = useWorkspace((s) => s.lifeapps);
  const [opts, setOpts] = useState<MetricOption[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void Promise.all(
      instances.map((i) =>
        api.lifeapp
          .manifest({ id: i.appId })
          // Only the numbers a person would put on a page, in plain words (the rest are the apps' own bookkeeping).
          .then((m) => m.metrics.filter((x) => METRIC_LABELS[x.name]).map((x) => ({ instanceId: i.id, appTitle: identity(i.appId).name, metric: x.name })))
          .catch(() => [] as MetricOption[]),
      ),
    ).then((all) => live && setOpts(all.flat()));
    return () => {
      live = false;
    };
  }, [enabled, instances]);
  return opts;
}

export async function loadMetric(src: Extract<BlockSource, { kind: 'metric' }>): Promise<LifeAppMetric | null> {
  const res = await api.lifeapp.metrics({ instanceId: src.instanceId, names: [src.metric] });
  return res[src.metric] ?? null;
}

/** A chart built from a sheet range, with the names a caption needs. */
export interface SheetChart extends ChartData {
  /** The spreadsheet's title ('' when it has none). */
  book: string;
  /** The spreadsheet is in Trash: nothing is read from it, the block says so. */
  trashed?: boolean;
  /** The spreadsheet was deleted for good (purged from Trash): the block says so, in words. */
  gone?: boolean;
  /** The sheet the range was on is gone (removed, or renamed before sources kept its id): its name, or ''. */
  missingSheet?: string;
  /** The sheet the range is on. */
  sheetName: string;
  /** More than one sheet to choose from: a caption names the sheet. */
  multiSheet: boolean;
  /** The header above the first column ("Month"): what the series are plotted by. */
  xLabel: string;
  /** The range has words but no numbers, so there is nothing to plot. */
  noNumbers?: boolean;
}

/**
 * A page's details, also for a page in Trash (`page_get_meta`, else the page tree). `gone`: the backend says there is
 * no such page (deleted for good), which a spreadsheet's cached sheets must not hide.
 */
async function pageMeta(id: Id): Promise<{ meta: PageMeta | null; gone: boolean }> {
  return api.page
    .getMeta({ ids: [id] })
    .then((list) => {
      const meta = list.find((m) => m.id === id) ?? null;
      return { meta, gone: !meta };
    })
    .catch(() => ({ meta: useTree.getState().byId.get(id) ?? null, gone: false }));
}

/** Why a block has nothing to show, in words, and the button that fixes it ("Change source", "Choose a sheet"). */
export interface BlockNote {
  text: string;
  action: string;
}

/** A reason a block cannot show its data, written for the page (not a backend message): shown with its action. */
export class BlockProblem extends Error {
  readonly action: string;
  constructor(text: string, action = 'Change source') {
    super(text);
    this.action = action;
  }
}

/**
 * What a chart or key number says when its source cannot be read: our own sentence (a `BlockProblem`), else a plain
 * one for the kind of source, never a backend message such as "sheet not found".
 */
export function blockNote(e: unknown, kind: BlockSource['kind'], block: 'chart' | 'number'): BlockNote {
  if (e instanceof BlockProblem) return { text: e.message, action: e.action };
  const what = kind === 'db' ? 'database' : kind === 'sheet' ? 'spreadsheet' : 'app';
  return { text: `The ${what} behind this ${block} can’t be read right now.`, action: 'Change source' };
}

/**
 * Why a sheet source has nothing to show, in words (its spreadsheet is in Trash or deleted, its sheet is gone), with
 * the action that fixes it; null when it reads fine.
 */
export function sheetChartProblem(c: Pick<SheetChart, 'book' | 'trashed' | 'gone' | 'missingSheet'>, block: 'chart' | 'number' = 'chart'): BlockNote | null {
  if (c.gone) return { text: `The spreadsheet behind this ${block} was deleted.`, action: 'Change source' };
  if (c.trashed) return { text: `“${c.book || 'Untitled spreadsheet'}” is in Trash. Restore it to show this ${block}.`, action: 'Change source' };
  if (c.missingSheet != null) {
    return { text: c.missingSheet ? `The sheet “${c.missingSheet}” isn’t in this spreadsheet any more.` : `The sheet this ${block} showed isn’t in the spreadsheet any more.`, action: 'Choose a sheet' };
  }
  return null;
}

/**
 * A spreadsheet source's book as the page tree sees it ("live:Budget", "trashed:Budget", "none", and how many times
 * it left the tree while shown): a block keys its reading on it, so renaming the spreadsheet, moving it to Trash,
 * restoring it or deleting it for good from Trash reads the block again (r4#3). Null for other sources.
 */
export function useSourceBook(source: BlockSource | null): string | null {
  const id = source?.kind === 'sheet' ? source.workbookId : null;
  const removed = usePageRemovals(id);
  const state = useTree((s) => {
    if (!id) return null;
    const m = s.byId.get(id);
    return m ? `${m.deletedAt ? 'trashed' : 'live'}:${m.title}` : 'none';
  });
  return state === null ? null : `${state}#${removed}`;
}

/**
 * When a spreadsheet source's book was last edited (its `updatedAt` in the page tree; any change, a removed sheet
 * included, moves it): a block reads its data again, keeping what it shows until the new reading arrives. Null for
 * other sources and for a spreadsheet the tree does not hold.
 */
export function useSourceVersion(source: BlockSource | null): number | null {
  return useTree((s) => (source?.kind === 'sheet' ? (s.byId.get(source.workbookId)?.updatedAt ?? null) : null));
}

/**
 * Sheet range → ChartData (`chartFromGrid`: first column labels, columns of numbers as series, the row of labels above
 * the numbers as their names; numbers are read with their cells' number formats). The source names its sheet by id
 * (`sheetId`) and in its range (`'Q2'!A1:B5`); a plain range is on the spreadsheet's first visible sheet.
 */
export async function loadSheetChart(src: Extract<BlockSource, { kind: 'sheet' }>): Promise<SheetChart> {
  const reading = api.sheet.workbookGet({ id: src.workbookId });
  reading.catch(() => undefined); // A spreadsheet in Trash may not be readable; that is said below, not thrown.
  const { meta, gone } = await pageMeta(src.workbookId);
  const book = meta?.title ?? '';
  const none: SheetChart = { x: [], series: [], book, sheetName: '', multiSheet: false, xLabel: '' };
  if (meta?.deletedAt) return { ...none, trashed: true };
  // No such page (or, when that could not be asked, nothing to read): the spreadsheet was deleted for good. Said in
  // words, as each backend words "not found" its own way.
  if (gone) return { ...none, gone: true };
  const wb = meta ? await reading : await reading.catch(() => null);
  if (!wb) return { ...none, gone: true };
  const { sheet, ref, missing } = resolveRange(wb.sheets, src.range, src.sheetId);
  const empty: SheetChart = { x: [], series: [], book, sheetName: sheet?.name ?? missing ?? '', multiSheet: visibleSheets(wb.sheets).length > 1, xLabel: '' };
  if (!sheet) return { ...empty, missingSheet: missing ?? '' };
  const rect = (isBoxRange(ref) ? parseRect(ref.replace(/\$/g, '')) : null) ?? { r0: 0, c0: 0, r1: Math.max(0, sheet.maxRow), c1: Math.max(0, sheet.maxCol) };
  const capped = { r0: rect.r0, c0: rect.c0, r1: Math.min(rect.r1, rect.r0 + 200), c1: Math.min(rect.c1, rect.c0 + 12) };
  const res = await api.sheet.getRange({ sheetId: sheet.id, rect: capped });
  const rows = capped.r1 - capped.r0 + 1;
  const cols = capped.c1 - capped.c0 + 1;
  const grid: ChartCell[][] = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({ d: '', k: 0 })));
  res.cells.r.forEach((r, i) => {
    const row = grid[r - capped.r0];
    const c = res.cells.c[i] - capped.c0;
    // The number format says what the text shows: a date, "1,234.5k" in thousands, a dash for zero.
    if (row && c >= 0 && c < cols) row[c] = { d: res.cells.d[i] ?? '', k: res.cells.k[i] ?? 0, f: wb.styles[res.cells.s?.[i] ?? 0]?.numFmt };
  });
  // The reader loads with the first sheet chart (most pages have none).
  const { chartFromGrid } = await import('../lib/sheetChart');
  return { ...empty, ...chartFromGrid(grid, { row: capped.r0, col: capped.c0 }) };
}

/**
 * Sheet range → ChartData (see `loadSheetChart`); a spreadsheet in Trash or deleted, or a sheet that is gone, is a
 * `BlockProblem` the key number shows with its action.
 */
export async function loadSheetData(src: Extract<BlockSource, { kind: 'sheet' }>): Promise<ChartData> {
  const c = await loadSheetChart(src);
  const problem = sheetChartProblem(c, 'number');
  if (problem) throw new BlockProblem(problem.text, problem.action);
  return { x: c.x, series: c.series };
}

// ───────────────────────────────────────────────────────────────────────────── setup form

const TYPES: { value: ChartType; label: string; icon: typeof BarChart3 }[] = [
  { value: 'bar', label: 'Bar', icon: BarChart3 },
  { value: 'line', label: 'Line', icon: LineIcon },
  { value: 'area', label: 'Area', icon: AreaIcon },
  { value: 'donut', label: 'Donut', icon: PieChart },
];

const AGGS: { value: AggFn; label: string; numeric: boolean }[] = [
  { value: 'count', label: 'Count', numeric: false },
  { value: 'sum', label: 'Sum', numeric: true },
  { value: 'avg', label: 'Average', numeric: true },
  { value: 'min', label: 'Min', numeric: true },
  { value: 'max', label: 'Max', numeric: true },
  { value: 'median', label: 'Median', numeric: true },
];

export interface SetupValue {
  source: BlockSource;
  spec?: ChartSpec;
  agg?: AggFn;
  prop?: Id;
  label?: string;
}

/**
 * Where focus goes when the form opens from a block (the button that opened it is gone): 'sheet' for "Choose a sheet",
 * 'source' for "Change source" (the spreadsheet or database picker), 'first' for the block's settings button.
 */
export type SetupFocus = 'sheet' | 'source' | 'first';

/** The form for a block's action ("Change source", "Choose a sheet"): focus goes where the action points. */
export function focusFor(action: string | undefined): SetupFocus {
  return action === 'Choose a sheet' ? 'sheet' : action ? 'source' : 'first';
}

export function SourceSetup({ mode, initial, onDone, onCancel, focus }: { mode: 'chart' | 'kpi'; initial?: SetupValue | null; onDone: (v: SetupValue) => void; onCancel?: () => void; focus?: SetupFocus }) {
  const [kind, setKind] = useState<'db' | 'metric' | 'sheet'>(initial?.source.kind ?? 'db');
  const [dbId, setDbId] = useState<Id | null>(initial?.source.kind === 'db' ? initial.source.databaseId : null);
  const [dbTitle, setDbTitle] = useState<string>('');
  const [schema, setSchema] = useState<DbSchema | null>(null);
  const [spec, setSpec] = useState<ChartSpec | null>(initial?.spec ?? null);
  const [agg, setAgg] = useState<AggFn>(initial?.agg ?? 'count');
  const [prop, setProp] = useState<Id | undefined>(initial?.prop);
  const [metric, setMetric] = useState<MetricOption | null>(null);
  const [sheet, setSheet] = useState<SheetPick>(() => {
    if (initial?.source.kind !== 'sheet') return { workbookId: null, sheetId: null, range: '' };
    const { sheet: name, ref } = splitSheetRef(initial.source.range);
    return { workbookId: initial.source.workbookId, sheetId: initial.source.sheetId ?? null, sheetName: name ?? null, range: ref, touched: true };
  });
  const [picker, setPicker] = useState<null | { anchor: DOMRect }>(null);
  const [error, setError] = useState<string | null>(null);
  const metrics = useMetricOptions(kind === 'metric');
  // A spreadsheet in Trash or deleted is named in the form, but a block is not pointed at it again.
  const bookMeta = usePageMeta(kind === 'sheet' ? sheet.workbookId : null);
  const root = useRef<HTMLDivElement>(null);

  // Opened from a block's button (which is gone now): focus the form, not the page. A spreadsheet source focuses
  // through its fields (its Sheet list loads first); the others focus their picker or first field.
  useEffect(() => {
    if (!focus || kind === 'sheet') return;
    const body = root.current?.querySelector<HTMLElement>('.emp-source-body button, .emp-source-body select, .emp-source-body input');
    const target = body ?? root.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], button');
    target?.focus({ preventScroll: true });
    // Once, when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!dbId) return;
    let live = true;
    setError(null);
    loadSchema(dbId)
      .then((s) => {
        if (!live) return;
        setSchema(s);
        setDbTitle(s.database.title || dbTitle || 'Untitled database');
        if (!spec) setSpec(defaultSpec(s));
      })
      .catch(() => live && setError('That database isn’t available.'));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbId]);

  const groupProps = useMemo(() => schema?.properties.filter((p) => GROUPABLE.includes(p.type)) ?? [], [schema]);
  const numProps = useMemo(() => schema?.properties.filter((p) => NUMERIC.includes(p.type)) ?? [], [schema]);
  const ySpec = spec?.y[0];

  const canSave =
    (kind === 'db' && !!dbId && !!schema && (mode === 'kpi' ? agg === 'count' || !!prop : !!spec)) || (kind === 'metric' && !!metric) || (kind === 'sheet' && !!sheet.workbookId && !!bookMeta && !bookMeta.deletedAt && !!sheet.sheetName && isBoxRange(sheet.range.trim() || sheet.used || ''));

  const save = () => {
    if (kind === 'db' && dbId) onDone({ source: { kind: 'db', databaseId: dbId }, spec: spec ?? undefined, agg, prop, label: mode === 'kpi' ? labelFor() : undefined });
    else if (kind === 'metric' && metric) onDone({ source: { kind: 'metric', instanceId: metric.instanceId, metric: metric.metric }, spec: spec ?? { type: 'line', x: { prop: '$created' }, y: [{ agg: 'sum' }] }, label: humanMetric(metric.metric) });
    else if (kind === 'sheet' && sheet.workbookId) onDone({ source: { kind: 'sheet', workbookId: sheet.workbookId, range: pickRange(sheet), ...(sheet.sheetId ? { sheetId: sheet.sheetId } : {}) }, spec: spec ?? { type: 'bar', x: { prop: '$created' }, y: [{ agg: 'sum' }] }, agg: 'sum', label: 'Total' });
  };

  const labelFor = () => {
    const p = schema?.properties.find((x) => x.id === prop);
    const a = AGGS.find((x) => x.value === agg)?.label ?? 'Count';
    return agg === 'count' ? `${dbTitle || 'Rows'} count` : `${a} of ${p?.name ?? 'value'}`;
  };

  return (
    <div className="emp-source-setup" ref={root}>
      <div className="emp-source-head">
        <span className="emp-source-title">{mode === 'chart' ? 'Chart data' : 'Key number source'}</span>
        <Segmented
          size="sm"
          value={kind}
          onValueChange={(v) => setKind(v as typeof kind)}
          options={[
            { value: 'db', label: 'Database' },
            { value: 'metric', label: 'App' },
            { value: 'sheet', label: 'Sheet' },
          ]}
        />
      </div>
      {kind === 'db' ? (
        <div className="emp-source-body">
          <button type="button" className={cn('emp-source-pick', dbId && 'is-set')} onClick={(e) => setPicker({ anchor: e.currentTarget.getBoundingClientRect() })}>
            <Database size={15} />
            <span>{dbId ? dbTitle || 'Loading…' : 'Choose a database…'}</span>
          </button>
          {error ? <div className="emp-source-error">{error}</div> : null}
          {schema && mode === 'chart' && spec ? (
            <>
              <div className="emp-source-types">
                {TYPES.map((t) => (
                  <button key={t.value} type="button" className="emp-source-type" data-active={spec.type === t.value ? '' : undefined} onClick={() => setSpec({ ...spec, type: t.value })}>
                    <t.icon size={16} />
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>
              <label className="emp-source-row">
                <span>Group by</span>
                <select
                  className="emp-select"
                  value={spec.x.prop}
                  onChange={(e) => {
                    const p = schema.properties.find((x) => x.id === e.target.value);
                    setSpec({ ...spec, x: { prop: e.target.value, ...(p?.type === 'date' || e.target.value === '$created' ? { bucket: 'month' as const } : {}) } });
                  }}
                >
                  <option value="$created">Created (by month)</option>
                  {groupProps.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="emp-source-row">
                <span>Value</span>
                <select
                  className="emp-select"
                  value={ySpec?.agg === 'count' ? 'count' : `${ySpec?.agg}:${ySpec?.prop}`}
                  onChange={(e) => {
                    const [a, p] = e.target.value.split(':');
                    setSpec({ ...spec, y: [a === 'count' ? { agg: 'count' } : { agg: a as AggFn, prop: p }] });
                  }}
                >
                  <option value="count">Count of rows</option>
                  {numProps.flatMap((p) =>
                    AGGS.filter((a) => a.numeric).map((a) => (
                      <option key={`${a.value}:${p.id}`} value={`${a.value}:${p.id}`}>
                        {a.label} of {p.name}
                      </option>
                    )),
                  )}
                </select>
              </label>
            </>
          ) : null}
          {schema && mode === 'kpi' ? (
            <label className="emp-source-row">
              <span>Value</span>
              <select
                className="emp-select"
                value={agg === 'count' ? 'count' : `${agg}:${prop}`}
                onChange={(e) => {
                  const [a, p] = e.target.value.split(':');
                  setAgg(a as AggFn);
                  setProp(a === 'count' ? undefined : p);
                }}
              >
                <option value="count">Count of rows</option>
                {numProps.flatMap((p) =>
                  AGGS.filter((a) => a.numeric).map((a) => (
                    <option key={`${a.value}:${p.id}`} value={`${a.value}:${p.id}`}>
                      {a.label} of {p.name}
                    </option>
                  )),
                )}
              </select>
            </label>
          ) : null}
        </div>
      ) : kind === 'metric' ? (
        <div className="emp-source-body">
          {metrics === null ? <div className="emp-source-hint">Loading your apps…</div> : null}
          {metrics && !metrics.length ? (
            <div className="emp-source-hint">
              <LayoutGrid size={14} absoluteStrokeWidth strokeWidth={1.25} /> Add an app (Money, Habits, Tasks…) to show its numbers here.
            </div>
          ) : null}
          <div className="emp-source-metrics">
            {metrics?.map((m) => (
              <button key={`${m.instanceId}:${m.metric}`} type="button" className="emp-source-metric" data-active={metric?.metric === m.metric && metric.instanceId === m.instanceId ? '' : undefined} onClick={() => setMetric(m)}>
                <span className="emp-source-metric-name">{humanMetric(m.metric)}</span>
                <span className="emp-source-metric-app">{m.appTitle}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="emp-source-body">
          <SheetPickFields value={sheet} onChange={setSheet} fill="used" autoFocus={focus === 'sheet' ? 'sheet' : focus ? 'book' : undefined} />
        </div>
      )}
      <div className="emp-source-foot">
        {onCancel ? (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button size="sm" variant="primary" disabled={!canSave} onClick={save}>
          {mode === 'chart' ? 'Show chart' : 'Show key number'}
        </Button>
      </div>
      <PagePicker
        open={!!picker}
        anchor={picker?.anchor ?? null}
        title="Databases"
        kinds={['database']}
        placeholder="Search databases…"
        onClose={() => setPicker(null)}
        onPick={(id, hit) => {
          setSpec(null);
          setSchema(null);
          setDbTitle(hit.title);
          setDbId(id);
          setPicker(null);
        }}
      />
    </div>
  );
}

/** Plain names for the app numbers offered in charts and key numbers (ED-27); metrics not listed are not offered. */
const METRIC_LABELS: Record<string, string> = {
  // Tasks
  inbox_count: 'Tasks in the inbox',
  overdue_count: 'Overdue tasks',
  today_scheduled_min: 'Minutes planned today',
  working_min_today: 'Minutes worked today',
  projects_without_next: 'Lists without a next step',
  days_since_review: 'Days since the weekly review',
  task_count: 'Tasks',
  done_count: 'Tasks done',
  // Habits
  active_count: 'Active habits',
  today_done_pct: 'Habits done today',
  best_streak: 'Best streak',
  max_current_streak: 'Longest current streak',
  rate_30d_avg: 'Average completion, last 30 days',
  missed_yesterday_count: 'Habits missed yesterday',
  low_rate_3w_count: 'Habits behind, last 3 weeks',
  high_rate_21d_count: 'Habits on track, last 3 weeks',
  new_active_14d_count: 'New habits, last 2 weeks',
  log_days: 'Days logged',
  // Money
  net_worth: 'Net worth',
  net_worth_delta_30d: 'Net worth change, 30 days',
  to_be_assigned: 'Money to assign',
  left_to_spend: 'Left to spend this month',
  savings_rate_3m: 'Savings rate, 3 months',
  essential_monthly_spend: 'Essential spending per month',
  ef_balance: 'Emergency fund',
  ef_months: 'Emergency fund in months',
  upcoming_bills_7d: 'Bills due this week',
  uncategorized_count: 'Transactions to categorise',
  txn_count: 'Transactions',
  utilization_max: 'Highest credit card use',
  forecast_min_balance_30d: 'Lowest balance, next 30 days',
  days_since_reconcile: 'Days since balancing accounts',
  // Investments
  total_value: 'Investments value',
  day_change: 'Change today',
  unrealized: 'Unrealised gain',
  xirr_ytd: 'Return this year',
  xirr_all: 'Return since you started',
  div_ttm: 'Dividends, last 12 months',
  div_fwd_12m: 'Expected dividends, next 12 months',
  max_drift: 'Largest drift from target',
  fees_per_year: 'Fees per year',
  cash_pct: 'Cash share',
  position_count: 'Holdings',
  // Taxes
  docs_received_pct: 'Tax documents received',
  doc_late_count: 'Late tax documents',
  days_to_next_deadline: 'Days to the next tax deadline',
  est_balance: 'Estimated tax still due',
  est_effective_rate: 'Estimated tax rate',
  deductions_total: 'Deductions',
  estimates_paid_count: 'Estimated payments made',
  receipt_missing_count: 'Missing receipts',
  // Spreadsheet Studio
  workbook_count: 'Spreadsheets',
  lint_total: 'Formula warnings',
};

export function humanMetric(name: string): string {
  return METRIC_LABELS[name] ?? name.replace(/[_.-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^\w/, (c) => c.toUpperCase());
}
