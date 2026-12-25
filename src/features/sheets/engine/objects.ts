/**
 * Charts and the filter of a sheet for the browser mock — a TypeScript port of `emp-sheets`
 * `workbook/objects.rs` (the desktop app's source of truth): chart data and series detection, chart suggestions,
 * filter regions, hidden rows and value lists, and how structural edits move them. Same rules, same caps, same
 * messages, so both backends draw and filter the same way.
 */
import type { Rect, SheetChart, SheetChartData, SheetChartSpec, SheetFilterColumn, SheetFilterValues } from '@/backend/types';
import { cellName, colIndex, MAX_COLS, MAX_ROWS, parseCell, splitSheetRef } from './addr';
import type { Calc } from './calc';
import { isDateFormat } from './numfmt';
import { adjustSpan } from './refs';
import type { Scalar } from './values';

export const MAX_CHARTS = 64;
export const MAX_TITLE = 200;
export const MAX_CHART_POINTS = 5_000;
export const MAX_SERIES = 24;
export const MAX_FILTER_VALUES = 10_000;
export const MAX_FILTER_HIDDEN = 10_000;
export const MAX_FILTER_TEXT = 1_024;
export const REF_ERROR = '#REF!';

/** A stored filter (`SheetFilter` without the computed `hiddenRows`). */
export interface StoredFilter {
  rect: Rect;
  cols: SheetFilterColumn[];
}

/** A rule a request broke (the mock turns it into an `INVALID` error, as the Rust `SheetError::Invalid`). */
export class ObjectError extends Error {}

type Orientation = 'cols' | 'rows';

/** What the object maths reads from a sheet. */
export interface SheetCells {
  value(r: number, c: number): Scalar;
  display(r: number, c: number): string;
  numFmt(r: number, c: number): string | undefined;
  /** The used area from A1 (null for an empty sheet). */
  used(): Rect | null;
}

export function sheetCells(calc: Calc, sheetId: string): SheetCells {
  return {
    value: (r, c) => calc.value(sheetId, r, c),
    display: (r, c) => calc.cellView(sheetId, r, c)?.d ?? '',
    numFmt: (r, c) => {
      const v = calc.cellView(sheetId, r, c);
      return calc.style(v ? v.s : calc.styleAt(sheetId, r, c)).numFmt;
    },
    used: () => {
      const e = calc.extent(sheetId);
      return e.r < 0 || e.c < 0 ? null : { r0: 0, c0: 0, r1: e.r, c1: e.c };
    },
  };
}

export const rectInGrid = (r: Rect): boolean =>
  [r.r0, r.c0, r.r1, r.c1].every((n) => Number.isInteger(n) && n >= 0) && r.r0 <= r.r1 && r.c0 <= r.c1 && r.r1 < MAX_ROWS && r.c1 < MAX_COLS;

function intersect(a: Rect, b: Rect): Rect | null {
  const r = { r0: Math.max(a.r0, b.r0), c0: Math.max(a.c0, b.c0), r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1) };
  return r.r0 <= r.r1 && r.c0 <= r.c1 ? r : null;
}

/** `A1` or `A1:C13` (whole rows and columns are written out, as the Rust `format_rect`). */
export function formatRect(r: Rect): string {
  return r.r0 === r.r1 && r.c0 === r.c1 ? cellName(r.r0, r.c0) : `${cellName(r.r0, r.c0)}:${cellName(r.r1, r.c1)}`;
}

/** Parses a chart range on `sheetName` (an optional prefix must name that sheet; `$` anchors are ignored). */
export function parseChartRange(text: string, sheetName: string): Rect {
  const t = text.trim().replace(/^=+/, '');
  const { sheet, ref } = splitSheetRef(t);
  if (sheet !== undefined && sheet.trim().toLowerCase() !== sheetName.toLowerCase()) throw new ObjectError('a chart uses cells on its own sheet');
  const plain = ref.replace(/\$/g, '').trim();
  const rect = parsePlainRect(plain) ?? wholeLines(plain);
  if (!rect) throw new ObjectError('that isn’t a range of cells');
  return rect;
}

