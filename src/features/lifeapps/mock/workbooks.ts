/**
 * Mock-only: Spreadsheet Studio workbooks (§16.5), built from the same manifest the desktop backend uses —
 * `crates/emp-store/lifeapps/spreadsheet-studio.json`, templates `wb_<intent>` — so the browser preview and the
 * desktop app make identical spreadsheets (sheets, cells, names, styles, frozen headers, column widths, conditional
 * formats, tab colours). Rust: `crates/emp-store/src/lifeapps/workbook.rs`.
 *
 * Cell inputs are typed text, as in Rust: formulas start with `=`, "6.5%" is a percent, "2027-01-01" a date (the
 * implied number format is applied, then the template's own styles on top). `{{today}}` is today's ISO date. A sheet's
 * `when` reads the wizard's Structure answer (`answers.structure_output or not answers.structure_count`). Dates (typed ISO
 * dates and `yyyy-mm-dd` styles) show in the workspace's date format (`dateFmt`, Rust `BuildCtx::date_fmt`).
 */
import type { BlockColor, CellStyle, CondFormatRule } from '@/backend/types';
import studio from '../../../../crates/emp-store/lifeapps/spreadsheet-studio.json';
import { autoFormatFor } from '@/features/sheets/engine/calc';
import { BookBuilder } from '@/features/sheets/engine/templates';
import { currencyFormat } from '@/features/sheets/numberEntry';

interface StyleSpec {
  range: string;
  role?: 'input' | 'output' | 'check';
  bold?: boolean;
  italic?: boolean;
  numFmt?: string;
  fill?: string;
  color?: string;
}

interface CondSpec {
  range: string;
  kind: CondFormatRule['kind'];
  op?: CondFormatRule['op'];
  values?: string[];
  formula?: string;
  fill?: string;
  color?: string;
  colors?: string[];
}

interface SheetSpec {
  name: string;
  when?: string;
  color?: string;
  freeze?: [number, number];
  colWidths?: Record<string, number>;
  grid?: { at: string; rows: string[][] }[];
  styles?: StyleSpec[];
  condFormats?: CondSpec[];
  charts?: Parameters<import('@/features/sheets/engine/templates').SheetBuilder['chart']>[0][];
}

interface WorkbookSpec {
  title: string;
  names?: Record<string, string>;
  sheets: SheetSpec[];
}

interface Template {
  key: string;
  kind: string;
  spec: unknown;
}

const TEMPLATES = new Map<string, WorkbookSpec>(
  ((studio as { templates: Template[] }).templates ?? []).filter((t) => t.kind === 'workbook').map((t) => [t.key, t.spec as WorkbookSpec]),
);

/** The manifest's sheet conditions: `answers.structure_<x>` / `answers.structure_count`, `not`, joined by `or`. */
function sheetWanted(when: string | undefined, structure: string[]): boolean {
  if (!when) return true;
  return when.split(/\s+or\s+/).some((term) => {
    const neg = /^not\s+/.test(term.trim());
    const m = /^answers\.structure_(\w+)$/.exec(term.trim().replace(/^not\s+/, ''));
    const v = !m ? false : m[1] === 'count' ? structure.length > 0 : structure.includes(m[1]);
    return neg ? !v : v;
  });
}

function cellAt(a1: string): { r: number; c: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(a1);
  if (!m) throw new Error(`bad cell ${a1}`);
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]) - 1, c: c - 1 };
}

/** The number format templates use for dates; shown in the workspace's date format instead. */
const ISO_DATE_FMT = 'yyyy-mm-dd';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Rust `build::sheet_date_format`: the spreadsheet date format for a `dateFormat` setting. */
export function sheetDateFormat(dateFormat: string | undefined): string {
  return dateFormat === 'mdy' ? 'mm/dd/yyyy' : dateFormat === 'dmy' ? 'dd/mm/yyyy' : dateFormat === 'ymd' ? ISO_DATE_FMT : 'mmm d, yyyy';
}

