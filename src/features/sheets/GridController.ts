/**
 * GridController (§13.2): a plain class that owns a workbook's client state — sheets, styles, axis sizes, a tile
 * cache (256 rows × 32 columns per tile, LRU of 64 tiles per sheet), merges, selection, the in-cell edit, the copy
 * marquee and find results. React reads it through `useGridVersion` (useSyncExternalStore); the canvas subscribes to
 * paint requests. Every mutation goes through `api.sheet.*` and reconciles with `changed` / `dirtyRects`.
 */
import { regionInput, regionText } from './region';
import { useSyncExternalStore } from 'react';
import { api, listen, type Unlisten } from '@/backend';
import type { CellStyle, CondFormatRule, PackedCells, Rect, SheetChart, SheetChartSpec, SheetFilter, SheetList, SheetMeta } from '@/backend/types';
import { selectBaseCurrency, useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { markUserEdit } from '@/ui/motion/RollingNumber';
import { Axis } from './axis';
import { planSum } from './autoSum';
import { cellKey, cellName, colName, keyCol, MAX_COLS, MAX_ROWS, normRect, parseCell, rectContains, rectName, rectsIntersect } from './engine/addr';
import { listAt } from './engine/listAt';
import { tokenize } from './engine/lexer';
import { friendlyFormulaError } from './formula';
import { adjustDecimals } from './engine/numfmt';
import { percentEntry } from './engine/percent';
import { toTSV } from './engine/tsv';
import { shiftFormula } from './engine/refs';
import { currencyFormat } from './numberEntry';

type ObjectActions = typeof import('./objects/objectActions');
/** The chart and filter commands, loaded on first use (the first paint of a spreadsheet doesn't need them). Once loaded
 *  they are called in the same turn, so a chart move takes its place in the write queue (and on screen) the moment it
 *  is asked for, ahead of an ⌘Z that follows it. */
let actionsMod: ObjectActions | null = null;
let actionsLoad: Promise<ObjectActions> | null = null;
const objectActions = (): Promise<ObjectActions> =>
  (actionsLoad ??= import('./objects/objectActions').then(
    (m) => (actionsMod = m),
    (e: unknown) => {
      actionsLoad = null;
      throw e;
    },
  ));

export const TILE_ROWS = 256;
export const TILE_COLS = 32;
const TILE_LRU = 64;
export const DEFAULT_ROW_H = 24;
export const DEFAULT_COL_W = 100;
export const HEADER_H = 24;
const MIN_ROWS = 200;
const MIN_COLS = 26;

export interface CellData {
  d: string;
  /** 0 empty, 1 num, 2 text, 3 bool, 4 err, 5 pending */
  k: number;
  /** 1 formula, 2 spill child */
  f: number;
  s: number;
  /** Conditional-format style overlay. */
  cf?: number;
  /** Data bar length 0..1 and its colour style. */
  bar?: number;
  barStyle?: number;
}

interface Tile {
  key: string;
  tr: number;
  tc: number;
  cells: Map<number, CellData>;
  state: 'loading' | 'ready';
  stale: boolean;
  req: number;
  used: number;
  /** Rows of this tile whose text needs more than the default height (wrapped, several lines or large). */
  fit: Map<number, number>;
}

export interface Pos {
  r: number;
  c: number;
}

export interface Selection {
  ranges: Rect[];
  active: Pos;
  anchor: Pos;
}

export interface PointState {
  /** Text span of the reference being pointed at. */
  start: number;
  end: number;
  anchor: Pos;
  head: Pos;
}

export interface EditState {
  sheetId: string;
  r: number;
  c: number;
  text: string;
  caret: number;
  /** 'enter' (typed over the cell: arrows commit / point) or 'edit' (F2 / double-click: arrows move the caret). */
  mode: 'enter' | 'edit';
  origin: 'cell' | 'bar';
  error?: string;
  point: PointState | null;
  /** The input before editing (for Esc). */
  original: string;
  /**
   * Opened (F2, double-click) before the cell's input was known, i.e. while a change to the cells was still on its
   * way or the selection had just moved: `text` is what was typed after the end of that input (the caret starts
   * there), less the last `eat` characters of it that Backspace removed. The input fills in when it loads; a commit
   * before that reads it in order, after the writes before it, so a fast typist's keys are never lost (fix round 3
   * r2, r3-x-studioflake).
   */
  wait?: { eat: number };
}

/** The last copy or cut made in the grid. */
interface ClipState {
  sheetId: string;
  rect: Rect;
  /** Rows copied: the ones that show (a filter may hide some of `rect`). */
  rows: number;
  tsv: string;
  token: string | null;
  cut: boolean;
}

/** One cell's new input (null clears it). */
export interface CellEdit {
  row: number;
  col: number;
  input: string | null;
}

export interface FindState {
  open: boolean;
  replace: boolean;
  query: string;
  replacement: string;
  matchCase: boolean;
  wholeCell: boolean;
  inFormulas: boolean;
  results: { sheetId: string; row: number; col: number }[];
  index: number;
  busy: boolean;
}

export interface Viewport {
  scrollLeft: number;
  scrollTop: number;
  width: number;
  height: number;
}

export interface Layout {
  headerW: number;
  headerH: number;
  frozenW: number;
  frozenH: number;
  fr: number;
  fc: number;
}

export type PaintLayer = 'base' | 'overlay';

const tileKey = (tr: number, tc: number) => `${tr}:${tc}`;
export const posEq = (a: Pos | null | undefined, b: Pos | null | undefined) => !!a && !!b && a.r === b.r && a.c === b.c;

export class GridController {
  readonly workbookId: string;
  sheets: SheetMeta[] = [];
  styles: Record<number, CellStyle> = {};
  names: { name: string; ref: string }[] = [];
  sheetId = '';
  loaded = false;
  loadError: string | null = null;
  rows = new Axis(DEFAULT_ROW_H, 1000);
  cols = new Axis(DEFAULT_COL_W, MIN_COLS);
  merges = new Map<string, Rect>();
  cf: CondFormatRule[] = [];
  /** The active sheet's dropdown lists. */
  lists: SheetList[] = [];
  sel: Selection = { ranges: [{ r0: 0, c0: 0, r1: 0, c1: 0 }], active: { r: 0, c: 0 }, anchor: { r: 0, c: 0 } };
  edit: EditState | null = null;
  marquee: { sheetId: string; rect: Rect; cut: boolean } | null = null;
  find: FindState = { open: false, replace: false, query: '', replacement: '', matchCase: false, wholeCell: false, inFormulas: false, results: [], index: -1, busy: false };
  fillPreview: Rect | null = null;
  /** Live column / row resize guide (content px). */
  resizeGuide: { axis: 'rows' | 'cols'; index: number; size: number } | null = null;
  /** Input of the active cell (formula bar). */
  activeInput = '';
  /** Which cell `activeInput` belongs to (it loads after the selection moves). */
  private activeInputAt = '';
  activeInfo: { error?: string; spillOf?: string; spill?: Rect | null } = {};
  /** For spill children: the anchor's formula, shown dimmed in the formula bar. */
  activeGhost = '';
  vp: Viewport = { scrollLeft: 0, scrollTop: 0, width: 800, height: 600 };
  version = 0;
  /** Bumps whenever cell data changes (status bar, toolbar). */
  dataVersion = 0;
  /** Set by the view: scroll so a content rect is visible. */
  scrollIntoView: ((r: number, c: number) => void) | null = null;
  /** Set by the view: move its scroll container (a sheet switch restores that sheet's own scroll position). */
  scrollTo: ((left: number, top: number) => void) | null = null;
  /** Whether the spreadsheet's own "Checks" sheet passes (useChecks.ts); null when it has none. */
  checks: { id: string; pass: boolean } | null = null;
  /** Each sheet's scroll position while another sheet is showing (Excel keeps one per sheet). */
  private scrollBySheet = new Map<string, { left: number; top: number }>();
  /** Set by the view: focus the cell editor (keyboard target). */
  focusGrid: (() => void) | null = null;
  /** Set by the renderer: called after a single-cell commit is written (S15 committed results roll). */
  onCommitted: ((r: number, c: number, before: string, sheetId: string) => void) | null = null;
  /** Set by the renderer: the height a cell's text needs in a column this wide (px at the grid's scale). */
  textHeight: ((cd: CellData, width: number) => number) | null = null;
  /** Merging would throw values away: the grid asks first (`lost` is how many). */
  mergeAsk: { sheetId: string; rect: Rect; lost: number } | null = null;
  /** The chart picked on the active sheet (it has the keyboard; the grid selection stays as it was). */
  selectedChart: string | null = null;
  /** The chart whose edit popover is open. */
  editingChart: string | null = null;
  /** Bumps when the active sheet's charts, filter or chart selection change (the objects layer re-renders on it). */
  objectsVersion = 0;
  /** Set by the objects layer: opens a filter column's menu. */
  openFilterMenu: ((col: number) => void) | null = null;

  private tiles = new Map<string, Tile>();
  private listeners = new Set<() => void>();
  private painters = new Set<(layer: PaintLayer) => void>();
  private emitQueued = false;
  private paintQueued = new Set<PaintLayer>();
  private paintRaf = 0;
  private reqSeq = 0;
  private fetchQueued = false;
  private stylesFetching = false;
  private infoReq = 0;
  /** Writes to cells on their way to the backend: while there are any, a loaded active-cell input may be from before
   *  them, so it is shown but not trusted (`activeInputAt` stays empty) until the load after the last one. */
  private pendingWrites = 0;
  /** The cell (`sheet:r:c`) whose editor opened before its input loaded: the input fills it once loaded. */
  private fillOnLoad = '';
  /** Changes to the cells, one after another (`inOrder`). */
  private writeQueue: Promise<void> = Promise.resolve();
  /**
   * The input each cell write still on its way gives its cells, by `sheet:r:c` (the latest write to a cell wins), so
   * F2 right after Enter or ⌘↵ edits what was just typed at once. Any other change to the cells (paste, clear, fill,
   * undo, rows inserted, …) may change any cell: it forgets them all, and F2 then waits for the input to load.
   */
  private sentInputs = new Map<string, { input: string; seq: number }>();
  /** Order of the changes sent (cell writes and others alike). */
  private sentSeq = 0;
  /** The last change that forgot `sentInputs`: a cell write sent before it no longer says what its cells hold. */
  private sentFloor = 0;
  /** @internal (also objects/objectActions) */
  lastMutation = 0;
  private unlisten: Unlisten | null = null;
  private clip: ClipState | null = null;
  private disposed = false;
  private extentByUse = { r: 0, c: 0 };
  /** Something was typed or pasted here since the sheet opened (its own extent follows a little later). */
  used = false;

  constructor(workbookId: string, initialSheetId?: string) {
    this.workbookId = workbookId;
    if (initialSheetId) this.sheetId = initialSheetId;
  }

  // ───────────────────────────────────────────────────────────── subscriptions

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  onPaint(fn: (layer: PaintLayer) => void): () => void {
    this.painters.add(fn);
    return () => this.painters.delete(fn);
  }

  /** Notify React (batched). */
  emit(): void {
    this.version++;
    if (this.emitQueued) return;
    this.emitQueued = true;
    queueMicrotask(() => {
      this.emitQueued = false;
      for (const fn of this.listeners) fn();
    });
  }

  /** Request a repaint of one or both canvas layers on the next frame. */
  paint(layer: PaintLayer | 'all' = 'all'): void {
    if (layer === 'all') {
      this.paintQueued.add('base');
      this.paintQueued.add('overlay');
    } else this.paintQueued.add(layer);
    if (this.paintRaf || typeof requestAnimationFrame === 'undefined') return;
    this.paintRaf = requestAnimationFrame(() => {
      this.paintRaf = 0;
      const layers = [...this.paintQueued];
      this.paintQueued.clear();
      for (const l of layers) for (const fn of this.painters) fn(l);
    });
  }

  dispose(): void {
    this.disposed = true;
    this.unlisten?.();
    this.unlisten = null;
    if (this.paintRaf) cancelAnimationFrame(this.paintRaf);
    this.paintRaf = 0;
  }

  // ───────────────────────────────────────────────────────────── loading

  async load(): Promise<void> {
    this.disposed = false;
    try {
      const wb = await api.sheet.workbookGet({ id: this.workbookId });
      if (this.disposed) return;
      this.sheets = wb.sheets;
      this.styles = wb.styles;
      this.names = wb.namedRanges;
      const visible = wb.sheets.filter((s) => !s.hidden);
      const pick = wb.sheets.find((s) => s.id === this.sheetId) ?? visible[0] ?? wb.sheets[0];
      if (!pick) throw new Error('This workbook has no sheets');
      await this.activate(pick.id, false);
      this.loaded = true;
      this.unlisten?.();
      this.unlisten = listen('sheet:changed', (e) => {
        if (e.workbookId !== this.workbookId) return;
        // Our own edits reconcile from their responses.
        if (performance.now() - this.lastMutation < 600) return;
        if (e.sheetId === this.sheetId) {
          for (const r of e.rects) this.invalidate(r);
          // Charts redraw from the new values.
          this.dataVersion++;
          void this.refreshMeta();
        }
      });
      this.emit();
    } catch (e) {
      this.loadError = e instanceof Error ? e.message : 'This workbook couldn’t be opened';
      this.emit();
    }
  }

  get sheet(): SheetMeta | undefined {
    return this.sheets.find((s) => s.id === this.sheetId);
  }

  get frozen(): { rows: number; cols: number } {
    return this.sheet?.frozen ?? { rows: 0, cols: 0 };
  }

  private async activate(sheetId: string, keepSel: boolean): Promise<void> {
    if (this.sheetId && this.sheetId !== sheetId) {
      // A different sheet: it opens where it was left (top-left the first time), never at the previous sheet's offset.
      this.scrollBySheet.set(this.sheetId, { left: this.vp.scrollLeft, top: this.vp.scrollTop });
      const back = this.scrollBySheet.get(sheetId) ?? { left: 0, top: 0 };
      this.vp = { ...this.vp, scrollLeft: back.left, scrollTop: back.top };
      this.scrollTo?.(back.left, back.top);
    }
    if (this.sheetId !== sheetId) {
      this.selectedChart = null;
      this.editingChart = null;
    }
    const heights = this.sheetId === sheetId ? this.rows.autoEntries() : [];
    this.sheetId = sheetId;
    this.tiles.clear();
    this.merges.clear();
    this.rows = new Axis(DEFAULT_ROW_H, MIN_ROWS);
    // The same sheet read again (undo, a new row): rows keep the height of their text until their cells are back.
    this.rows.setAuto(heights);
    this.cols = new Axis(DEFAULT_COL_W, MIN_COLS);
    this.marquee = this.marquee?.sheetId === sheetId ? this.marquee : null;
    if (!keepSel) this.sel = { ranges: [{ r0: 0, c0: 0, r1: 0, c1: 0 }], active: { r: 0, c: 0 }, anchor: { r: 0, c: 0 } };
    this.updateCounts();
    // Sizes for the whole sheet: one thin strip per axis, along the last row / column so no cells come with them.
    const [colStrip, rowStrip] = await Promise.all([
      api.sheet.getRange({ sheetId, rect: { r0: MAX_ROWS - 1, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 } }),
      api.sheet.getRange({ sheetId, rect: { r0: 0, c0: MAX_COLS - 1, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 } }),
    ]);
    if (this.sheetId !== sheetId || this.disposed) return;
    this.cols.setMany(colStrip.colWidths);
    this.rows.setMany(rowStrip.rowHeights);
    this.metaChanged();
    this.cf = colStrip.rules ?? [];
    this.lists = colStrip.lists ?? [];
    this.updateCounts();
    this.ensureTiles();
    void this.refreshActive();
    this.paint();
    this.emit();
  }

  async setSheet(id: string): Promise<void> {
    if (id === this.sheetId || !this.sheets.some((s) => s.id === id)) return;
    // While pointing in a formula, other sheets can be browsed for references (Excel); otherwise commit first.
    if (this.edit && !this.canPoint()) await this.commitEdit(null);
    await this.activate(id, false);
  }

  async refreshMeta(): Promise<void> {
    try {
      const epoch = this.chartEpoch;
      const wb = await api.sheet.workbookGet({ id: this.workbookId });
      this.sheets = this.withLocalCharts(wb.sheets, epoch);
      this.styles = wb.styles;
      this.names = wb.namedRanges;
      if (!this.sheets.some((s) => s.id === this.sheetId)) {
        const next = this.sheets.find((s) => !s.hidden) ?? this.sheets[0];
        if (next) await this.activate(next.id, false);
      }
      this.metaChanged();
      this.updateCounts();
      this.paint();
      this.emit();
    } catch {
      /* keep the last known meta */
    }
  }

  // ───────────────────────────────────────────────────────────── charts and filter

  /** Charts floating over the active sheet. */
  get charts(): SheetChart[] {
    return this.sheet?.charts ?? [];
  }

  /** The active sheet's filter. */
  get filter(): SheetFilter | undefined {
    return this.sheet?.filter;
  }

  /** What the objects layer shows, as a key (charts, filter, chart selection). */
  private objectsKey = '';

  /** After any change to `sheets`: hide the rows the filter hides and re-render the objects layer if it changed. */
  private metaChanged(): void {
    this.applyFilterRows();
    const s = this.sheet;
    const key = `${this.sheetId}|${JSON.stringify(s?.charts ?? null)}|${JSON.stringify(s?.filter ?? null)}`;
    if (key !== this.objectsKey) {
      this.objectsKey = key;
      if (this.selectedChart && !this.charts.some((c) => c.id === this.selectedChart)) this.selectedChart = null;
      if (this.editingChart && !this.charts.some((c) => c.id === this.editingChart)) this.editingChart = null;
      this.objectsVersion++;
    }
  }

  private applyFilterRows(): void {
    if (this.rows.setHidden(this.sheet?.filter?.hiddenRows ?? [])) {
      this.ensureTiles();
      this.paint();
    }
  }

  /** @internal objects/objectActions: replaces the active sheet's meta (a command's response). */
  putMeta(meta: SheetMeta): void {
    this.sheets = this.sheets.map((s) => (s.id === meta.id ? meta : s));
    this.metaChanged();
    this.updateCounts();
    this.paint();
    this.emit();
  }

  /** Picks a chart (null: back to the cells); `edit` opens or closes its edit popover (left out: unchanged). */
  selectChart(id: string | null, opts: { edit?: boolean } = {}): void {
    const edit = opts.edit === undefined ? (this.editingChart === id ? id : null) : opts.edit ? id : null;
    if (id === this.selectedChart && edit === this.editingChart) return;
    this.selectedChart = id;
    this.editingChart = edit;
    this.objectsVersion++;
    this.emit();
    if (!id) this.focusGrid?.();
  }

  /** @internal objects/actions: the cells a new chart or filter covers — the selection (whole rows / columns: the
   *  part with data), or the active cell alone, which the backend grows to the table around it (it reads every row;
   *  the grid only holds the tiles on screen, so it can't). Null when that cell and the cells around it are empty. */
  tableAroundSelection(): Rect | null {
    const p = this.primary;
    if (p.r0 !== p.r1 || p.c0 !== p.c1) {
      const maxR = Math.max(this.sheet?.maxRow ?? 0, this.extentByUse.r);
      const maxC = Math.max(this.sheet?.maxCol ?? 0, this.extentByUse.c);
      return { r0: p.r0, c0: p.c0, r1: Math.min(p.r1, Math.max(p.r0, maxR)), c1: Math.min(p.c1, Math.max(p.c0, maxC)) };
    }
    const { r, c } = this.sel.active;
    return this.loneEmptyCell(r, c) ? null : { r0: r, c0: c, r1: r, c1: c };
  }

  /** The cell and its eight neighbours are on screen and empty: there's no table around it. */
  private loneEmptyCell(r: number, c: number): boolean {
    for (let rr = Math.max(0, r - 1); rr <= r + 1; rr++)
      for (let cc = Math.max(0, c - 1); cc <= c + 1; cc++) {
        if (!this.isLoaded(rr, cc) || (this.cell(rr, cc)?.k ?? 0) !== 0) return false;
      }
    return true;
  }

  /** ⌘⇧F / the toolbar: turns the filter on for the table around the selection, or off. */
  async toggleFilter(): Promise<void> {
    await (await objectActions()).toggleFilter(this);
  }

  /** Hides the rows whose `col` shows one of `hidden` (an empty list shows them all). */
  async setFilterColumn(col: number, hidden: string[]): Promise<void> {
    await (await objectActions()).setFilterColumn(this, col, hidden);
  }

  /** Shows every row again and keeps the filter. */
  async clearFilterConditions(): Promise<void> {
    await (await objectActions()).clearFilterConditions(this);
  }

  /** The values a filter column lists (for its menu). */
  filterValues(col: number) {
    return api.sheet.filterValues({ sheetId: this.sheetId, col });
  }

  /** Sorts the filtered table by one of its columns (its header row stays on top). */
  async sortFilterColumn(col: number, dir: 'asc' | 'desc'): Promise<void> {
    await (await objectActions()).sortFilterColumn(this, col, dir);
  }

  /** Toolbar / palette: a chart of the selection (or the table around the active cell), placed beside it. */
  async insertChart(): Promise<void> {
    await (await objectActions()).insertChart(this);
  }

  /** Changes a chart (what it shows and / or where it sits). */
  async updateChart(id: string, patch: { spec?: SheetChartSpec; anchor?: Rect }): Promise<void> {
    await (actionsMod ?? (await objectActions())).updateChart(this, id, patch);
  }

  /** Moves or resizes a chart (its new cells; nothing else moves). */
  async moveChart(id: string, anchor: Rect): Promise<void> {
    await (actionsMod ?? (await objectActions())).moveChart(this, id, anchor);
  }

  /** Deletes a chart (⌘Z, or Undo on the toast, brings it back). */
  async deleteChart(id: string): Promise<void> {
    await (actionsMod ?? (await objectActions())).deleteChart(this, id);
  }

  /** @internal objects/objectActions: chart writes in flight — a meta refresh that lands meanwhile keeps the charts
   *  shown (they are newer). */
  chartWrites = 0;
  /** @internal objects/objectActions: chart writes started so far — a meta read that one started during keeps the
   *  charts shown too (it may have read the cells before the write; the write's own refresh follows). */
  chartEpoch = 0;
  /** @internal objects/objectActions: the chart writes, one after another. The backend runs commands side by side, so
   *  two moves sent at once (quick arrow presses) could be stored in either order. Undo waits for them. */
  chartQueue: Promise<void> = Promise.resolve();

  /** The workbook's sheets as read, with the charts on screen kept for the active sheet while a chart write is in
   *  flight or started after the read went out (`epoch`). */
  private withLocalCharts(sheets: SheetMeta[], epoch: number): SheetMeta[] {
    const local = this.chartWrites || this.chartEpoch !== epoch ? this.sheet : undefined;
    return local ? sheets.map((s) => (s.id === local.id ? { ...s, charts: local.charts } : s)) : sheets;
  }

  private async refreshStyles(): Promise<void> {
    if (this.stylesFetching) return;
    this.stylesFetching = true;
    try {
      const wb = await api.sheet.workbookGet({ id: this.workbookId });
      this.styles = wb.styles;
      for (const t of this.tiles.values()) this.fitTile(t);
      this.paint('base');
      this.emit();
    } finally {
      this.stylesFetching = false;
    }
  }

  updateCounts(): void {
    const meta = this.sheet;
    const maxR = Math.max(meta?.maxRow ?? 0, this.extentByUse.r, this.sel.active.r);
    const maxC = Math.max(meta?.maxCol ?? 0, this.extentByUse.c, this.sel.active.c);
    this.rows.count = Math.min(MAX_ROWS, Math.max(this.rows.count, MIN_ROWS, maxR + 100));
    this.cols.count = Math.min(MAX_COLS, Math.max(this.cols.count, MIN_COLS, maxC + 6));
  }

  /** Grows the grid as the user scrolls towards its end (an "infinite" sheet). */
  growIfNeeded(): boolean {
    const l = this.layout();
    let grew = false;
    const bottom = this.vp.scrollTop + this.vp.height - l.headerH;
    if (this.rows.total() - bottom < 600 && this.rows.count < MAX_ROWS) {
      this.rows.count = Math.min(MAX_ROWS, this.rows.count + 500);
      grew = true;
    }
    const right = this.vp.scrollLeft + this.vp.width - l.headerW;
    if (this.cols.total() - right < 400 && this.cols.count < MAX_COLS) {
      this.cols.count = Math.min(MAX_COLS, this.cols.count + 13);
      grew = true;
    }
    if (grew) this.emit();
    return grew;
  }

  // ───────────────────────────────────────────────────────────── geometry

  layout(): Layout {
    const digits = String(Math.min(this.rows.count, MAX_ROWS)).length;
    const headerW = Math.max(40, 14 + digits * 7);
    const { rows: fr, cols: fc } = this.frozen;
    return { headerW, headerH: HEADER_H, frozenW: this.cols.offset(fc), frozenH: this.rows.offset(fr), fr, fc };
  }

  /** Screen x (relative to the grid's top-left) of column c's left edge. */
  colX(c: number, l = this.layout()): number {
    return l.headerW + this.cols.offset(c) - (c >= l.fc ? this.vp.scrollLeft : 0);
  }

  rowY(r: number, l = this.layout()): number {
    return l.headerH + this.rows.offset(r) - (r >= l.fr ? this.vp.scrollTop : 0);
  }

  /** Screen rect of a cell range (clipped to nothing; callers clip by pane). */
  rectPx(rect: Rect, l = this.layout()): { x: number; y: number; w: number; h: number } {
    const x0 = this.colX(rect.c0, l);
    const y0 = this.rowY(rect.r0, l);
    // A range that straddles the frozen boundary spans both panes.
    const x1 = rect.c1 >= l.fc && rect.c0 < l.fc ? l.headerW + this.cols.end(rect.c1) - this.vp.scrollLeft : this.colX(rect.c1, l) + this.cols.size(rect.c1);
    const y1 = rect.r1 >= l.fr && rect.r0 < l.fr ? l.headerH + this.rows.end(rect.r1) - this.vp.scrollTop : this.rowY(rect.r1, l) + this.rows.size(rect.r1);
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  /** Cell under a screen point (in grid coordinates); null over headers. */
  hit(x: number, y: number): { r: number; c: number; zone: 'cell' | 'colhead' | 'rowhead' | 'corner' } {
    const l = this.layout();
    const cx = x - l.headerW;
    const cy = y - l.headerH;
    const c = cx < 0 ? 0 : cx < l.frozenW ? this.cols.indexAt(cx) : this.cols.indexAt(cx + this.vp.scrollLeft);
    const r = cy < 0 ? 0 : cy < l.frozenH ? this.rows.indexAt(cy) : this.rows.indexAt(cy + this.vp.scrollTop);
    const zone = x < l.headerW && y < l.headerH ? 'corner' : y < l.headerH ? 'colhead' : x < l.headerW ? 'rowhead' : 'cell';
    return { r: Math.max(0, Math.min(r, this.rows.count - 1)), c: Math.max(0, Math.min(c, this.cols.count - 1)), zone };
  }

  /** Visible index ranges for the scrolled pane. */
  visible(): { r0: number; r1: number; c0: number; c1: number } {
    const l = this.layout();
    const top = this.vp.scrollTop + l.frozenH;
    const left = this.vp.scrollLeft + l.frozenW;
    const r0 = Math.max(l.fr, this.rows.indexAt(top));
    const c0 = Math.max(l.fc, this.cols.indexAt(left));
    const r1 = this.rows.indexAt(this.vp.scrollTop + this.vp.height - l.headerH);
    const c1 = this.cols.indexAt(this.vp.scrollLeft + this.vp.width - l.headerW);
    return { r0, r1: Math.max(r0, r1), c0, c1: Math.max(c0, c1) };
  }

  visibleRect(): Rect {
    const v = this.visible();
    return { r0: 0, c0: 0, r1: Math.min(MAX_ROWS - 1, v.r1 + 1), c1: Math.min(MAX_COLS - 1, v.c1 + 1) };
  }

  setViewport(vp: Partial<Viewport>): void {
    const prevTop = this.vp.scrollTop;
    this.vp = { ...this.vp, ...vp };
    this.growIfNeeded();
    this.ensureTiles(this.vp.scrollTop >= prevTop ? 1 : -1);
    this.paint();
  }

  // ───────────────────────────────────────────────────────────── tiles

  private tileFor(r: number, c: number): Tile | undefined {
    return this.tiles.get(tileKey(Math.floor(r / TILE_ROWS), Math.floor(c / TILE_COLS)));
  }

  cell(r: number, c: number): CellData | undefined {
    return this.tileFor(r, c)?.cells.get(cellKey(r, c));
  }

  isLoaded(r: number, c: number): boolean {
    return this.tileFor(r, c)?.state === 'ready';
  }

  style(id: number | undefined): CellStyle {
    return (id && this.styles[id]) || {};
  }

  /** Requests tiles intersecting the visible area (plus the frozen panes and one tile of prefetch). */
  ensureTiles(dir: 1 | -1 = 1): void {
    if (!this.sheetId) return;
    const v = this.visible();
    const l = this.layout();
    const want = new Set<string>();
    const addRange = (r0: number, r1: number, c0: number, c1: number) => {
      for (let tr = Math.floor(r0 / TILE_ROWS); tr <= Math.floor(r1 / TILE_ROWS); tr++)
        for (let tc = Math.floor(c0 / TILE_COLS); tc <= Math.floor(c1 / TILE_COLS); tc++) want.add(tileKey(tr, tc));
    };
    addRange(v.r0, v.r1, v.c0, v.c1);
    if (l.fr) addRange(0, l.fr - 1, v.c0, v.c1);
    if (l.fc) addRange(v.r0, v.r1, 0, l.fc - 1);
    if (l.fr && l.fc) addRange(0, l.fr - 1, 0, l.fc - 1);
    // Prefetch the next tile in the scroll direction.
    const pr = dir > 0 ? v.r1 + TILE_ROWS / 2 : Math.max(0, v.r0 - TILE_ROWS / 2);
    addRange(Math.min(pr, this.rows.count - 1), Math.min(pr, this.rows.count - 1), v.c0, v.c1);
    const now = performance.now();
    let need = false;
    for (const k of want) {
      const t = this.tiles.get(k);
      if (t) {
        t.used = now;
        if (t.stale && t.state === 'ready') need = true;
        continue;
      }
      const [tr, tc] = k.split(':').map(Number);
      this.tiles.set(k, { key: k, tr, tc, cells: new Map(), state: 'loading', stale: true, req: 0, used: now, fit: new Map() });
      need = true;
    }
    if (need) this.queueFetch(want);
    this.evict(want);
  }

  private evict(keep: Set<string>): void {
    if (this.tiles.size <= TILE_LRU) return;
    const victims = [...this.tiles.values()].filter((t) => !keep.has(t.key)).sort((a, b) => a.used - b.used);
    while (this.tiles.size > TILE_LRU && victims.length) this.tiles.delete(victims.shift()!.key);
  }

  private queueFetch(keys: Set<string>): void {
    if (this.fetchQueued) return;
    this.fetchQueued = true;
    queueMicrotask(() => {
      this.fetchQueued = false;
      for (const k of keys) {
        const t = this.tiles.get(k);
        if (t && t.stale) void this.fetchTile(t);
      }
    });
  }

  private async fetchTile(t: Tile): Promise<void> {
    const req = ++this.reqSeq;
    t.req = req;
    t.stale = false;
    const sheetId = this.sheetId;
    const rect = { r0: t.tr * TILE_ROWS, c0: t.tc * TILE_COLS, r1: t.tr * TILE_ROWS + TILE_ROWS - 1, c1: t.tc * TILE_COLS + TILE_COLS - 1 };
    try {
      const res = await api.sheet.getRange({ sheetId, rect });
      if (sheetId !== this.sheetId || t.req !== req || this.tiles.get(t.key) !== t) return;
      t.cells.clear();
      this.unpack(res.cells, t.cells);
      for (const e of res.cf) {
        const cd = t.cells.get(cellKey(e.r, e.c));
        if (!cd) continue;
        if (e.bar !== undefined) {
          cd.bar = e.bar;
          cd.barStyle = e.styleId;
        } else cd.cf = e.styleId;
      }
      // Merges that touch the tile are authoritative from this response.
      for (const [k, m] of this.merges) if (rectsIntersect(m, rect)) this.merges.delete(k);
      for (const m of res.merges) this.merges.set(`${m.r0}:${m.c0}`, m);
      const rules = res.rules;
      if (rules) this.cf = rules;
      this.lists = res.lists ?? [];
      t.state = 'ready';
      let unknownStyle = false;
      for (const cd of t.cells.values()) {
        if ((cd.s && !this.styles[cd.s]) || (cd.cf && !this.styles[cd.cf]) || (cd.barStyle && !this.styles[cd.barStyle])) unknownStyle = true;
        if (cd.k) {
          /* noop: used extent tracked by sheet meta */
        }
      }
      if (unknownStyle) void this.refreshStyles();
      this.fitTile(t);
      this.paint();
      if (t.cells.has(cellKey(this.sel.active.r, this.sel.active.c)) || this.edit) this.emit();
    } catch (e) {
      if (this.tiles.get(t.key) === t) {
        t.stale = true;
        t.state = 'ready';
      }
      console.warn('[sheets] tile fetch failed', e);
    }
  }

  private unpack(p: PackedCells, into: Map<number, CellData>): void {
    for (let i = 0; i < p.r.length; i++) into.set(cellKey(p.r[i], p.c[i]), { d: p.d[i], k: p.k[i], f: p.f[i], s: p.s[i] });
  }

  /** Applies cells returned by a mutation into loaded tiles. */
  private applyChanged(p: PackedCells): void {
    const touched = new Map<Tile, Set<number>>();
    for (let i = 0; i < p.r.length; i++) {
      const t = this.tileFor(p.r[i], p.c[i]);
      if (!t) continue;
      const rows = touched.get(t);
      if (rows) rows.add(p.r[i]);
      else touched.set(t, new Set([p.r[i]]));
      const k = cellKey(p.r[i], p.c[i]);
      if (p.k[i] === 0 && !p.s[i] && p.f[i] === 0) t.cells.delete(k);
      else {
        const prev = t.cells.get(k);
        t.cells.set(k, { d: p.d[i], k: p.k[i], f: p.f[i], s: p.s[i], cf: prev?.cf, bar: prev?.bar, barStyle: prev?.barStyle });
        if (p.s[i] && !this.styles[p.s[i]]) void this.refreshStyles();
      }
      if (p.r[i] > this.extentByUse.r || p.c[i] > this.extentByUse.c) {
        this.extentByUse = { r: Math.max(this.extentByUse.r, p.r[i]), c: Math.max(this.extentByUse.c, p.c[i]) };
      }
    }
    for (const [t, rows] of touched) this.fitTile(t, rows);
  }

  // ───────────────────────────────────────────────────────────── row heights that fit their text

  /**
   * Rows grow to show wrapped, multi-line and large text (Excel's automatic height). Worked out from the cells on
   * screen and never stored; a height someone set stays. `only`: just these rows of the tile.
   */
  private fitTile(t: Tile, only?: Set<number>): void {
    const measure = this.textHeight;
    if (!measure || this.tiles.get(t.key) !== t) return;
    const rows = only ?? new Set(t.fit.keys());
    for (const r of rows) t.fit.delete(r);
    for (const [k, cd] of t.cells) {
      if (!cd.d) continue;
      const st = cd.s ? this.style(cd.s) : undefined;
      if (!(cd.k === 2 && (st?.align?.wrap || cd.d.includes('\n'))) && !((st?.font?.size ?? 0) > 13)) continue;
      const r = Math.floor(k / MAX_COLS);
      if (only && !only.has(r)) continue;
      const c = keyCol(k);
      const m = this.merges.size ? this.mergeAt(r, c) : undefined;
      if (m && (m.r1 > m.r0 || m.c0 !== c)) continue;
      const width = m ? this.cols.end(m.c1) - this.cols.offset(m.c0) : this.cols.size(c);
      if (width <= 0) continue;
      const h = measure(cd, width);
      if (h > DEFAULT_ROW_H && h > (t.fit.get(r) ?? 0)) t.fit.set(r, h);
      rows.add(r);
    }
    if (!rows.size) return;
    const beside = [...this.tiles.values()].filter((x) => x.tr === t.tr);
    this.setRowHeights([...rows].map((r) => [r, Math.max(0, ...beside.map((x) => x.fit.get(r) ?? 0)) || null]));
  }

  /** New automatic heights; the row at the top of the view stays where it is. */
  private setRowHeights(entries: [number, number | null][]): void {
    const frozen = this.rows.offset(this.frozen.rows);
    const top = this.rows.indexAt(this.vp.scrollTop + frozen);
    const into = this.vp.scrollTop + frozen - this.rows.offset(top);
    if (!this.rows.setAuto(entries)) return;
    if (this.vp.scrollTop > 0) {
      const next = Math.max(0, this.rows.offset(top) + into - this.rows.offset(this.frozen.rows));
      if (next !== this.vp.scrollTop) {
        this.vp = { ...this.vp, scrollTop: next };
        // After the grid has taken its new height (it can't scroll further than it reaches).
        queueMicrotask(() => this.scrollTo?.(this.vp.scrollLeft, next));
      }
    }
    this.ensureTiles();
    this.paint();
    this.emit();
  }

  /** A column got a new width: the rows whose text wraps in it are measured again. */
  private refitColumns(cols: readonly number[]): void {
    const tcs = new Set(cols.map((c) => Math.floor(c / TILE_COLS)));
    for (const t of this.tiles.values()) if (tcs.has(t.tc)) this.fitTile(t);
  }

  /** The renderer is ready (or its fonts and text size changed): measure what is on screen. */
  refitRows(): void {
    for (const t of this.tiles.values()) this.fitTile(t);
  }

  /** Marks tiles intersecting a rect stale and refetches the visible ones. */
  invalidate(rect: Rect): void {
    let any = false;
    for (const t of this.tiles.values()) {
      const tr = { r0: t.tr * TILE_ROWS, c0: t.tc * TILE_COLS, r1: t.tr * TILE_ROWS + TILE_ROWS - 1, c1: t.tc * TILE_COLS + TILE_COLS - 1 };
      if (rectsIntersect(tr, rect)) {
        t.stale = true;
        any = true;
      }
    }
    if (any) this.ensureTiles();
  }

  private invalidateAll(): void {
    for (const t of this.tiles.values()) t.stale = true;
    this.ensureTiles();
  }

  // ───────────────────────────────────────────────────────────── merges & selection

  mergeAt(r: number, c: number): Rect | undefined {
    for (const m of this.merges.values()) if (rectContains(m, r, c)) return m;
    return undefined;
  }

  /** Expands a rect so it never cuts through a merged area. */
  expandMerges(rect: Rect): Rect {
    let out = { ...rect };
    let changed = true;
    let guard = 0;
    while (changed && guard++ < 20) {
      changed = false;
      for (const m of this.merges.values()) {
        if (!rectsIntersect(m, out)) continue;
        const u = { r0: Math.min(out.r0, m.r0), c0: Math.min(out.c0, m.c0), r1: Math.max(out.r1, m.r1), c1: Math.max(out.c1, m.c1) };
        if (u.r0 !== out.r0 || u.c0 !== out.c0 || u.r1 !== out.r1 || u.c1 !== out.c1) {
          out = u;
          changed = true;
        }
      }
    }
    return out;
  }

  get primary(): Rect {
    return this.sel.ranges[this.sel.ranges.length - 1];
  }

  get active(): Pos {
    return this.sel.active;
  }

  private setSel(sel: Selection, opts: { scroll?: boolean } = {}): void {
    this.sel = sel;
    if (this.marquee && !this.edit) {
      /* the marquee stays until Esc, an edit or a paste (Excel) */
    }
    if (opts.scroll !== false) this.scrollIntoView?.(sel.active.r, sel.active.c);
    const grewR = sel.active.r > this.rows.count - 50;
    const grewC = sel.active.c > this.cols.count - 4;
    if (grewR || grewC) this.updateCounts();
    this.paint('overlay');
    void this.refreshActive();
    this.emit();
  }

  /** Click / shift-click / ⌘-click. */
  select(pos: Pos, opts: { extend?: boolean; add?: boolean; scroll?: boolean } = {}): void {
    const p = { r: clamp(pos.r, 0, MAX_ROWS - 1), c: clamp(pos.c, 0, MAX_COLS - 1) };
    if (opts.extend) {
      const rect = this.expandMerges(normRect(this.sel.anchor.r, this.sel.anchor.c, p.r, p.c));
      const ranges = [...this.sel.ranges.slice(0, -1), rect];
      this.setSel({ ranges, active: this.sel.active, anchor: this.sel.anchor }, { scroll: opts.scroll });
      return;
    }
    const m = this.mergeAt(p.r, p.c);
    const rect = m ?? { r0: p.r, c0: p.c, r1: p.r, c1: p.c };
    const active = m ? { r: m.r0, c: m.c0 } : p;
    const ranges = opts.add ? [...this.sel.ranges, rect] : [rect];
    this.setSel({ ranges, active, anchor: active }, { scroll: opts.scroll });
  }

  /** Extend the primary range so its far corner is `head` (drag-select, shift+arrows). */
  extendTo(head: Pos, scroll = true): void {
    const rect = this.expandMerges(normRect(this.sel.anchor.r, this.sel.anchor.c, clamp(head.r, 0, MAX_ROWS - 1), clamp(head.c, 0, MAX_COLS - 1)));
    const ranges = [...this.sel.ranges.slice(0, -1), rect];
    this.sel = { ...this.sel, ranges };
    if (scroll) this.scrollIntoView?.(head.r, head.c);
    this.paint('overlay');
    this.emit();
  }

  selectRect(rect: Rect, active?: Pos): void {
    const a = active ?? { r: rect.r0, c: rect.c0 };
    this.setSel({ ranges: [rect], active: a, anchor: a });
  }

  selectAll(): void {
    this.setSel({ ranges: [{ r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 }], active: { r: 0, c: 0 }, anchor: { r: 0, c: 0 } }, { scroll: false });
  }

  selectCols(c0: number, c1: number, opts: { add?: boolean; keepActive?: boolean } = {}): void {
    const rect = { r0: 0, r1: MAX_ROWS - 1, c0: Math.min(c0, c1), c1: Math.max(c0, c1) };
    const active = opts.keepActive ? this.sel.active : { r: this.visible().r0, c: c0 };
    this.sel = { ranges: opts.add ? [...this.sel.ranges, rect] : [rect], active: opts.keepActive ? active : { r: 0, c: c0 }, anchor: opts.keepActive ? this.sel.anchor : { r: 0, c: c0 } };
    this.paint('overlay');
    void this.refreshActive();
    this.emit();
  }

  selectRows(r0: number, r1: number, opts: { add?: boolean; keepActive?: boolean } = {}): void {
    const rect = { c0: 0, c1: MAX_COLS - 1, r0: Math.min(r0, r1), r1: Math.max(r0, r1) };
    this.sel = { ranges: opts.add ? [...this.sel.ranges, rect] : [rect], active: opts.keepActive ? this.sel.active : { r: r0, c: 0 }, anchor: opts.keepActive ? this.sel.anchor : { r: r0, c: 0 } };
    this.paint('overlay');
    void this.refreshActive();
    this.emit();
  }

  /** Arrow keys. With `extend`, moves the far corner of the primary range. */
  move(dr: number, dc: number, extend = false): void {
    if (extend) {
      const p = this.primary;
      const a = this.sel.anchor;
      const head = { r: a.r === p.r0 ? p.r1 : p.r0, c: a.c === p.c0 ? p.c1 : p.c0 };
      const hr = clamp(head.r + dr, 0, MAX_ROWS - 1);
      const hc = clamp(head.c + dc, 0, MAX_COLS - 1);
      this.extendTo({ r: dr ? this.rows.nextShown(hr, dr > 0 ? 1 : -1, MAX_ROWS - 1) : hr, c: dc ? this.cols.nextShown(hc, dc > 0 ? 1 : -1, MAX_COLS - 1) : hc });
      return;
    }
    const a = this.sel.active;
    const m = this.mergeAt(a.r, a.c);
    let r = a.r + dr;
    let c = a.c + dc;
    if (m) {
      if (dr > 0) r = m.r1 + 1;
      if (dc > 0) c = m.c1 + 1;
    }
    r = clamp(r, 0, MAX_ROWS - 1);
    c = clamp(c, 0, MAX_COLS - 1);
    // Hidden rows and columns are stepped over.
    if (dr) r = this.rows.nextShown(r, dr > 0 ? 1 : -1, MAX_ROWS - 1);
    if (dc) c = this.cols.nextShown(c, dc > 0 ? 1 : -1, MAX_COLS - 1);
    this.select({ r, c });
  }

  /** Loads the tiles a Ctrl+Arrow scan from `from` will cross (up to the used area), so the jump isn't cut short at
   *  the edge of what happens to be on screen. */
  private async loadPath(from: Pos, dr: number, dc: number, maxR: number, maxC: number): Promise<void> {
    const waits: Promise<void>[] = [];
    let r = from.r;
    let c = from.c;
    for (let i = 0; i < 48 && r >= 0 && c >= 0 && r <= maxR + 1 && c <= maxC + 1; i++) {
      const k = tileKey(Math.floor(r / TILE_ROWS), Math.floor(c / TILE_COLS));
      let t = this.tiles.get(k);
      if (!t) {
        const [tr, tc] = k.split(':').map(Number);
        t = { key: k, tr, tc, cells: new Map(), state: 'loading', stale: true, req: 0, used: performance.now(), fit: new Map() };
        this.tiles.set(k, t);
      }
      if (t.state !== 'ready' || t.stale) waits.push(this.fetchTile(t));
      r += dr * TILE_ROWS;
      c += dc * TILE_COLS;
    }
    if (waits.length) await Promise.all(waits);
  }

  /** ⌘ + arrow: jump to the edge of the data region (Excel semantics). */
  async jump(dr: number, dc: number, extend = false): Promise<void> {
    const p = this.primary;
    const a = this.sel.anchor;
    const from = extend ? { r: a.r === p.r0 ? p.r1 : p.r0, c: a.c === p.c0 ? p.c1 : p.c0 } : this.sel.active;
    const maxR = Math.max(this.sheet?.maxRow ?? 0, this.extentByUse.r);
    const maxC = Math.max(this.sheet?.maxCol ?? 0, this.extentByUse.c);
    // The scan loads tiles ahead of itself in batches, so a jump crosses any amount of data, not only what is loaded.
    const tried = new Set<string>();
    const filled = async (r: number, c: number): Promise<boolean> => {
      if (r < 0 || c < 0 || r > maxR + 1 || c > maxC + 1) return false;
      const k = tileKey(Math.floor(r / TILE_ROWS), Math.floor(c / TILE_COLS));
      if (!this.isLoaded(r, c) && !tried.has(k)) {
        tried.add(k);
        await this.loadPath({ r, c }, dr, dc, maxR, maxC);
      }
      const cd = this.cell(r, c);
      return !!cd && cd.k !== 0;
    };
    let r = from.r;
    let c = from.c;
    const step = () => {
      r += dr;
      c += dc;
    };
    const inBounds = () => r >= 0 && c >= 0 && r <= Math.max(maxR, from.r) + 1 && c <= Math.max(maxC, from.c) + 1;
    const startFilled = await filled(r, c);
    step();
    if (!inBounds()) {
      r = dr < 0 ? 0 : dr > 0 ? Math.max(maxR, from.r) : from.r;
      c = dc < 0 ? 0 : dc > 0 ? Math.max(maxC, from.c) : from.c;
    } else if (startFilled && (await filled(r, c))) {
      while (inBounds() && (await filled(r + dr, c + dc))) step();
    } else {
      while (inBounds() && !(await filled(r, c))) step();
      if (!inBounds()) {
        r = clamp(r - dr, 0, MAX_ROWS - 1);
        c = clamp(c - dc, 0, MAX_COLS - 1);
      }
    }
    const target = { r: clamp(r, 0, MAX_ROWS - 1), c: clamp(c, 0, MAX_COLS - 1) };
    if (extend) this.extendTo(target);
    else this.select(target);
  }

  /** A run of Tab presses along a row: Enter at its end goes to the next row of the column it started in (Excel). */
  private tabRun: { r: number; start: number; at: number } | null = null;

  /** Enter / Tab inside a multi-cell selection cycle through it; otherwise move one cell. */
  advance(dir: 'down' | 'up' | 'right' | 'left', opts: { tab?: boolean } = {}): void {
    const p = this.primary;
    const multi = p.r1 > p.r0 || p.c1 > p.c0;
    const isFull = p.r1 >= MAX_ROWS - 1 || p.c1 >= MAX_COLS - 1;
    if (!multi || isFull || this.sel.ranges.length > 1) {
      const { r, c } = this.sel.active;
      const run = this.tabRun && this.tabRun.r === r && this.tabRun.at === c ? this.tabRun : null;
      this.tabRun = null;
      if (opts.tab && (dir === 'right' || dir === 'left')) {
        const at = clamp(c + (dir === 'right' ? 1 : -1), 0, MAX_COLS - 1);
        this.tabRun = { r, start: run ? run.start : c, at };
      } else if (dir === 'down' && run && run.start !== c) {
        this.select({ r: clamp(r + 1, 0, MAX_ROWS - 1), c: run.start });
        return;
      }
      const d = { down: [1, 0], up: [-1, 0], right: [0, 1], left: [0, -1] }[dir];
      this.move(d[0], d[1]);
      return;
    }
    let { r, c } = this.sel.active;
    for (let guard = 0; guard < 1_000_000; guard++) {
      ({ r, c } = this.cycleStep(r, c, dir, p));
      if ((!this.rows.isHidden(r) && !this.cols.isHidden(c)) || (r === this.sel.active.r && c === this.sel.active.c)) break;
    }
    this.sel = { ...this.sel, active: { r, c } };
    this.scrollIntoView?.(r, c);
    this.paint('overlay');
    void this.refreshActive();
    this.emit();
  }

  /** One Enter / Tab step inside the selection, wrapping at its edges. */
  private cycleStep(r: number, c: number, dir: 'down' | 'up' | 'right' | 'left', p: Rect): Pos {
    if (dir === 'down' || dir === 'up') {
      r += dir === 'down' ? 1 : -1;
      if (r > p.r1) {
        r = p.r0;
        c = c + 1 > p.c1 ? p.c0 : c + 1;
      } else if (r < p.r0) {
        r = p.r1;
        c = c - 1 < p.c0 ? p.c1 : c - 1;
      }
    } else {
      c += dir === 'right' ? 1 : -1;
      if (c > p.c1) {
        c = p.c0;
        r = r + 1 > p.r1 ? p.r0 : r + 1;
      } else if (c < p.c0) {
        c = p.c1;
        r = r - 1 < p.r0 ? p.r1 : r - 1;
      }
    }
    return { r, c };
  }

  pageMove(dir: 1 | -1, extend = false): void {
    const v = this.visible();
    const rows = Math.max(1, v.r1 - v.r0 - 1);
    if (extend) this.move(rows * dir, 0, true);
    else this.select({ r: clamp(this.sel.active.r + rows * dir, 0, MAX_ROWS - 1), c: this.sel.active.c });
  }

  /** Loads the active cell's input (formula bar) and error / spill info. A load that a write to the cells overlapped
   *  is shown but not trusted (F2 does not start from it); the load after the write is (r3-x-studioflake). */
  async refreshActive(): Promise<void> {
    const { r, c } = this.sel.active;
    const sheetId = this.sheetId;
    if (!sheetId) return;
    const req = ++this.infoReq;
    const clean = this.pendingWrites === 0;
    try {
      const info = await api.sheet.getCell({ sheetId, row: r, col: c });
      if (req !== this.infoReq) return;
      const key = `${sheetId}:${r}:${c}`;
      const trusted = clean && this.pendingWrites === 0;
      // A write still on its way to this cell: the formula bar shows what it writes, not what the read found.
      this.activeInput = this.sentInputs.get(key)?.input ?? info.input;
      this.activeInputAt = trusted ? key : '';
      // An editor opened (F2, double-click) before this cell's input was known starts from it now, with what was typed
      // meanwhile after it (`EditState.wait`).
      const e = this.edit;
      if (trusted && this.fillOnLoad === key) {
        this.fillOnLoad = '';
        if (e?.wait && e.sheetId === sheetId && e.r === r && e.c === c) {
          const original = regionText(info.input);
          const joined = joinTyped(original, e);
          this.edit = { ...e, text: joined.text, caret: joined.caret, original, point: null, wait: undefined };
          this.paint('overlay');
        }
      }
      this.activeInfo = { error: info.error, spillOf: info.spillOf };
      this.activeGhost = '';
      const anchor = info.spillOf && !info.input ? parseCell(info.spillOf) : null;
      if (anchor) {
        const a = await api.sheet.getCell({ sheetId, row: anchor.r, col: anchor.c });
        if (req !== this.infoReq) return;
        this.activeGhost = a.input;
      }
      this.emit();
      this.paint('overlay');
    } catch {
      /* the formula bar keeps its last value */
    }
  }

  get selectionLabel(): string {
    const p = this.primary;
    if (p.r0 === p.r1 && p.c0 === p.c1) return cellName(this.sel.active.r, this.sel.active.c);
    const m = this.mergeAt(p.r0, p.c0);
    if (m && m.r0 === p.r0 && m.c0 === p.c0 && m.r1 === p.r1 && m.c1 === p.c1) return cellName(p.r0, p.c0);
    return rectName(p);
  }

  // ───────────────────────────────────────────────────────────── editing

  beginEdit(opts: { mode: 'enter' | 'edit'; text?: string; origin?: 'cell' | 'bar' } = { mode: 'edit' }): void {
    if (this.edit) return;
    const { r, c } = this.sel.active;
    const key = `${this.sheetId}:${r}:${c}`;
    // F2 right after Enter or ⌘↵ edits what that commit writes (still on its way); otherwise the input loaded for this
    // cell, when it is known. A double-click or F2 right after the selection moved (or while another change to the
    // cells is on its way) can come before it: never open the editor with the previous cell's content or with text
    // from before the change. The editor waits for the input instead, and what is typed meanwhile goes after it
    // (`EditState.wait`).
    const sent = this.sentInputs.get(key);
    const known = sent !== undefined || this.activeInputAt === key;
    const original = regionText(sent ? sent.input : known ? this.activeInput : '');
    const text = opts.text ?? original;
    const wait = !known && opts.text === undefined ? { eat: 0 } : undefined;
    this.edit = { sheetId: this.sheetId, r, c, text, caret: text.length, mode: opts.mode, origin: opts.origin ?? 'cell', point: null, original, wait };
    this.marquee = null;
    this.scrollIntoView?.(r, c);
    this.paint('overlay');
    this.emit();
    if (wait) {
      // Filled in by the load that can be trusted (after any write still on its way), not by one from before it.
      this.fillOnLoad = key;
      if (this.pendingWrites === 0) void this.refreshActive();
    }
  }

  setEditText(text: string, caret: number, opts: { keepPoint?: boolean } = {}): void {
    if (!this.edit) return;
    // A waiting editor keeps waiting: what is typed goes after the input once it loads.
    this.edit = { ...this.edit, text, caret, error: undefined, point: opts.keepPoint ? this.edit.point : null };
    this.paint('overlay');
    this.emit();
  }

  /** Backspace at the start of an editor still waiting for the cell's input (`EditState.wait`): it removes the last
   *  character of that input once it is in. */
  eatWaiting(): void {
    const e = this.edit;
    if (!e?.wait) return;
    this.edit = { ...e, wait: { eat: e.wait.eat + 1 } };
    this.emit();
  }

  setEditMode(mode: 'enter' | 'edit'): void {
    if (!this.edit || this.edit.mode === mode) return;
    this.edit = { ...this.edit, mode, point: null };
    this.emit();
  }

  setEditOrigin(origin: 'cell' | 'bar'): void {
    if (!this.edit || this.edit.origin === origin) return;
    this.edit = { ...this.edit, origin };
    this.emit();
  }

  cancelEdit(): void {
    if (!this.edit) return;
    this.edit = null;
    this.fillOnLoad = '';
    this.paint('overlay');
    this.emit();
    this.focusGrid?.();
  }

  /** Is the caret at a spot where pointing at a cell inserts a reference? */
  canPoint(): boolean {
    const e = this.edit;
    if (!e || !e.text.startsWith('=')) return false;
    if (e.point && e.caret === e.point.end) return true;
    const before = e.text.slice(0, e.caret).replace(/\s+$/, '');
    const after = e.text.slice(e.caret).trimStart();
    if (after && !/^[),;+\-*/^&<>=:]/.test(after)) return false;
    return /[=(,;+\-*/^&<>:]$/.test(before);
  }

  /** Point mode: insert / replace a reference to `head` (extending from `anchor` with shift / drag). */
  pointTo(head: Pos, opts: { extend?: boolean; sheetName?: string } = {}): void {
    const e = this.edit;
    if (!e) return;
    const anchor = opts.extend && e.point ? e.point.anchor : head;
    const rect = normRect(anchor.r, anchor.c, head.r, head.c);
    const prefix = e.sheetId !== this.sheetId ? `${quoteName(this.sheet?.name ?? '')}!` : '';
    const ref = prefix + (rect.r0 === rect.r1 && rect.c0 === rect.c1 ? cellName(rect.r0, rect.c0) : rectName(rect));
    const start = e.point && e.caret === e.point.end ? e.point.start : e.caret;
    const end = e.point && e.caret === e.point.end ? e.point.end : e.caret;
    const text = e.text.slice(0, start) + ref + e.text.slice(end);
    this.edit = { ...e, text, caret: start + ref.length, point: { start, end: start + ref.length, anchor, head } };
    this.scrollIntoView?.(head.r, head.c);
    this.paint('overlay');
    this.emit();
  }

  /** Arrow keys in point mode. */
  pointMove(dr: number, dc: number, extend: boolean): void {
    const e = this.edit;
    if (!e) return;
    const from = e.point ? e.point.head : { r: e.r, c: e.c };
    const head = { r: clamp(from.r + dr, 0, MAX_ROWS - 1), c: clamp(from.c + dc, 0, MAX_COLS - 1) };
    this.pointTo(head, { extend });
  }

  /** Commits the edit; `fillSelection` writes the same input into every selected cell (⌘↵). */
  async commitEdit(move: 'down' | 'up' | 'right' | 'left' | null, opts: { fillSelection?: boolean; tab?: boolean } = {}): Promise<boolean> {
    const e = this.edit;
    if (!e) return true;
    // The person's own edit: the status bar sum / average roll when the recompute lands (brief §4, RollingNumber).
    markUserEdit();
    const sheetId = e.sheetId;
    const ranges = opts.fillSelection ? this.sel.ranges.map((rect) => ({ ...rect })) : [];
    // In a percent cell a plain number is that many percent: 5.5 is 5.5%, never 550%.
    const inputAt = (r: number, c: number, text: string) => (sheetId === this.sheetId ? percentEntry(text, this.style(this.cell(r, c)?.s).numFmt) : text);
    const editsFor = (text: string): CellEdit[] => {
      if (!opts.fillSelection) return [{ row: e.r, col: e.c, input: text === '' ? null : inputAt(e.r, e.c, text) }];
      const out: CellEdit[] = [];
      for (const rect of ranges) {
        const area = (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1);
        if (area > 50_000) continue;
        for (let r = rect.r0; r <= rect.r1; r++) {
          // Rows a filter hides aren't written to: nobody would see it.
          if (sheetId === this.sheetId && this.rows.isFiltered(r)) continue;
          for (let c = rect.c0; c <= rect.c1; c++) {
            const dr = r - e.r;
            const dc = c - e.c;
            out.push({ row: r, col: c, input: text === '' ? null : text.startsWith('=') ? shiftFormula(text, dr, dc) : inputAt(r, c, text) });
          }
        }
      }
      return out;
    };
    // Opened before the cell's input was known (F2 while a write was on its way): what was typed goes after that
    // input, read in order once the writes before this one are in. Nothing typed changes nothing.
    const wait = e.wait;
    const unchanged = !!wait && e.text === '' && wait.eat === 0;
    // Numbers are read by the person's region here, once: from now on the text is as the workbook has it.
    let text = wait ? '' : regionInput(normalizeInput(e.text));
    const single = editsFor('').length === 1;
    const before = single && sheetId === this.sheetId ? (this.cell(e.r, e.c)?.d ?? '') : null;
    // Optimistic paint for plain values.
    if (!wait && !text.startsWith('=') && sheetId === this.sheetId) {
      for (const ed of editsFor(text)) {
        const shown = ed.input ?? '';
        const t = this.tileFor(ed.row, ed.col);
        if (!t) continue;
        const prev = t.cells.get(cellKey(ed.row, ed.col));
        if (text === '') {
          if (prev) t.cells.set(cellKey(ed.row, ed.col), { ...prev, d: '', k: 0 });
        } else t.cells.set(cellKey(ed.row, ed.col), { d: shown.startsWith("'") ? shown.slice(1) : shown, k: /^-?[\d.,$€£¥%]+$/.test(shown) ? 1 : 2, f: 0, s: prev?.s ?? 0, cf: prev?.cf });
      }
    }
    this.edit = null;
    this.fillOnLoad = '';
    // What was loaded for the edited cell is from before this commit (the write below forgets it too).
    this.activeInputAt = '';
    // Sent (queued in order) before anything below can start another change.
    const written = unchanged
      ? Promise.resolve({ ok: true } as { ok: boolean; error?: string })
      : this.writeCells(
          wait
            ? async () => {
                const cur = await api.sheet.getCell({ sheetId, row: e.r, col: e.c });
                text = regionInput(normalizeInput(joinTyped(regionText(cur.input), e).text));
                return editsFor(text);
              }
            : editsFor(text),
          sheetId,
        );
    if (sheetId !== this.sheetId) await this.setSheet(sheetId);
    if (move) this.advance(move, { tab: opts.tab });
    else this.paint();
    this.emit();
    this.focusGrid?.();
    const ok = await written;
    if (!ok.ok && ok.error) {
      // Reopen the editor with the text so nothing is lost.
      this.sel = { ranges: [{ r0: e.r, c0: e.c, r1: e.r, c1: e.c }], active: { r: e.r, c: e.c }, anchor: { r: e.r, c: e.c } };
      this.edit = { ...e, text: regionText(text), caret: text.length, error: ok.error, point: null, wait: undefined };
      this.scrollIntoView?.(e.r, e.c);
      this.invalidate({ r0: e.r, c0: e.c, r1: e.r, c1: e.c });
      this.paint();
      this.emit();
      return false;
    }
    if (before !== null && ok.ok && !unchanged) this.onCommitted?.(e.r, e.c, before, sheetId);
    return true;
  }

  /** Writes inputs (or the inputs `edits` works out once the writes before them are in); reconciles tiles. */
  async writeCells(edits: CellEdit[] | (() => Promise<CellEdit[]>), sheetId = this.sheetId, undoGroup?: string): Promise<{ ok: boolean; error?: string }> {
    if (Array.isArray(edits) && !edits.length) return { ok: true };
    const seq = ++this.sentSeq;
    let sent: CellEdit[] = [];
    if (Array.isArray(edits)) {
      sent = edits;
      this.noteSent(sheetId, sent, seq);
    }
    this.beginWrite(true);
    try {
      const res = await this.inOrder(async () => {
        if (!Array.isArray(edits)) {
          sent = await edits();
          this.noteSent(sheetId, sent, seq);
        }
        return sent.length ? api.sheet.setCells({ sheetId, edits: sent, visible: this.visibleRect(), undoGroup }) : null;
      });
      if (!res) return { ok: true };
      this.lastMutation = performance.now();
      if (sheetId === this.sheetId) {
        this.applyChanged(res.changed);
        for (const d of res.dirtyRects) if (d.sheetId === this.sheetId) this.invalidate(d.rect);
      }
      this.afterMutation();
      if (res.errors?.length) {
        const first = res.errors[0];
        return { ok: false, error: friendlyFormulaError(first.message) };
      }
      return { ok: true };
    } catch (e) {
      notify.fromError(e, 'Couldn’t save that cell');
      if (sent.length) this.invalidate(boundsOf(sent));
      return { ok: false };
    } finally {
      for (const [k, v] of this.sentInputs) if (v.seq === seq) this.sentInputs.delete(k);
      this.endWrite();
    }
  }

  /** Remembers what a cell write gives its cells until it is in (`sentInputs`); a write queued after it wins. */
  private noteSent(sheetId: string, edits: CellEdit[], seq: number): void {
    if (seq < this.sentFloor) return;
    if (edits.length > 2000) {
      // Too many to keep: forget them all (F2 on one of them waits for its input).
      this.forgetSent(seq);
      return;
    }
    for (const ed of edits) {
      const key = `${sheetId}:${ed.row}:${ed.col}`;
      const cur = this.sentInputs.get(key);
      if (!cur || cur.seq < seq) this.sentInputs.set(key, { input: ed.input ?? '', seq });
    }
  }

  /** Forgets what the cell writes on their way give their cells (`sentInputs`), as of change `seq`. */
  private forgetSent(seq: number): void {
    this.sentInputs.clear();
    this.sentFloor = Math.max(this.sentFloor, seq);
  }

  /** Runs a change to the cells after the ones already sent have finished, so they are stored in the order they were
   *  made. The backend runs commands side by side: two writes to one cell sent at once (Enter, then F2 and Enter
   *  again, or Enter then Delete) could otherwise be stored in either order, leaving the older text. */
  private inOrder<T>(write: () => Promise<T>): Promise<T> {
    const done = this.writeQueue.then(write);
    this.writeQueue = done.then(
      () => undefined,
      () => undefined,
    );
    return done;
  }

  /**
   * A change to cells is on its way. The active cell's input loaded before it may be out of date: Enter, ↑ and F2 (or
   * ⌘↵ then F2) right after typing must edit what was just typed, never what was there before (a fast typist would
   * otherwise commit the old text over the new). It is forgotten, and a load already on its way dropped, until it
   * loads again after the change (`endWrite`; r3-x-studioflake).
   */
  private beginWrite(cells = false): void {
    this.used = true;
    this.lastMutation = performance.now();
    this.pendingWrites++;
    this.infoReq++;
    this.activeInputAt = '';
    // Anything but a cell write may change any cell: what the writes before it give their cells no longer holds.
    if (!cells) this.forgetSent(++this.sentSeq);
  }

  /** The change is in (or failed): the active cell's input loads again, and that load is trusted. */
  private endWrite(): void {
    this.pendingWrites = Math.max(0, this.pendingWrites - 1);
    if (this.pendingWrites === 0) void this.refreshActive();
  }

  private afterMutation(): void {
    this.lastMutation = performance.now();
    this.dataVersion++;
    void this.refreshMetaQuiet();
    this.paint();
    this.emit();
  }

  private metaTimer: ReturnType<typeof setTimeout> | null = null;
  private metaWaiters: (() => void)[] = [];
  /** @internal (also objects/objectActions): the workbook meta again, debounced. */
  refreshMetaQuiet(): Promise<void> {
    if (this.metaTimer) clearTimeout(this.metaTimer);
    return new Promise((resolve) => {
      // A call the next one supersedes resolves with it (debounced, never left pending).
      this.metaWaiters.push(resolve);
      this.metaTimer = setTimeout(() => {
        this.metaTimer = null;
        const waiters = this.metaWaiters.splice(0);
        const epoch = this.chartEpoch;
        void api.sheet
          .workbookGet({ id: this.workbookId })
          .then((wb) => {
            this.sheets = this.withLocalCharts(wb.sheets, epoch);
            this.styles = wb.styles;
            this.names = wb.namedRanges;
            this.metaChanged();
            this.updateCounts();
            this.paint();
            this.emit();
          })
          .catch(() => undefined)
          .finally(() => {
            for (const w of waiters) w();
          });
      }, 120);
    });
  }

  // ───────────────────────────────────────────────────────────── commands

  /** @internal (also objects/objectActions): runs a command — errors become a toast, the grid reconciles after. */
  async run<T>(label: string, fn: () => Promise<T>, opts: { reload?: 'tiles' | 'all' | 'none' } = {}): Promise<T | undefined> {
    this.beginWrite();
    try {
      // After the changes already sent (a cell typed just before Delete is stored first, then cleared).
      const out = await this.inOrder(fn);
      this.lastMutation = performance.now();
      if (opts.reload === 'all') await this.reloadSheet();
      else if (opts.reload !== 'none') this.invalidateAll();
      this.afterMutation();
      return out;
    } catch (e) {
      notify.fromError(e, `Couldn’t ${label}`);
      return undefined;
    } finally {
      this.endWrite();
    }
  }

  /** Refetches sizes + tiles of the active sheet (structural edits, undo). */
  async reloadSheet(): Promise<void> {
    const id = this.sheetId;
    const keep = this.sel;
    await this.refreshMeta();
    if (this.sheetId !== id) return;
    await this.activate(id, true);
    this.sel = keep;
    this.paint();
  }

  async clear(what: 'all' | 'contents' | 'formats' = 'contents'): Promise<void> {
    const rects = this.sel.ranges;
    // Optimistic: blank loaded cells right away.
    if (what !== 'formats')
      for (const rect of rects)
        for (const t of this.tiles.values())
          for (const [k, cd] of t.cells) {
            const r = Math.floor(k / MAX_COLS);
            const c = k % MAX_COLS;
            if (rectContains(rect, r, c) && !this.rows.isFiltered(r)) t.cells.set(k, { ...cd, d: '', k: 0, f: 0, bar: undefined });
          }
    this.paint('base');
    const sheetId = this.sheetId;
    await this.run('clear the cells', () => api.sheet.clear({ sheetId, rects, what }), { reload: 'tiles' });
  }

  async applyStyle(patch: Partial<CellStyle>): Promise<void> {
    const rects = this.sel.ranges;
    const sheetId = this.sheetId;
    await this.run('format the cells', async () => {
      const res = await api.sheet.setStyle({ sheetId, rects, patch });
      this.styles = res.styles;
      this.applyChanged(res.changed);
      return res;
    }, { reload: 'none' });
    for (const r of rects) this.invalidate(r);
  }

  /** The style of the active cell (toolbar state). */
  get activeStyle(): CellStyle {
    const cd = this.cell(this.sel.active.r, this.sel.active.c);
    return this.style(cd?.s);
  }

  get activeCell(): CellData | undefined {
    return this.cell(this.sel.active.r, this.sel.active.c);
  }

  toggleFont(key: 'b' | 'i' | 'u' | 's'): Promise<void> {
    const cur = !!this.activeStyle.font?.[key];
    return this.applyStyle({ font: { [key]: !cur } } as Partial<CellStyle>);
  }

  setNumFmt(code: string | null): Promise<void> {
    return this.applyStyle({ numFmt: (code ?? '') as string });
  }

  /** The Currency key and ⌘⇧4: the workspace's own currency. */
  get moneyFormat(): string {
    return currencyFormat(selectBaseCurrency(useSettings.getState()));
  }

  adjustDecimals(delta: number): Promise<void> {
    const cur = this.activeStyle.numFmt;
    const d = this.activeCell?.d;
    const sample = d ? Number(d.replace(/[^0-9.\-]/g, '')) : undefined;
    return this.setNumFmt(adjustDecimals(cur, delta, Number.isFinite(sample) ? sample : undefined));
  }

  /** Merges or unmerges the selection. Merging keeps only the top-left value, so it asks first when others would go. */
  async merge(merge: boolean): Promise<void> {
    const rect = this.primary;
    const sheetId = this.sheetId;
    if (merge) {
      // Merging would empty rows nobody can see.
      if (this.rows.filteredCount && this.rowsIn(rect) < rect.r1 - rect.r0 + 1) {
        notify.info('Turn the filter off to merge these cells', { description: 'Rows it hides are between them.' });
        return;
      }
      const st = await this.inOrder(() => api.sheet.selectionStats({ sheetId, rects: [rect] })).catch(() => null);
      if (sheetId !== this.sheetId) return;
      const first = (this.cell(rect.r0, rect.c0)?.k ?? 0) !== 0 ? 1 : 0;
      const lost = (st?.countA ?? 0) - first;
      if (lost > 0) {
        this.mergeAsk = { sheetId, rect, lost };
        this.emit();
        return;
      }
    }
    await this.mergeNow(sheetId, rect, merge);
  }

  /** The answer to `mergeAsk`. */
  async answerMerge(yes: boolean): Promise<void> {
    const ask = this.mergeAsk;
    this.mergeAsk = null;
    this.emit();
    if (yes && ask && ask.sheetId === this.sheetId) await this.mergeNow(ask.sheetId, ask.rect, true);
  }

  private async mergeNow(sheetId: string, rect: Rect, merge: boolean): Promise<void> {
    await this.run(merge ? 'merge the cells' : 'unmerge the cells', () => api.sheet.merge({ sheetId, rect, merge }));
    if (merge) this.selectRect(rect);
  }

  async freeze(rows: number, cols: number): Promise<void> {
    const sheetId = this.sheetId;
    const meta = await this.run('freeze panes', () => api.sheet.freeze({ sheetId, rows, cols }), { reload: 'none' });
    if (meta) {
      this.putMeta(meta);
      this.ensureTiles();
    }
  }

  async insert(axis: 'rows' | 'cols', where: 'before' | 'after'): Promise<void> {
    const p = this.primary;
    const count = axis === 'rows' ? p.r1 - p.r0 + 1 : p.c1 - p.c0 + 1;
    const at = axis === 'rows' ? (where === 'before' ? p.r0 : p.r1 + 1) : where === 'before' ? p.c0 : p.c1 + 1;
    if (count > 10_000) {
      notify.info(`Select fewer ${axis === 'rows' ? 'rows' : 'columns'} to insert`, { description: 'As many are added as are selected, up to 10,000 at a time.' });
      return;
    }
    const sheetId = this.sheetId;
    await this.run(axis === 'rows' ? 'insert rows' : 'insert columns', () => api.sheet.insert({ sheetId, axis, at, count }), { reload: 'all' });
  }

  async deleteSpan(axis: 'rows' | 'cols'): Promise<void> {
    const p = this.primary;
    const at = axis === 'rows' ? p.r0 : p.c0;
    const count = axis === 'rows' ? p.r1 - p.r0 + 1 : p.c1 - p.c0 + 1;
    const sheetId = this.sheetId;
    await this.run(axis === 'rows' ? 'delete rows' : 'delete columns', () => api.sheet.deleteSpan({ sheetId, axis, at, count: Math.min(count, 100_000) }), { reload: 'all' });
  }

  /** Live resize (no IPC) then commit. */
  previewResize(axis: 'rows' | 'cols', index: number, size: number): void {
    this.resizeGuide = { axis, index, size };
    (axis === 'rows' ? this.rows : this.cols).set(index, size);
    this.paint();
  }

  /** Rows or columns of the selection (or, selected beside it, next to it) that someone hid. */
  hiddenNear(axis: 'rows' | 'cols'): number[] {
    const a = axis === 'rows' ? this.rows : this.cols;
    if (!a.foldedCount) return [];
    const p = this.primary;
    const [lo, hi] = axis === 'rows' ? [p.r0, Math.min(p.r1, a.count - 1)] : [p.c0, Math.min(p.c1, a.count - 1)];
    const out: number[] = [];
    for (let i = lo; i <= hi; i++) if (a.isFolded(i)) out.push(i);
    if (out.length) return out;
    for (let i = lo - 1; i >= 0 && a.isFolded(i); i--) out.unshift(i);
    for (let i = hi + 1; i < a.count && a.isFolded(i); i++) out.push(i);
    return out;
  }

  /** Hides the selected rows or columns (size 0, as in Excel). The keyboard steps over them. */
  async hide(axis: 'rows' | 'cols'): Promise<void> {
    const p = this.primary;
    const a = axis === 'rows' ? this.rows : this.cols;
    const [lo, hi, max] = axis === 'rows' ? [p.r0, p.r1, MAX_ROWS - 1] : [p.c0, p.c1, MAX_COLS - 1];
    if (hi >= max || hi - lo >= 10_000) {
      notify.info(axis === 'rows' ? 'Some rows have to stay visible' : 'Some columns have to stay visible');
      return;
    }
    const list: number[] = [];
    for (let i = lo; i <= hi; i++) if (!a.isFiltered(i)) list.push(i);
    const next = a.nextShown(hi + 1, 1, max);
    await this.resize(axis, list, 0);
    if (axis === 'rows') this.selectRows(next, next);
    else this.selectCols(next, next);
  }

  async unhide(axis: 'rows' | 'cols'): Promise<void> {
    const list = this.hiddenNear(axis);
    if (list.length) await this.resize(axis, list, 'auto');
  }

  /** The width that fits the loaded contents of column `c` (Excel's "AutoFit"), or null when it holds nothing. */
  private fitColumnWidth(c: number): number | null {
    const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!ctx) return null;
    const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
    let max = 0;
    for (const t of this.tiles.values()) {
      for (const [k, cd] of t.cells) {
        if (keyCol(k) !== c || !cd.d) continue;
        const st = this.style(cd.s);
        ctx.font = `${st.font?.i ? 'italic ' : ''}${st.font?.b ? 600 : 400} ${st.font?.size ?? 13}px ${family}`;
        max = Math.max(max, ctx.measureText(cd.d).width);
      }
    }
    return max ? Math.min(800, Math.max(40, Math.ceil(max + 18))) : null;
  }

  async resize(axis: 'rows' | 'cols', indices: number[], size: number | 'auto'): Promise<void> {
    // Columns fit their contents; each column gets its own width.
    if (size === 'auto' && axis === 'cols') {
      const fits = indices.map((i) => [i, this.fitColumnWidth(i)] as const);
      for (const [i, w] of fits) if (w !== null) await this.resize('cols', [i], w);
      const empty = fits.filter(([, w]) => w === null).map(([i]) => i);
      if (!empty.length) return;
      indices = empty;
    }
    this.resizeGuide = null;
    if (typeof size === 'number') for (const i of indices) (axis === 'rows' ? this.rows : this.cols).set(i, Math.round(size));
    if (axis === 'cols') this.refitColumns(indices);
    this.paint();
    this.emit();
    const sheetId = this.sheetId;
    await this.run(axis === 'rows' ? 'resize rows' : 'resize columns', () => api.sheet.resize({ sheetId, axis, indices, size }), { reload: 'none' });
    if (size === 'auto') {
      const strip = await api.sheet.getRange({ sheetId: this.sheetId, rect: axis === 'cols' ? { r0: MAX_ROWS - 1, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 } : { r0: 0, c0: MAX_COLS - 1, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 } });
      if (axis === 'cols') {
        this.cols.setMany(strip.colWidths, [0, MAX_COLS - 1]);
        this.refitColumns(indices);
      } else this.rows.setMany(strip.rowHeights, [0, MAX_ROWS - 1]);
      this.paint();
      this.emit();
    }
  }

  /** Columns / rows fully covered by the selection (for resize-all and header menus). */
  selectedIndices(axis: 'rows' | 'cols'): number[] {
    const out = new Set<number>();
    for (const r of this.sel.ranges) {
      const full = axis === 'cols' ? r.r0 === 0 && r.r1 >= MAX_ROWS - 1 : r.c0 === 0 && r.c1 >= MAX_COLS - 1;
      if (!full) continue;
      const [a, b] = axis === 'cols' ? [r.c0, Math.min(r.c1, this.cols.count - 1)] : [r.r0, Math.min(r.r1, this.rows.count - 1)];
      for (let i = a; i <= b && out.size < 2000; i++) out.add(i);
    }
    return [...out];
  }

  /** Sorts the table the selection is in by the active column. Whole rows move: a selection narrower than its table
   *  takes the other columns along (each amount stays with its name), and says so. `only` sorts just the selection. */
  async sort(dir: 'asc' | 'desc'): Promise<void> {
    await this.sortRect(this.primary, this.sel.active.c, dir, false);
  }

  private async sortRect(rect: Rect, col: number, dir: 'asc' | 'desc', only: boolean): Promise<void> {
    const single = rect.r0 === rect.r1 && rect.c0 === rect.c1;
    // The backend finds the table from every row (the grid only holds the tiles on screen) and keeps its first row on
    // top when it looks like headings; a bold first row of the selection is one too.
    const hasHeader = single ? false : this.boldTopRow(rect);
    const sheetId = this.sheetId;
    const res = await this.run('sort', () => api.sheet.sort({ sheetId, rect, keys: [{ col, dir }], hasHeader, ...(only ? { only } : {}) }));
    const done = res?.sorted;
    if (!done || single || only || sheetId !== this.sheetId || (done.c0 >= rect.c0 && done.c1 <= rect.c1)) return;
    const heading = done.r0 > 0 ? this.cell(done.r0 - 1, col) : undefined;
    const by = heading?.k === 2 && heading.d.trim() ? `“${heading.d.trim().slice(0, 40)}”` : `column ${colName(col)}`;
    notify.info(`Sorted the whole table by ${by}`, {
      description: 'Every row stayed together.',
      action: {
        label: rect.c0 === rect.c1 ? 'Sort only this column' : 'Sort only the selection',
        onClick: () => void this.undo().then(() => (sheetId === this.sheetId ? this.sortRect(rect, col, dir, true) : undefined)),
      },
    });
  }

  private boldTopRow(rect: Rect): boolean {
    if (rect.r1 <= rect.r0) return false;
    for (let c = rect.c0; c <= Math.min(rect.c1, rect.c0 + 20); c++) {
      const top = this.cell(rect.r0, c);
      if (top && this.style(top.s).font?.b) return true;
    }
    return false;
  }

  async fill(source: Rect, target: Rect, mode: 'series' | 'copy' = 'series'): Promise<void> {
    this.fillPreview = null;
    const sheetId = this.sheetId;
    const res = await this.run('fill', () => api.sheet.fill({ sheetId, source, target, mode }), { reload: 'none' });
    if (res) {
      this.applyChanged(res.changed);
      this.invalidate(target);
      this.selectRect(target, this.sel.active);
    }
  }

  fillDown(): Promise<void> {
    const p = this.primary;
    if (p.r1 === p.r0) return this.fill({ ...p, r0: Math.max(0, p.r0 - 1), r1: Math.max(0, p.r0 - 1) }, { ...p, r0: Math.max(0, p.r0 - 1) }, 'copy');
    return this.fill({ ...p, r1: p.r0 }, p, 'copy');
  }

  fillRight(): Promise<void> {
    const p = this.primary;
    if (p.c1 === p.c0) return this.fill({ ...p, c0: Math.max(0, p.c0 - 1), c1: Math.max(0, p.c0 - 1) }, { ...p, c0: Math.max(0, p.c0 - 1) }, 'copy');
    return this.fill({ ...p, c1: p.c0 }, p, 'copy');
  }

  // ───────────────────────────────────────────────────────────── clipboard

  /** Synchronous TSV/HTML from loaded tiles (null when the range isn't fully loaded or too large). */
  private clipFromCache(rect: Rect): { tsv: string; html: string } | null {
    const area = (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1);
    if (area > 200_000) return null;
    const rows: string[][] = [];
    const html: string[] = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      // Rows a filter hides aren't copied: the person can't see them.
      if (this.rows.isFiltered(r)) continue;
      const row: string[] = [];
      const tds: string[] = [];
      for (let c = rect.c0; c <= rect.c1; c++) {
        if (!this.isLoaded(r, c)) return null;
        const cd = this.cell(r, c);
        row.push(cd?.d ?? '');
        const st = this.style(cd?.s);
        const css = [st.font?.b ? 'font-weight:bold' : '', st.font?.i ? 'font-style:italic' : '', st.fill ? `background:${st.fill}` : '', cd?.k === 1 ? 'text-align:right' : ''].filter(Boolean).join(';');
        tds.push(`<td${css ? ` style="${css}"` : ''}>${escapeHtml(cd?.d ?? '')}</td>`);
      }
      rows.push(row);
      html.push(`<tr>${tds.join('')}</tr>`);
    }
    return { tsv: toTSV(rows), html: `<meta charset="utf-8"><table>${html.join('')}</table>` };
  }

  /** Rows of a rect the filter leaves showing. */
  rowsIn(rect: Rect): number {
    if (!this.rows.filteredCount) return rect.r1 - rect.r0 + 1;
    let n = 0;
    for (let r = rect.r0; r <= rect.r1; r++) if (!this.rows.isFiltered(r)) n++;
    return n;
  }

  /** `copy` / `cut` DOM events on the focused grid. */
  onCopy(e: ClipboardEvent, cut: boolean): void {
    const rect = this.clampRect(this.primary);
    const sheetId = this.sheetId;
    const cached = this.clipFromCache(rect);
    this.clip = { sheetId, rect, rows: this.rowsIn(rect), tsv: cached?.tsv ?? '', token: null, cut };
    this.marquee = { sheetId, rect, cut };
    if (cached && e.clipboardData) {
      e.clipboardData.setData('text/plain', cached.tsv);
      e.clipboardData.setData('text/html', cached.html);
      e.preventDefault();
    }
    const clip = this.clip;
    void api.sheet
      .copy({ sheetId, rect })
      .then((res) => {
        if (this.clip !== clip) return;
        clip.token = res.clip;
        if (!cached) {
          clip.tsv = res.tsv;
          void navigator.clipboard?.writeText(res.tsv).catch(() => undefined);
        }
      })
      .catch((err) => notify.fromError(err, 'Couldn’t copy'));
    this.paint('overlay');
    this.emit();
  }

  /** `paste` DOM event (or a menu action with explicit text). */
  async pasteText(text: string, html: string | undefined, mode: 'all' | 'values' | 'formats' = 'all'): Promise<void> {
    const target = this.primary;
    const at = { row: target.r0, col: target.c0 };
    const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const internal = this.clip && this.clip.token && (norm(text) === norm(this.clip.tsv) || !text) ? this.clip : null;
    const sheetId = this.sheetId;
    this.beginWrite();
    try {
      await this.inOrder(() => this.pasteNow(sheetId, at, target, internal, text, html, mode));
    } catch (e) {
      notify.fromError(e, 'Couldn’t paste');
    } finally {
      this.endWrite();
    }
  }

  /** The paste itself, once the changes before it are in (`inOrder`). */
  private async pasteNow(
    sheetId: string,
    at: { row: number; col: number },
    target: Rect,
    internal: ClipState | null,
    text: string,
    html: string | undefined,
    mode: 'all' | 'values' | 'formats',
  ): Promise<void> {
    const cut = internal?.cut && mode === 'all' ? internal : null;
    const res = internal
      ? await api.sheet.paste({
          sheetId,
          at,
          clip: internal.token!,
          mode,
          visible: this.visibleRect(),
          // Cut and paste moves the cells: their formulas stay as they are and the ones that read them follow.
          ...(cut ? { cutFrom: { sheetId: cut.sheetId, rect: cut.rect } } : { over: target }),
        })
      : await api.sheet.paste({ sheetId, at, tsv: text, html, mode: mode === 'formats' ? 'all' : mode, visible: this.visibleRect(), over: target });
    this.applyChanged(res.changed);
    for (const d of res.dirtyRects) if (d.sheetId === this.sheetId) this.invalidate(d.rect);
    // Text formatting of an HTML table from another app (bold, italic, underline, strike-through) comes along.
    if (!internal && html && mode !== 'values') {
      for (const [key, rects] of htmlFontRects(html, at)) {
        const st = await api.sheet.setStyle({ sheetId, rects, patch: { font: { [key]: true } } as Partial<CellStyle> });
        this.styles = st.styles;
        this.applyChanged(st.changed);
      }
    }
    if (cut) {
      this.clip = null;
      if (cut.sheetId === this.sheetId) this.invalidate(cut.rect);
    }
    this.marquee = null;
    // Select what was pasted (a block copied onto several times its size repeats to fill it).
    const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
    const h = internal ? internal.rows : lines.length;
    const w = internal ? internal.rect.c1 - internal.rect.c0 + 1 : lines[0].split('\t').length;
    const block = res.pasted ?? { r0: at.row, c0: at.col, r1: Math.min(MAX_ROWS - 1, at.row + h - 1), c1: Math.min(MAX_COLS - 1, at.col + w - 1) };
    this.invalidate(block);
    if (sheetId === this.sheetId) this.selectRect(block);
    this.afterMutation();
  }

  /** Inserts a CSV / TSV file (an import grant) at the top-left of the selection and selects what came in. */
  async insertFile(grantId: string): Promise<boolean> {
    const at = { row: this.primary.r0, col: this.primary.c0 };
    const sheetId = this.sheetId;
    this.beginWrite();
    try {
      const res = await this.inOrder(() => api.sheet.paste({ sheetId, at, grantId, mode: 'all', visible: this.visibleRect() }));
      this.applyChanged(res.changed);
      for (const d of res.dirtyRects) if (d.sheetId === this.sheetId) this.invalidate(d.rect);
      if (res.pasted) this.invalidate(res.pasted);
      this.selectRect(res.pasted ?? { r0: at.row, c0: at.col, r1: at.row, c1: at.col }, { r: at.row, c: at.col });
      this.afterMutation();
      return true;
    } catch (e) {
      notify.fromError(e, 'Couldn’t insert that file');
      return false;
    } finally {
      this.endWrite();
    }
  }

  clearMarquee(): void {
    if (!this.marquee) return;
    this.marquee = null;
    this.paint('overlay');
    this.emit();
  }

  /** Paste values / formatting from the last EMP copy (context menu). */
  hasInternalClip(): boolean {
    return !!this.clip?.token;
  }

  async pasteSpecial(mode: 'values' | 'formats'): Promise<void> {
    if (!this.clip?.token) return;
    await this.pasteText(this.clip.tsv, undefined, mode);
  }

  /** ⌘⇧V: only the values, from the last copy in the grid or whatever another app put on the clipboard. */
  async pasteValues(): Promise<void> {
    const text = await navigator.clipboard?.readText().catch(() => null);
    if (text) return this.pasteText(text, undefined, 'values');
    if (this.hasInternalClip()) return this.pasteSpecial('values');
    notify.info('Copy some cells first');
  }

  private clampRect(rect: Rect): Rect {
    const maxR = Math.max(this.sheet?.maxRow ?? 0, this.extentByUse.r);
    const maxC = Math.max(this.sheet?.maxCol ?? 0, this.extentByUse.c);
    return { r0: rect.r0, c0: rect.c0, r1: rect.r1 >= MAX_ROWS - 1 ? Math.max(rect.r0, maxR) : rect.r1, c1: rect.c1 >= MAX_COLS - 1 ? Math.max(rect.c0, maxC) : rect.c1 };
  }

  // ───────────────────────────────────────────────────────────── undo

  async undo(): Promise<void> {
    await this.undoRedo('undo');
  }

  async redo(): Promise<void> {
    await this.undoRedo('redo');
  }

  private async undoRedo(kind: 'undo' | 'redo'): Promise<void> {
    this.beginWrite();
    try {
      // After the cell writes and chart moves already made (a commit or quick arrow presses still on their way), not
      // between them: the undo step is the last one made.
      const res = await this.inOrder(async () => {
        if (actionsLoad && !actionsMod) await actionsLoad.catch(() => undefined);
        await this.chartQueue;
        return kind === 'undo' ? api.sheet.undo({ workbookId: this.workbookId }) : api.sheet.redo({ workbookId: this.workbookId });
      });
      this.lastMutation = performance.now();
      if (!res.changedSheets.length) return;
      if (!res.changedSheets.includes(this.sheetId)) await this.setSheet(res.changedSheets[0]);
      await this.reloadSheet();
      this.afterMutation();
    } catch (e) {
      notify.fromError(e, kind === 'undo' ? 'Couldn’t undo' : 'Couldn’t redo');
    } finally {
      this.endWrite();
    }
  }

  // ───────────────────────────────────────────────────────────── conditional formats

  async loadCondFormats(): Promise<CondFormatRule[]> {
    // Rules aren't part of the range payload; the workbook keeps them per sheet. Read them from our cache.
    return this.cf;
  }

  async setCondFormats(rules: CondFormatRule[]): Promise<void> {
    this.cf = rules;
    // A colour scale's `values` are the step styles the backend interned for it; it rebuilds them from `colors`.
    const send = rules.map((r) => (r.kind === 'color_scale' && r.values ? { ...r, values: undefined } : r));
    const sheetId = this.sheetId;
    await this.run('apply conditional formatting', () => api.sheet.condFormatSet({ sheetId, rules: send }));
  }

  /** Gives cells a dropdown list or takes theirs away. Throws, so that the dialog can say what is wrong. */
  async setList(rects: Rect[], list: Omit<SheetList, 'rect'> | null): Promise<void> {
    const sheetId = this.sheetId;
    this.beginWrite();
    try {
      await this.inOrder(() => api.sheet.listSet({ sheetId, rects, list }));
      this.lastMutation = performance.now();
      if (sheetId === this.sheetId) {
        this.lists = (await api.sheet.getRange({ sheetId, rect: { r0: MAX_ROWS - 1, c0: 0, r1: MAX_ROWS - 1, c1: 0 } })).lists ?? [];
        this.dataVersion++;
        this.emit();
      }
    } finally {
      this.endWrite();
    }
  }

  /** Opens the active cell's dropdown list. */
  openList(): boolean {
    if (!listAt(this.lists, this.active.r, this.active.c)) return false;
    if (!this.edit) this.beginEdit({ mode: 'edit' });
    this.focusGrid?.();
    return true;
  }

  // ───────────────────────────────────────────────────────────── sheets

  async addSheet(): Promise<void> {
    const afterId = this.sheetId;
    const meta = await this.run('add a sheet', () => api.sheet.add({ workbookId: this.workbookId, afterId }), { reload: 'none' });
    if (!meta) return;
    await this.refreshMeta();
    await this.setSheet(meta.id);
    this.focusGrid?.();
  }

  async renameSheet(id: string, name: string): Promise<boolean> {
    const meta = await this.run('rename the sheet', () => api.sheet.update({ id, patch: { name } }), { reload: 'tiles' });
    if (!meta) return false;
    await this.refreshMeta();
    return true;
  }

  async colorSheet(id: string, color: SheetMeta['color'] | null): Promise<void> {
    this.sheets = this.sheets.map((s) => (s.id === id ? { ...s, color: color ?? undefined } : s));
    this.emit();
    await this.run('change the tab color', () => api.sheet.update({ id, patch: { color } }), { reload: 'none' });
  }

  async hideSheet(id: string, hidden: boolean): Promise<void> {
    await this.run(hidden ? 'hide the sheet' : 'show the sheet', () => api.sheet.update({ id, patch: { hidden } }), { reload: 'none' });
    await this.refreshMeta();
    if (hidden && id === this.sheetId) {
      const next = this.sheets.find((s) => !s.hidden);
      if (next) await this.setSheet(next.id);
    }
    if (!hidden) await this.setSheet(id);
  }

  async removeSheet(id: string): Promise<void> {
    await this.run('delete the sheet', () => api.sheet.remove({ id }), { reload: 'none' });
    await this.refreshMeta();
  }

  async reorderSheet(id: string, beforeId?: string, afterId?: string): Promise<void> {
    // Optimistic order.
    const list = [...this.sheets];
    const from = list.findIndex((s) => s.id === id);
    const item = list.splice(from, 1)[0];
    const to = beforeId ? list.findIndex((s) => s.id === beforeId) : afterId ? list.findIndex((s) => s.id === afterId) + 1 : list.length;
    list.splice(to, 0, item);
    this.sheets = list;
    this.emit();
    await this.run('move the sheet', () => api.sheet.reorder({ id, beforeId, afterId }), { reload: 'none' });
    await this.refreshMeta();
  }

  // ───────────────────────────────────────────────────────────── find

  setFind(patch: Partial<FindState>): void {
    this.find = { ...this.find, ...patch };
    this.paint('overlay');
    this.emit();
  }

  private findReq = 0;
  async runFind(): Promise<void> {
    const f = this.find;
    const req = ++this.findReq;
    if (!f.query) {
      this.setFind({ results: [], index: -1, busy: false });
      return;
    }
    this.setFind({ busy: true });
    try {
      const results = await api.sheet.find({ workbookId: this.workbookId, query: f.query, matchCase: f.matchCase, wholeCell: f.wholeCell, inFormulas: f.inFormulas });
      if (req !== this.findReq) return;
      // Start from the first match at or after the active cell on this sheet.
      const order = this.sheets.map((s) => s.id);
      const a = this.sel.active;
      let index = results.findIndex((m) => order.indexOf(m.sheetId) > order.indexOf(this.sheetId) || (m.sheetId === this.sheetId && (m.row > a.r || (m.row === a.r && m.col >= a.c))));
      if (index < 0) index = results.length ? 0 : -1;
      this.setFind({ results, index, busy: false });
      if (index >= 0) await this.gotoMatch(index);
    } catch (e) {
      this.setFind({ busy: false });
      notify.fromError(e, 'Couldn’t search the workbook');
    }
  }

  async stepFind(dir: 1 | -1): Promise<void> {
    const n = this.find.results.length;
    if (!n) return;
    const index = (((this.find.index + dir) % n) + n) % n;
    this.setFind({ index });
    await this.gotoMatch(index);
  }

  private async gotoMatch(index: number): Promise<void> {
    const m = this.find.results[index];
    if (!m) return;
    if (m.sheetId !== this.sheetId) await this.setSheet(m.sheetId);
    this.select({ r: m.row, c: m.col });
  }

  async replace(all: boolean): Promise<void> {
    const f = this.find;
    if (!f.query) return;
    if (all) {
      const res = await this.run('replace', () => api.sheet.replace({ workbookId: this.workbookId, query: f.query, replacement: f.replacement, matchCase: f.matchCase, wholeCell: f.wholeCell }));
      if (res) notify.success(res.count ? `Replaced ${res.count} ${res.count === 1 ? 'match' : 'matches'}` : 'Nothing to replace');
      await this.runFind();
      return;
    }
    const m = f.results[f.index];
    if (!m) return;
    if (m.sheetId !== this.sheetId) await this.setSheet(m.sheetId);
    const info = await api.sheet.getCell({ sheetId: m.sheetId, row: m.row, col: m.col });
    const fmt = this.style(info.styleId).numFmt;
    const re = new RegExp(f.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f.matchCase ? 'g' : 'gi');
    const next = f.wholeCell ? f.replacement : info.input.replace(re, () => f.replacement);
    await this.writeCells([{ row: m.row, col: m.col, input: percentEntry(next, fmt) || null }], m.sheetId);
    await this.runFind();
  }

  // ───────────────────────────────────────────────────────────── misc

  /** The Sum key, its menu and ⌥=: writes the formula where it belongs (autoSum.ts) and leaves it open, so Enter keeps
   *  it; sums under several columns are written at once. */
  async autoSum(fn = 'SUM'): Promise<void> {
    if (this.edit && !(await this.commitEdit(null))) return;
    const extent = { r: Math.max(this.sheet?.maxRow ?? 0, this.extentByUse.r), c: Math.max(this.sheet?.maxCol ?? 0, this.extentByUse.c) };
    const plan = planSum({ primary: this.primary, active: this.active, extent, cell: (r, c) => this.cell(r, c) }, fn);
    if ('edits' in plan) {
      await this.writeCells(plan.edits);
      this.selectRect(plan.rect);
      return;
    }
    if (plan.at.r !== this.active.r || plan.at.c !== this.active.c || this.primary.r1 > this.primary.r0 || this.primary.c1 > this.primary.c0) this.select(plan.at);
    this.beginEdit({ mode: 'enter', text: plan.text });
    this.setEditText(plan.text, plan.caret);
  }

  colLabel(c: number): string {
    return colName(c);
  }
}

