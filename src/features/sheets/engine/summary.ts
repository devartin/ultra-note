/**
 * A summary of a table by one or two of its columns (what a pivot table is mostly used for), made of ordinary formulas
 * on a sheet of its own: it recalculates with the table, grows with new categories and months, can be changed by hand
 * and opens in Excel. Totals come first, so that the lists below and beside them have room to grow.
 */
import type { CellStyle, SheetContent, SheetTableInfo } from '@/backend/types';
import { BORDER_GRAY } from '../palette';
import { cellName, colName, quoteSheet } from './addr';

export type SummaryBy = 'value' | 'month' | 'year';
export interface SummaryAxis {
  /** Column of the table (0 = its first). */
  col: number;
  by: SummaryBy;
}
export interface SummaryPlan {
  rows: SummaryAxis;
  cols: SummaryAxis | null;
  show: 'sum' | 'count' | 'average';
  /** The column that is added up (not used by a count). */
  value: number | null;
}

const MONTH = 'mmm yyyy';
export const monthFormat = MONTH;

/** The cells of a column of the table, the free rows below it included. */
function cellsOf(t: SheetTableInfo, sheet: string, col: number): string {
  const c = colName(t.body.c0 + col);
  return `${quoteSheet(sheet)}!$${c}$${t.body.r0 + 1}:$${c}$${t.body.r1 + 1 + t.room}`;
}

/** The headings of one side, sorted: each value, month or year that occurs. */
function labels(cells: string, by: SummaryBy): string {
  if (by === 'value') return `SORT(UNIQUE(FILTER(${cells},${cells}<>"","")))`;
  const dates = `INT(FILTER(${cells},ISNUMBER(${cells}),0))`;
  return by === 'month' ? `LET(d,${dates},SORT(UNIQUE(d-DAY(d)+1)))` : `LET(d,${dates},SORT(UNIQUE(YEAR(d))))`;
}

/** What makes a row of the table belong to the headings `at`. */
function match(cells: string, by: SummaryBy, at: string): string {
  if (by === 'value') return `${cells},${at}`;
  if (by === 'month') return `${cells},">="&${at},${cells},"<"&EDATE(${at},1)`;
  return `${cells},">="&DATE(${at},1,1),${cells},"<"&DATE(${at}+1,1,1)`;
}

function figure(plan: SummaryPlan, values: string | null, conditions: string): string {
  if (plan.show === 'count' || !values) return `COUNTIFS(${conditions})`;
  return plan.show === 'sum' ? `SUMIFS(${values},${conditions})` : `IFERROR(AVERAGEIFS(${values},${conditions}),"")`;
}

const axisName = (t: SheetTableInfo, a: SummaryAxis) => `${t.columns[a.col]?.name ?? ''}${a.by === 'month' ? ' (month)' : a.by === 'year' ? ' (year)' : ''}`;

export function summaryTitle(t: SheetTableInfo, plan: SummaryPlan): string {
  const what = plan.show === 'count' ? 'Rows' : `${plan.show === 'sum' ? 'Total' : 'Average'} ${t.columns[plan.value ?? 0]?.name ?? ''}`;
  return `${what} by ${axisName(t, plan.rows)}${plan.cols ? ` and ${axisName(t, plan.cols)}` : ''}`;
}

interface Parts {
  rowLabels: string;
  colLabels: string | null;
  /** Given what stands for the headings of the rows and columns. */
  grand: string;
  byRow: (r: string) => string;
  byCol: (c: string) => string;
  both: (r: string, c: string) => string;
}

function parts(t: SheetTableInfo, sheet: string, plan: SummaryPlan): Parts {
  const r = cellsOf(t, sheet, plan.rows.col);
  const c = plan.cols ? cellsOf(t, sheet, plan.cols.col) : null;
  const v = plan.show === 'count' || plan.value === null ? null : cellsOf(t, sheet, plan.value);
  const counted = plan.rows.by === 'value' ? `COUNTA(${r})` : `COUNT(${r})`;
  return {
    rowLabels: labels(r, plan.rows.by),
    colLabels: c && plan.cols ? `TRANSPOSE(${labels(c, plan.cols.by)})` : null,
    grand: !v ? counted : plan.show === 'sum' ? `SUM(${v})` : `IFERROR(AVERAGE(${v}),"")`,
    byRow: (at) => figure(plan, v, match(r, plan.rows.by, at)),
    byCol: (at) => figure(plan, v, match(c ?? r, plan.cols?.by ?? 'value', at)),
    both: (a, b) => figure(plan, v, `${match(r, plan.rows.by, a)},${match(c ?? r, plan.cols?.by ?? 'value', b)}`),
  };
}

const labelFormat = (t: SheetTableInfo, a: SummaryAxis): string | undefined => (a.by === 'month' ? MONTH : a.by === 'year' ? '0' : t.columns[a.col]?.numFmt);

/** The number format of the figures: the summed column's own, two decimals for an average without one. */
export function figureFormat(t: SheetTableInfo, plan: SummaryPlan): string {
  if (plan.show === 'count' || plan.value === null) return '#,##0';
  return t.columns[plan.value]?.numFmt ?? '#,##0.00';
}

