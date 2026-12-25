/**
 * What a person means when they type, for the browser mock: percentages in percent cells, codes that keep their zeros,
 * the format a formula takes from the cells it reads, and totals that take in the row added above them. A port of
 * `emp-sheets` `workbook/entry.rs`; same rules.
 */
import type { Rect } from '@/backend/types';
import { rectName } from './addr';
import { implicitFormat, parseLiteral, type Calc } from './calc';
import { isDateFormat } from './numfmt';
import { parseFormula, type Node } from './parser';
import { bareFormat, isPercentFormat, percentText } from './percent';
import { isFormula } from './refs';
import { parseDateWith, parseNumberText, serialToDate, type DateRules } from './values';

const digits = (t: string): boolean => /^\d+$/.test(t);

/** Digits a number would lose: a leading zero (a ZIP code), or more than 15 of them (a card number). */
export function keepAsText(field: string): boolean {
  const t = field.trim();
  return digits(t) && (t.length > 15 || (t.length > 1 && t.startsWith('0')));
}

/** For `a/b/yyyy` dates that read only one way: day first (true) or month first (false). */
export function dayOrder(field: string): boolean | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(?:\d{2}|\d{4})(?:[ T].*)?$/.exec(field.trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a > 12 && a <= 31 && b >= 1 && b <= 12) return true;
  if (b > 12 && b <= 31 && a >= 1 && a <= 12) return false;
  return null;
}

/** How whole columns of imported or pasted text are read: codes stay text together, dates in the order they show. */
export class ColumnRules {
  private readonly cols: { codes: boolean; dayFirst: boolean; monthFirst: boolean }[] = [];

  constructor(rows: string[][]) {
    for (const row of rows)
      row.forEach((field, c) => {
        const codes = keepAsText(field);
        const order = dayOrder(field);
        if (!codes && order === null) return;
        const rule = (this.cols[c] ??= { codes: false, dayFirst: false, monthFirst: false });
        rule.codes ||= codes;
        if (order === true) rule.dayFirst = true;
        if (order === false) rule.monthFirst = true;
      });
  }

  isCode(col: number, field: string): boolean {
    return !!this.cols[col]?.codes && digits(field.trim());
  }

  dates(col: number, rules: DateRules): DateRules {
    const r = this.cols[col];
    return r && r.dayFirst !== r.monthFirst ? { ...rules, dayFirst: r.dayFirst } : rules;
  }
}

/** What typed or pasted text is stored as, and the number format it asks for. A date whose text alone doesn't say which
 *  day it is (`3/4/2026`, `Jan 5`) is stored as that day, so a later change of the date setting can't move it. */
export function readTyped(input: string, rules: DateRules): { input: string; numFmt?: string } {
  if (isFormula(input) || input.startsWith("'") || parseNumberText(input)) return { input };
  const d = parseDateWith(input, rules);
  if (!d || !(/^\d{1,2}[/-]\d{1,2}[/-]/.test(input.trim()) || !/\d{4}/.test(input) || d.fmt === 'mmm yyyy') || d.n < 1) return { input };
  return { input: serialText(d.n), numFmt: d.fmt };
}

/** A date serial as it is edited (`2026-04-03`, with the time when it has one); a time of day as `15:30`. */
export function serialText(n: number): string {
  const p = (x: number) => String(x).padStart(2, '0');
  const secs = Math.round((n - Math.floor(n)) * 86_400) % 86_400;
  const [h, m, s] = [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60];
  if (n >= 0 && n < 1) return `${p(h)}:${p(m)}${s ? `:${p(s)}` : ''}`;
  const d = serialToDate(n);
  const day = `${String(d.y).padStart(4, '0')}-${p(d.m)}-${p(d.d)}`;
  return secs ? `${day}T${p(h)}:${p(m)}:${p(s)}` : day;
}

/** The text of a cell as it is edited: a percent cell gives a percentage, a date cell its date (Rust `input_text`). */
export function editText(calc: Calc, sheetId: string, r: number, c: number): string {
  const input = calc.input(sheetId, r, c);
  if (!input || isFormula(input) || input.startsWith("'")) return input;
  const fmt = calc.style(calc.styleAt(sheetId, r, c)).numFmt;
  if (!fmt) return input;
  const v = parseLiteral(input);
  if (typeof v !== 'number') return input;
  if (isPercentFormat(fmt)) return percentText(v);
  if (isDateFormat(fmt) && v >= 0) return serialText(v);
  return input;
}

// ───────────────────────────────────────────────────────────── the format of a formula