function parsePlainRect(s: string): Rect | null {
  const i = s.indexOf(':');
  const a = parseCell(i < 0 ? s : s.slice(0, i));
  const b = i < 0 ? a : parseCell(s.slice(i + 1));
  if (!a || !b || a.c >= MAX_COLS || b.c >= MAX_COLS) return null;
  return { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) };
}

/** `A:C` (whole columns) or `2:5` (whole rows). */
function wholeLines(s: string): Rect | null {
  const i = s.indexOf(':');
  if (i < 0) return null;
  const a = s.slice(0, i).trim();
  const b = s.slice(i + 1).trim();
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const r0 = Math.min(Number(a), Number(b));
    const r1 = Math.max(Number(a), Number(b));
    return r0 >= 1 && r1 <= MAX_ROWS ? { r0: r0 - 1, c0: 0, r1: r1 - 1, c1: MAX_COLS - 1 } : null;
  }
  if (!/^[A-Za-z]{1,3}$/.test(a) || !/^[A-Za-z]{1,3}$/.test(b)) return null;
  const c0 = Math.min(colIndex(a.toUpperCase()), colIndex(b.toUpperCase()));
  const c1 = Math.max(colIndex(a.toUpperCase()), colIndex(b.toUpperCase()));
  return c0 >= 0 && c1 < MAX_COLS ? { r0: 0, c0, r1: MAX_ROWS - 1, c1 } : null;
}

const isNum = (v: Scalar): v is number => typeof v === 'number';
const isEmpty = (v: Scalar): boolean => v === null;
const isText = (v: Scalar): v is string => typeof v === 'string';

/** Excel's "current region": the rectangle of filled cells connected to `(r, c)` (diagonals included). Each pass grows
 *  every side as far as it goes (a cell deep in a long table reaches its header row in one pass). */
export function currentRegion(s: SheetCells, r: number, c: number): Rect {
  const rect = { r0: r, c0: c, r1: r, c1: c };
  const used = s.used();
  if (!used) return rect;
  const filled = (rr: number, cc: number) => !isEmpty(s.value(rr, cc));
  const rowHas = (row: number, c0: number, c1: number) => {
    for (let cc = c0; cc <= c1; cc++) if (filled(row, cc)) return true;
    return false;
  };
  const colHas = (col: number, r0: number, r1: number) => {
    for (let rr = r0; rr <= r1; rr++) if (filled(rr, col)) return true;
    return false;
  };
  for (let n = 0; n < 64; n++) {
    let grew = false;
    const c0 = Math.max(0, rect.c0 - 1);
    const c1 = Math.min(rect.c1 + 1, used.c1);
    const r0 = Math.max(0, rect.r0 - 1);
    const r1 = Math.min(rect.r1 + 1, used.r1);
    while (rect.r0 > 0 && rowHas(rect.r0 - 1, c0, c1)) {
      rect.r0--;
      grew = true;
    }
    while (rect.r1 < used.r1 && rowHas(rect.r1 + 1, c0, c1)) {
      rect.r1++;
      grew = true;
    }
    while (rect.c0 > 0 && colHas(rect.c0 - 1, r0, r1)) {
      rect.c0--;
      grew = true;
    }
    while (rect.c1 < used.c1 && colHas(rect.c1 + 1, r0, r1)) {
      rect.c1++;
      grew = true;
    }
    if (!grew) break;
  }
  return rect;
}

/** Does the first row of `rect` look like headings? Bold, or text (and blanks) over a row where a text heading sits
 *  over a number (Rust `Workbook::looks_like_header`): sorting from a single cell keeps such a row on top. */