/** The new sheet. `gridRows`/`gridCols`: how far the formats of growing lists reach. */
export function summarySheet(t: SheetTableInfo, sheet: string, plan: SummaryPlan): SheetContent {
  const p = parts(t, sheet, plan);
  const TOP = 3;
  const cells: SheetContent['cells'] = [];
  const put = (row: number, col: number, input: string, style?: CellStyle) => cells.push({ row, col, input, ...(style ? { style } : {}) });
  const fig = figureFormat(t, plan);
  const bold = { font: { b: true } };
  const under = { b: { style: 'thin' as const, color: BORDER_GRAY } };
  const rowsAt = `${cellName(TOP + 2, 0)}#`;
  const totalsAt = `${cellName(TOP + 2, 1)}#`;
  const colsAt = `${cellName(TOP, 2)}#`;
  put(0, 0, summaryTitle(t, plan), { font: { b: true, size: 16 } });
  if (plan.show === 'sum') {
    const grand = cellName(TOP + 1, 1);
    put(1, 0, `=IF(ABS(SUM(${totalsAt})-${grand})<0.005,"Adds up to the total of the table","Without "&TEXT(${grand}-SUM(${totalsAt}),"#,##0.00")&" on rows that have no "&${JSON.stringify(t.columns[plan.rows.col]?.name ?? '').replace(/\\"/g, '""')})`, { font: { i: true } });
  }
  put(TOP, 0, axisName(t, plan.rows), { ...bold, border: under });
  put(TOP, 1, plan.show === 'average' ? 'Overall' : 'Total', { ...bold, align: { h: 'right' }, border: under });
  put(TOP + 1, 0, plan.show === 'average' ? 'Overall' : 'Total', bold);
  put(TOP + 1, 1, `=${p.grand}`, { ...bold, numFmt: fig });
  const rowFmt = labelFormat(t, plan.rows);
  put(TOP + 2, 0, `=${p.rowLabels}`, { align: { h: 'left' }, ...(rowFmt ? { numFmt: rowFmt } : {}) });
  put(TOP + 2, 1, `=${p.byRow(rowsAt)}`, { numFmt: fig });
  if (plan.cols && p.colLabels) {
    const colFmt = labelFormat(t, plan.cols);
    put(TOP, 2, `=${p.colLabels}`, { ...bold, align: { h: 'right' }, border: under, ...(colFmt ? { numFmt: colFmt } : {}) });
    put(TOP + 1, 2, `=${p.byCol(colsAt)}`, { ...bold, numFmt: fig });
    put(TOP + 2, 2, `=${p.both(rowsAt, colsAt)}`, { numFmt: fig });
  }
  return { cells, colWidths: [[0, 200], [1, 120]], frozen: [TOP + 1, plan.cols ? 2 : 1] };
}

/** The same figures as single formulas, for the preview: nothing is written to the spreadsheet. */
export function previewFormulas(t: SheetTableInfo, sheet: string, plan: SummaryPlan): { rows: string; cols: string | null; grand: string; byRow: string; byCol: string | null; both: string | null } {
  const p = parts(t, sheet, plan);
  return {
    rows: `=${p.rowLabels}`,
    cols: p.colLabels ? `=${p.colLabels}` : null,
    grand: `=${p.grand}`,
    byRow: `=LET(r_,${p.rowLabels},${p.byRow('r_')})`,
    byCol: p.colLabels ? `=LET(c_,${p.colLabels},${p.byCol('c_')})` : null,
    both: p.colLabels ? `=LET(r_,${p.rowLabels},c_,${p.colLabels},${p.both('r_', 'c_')})` : null,
  };
}

/** The first guess: a text column with few different values down, a date by month across, the last number column added up. */
export function firstPlan(t: SheetTableInfo): SummaryPlan {
  const at = (ok: (c: SheetTableInfo['columns'][number]) => boolean) => t.columns.findIndex(ok);
  const rowsSeen = Math.min(1000, t.body.r1 - t.body.r0 + 1);
  const text = at((c) => c.kind === 'text' && c.distinct <= Math.max(3, rowsSeen / 2));
  const date = at((c) => c.kind === 'date');
  const money = t.columns.map((c) => c.kind).lastIndexOf('number');
  const first = text >= 0 ? text : date >= 0 ? date : Math.max(0, at((c) => c.kind === 'text'));
  return {
    rows: { col: first, by: t.columns[first]?.kind === 'date' ? 'month' : 'value' },
    cols: text >= 0 && date >= 0 ? { col: date, by: 'month' } : null,
    show: money >= 0 ? 'sum' : 'count',
    value: money >= 0 ? money : null,
  };
}

/** The rows of an evaluated formula: a grid of plain values from either backend. */
export function gridOf(value: unknown): (string | number | boolean | null)[][] {
  type Plain = string | number | boolean | null;
  const plain = (v: unknown): Plain => {
    if (v && typeof v === 'object' && 't' in v) {
      const x = v as { t: string; v?: unknown };
      return x.t === '0' ? null : ((x.v as Plain) ?? null);
    }
    return (v as Plain) ?? null;
  };
  if (Array.isArray(value)) return value.map((r) => (Array.isArray(r) ? r.map(plain) : [plain(r)]));
  if (value && typeof value === 'object' && 't' in value) {
    const a = (value as { v?: { rows?: number; cols?: number; data?: unknown[] } }).v;
    if (a && typeof a === 'object' && Array.isArray(a.data) && a.cols) return Array.from({ length: a.rows ?? 0 }, (_, r) => a.data!.slice(r * a.cols!, (r + 1) * a.cols!).map(plain));
  }
  return [[plain(value)]];
}