type Kind = 'date' | 'time' | 'money' | 'percent' | 'number';
interface Look {
  kind: Kind;
  code: string;
}

function lookOf(code: string | undefined): Look | null {
  const c = code?.trim();
  if (!c || /^general$/i.test(c) || c === '@') return null;
  if (isDateFormat(c)) return { kind: /[yd]/i.test(bareFormat(c)) || !/[hs]/i.test(c) ? 'date' : 'time', code: c };
  if (isPercentFormat(c)) return { kind: 'percent', code: c };
  return { kind: /[$€£¥₹₩₽₺₪฿₫]/.test(c) ? 'money' : 'number', code: c };
}

const isDate = (l: Look | null): boolean => l?.kind === 'date' || l?.kind === 'time';
const noDate = (l: Look | null): Look | null => (l?.kind === 'date' ? null : l);

function literal(n: Node | undefined): number | null {
  if (n?.k === 'num') return n.v;
  if (n?.k === 'un' && n.op === '-') {
    const v = literal(n.a);
    return v === null ? null : -v;
  }
  return null;
}

/** The format a typed formula takes from the cells it reads when its own cell has none (Rust `inferred_format`). */
export function inferredFormat(calc: Calc, sheetId: string, input: string): string | undefined {
  let ast: Node;
  try {
    ast = parseFormula(input);
  } catch {
    return undefined;
  }
  if (implicitFormat(ast)) return undefined;

  const target = (n: Extract<Node, { k: 'ref' }>) => (n.ref.sheet ? calc.sheetByName(n.ref.sheet)?.id : sheetId);
  const cellLook = (sid: string, r: number, c: number): Look | null => {
    const own = lookOf(calc.style(calc.cellView(sid, r, c)?.s ?? calc.styleAt(sid, r, c)).numFmt);
    if (own) return own;
    const f = calc.input(sid, r, c);
    if (!isFormula(f)) return null;
    try {
      return lookOf(implicitFormat(parseFormula(f)));
    } catch {
      return null;
    }
  };
  /** The look of the first number in a range (headings are passed over). */
  const rectLook = (sid: string, rect: Rect): Look | null => {
    const first = calc.cellsIn(sid, rect).find((v) => v.k === 1);
    return first ? cellLook(sid, first.r, first.c) : null;
  };
  const refLook = (n: Extract<Node, { k: 'ref' }>): Look | null => {
    const sid = target(n);
    if (!sid) return null;
    const { r0, c0, r1, c1 } = n.ref.rect;
    return r0 === r1 && c0 === c1 ? cellLook(sid, r0, c0) : rectLook(sid, n.ref.rect);
  };
  /** A lookup's column: the whole of a single row or column, or the table's `nth`. */
  const columnLook = (n: Node | undefined, nth: number | null): Look | null => {
    if (n?.k !== 'ref') return null;
    const { rect } = n.ref;
    if (rect.c0 === rect.c1 || rect.r0 === rect.r1) return refLook(n);
    if (nth === null || !Number.isInteger(nth) || nth < 1 || nth > rect.c1 - rect.c0 + 1) return null;
    const sid = target(n);
    const c = rect.c0 + nth - 1;
    return sid ? rectLook(sid, { ...rect, c0: c, c1: c }) : null;
  };
  const look = (n: Node | undefined, depth: number): Look | null => {
    if (!n || depth > 16) return null;
    const sub = (x: Node | undefined) => (x?.k === 'ref' ? refLook(x) : look(x, depth + 1));
    switch (n.k) {
      case 'un': {
        const l = look(n.a, depth + 1);
        return n.op === '-' && isDate(l) ? null : l;
      }
      case 'ref':
        return n.ref.rect.r0 === n.ref.rect.r1 || n.ref.rect.c0 === n.ref.rect.c1 ? refLook(n) : null;
      case 'name': {
        const d = calc.resolveName(n.name);
        return d ? rectLook(d.sheetId, d.rect) : null;
      }
      case 'bin': {
        const a = look(n.a, depth + 1);
        const b = look(n.b, depth + 1);
        if (n.op === '+' || n.op === '-') {
          if (isDate(a) && isDate(b)) {
            if (a!.kind === 'time' && b!.kind === 'time') return a;
            // Between two dates lie days: a plain number.
            if (n.op === '-') return null;
            return b!.kind === 'time' ? a : a!.kind === 'time' ? b : null;
          }
          if (isDate(a)) return a;
          if (isDate(b)) return n.op === '+' ? b : null;
          return b?.kind === 'money' && a?.kind !== 'money' ? b : (a ?? b);
        }
        if (n.op === '*') {
          if (a?.kind === 'money' || b?.kind === 'money') return a?.kind === 'money' && b?.kind === 'money' ? null : a?.kind === 'money' ? a : b;
          // Half of 50% is a percentage; 50% of three is a number.
          if (a?.kind === 'percent' && (b?.kind === 'percent' || literal(n.b) !== null)) return a;
          if (b?.kind === 'percent' && literal(n.a) !== null) return b;
          return null;
        }
        if (n.op === '/') {
          if (a?.kind === 'money') return b?.kind === 'money' ? null : a;
          return a?.kind === 'percent' && literal(n.b) !== null ? a : null;
        }
        return null;
      }
      case 'call': {
        const own = implicitFormat(n);
        if (own) return lookOf(own);
        const [x, y, z] = n.args;
        switch (n.name.toUpperCase()) {
          case 'SUM':
            return noDate(firstOf(n.args, sub));
          case 'MIN':
          case 'MAX':
          case 'AVERAGE':
          case 'MEDIAN':
            return firstOf(n.args, sub);
          case 'SUMIFS':
            return noDate(sub(x));
          case 'AVERAGEIFS':
          case 'MINIFS':
          case 'MAXIFS':
          case 'LARGE':
          case 'SMALL':
          case 'ABS':
          case 'ROUND':
          case 'ROUNDUP':
          case 'ROUNDDOWN':
          case 'MROUND':
          case 'IFERROR':
          case 'IFNA':
            return sub(x);
          // What a loan costs or an investment is worth is money: cents, never eleven decimals.
          case 'PMT':
          case 'IPMT':
          case 'PPMT':
          case 'PV':
          case 'FV':
          case 'NPV':
          case 'XNPV':
          case 'CUMIPMT':
          case 'CUMPRINC':
          case 'SLN':
          case 'SYD':
          case 'DB':
          case 'DDB':
            return n.args.map(sub).find((l) => l?.kind === 'money') ?? lookOf('#,##0.00');
          case 'IRR':
          case 'XIRR':
          case 'MIRR':
          case 'RATE':
          case 'EFFECT':
          case 'NOMINAL':
            return lookOf('0.00%');
          case 'SUMIF':
            return noDate(sub(z ?? x));
          case 'AVERAGEIF':
            return sub(z ?? x);
          case 'SUBTOTAL': {
            const f = literal(x);
            return f === null || [2, 3, 102, 103].includes(f) ? null : noDate(sub(y));
          }
          case 'IF':
            return sub(y) ?? sub(z);
          case 'IFS':
            return sub(y);
          case 'XLOOKUP':
            return columnLook(z, null);
          case 'VLOOKUP':
            return columnLook(y, literal(z));
          case 'INDEX':
            return columnLook(x, literal(z));
          default:
            return null;
        }
      }
      default:
        return null;
    }
  };
  return look(ast, 0)?.code;
}