export function looksLikeHeader(s: SheetCells, rect: Rect, bold: (r: number, c: number) => boolean): boolean {
  if (rect.r1 <= rect.r0) return false;
  const last = Math.min(rect.c1, rect.c0 + 20);
  for (let c = rect.c0; c <= last; c++) if (bold(rect.r0, c)) return true;
  let allText = true;
  let textOverNumber = false;
  for (let c = rect.c0; c <= last; c++) {
    const top = s.value(rect.r0, c);
    if (isText(top)) {
      if (isNum(s.value(rect.r0 + 1, c))) textOverNumber = true;
    } else if (!isEmpty(top)) allText = false;
  }
  return allText && textOverNumber;
}

/** The cells of a chart range, cut to the used area, without the rows the filter hides (`hidden`: ascending runs). */
class ChartGrid {
  readonly cells: Scalar[][];
  /** The sheet row of each row of `cells`. */
  readonly rowAt: number[] = [];
  readonly cut: boolean;

  constructor(
    readonly s: SheetCells,
    readonly rect: Rect,
    hidden: [number, number][] = [],
  ) {
    const used = s.used();
    const part = used ? intersect(used, rect) : null;
    if (!part) {
      this.cells = [];
      this.cut = false;
      return;
    }
    // The range always starts at its own corner (an empty first row still decides the header).
    const cap = MAX_CHART_POINTS + 1;
    let cut = false;
    let k = 0;
    for (let r = rect.r0; r <= part.r1; ) {
      while (k < hidden.length && hidden[k][1] < r) k++;
      if (k < hidden.length && hidden[k][0] <= r) {
        r = hidden[k][1] + 1;
        continue;
      }
      if (this.rowAt.length === cap) {
        cut = true;
        break;
      }
      this.rowAt.push(r++);
    }
    const c1 = Math.min(part.c1, rect.c0 + MAX_CHART_POINTS);
    this.cut = cut || c1 < part.c1;
    this.cells = this.rowAt.map((r) => {
      const row: Scalar[] = [];
      for (let c = rect.c0; c <= c1; c++) row.push(s.value(r, c));
      return row;
    });
  }

  /** The sheet cell of point `i` on series line `j`. */
  pos(o: Orientation, i: number, j: number): [number, number] {
    const [ri, cj] = o === 'cols' ? [i, j] : [j, i];
    return [this.rowAt[ri] ?? this.rect.r0 + ri, this.rect.c0 + cj];
  }

  get rows(): number {
    return this.cells.length;
  }

  get cols(): number {
    return this.cells[0]?.length ?? 0;
  }

  /** The value at point `i` of series line `j`. */
  at(o: Orientation, i: number, j: number): Scalar {
    const [r, c] = o === 'cols' ? [i, j] : [j, i];
    return this.cells[r]?.[c] ?? null;
  }

  /** Points (along the categories) and lines (series candidates). */
  dims(o: Orientation): [number, number] {
    return o === 'cols' ? [this.rows, this.cols] : [this.cols, this.rows];
  }

  /** Excel's rule: more rows than columns → series in columns. Columns of words (a "Group" column beside the numbers)
   *  don't count. */
  defaultOrientation(): Orientation {
    let words = 0;
    for (let j = 1; j < this.cols; j++) if (this.isWords('cols', j, 1)) words++;
    return this.cols - words > this.rows ? 'rows' : 'cols';
  }

  /** A line that holds words and not one number past its first `start` points: nothing to draw. */
  private isWords(o: Orientation, j: number, start: number): boolean {
    const [n] = this.dims(o);
    let text = false;
    for (let i = start; i < n; i++) {
      const v = this.at(o, i, j);
      if (isNum(v)) return false;
      if (isText(v) && v !== '') text = true;
    }
    return text;
  }

  /** The lines drawn as series, after the labels: columns of words are left out, unless there is nothing else. */
  seriesLines(o: Orientation, start: number, first: number): number[] {
    const [n, m] = this.dims(o);
    const all = Array.from({ length: Math.max(0, m - first) }, (_, i) => first + i);
    const kept = all.filter((j) => !this.isWords(o, j, start));
    const numbers = kept.some((j) => {
      for (let i = start; i < n; i++) if (isNum(this.at(o, i, j))) return true;
      return false;
    });
    return numbers ? kept : all;
  }