/** Rust `workspace_fmt`: the template's `yyyy-mm-dd` in the workspace's date format, `currency` / `currency0` in its
 *  currency. */
const workspaceFmt = (f: string, dateFmt: string, currency: string): string =>
  f === ISO_DATE_FMT ? dateFmt : f === 'currency' ? currencyFormat(currency) : f === 'currency0' ? currencyFormat(currency, 0) : f;

function styleOf(st: StyleSpec, dateFmt: string, currency: string): CellStyle {
  const out: CellStyle = {};
  if (st.role) out.role = st.role;
  if (st.bold || st.italic || st.color) out.font = { ...(st.bold ? { b: true } : {}), ...(st.italic ? { i: true } : {}), ...(st.color ? { color: st.color } : {}) };
  if (st.fill) out.fill = st.fill;
  if (st.numFmt) out.numFmt = workspaceFmt(st.numFmt, dateFmt, currency);
  return out;
}

export interface StudioBuildOpts {
  structure: string[];
  today: string;
  /** The spreadsheet date format ([`sheetDateFormat`]); ISO when absent. */
  dateFmt?: string;
  /** The workspace's base currency. */
  currency: string;
}

/** Builds one Studio template into `b`; false when the manifest has no such template. */
export function buildFromManifest(b: BookBuilder, key: string, opts: StudioBuildOpts): boolean {
  const dateFmt = opts.dateFmt ?? ISO_DATE_FMT;
  const spec = TEMPLATES.get(key);
  if (!spec) return false;
  const sheets = spec.sheets.filter((s) => sheetWanted(s.when, opts.structure));
  if (!sheets.length) return false;
  const builders = sheets.map((s) => b.sheet(s.name));
  for (const [name, ref] of Object.entries(spec.names ?? {})) b.name(name, ref);
  sheets.forEach((s, i) => {
    const sh = builders[i];
    for (const g of s.grid ?? []) {
      const at = cellAt(g.at);
      g.rows.forEach((row, dr) =>
        row.forEach((raw, dc) => {
          if (raw === '') return;
          const input = raw.replace(/\{\{\s*today\s*\}\}/g, opts.today);
          const implied = ISO_DATE.test(input.trim()) ? dateFmt : autoFormatFor(input);
          sh.at(at.r + dr, at.c + dc, input, implied ? { numFmt: implied } : undefined);
        }),
      );
    }
    for (const st of s.styles ?? []) sh.styleRange(st.range.includes(':') ? st.range : `${st.range}:${st.range}`, styleOf(st, dateFmt, opts.currency));
    if (s.freeze) sh.freeze(s.freeze[0], s.freeze[1]);
    for (const [col, w] of Object.entries(s.colWidths ?? {})) sh.width(col, w);
    for (const cf of s.condFormats ?? []) {
      const style: CellStyle | undefined = cf.fill || cf.color ? { ...(cf.fill ? { fill: cf.fill } : {}), ...(cf.color ? { font: { color: cf.color } } : {}) } : undefined;
      sh.cf(cf.range, { kind: cf.kind, ...(cf.op ? { op: cf.op } : {}), ...(cf.values ? { values: cf.values } : {}), ...(cf.formula ? { formula: cf.formula } : {}), ...(cf.colors ? { colors: cf.colors } : {}), ...(style ? { style } : {}) });
    }
    for (const ch of s.charts ?? []) sh.chart(ch);
    if (s.color) sh.data.color = s.color as BlockColor;
  });
  return true;
}

/** Builds the workbook for a Spreadsheet Studio intent (Rust `lifeapp_add_workbook` / install: template `wb_<intent>`). */
export function buildForIntent(b: BookBuilder, intent: string, opts: StudioBuildOpts): void {
  if (!buildFromManifest(b, `wb_${intent}`, opts)) buildFromManifest(b, 'wb_blank', opts);
}