function firstOf(args: Node[], look: (n: Node) => Look | null): Look | null {
  for (const a of args) {
    const l = look(a);
    if (l) return l;
  }
  return null;
}

// ───────────────────────────────────────────────────────────── totals

/** A number typed into the empty cell between a list and its total belongs to the list: the total below it (or to its
 *  right) grows by that one cell (Rust `extended_total`). */
export function extendedTotal(calc: Calc, sheetId: string, r: number, c: number): { r: number; c: number; input: string } | null {
  if (calc.input(sheetId, r, c) !== '') return null;
  const grown = (tr: number, tc: number, down: boolean) => {
    const f = calc.input(sheetId, tr, tc);
    const m = /^=(SUM|AVERAGE|COUNT|COUNTA|MIN|MAX)\(([A-Za-z]{1,3}\d+:[A-Za-z]{1,3}\d+)\)$/i.exec(f);
    if (!m) return null;
    let ast: Node;
    try {
      ast = parseFormula(f);
    } catch {
      return null;
    }
    const ref = ast.k === 'call' ? ast.args[0] : undefined;
    if (ref?.k !== 'ref') return null;
    const { r0, c0, r1, c1 } = ref.ref.rect;
    const fits = down ? c0 === c && c1 === c && r0 < r1 && r1 + 1 === r : r0 === r && r1 === r && c0 < c1 && c1 + 1 === c;
    return fits ? { r: tr, c: tc, input: `=${m[1]}(${rectName({ r0, c0, r1: r, c1: c })})` } : null;
  };
  return grown(r + 1, c, true) ?? grown(r, c + 1, false);
}