  /** The first line names the series: no numbers in it, some text, and numbers below. */
  detectHeaders(o: Orientation): boolean {
    const [n, m] = this.dims(o);
    if (n < 2) return false;
    let noNumbers = true;
    let someText = false;
    for (let j = 0; j < m; j++) {
      const v = this.at(o, 0, j);
      if (isNum(v)) noNumbers = false;
      if (isText(v) && v !== '') someText = true;
    }
    let numbersBelow = false;
    for (let i = 1; i < n && !numbersBelow; i++) for (let j = 0; j < m; j++) if (isNum(this.at(o, i, j))) numbersBelow = true;
    return noNumbers && someText && numbersBelow;
  }

  /** The first series line holds labels: text in it, or (with headers) an empty corner over numbers, or dates. */
  detectLabels(o: Orientation, headers: boolean): boolean {
    const [n, m] = this.dims(o);
    if (m < 2) return false;
    if (this.labelIsDate(o, headers)) return true;
    let anyText = false;
    let any = false;
    for (let i = headers ? 1 : 0; i < n; i++) {
      const v = this.at(o, i, 0);
      if (isText(v)) {
        if (v !== '') anyText = true;
      } else if (v !== null) any = true;
    }
    const cornerEmpty = headers && isEmpty(this.at(o, 0, 0));
    return anyText || (cornerEmpty && any);
  }

  /** Are the label cells dates (by number format)? */
  labelIsDate(o: Orientation, headers: boolean): boolean {
    const [n] = this.dims(o);
    const end = Math.min(n, (headers ? 1 : 0) + 64);
    for (let i = headers ? 1 : 0; i < end; i++) {
      const [r, c] = this.pos(o, i, 0);
      if (isNum(this.s.value(r, c)) && isDateFormat(this.s.numFmt(r, c))) return true;
    }
    return false;
  }

  data(o: Orientation, headers: boolean, labels: boolean): SheetChartData {
    const [n, m] = this.dims(o);
    const start = headers ? 1 : 0;
    const firstSeries = labels ? 1 : 0;
    const out: SheetChartData = { categories: [], series: [], seriesIn: o, headers, labels, truncated: this.cut };
    if (n <= start || m <= firstSeries) return out;
    const display = (i: number, j: number) => this.s.display(...this.pos(o, i, j));
    // Leave out trailing points with no label and no value.
    let end = n;
    const blankPoint = (i: number) => {
      for (let j = firstSeries; j < m; j++) if (isNum(this.at(o, i, j))) return false;
      return !labels || isEmpty(this.at(o, i, 0));
    };
    while (end > start && blankPoint(end - 1)) end--;
    const all = this.seriesLines(o, start, firstSeries);
    const lines = all.slice(0, MAX_SERIES);
    if (all.length > lines.length) out.truncated = true;
    const finite = (v: Scalar) => (isNum(v) && Number.isFinite(v) ? v : null);
    for (const j of lines) {
      const name = (headers ? display(0, j) : '') || `Series ${out.series.length + 1}`;
      const values: (number | null)[] = [];
      for (let i = start; i < end; i++) values.push(finite(this.at(o, i, j)));
      out.series.push({ name, values });
    }
    for (let i = start; i < end; i++) out.categories.push(labels ? display(i, 0) : String(i - start + 1));
    if (labels) {
      const xs: (number | null)[] = [];
      let numeric = true;
      for (let i = start; i < end; i++) {
        const v = this.at(o, i, 0);
        if (!isNum(v) && !isEmpty(v)) numeric = false;
        xs.push(finite(v));
      }
      if (numeric && xs.some((x) => x !== null)) out.xs = xs;
    }
    outer: for (let i = start; i < end; i++)
      for (const j of lines) {
        if (!isNum(this.at(o, i, j))) continue;
        const f = this.s.numFmt(...this.pos(o, i, j));
        if (f && f.toLowerCase() !== 'general') out.numFmt = f;
        break outer;
      }
    return out;
  }
}