export function useGridVersion(ctrl: GridController): number {
  return useSyncExternalStore(ctrl.subscribe, ctrl.getVersion, ctrl.getVersion);
}

/**
 * Subscribe to one slice of the controller: the component re-renders only when `select(ctrl)` returns a different
 * value (compare with `Object.is`, so return a primitive — a number or a string key). Use it for chrome that does
 * not depend on every selection move (tabs, header, toolbar, closed popovers) so arrow keys only re-render the
 * parts that actually show the selection.
 */
export function useGridSelector<T extends string | number | boolean | null | undefined>(ctrl: GridController, select: (c: GridController) => T): T {
  const get = () => select(ctrl);
  return useSyncExternalStore(ctrl.subscribe, get, get);
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

/** What a commit writes for typed text: formulas get their open parentheses closed and function names and references
 *  in upper case, as Excel does. */
function normalizeInput(typed: string): string {
  let text = typed;
  if (text.startsWith('=')) {
    const open = (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length;
    if (open > 0 && open < 8 && !/"[^"]*$/.test(text)) text += ')'.repeat(open);
    text = tokenize(text)
      .map((t) => (t.t === 'func' || t.t === 'bool' || (t.t === 'ref' && !t.ref?.sheet) ? t.v.toUpperCase() : t.v))
      .join('');
  }
  return text;
}

/** An editor that waited for the cell's input (`EditState.wait`) with that input in: what was typed goes after it,
 *  less the characters Backspace removed from its end. */
function joinTyped(input: string, e: Pick<EditState, 'text' | 'caret' | 'wait'>): { text: string; caret: number } {
  const chars = Array.from(input);
  const head = chars.slice(0, Math.max(0, chars.length - (e.wait?.eat ?? 0))).join('');
  return { text: head + e.text, caret: head.length + e.caret };
}

function boundsOf(edits: { row: number; col: number }[]): Rect {
  let r0 = Infinity;
  let c0 = Infinity;
  let r1 = 0;
  let c1 = 0;
  for (const e of edits) {
    r0 = Math.min(r0, e.row);
    c0 = Math.min(c0, e.col);
    r1 = Math.max(r1, e.row);
    c1 = Math.max(c1, e.col);
  }
  return { r0: r0 === Infinity ? 0 : r0, c0: c0 === Infinity ? 0 : c0, r1, c1 };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function quoteName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/**
 * The cells of the first table in pasted HTML that are bold, italic, underlined or struck through (whole-cell
 * markup or inline style), as 1×1 rects from `at`. Column spans advance the column like the TSV conversion does.
 */
export function htmlFontRects(html: string, at: { row: number; col: number }): [('b' | 'i' | 'u' | 's'), Rect[]][] {
  if (typeof DOMParser === 'undefined' || !/<t[dh][\s>]/i.test(html)) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return [];
  const out: Record<'b' | 'i' | 'u' | 's', Rect[]> = { b: [], i: [], u: [], s: [] };
  const weight = (el: Element) => {
    const st = (el.getAttribute('style') ?? '').toLowerCase();
    const m = /font-weight\s*:\s*([a-z0-9]+)/.exec(st);
    return !!m && (m[1] === 'bold' || m[1] === 'bolder' || Number(m[1]) >= 600);
  };
  const has = (td: Element, tags: string, test: (el: Element) => boolean) => {
    const text = (td.textContent ?? '').trim();
    if (!text) return false;
    if (test(td)) return true;
    // Whole-cell markup: one element of the kind wraps all of the cell's text.
    return [...td.querySelectorAll(tags)].some((el) => (el.textContent ?? '').trim() === text) || [...td.querySelectorAll('[style]')].some((el) => test(el) && (el.textContent ?? '').trim() === text);
  };
  const styleHas = (re: RegExp) => (el: Element) => re.test((el.getAttribute('style') ?? '').toLowerCase());
  let r = 0;
  for (const tr of table.querySelectorAll('tr')) {
    if (r > 5000) break;
    let c = 0;
    for (const td of tr.querySelectorAll('td,th')) {
      const cell = { r0: at.row + r, c0: at.col + c, r1: at.row + r, c1: at.col + c };
      if (has(td, 'b,strong', weight) || (td.tagName === 'TH' && (td.textContent ?? '').trim())) out.b.push(cell);
      if (has(td, 'i,em', styleHas(/font-style\s*:\s*italic/))) out.i.push(cell);
      if (has(td, 'u', styleHas(/text-decoration[^;]*underline/))) out.u.push(cell);
      if (has(td, 's,strike,del', styleHas(/text-decoration[^;]*line-through/))) out.s.push(cell);
      c += Math.max(1, Number(td.getAttribute('colspan')) || 1);
    }
    r++;
  }
  return (Object.entries(out) as [('b' | 'i' | 'u' | 's'), Rect[]][]).filter(([, rects]) => rects.length > 0).map(([k, rects]) => [k, rects.slice(0, 10_000)]);
}
