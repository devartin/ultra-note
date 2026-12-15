/**
 * CSV parsing/serialising and cell parsers for imports (§8, §9.16 import hardening: bounded sizes, no formula
 * evaluation, CSV-injection-safe export). Column types are inferred by the port of Rust's `infer_type`
 * (backend/mock/lib/tableImport.ts).
 */

export const IMPORT_MAX_ROWS = 100_000;
export const IMPORT_MAX_COLS = 200;
export const IMPORT_MAX_BYTES = 50 * 1024 * 1024;

export function detectDelimiter(sample: string): string {
  const line = sample.split(/\r?\n/).slice(0, 5).join('\n');
  const cands = [',', ';', '\t', '|'];
  let best = ',';
  let bestN = -1;
  for (const c of cands) {
    let n = 0;
    let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (!q && ch === c) n++;
    }
    if (n > bestN) {
      best = c;
      bestN = n;
    }
  }
  return best;
}

/** RFC 4180-ish parser (quoted fields, doubled quotes, CRLF). */
/** `maxCols` caps each row (default 200); the mock table import passes the Rust reader's 16,384. */
export function parseCsv(
  text: string,
  delimiter = detectDelimiter(text),
  maxRows = IMPORT_MAX_ROWS,
  maxCols = IMPORT_MAX_COLS,
): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') q = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row.slice(0, maxCols));
      row = [];
      if (rows.length > maxRows) break;
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row.slice(0, maxCols));
  }
  return rows;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** `dayFirst`: "3/12/2026" is 3 December (the date format setting's order, as Rust's `parse_date_text_order`). */
export function parseDateInput(s: string, dayFirst = false): { start: string; time: boolean } | null {
  const t = s.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { start: t, time: false };
  if (ISO_DATE_RE.test(t)) {
    const d = new Date(t.replace(' ', 'T'));
    return Number.isFinite(d.getTime()) ? { start: d.toISOString(), time: true } : null;
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    // The setting's order first; the other one when that can't be a date ("26/11/2026" month first).
    let [mo, da] = dayFirst ? [m[2], m[1]] : [m[1], m[2]];
    if (Number(mo) > 12 && Number(da) <= 12) [mo, da] = [da, mo];
    if (Number(mo) < 1 || Number(mo) > 12 || Number(da) < 1 || Number(da) > 31) return null;
    return { start: `${y}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`, time: false };
  }
  const d = new Date(t);
  if (Number.isFinite(d.getTime())) {
    return { start: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, time: false };
  }
  return null;
}

/** Quote a field; neutralise leading = + - @ (CSV injection, §9.16). */
export function csvField(v: string): string {
  let s = v;
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(rows: string[][]): string {
  return '﻿' + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}