/** Fills in the series layout a spec leaves out, from the cells of its range (throws on a bad range). */
export function resolveFlags(s: SheetCells, sheetName: string, spec: SheetChartSpec): SheetChartSpec {
  const grid = new ChartGrid(s, parseChartRange(spec.range, sheetName));
  const seriesIn = spec.seriesIn ?? grid.defaultOrientation();
  const headers = spec.headers ?? grid.detectHeaders(seriesIn);
  const labels = spec.labels ?? grid.detectLabels(seriesIn, headers);
  return { ...spec, seriesIn, headers, labels };
}

/** The numbers a chart draws (see the Rust `Workbook::chart_data`): rows the sheet's filter hides are left out. */
export function chartData(s: SheetCells, sheetName: string, spec: SheetChartSpec, filter?: StoredFilter): SheetChartData {
  if (spec.range.trim() === REF_ERROR) return { categories: [], series: [], seriesIn: 'cols', headers: false, labels: false, truncated: false, error: 'The cells this chart showed were deleted.' };
  const rect = parseChartRange(spec.range, sheetName);
  const hidden = hiddenIn(s, filter, rect);
  const grid = new ChartGrid(s, rect, hidden);
  const seriesIn = spec.seriesIn ?? grid.defaultOrientation();
  const headers = spec.headers ?? grid.detectHeaders(seriesIn);
  const labels = spec.labels ?? grid.detectLabels(seriesIn, headers);
  const data = grid.data(seriesIn, headers, labels);
  // Nothing left to draw while the filter hides rows that hold the numbers: say so (Rust `ChartData::all_hidden`).
  if (hidden.length && !hasNumbers(data) && hasNumbers(new ChartGrid(s, rect).data(seriesIn, headers, labels))) data.allHidden = true;
  return data;
}

function hasNumbers(d: SheetChartData): boolean {
  return d.series.some((x) => x.values.some((v) => typeof v === 'number' && Number.isFinite(v)));
}

/** A heading or label that names a total, an average or a share of the numbers beside it (Rust `is_total`). */
function isTotal(text: string): boolean {
  const t = text.trim().toLowerCase();
  const word = /^[\p{L}\p{N}]*/u.exec(t)?.[0] ?? '';
  return ['total', 'totals', 'subtotal', 'sum', 'avg', 'average', 'mean'].includes(word) || t.startsWith('grand total') || t.startsWith('%') || t.endsWith('%');
}

/** A table without the totals at its right and lower edges: next to the months they add up, a total is one spike that
 *  flattens everything else. They go by their heading, or by adding up the columns before them (a block under a section
 *  title such as "EXPENSES" has no headings of its own; the title goes too). Rust `without_totals`. */
function withoutTotals(s: SheetCells, rect: Rect): Rect {
  const r = { ...rect };
  const num = (row: number, c: number) => {
    const v = s.value(row, c);
    return typeof v === 'number' ? v : null;
  };
  const cols = Array.from({ length: r.c1 - r.c0 + 1 }, (_, i) => r.c0 + i);
  const isTitle = (row: number) => cols.every((c) => num(row, c) === null) && cols.filter((c) => !isEmpty(s.value(row, c))).length <= 1;
  while (r.r1 > r.r0 + 1 && isTitle(r.r0)) r.r0++;
  const last = Math.min(r.r1, r.r0 + 200);
  /** Whether column `c` adds up the columns from `from` to it, in nearly every row. */
  const addsUp = (c: number, from: number) => {
    let rows = 0;
    let hits = 0;
    for (let row = r.r0; row <= last; row++) {
      const v = num(row, c);
      if (v === null) continue;
      let sum = 0;
      for (let x = from; x < c; x++) sum += num(row, x) ?? 0;
      rows++;
      if (v !== 0 && Math.abs(v - sum) < 0.005) hits++;
    }
    return rows >= 2 && hits * 5 >= rows * 4;
  };
  if (r.c1 - r.c0 <= 64) {
    const first = r.c0 + 1;
    for (let c = first + 2; c <= r.c1; c++) {
      if (!addsUp(c, first) && !(c >= first + 3 && addsUp(c, first + 1))) continue;
      r.c1 = c - 1;
      break;
    }
  }
  while (r.c1 > r.c0 + 1 && isTotal(s.display(r.r0, r.c1))) r.c1--;
  while (r.r1 > r.r0 + 2 && isTotal(s.display(r.r1, r.c0))) r.r1--;
  return r;
}

/** A chart for a selection: a single cell grows to its table (its totals left out); a line for dates or many points, else
 *  bars; one series needs no legend. */
export function suggestChart(s: SheetCells, rect: Rect, filter?: StoredFilter): SheetChartSpec {
  if (!rectInGrid(rect)) throw new ObjectError('invalid rectangle');
  let r = rect.r0 === rect.r1 && rect.c0 === rect.c1 ? withoutTotals(s, currentRegion(s, rect.r0, rect.c0)) : rect;
  const used = s.used();
  r = (used && intersect(used, r)) ?? r;
  const grid = new ChartGrid(s, r, hiddenIn(s, filter, r));
  const seriesIn = grid.defaultOrientation();
  const headers = grid.detectHeaders(seriesIn);
  const labels = grid.detectLabels(seriesIn, headers);
  const data = grid.data(seriesIn, headers, labels);
  const dates = labels && grid.labelIsDate(seriesIn, headers);
  const spec: SheetChartSpec = { type: dates || data.categories.length > 12 ? 'line' : 'bar', range: formatRect(r), seriesIn, headers, labels, legend: data.series.length === 1 ? 'none' : 'bottom' };
  const only = data.series.length === 1 ? data.series[0] : undefined;
  if (only && headers && only.name) spec.title = only.name;
  return spec;
}

/** The table a filter covers when it is turned on at `rect`: a single cell grows to its block of filled cells. */
export function filterRegion(s: SheetCells, rect: Rect): Rect {
  if (!rectInGrid(rect)) throw new ObjectError('invalid rectangle');
  const single = rect.r0 === rect.r1 && rect.c0 === rect.c1;
  const r = single ? currentRegion(s, rect.r0, rect.c0) : rect;
  if (single && r.r0 === r.r1 && r.c0 === r.c1 && isEmpty(s.value(r.r0, r.c0))) throw new ObjectError('Click inside a table to filter it.');
  const used = s.used();
  return (used && intersect(used, r)) ?? r;
}

/** Hidden texts de-duplicated; conditions outside the rectangle, repeated or empty dropped (Rust `set_filter`). */
export function normalizeFilter(f: StoredFilter): StoredFilter {
  if (!rectInGrid(f.rect)) throw new ObjectError('invalid filter range');
  const seen = new Set<number>();
  const cols: SheetFilterColumn[] = [];
  for (const c of f.cols ?? []) {
    if (!Number.isInteger(c.col) || c.col < f.rect.c0 || c.col > f.rect.c1 || seen.has(c.col)) continue;
    seen.add(c.col);
    if ((c.hidden ?? []).length > MAX_FILTER_HIDDEN) throw new ObjectError('too many hidden values');
    const hidden = [...new Set((c.hidden ?? []).filter((t) => typeof t === 'string' && [...t].length <= MAX_FILTER_TEXT))];
    if (hidden.length) cols.push({ col: c.col, hidden });
  }
  cols.sort((a, b) => a.col - b.col);
  return { rect: { ...f.rect }, cols };
}

interface FilterBody {
  first: number;
  last: number;
  conds: { col: number; hidden: Set<string> }[];
}

function filterBody(s: SheetCells, f: StoredFilter): FilterBody | null {
  const used = s.used();
  if (!used) return null;
  const first = f.rect.r0 + 1;
  const last = Math.min(f.rect.r1, used.r1);
  if (first > last) return null;
  return { first, last, conds: f.cols.map((c) => ({ col: c.col, hidden: new Set(c.hidden) })) };
}

function rowHiddenBy(s: SheetCells, r: number, body: FilterBody, skip?: number): boolean {
  return body.conds.some((c) => c.col !== skip && c.hidden.has(s.display(r, c.col)));
}

/** Rows the filter hides, as inclusive runs `[first, last]` (between `from` and `to` when given). */
export function filterHiddenRows(s: SheetCells, f: StoredFilter | undefined, from = 0, to = Number.MAX_SAFE_INTEGER): [number, number][] {
  const body = f ? filterBody(s, f) : null;
  if (!body || !body.conds.length) return [];
  const runs: [number, number][] = [];
  for (let r = Math.max(body.first, from); r <= Math.min(body.last, to); r++) {
    if (!rowHiddenBy(s, r, body)) continue;
    const last = runs[runs.length - 1];
    if (last && last[1] + 1 === r) last[1] = r;
    else runs.push([r, r]);
  }
  return runs;
}

/** Rows of `rect` a chart leaves out: the ones the filter hides. */
function hiddenIn(s: SheetCells, f: StoredFilter | undefined, rect: Rect): [number, number][] {
  return filterHiddenRows(s, f, rect.r0, rect.r1);
}

/** The distinct texts of a filter column: numbers first in order, then text, then empty cells. */
export function columnValues(s: SheetCells, f: StoredFilter, col: number, skipOthers = true): SheetFilterValues {
  if (!Number.isInteger(col) || col < f.rect.c0 || col > f.rect.c1) throw new ObjectError('that column isn’t part of the filter');
  const body = filterBody(s, f);
  if (!body) return { values: [], truncated: false };
  const seen = new Map<string, { count: number; num: number | null }>();
  let truncated = false;
  for (let r = body.first; r <= body.last; r++) {
    if (skipOthers && rowHiddenBy(s, r, body, col)) continue;
    const text = s.display(r, col);
    const e = seen.get(text);
    if (e) e.count++;
    else if (seen.size < MAX_FILTER_VALUES) {
      const v = s.value(r, col);
      seen.set(text, { count: 1, num: isNum(v) ? v : null });
    } else truncated = true;
  }
  const rank = (t: string, num: number | null) => (t === '' ? 2 : num !== null ? 0 : 1);
  const lower = (t: string) => t.toLowerCase();
  const list = [...seen].map(([text, e]) => ({ text, ...e }));
  list.sort((a, b) => {
    const d = rank(a.text, a.num) - rank(b.text, b.num);
    if (d) return d;
    if (a.num !== null && b.num !== null) return a.num - b.num;
    const la = lower(a.text);
    const lb = lower(b.text);
    if (la !== lb) return la < lb ? -1 : 1;
    // Rust's BTreeMap keeps equal-folded texts in byte order.
    return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
  });
  return { values: list.map(({ text, count }) => ({ text, count })), truncated };
}

// ───────────────────────────────────────────────────────────────────────────── structural edits

/** Charts and filter after inserting (`count > 0`) or deleting (`count < 0`) rows or columns at `at`. */
export function rewriteObjects(sheetName: string, charts: SheetChart[] | undefined, filter: StoredFilter | undefined, axis: 'rows' | 'cols', at: number, count: number): { charts?: SheetChart[]; filter?: StoredFilter } {
  const max = axis === 'rows' ? MAX_ROWS : MAX_COLS;
  const rewriteRect = (rect: Rect): Rect | null => {
    const span = axis === 'rows' ? adjustSpan(rect.r0, rect.r1, at, count, max) : adjustSpan(rect.c0, rect.c1, at, count, max);
    if (!span) return null;
    return axis === 'rows' ? { ...rect, r0: span[0], r1: span[1] } : { ...rect, c0: span[0], c1: span[1] };
  };
  const out: { charts?: SheetChart[]; filter?: StoredFilter } = {};
  if (charts?.length) {
    out.charts = charts.map((c) => {
      let anchor = rewriteRect(c.anchor);
      if (!anchor) {
        // All its rows (columns) went: it keeps its size at the edit position.
        if (axis === 'rows') {
          const h = c.anchor.r1 - c.anchor.r0;
          const r0 = Math.min(at, max - 1 - h);
          anchor = { ...c.anchor, r0, r1: r0 + h };
        } else {
          const w = c.anchor.c1 - c.anchor.c0;
          const c0 = Math.min(at, max - 1 - w);
          anchor = { ...c.anchor, c0, c1: c0 + w };
        }
      }
      let range = c.spec.range;
      try {
        const rect = rewriteRect(parseChartRange(range, sheetName));
        range = rect ? formatRect(rect) : REF_ERROR;
      } catch {
        // `#REF!` or another sheet's cells: left as it is.
      }
      return { ...c, anchor, spec: { ...c.spec, range } };
    });
  }
  if (filter) {
    const deleted = (v: number) => count < 0 && v >= at && v < at - count;
    const rect = rewriteRect(filter.rect);
    // The header row went: the filter goes too.
    if (rect && (axis === 'cols' || !deleted(filter.rect.r0))) {
      let cols = filter.cols;
      if (axis === 'cols') {
        cols = cols.flatMap((fc) => {
          if (deleted(fc.col)) return [];
          const next = count > 0 ? (fc.col >= at ? fc.col + count : fc.col) : fc.col >= at - count ? fc.col + count : fc.col;
          return next < max ? [{ ...fc, col: next }] : [];
        });
      }
      out.filter = { rect, cols };
    }
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── xlsx layout

/** Where a chart's parts are on its sheet (for xlsx export): series name cells and value ranges, the categories. */
export interface ChartLayout {
  categories: Rect | null;
  series: { name: { r: number; c: number } | null; values: Rect }[];
}

export function chartLayout(s: SheetCells, sheetName: string, chart: SheetChart): ChartLayout | null {
  let rect: Rect;
  try {
    rect = parseChartRange(chart.spec.range, sheetName);
  } catch {
    return null;
  }
  const used = s.used();
  const part = used ? intersect(used, rect) : null;
  if (!part) return null;
  const grid = new ChartGrid(s, rect);
  const o = chart.spec.seriesIn ?? grid.defaultOrientation();
  const headers = chart.spec.headers ?? grid.detectHeaders(o);
  const labels = chart.spec.labels ?? grid.detectLabels(o, headers);
  const h = headers ? 1 : 0;
  // The same lines as on screen: columns of words are left out.
  const lines = grid.seriesLines(o, h, labels ? 1 : 0).slice(0, MAX_SERIES);
  const series: ChartLayout['series'] = [];
  let categories: Rect | null = null;
  if (o === 'cols') {
    const p0 = rect.r0 + h;
    const p1 = Math.min(part.r1, rect.r0 + h + MAX_CHART_POINTS - 1);
    if (p0 > p1) return null;
    for (const c of lines.map((j) => rect.c0 + j)) if (c <= part.c1) series.push({ name: headers ? { r: rect.r0, c } : null, values: { r0: p0, c0: c, r1: p1, c1: c } });
    if (labels) categories = { r0: p0, c0: rect.c0, r1: p1, c1: rect.c0 };
  } else {
    const p0 = rect.c0 + h;
    const p1 = Math.min(part.c1, rect.c0 + h + MAX_CHART_POINTS - 1);
    if (p0 > p1) return null;
    for (const r of lines.map((j) => rect.r0 + j)) if (r <= part.r1) series.push({ name: headers ? { r, c: rect.c0 } : null, values: { r0: r, c0: p0, r1: r, c1: p1 } });
    if (labels) categories = { r0: rect.r0, c0: p0, r1: rect.r0, c1: p1 };
  }
  return series.length ? { categories, series } : null;
}
