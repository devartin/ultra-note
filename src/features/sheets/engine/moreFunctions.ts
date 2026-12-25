/**
 * Functions that files from Excel and people from Google Sheets bring along (Rust `functions/more.rs`), for the browser
 * backend. The table registers itself in functions.ts.
 */
import { Arr, Err, ERR, isArr, isErr, toNum, toStr, type Scalar, type V } from './values';

export interface MoreCtx {
  sheetId: string;
  sheetPosition?: (idOrName: string) => number;
  formulaAt?: (sheetId: string, r: number, c: number) => string | null;
}
type Fn = (args: V[], cx: MoreCtx) => V;
type Row = [category: string, signature: string, description: string, example: string, fn: Fn, opts: { min: number; max: number }];

const one = (v: V | undefined): Scalar => (v === undefined ? null : isArr(v) ? v.get(0, 0) : v);
const arrOf = (v: V | undefined): Arr => (isArr(v as V) ? (v as Arr) : Arr.of([[one(v)]]));
const sumOf = (v: number[]) => v.reduce((s, x) => s + x, 0);
const meanOf = (v: number[]) => sumOf(v) / v.length;

/** The numbers of all arguments; an error among them comes back as it is. */
function numbers(args: V[]): number[] | Err {
  const out: number[] = [];
  for (const a of args) {
    if (isArr(a)) {
      for (const x of a.v) {
        if (isErr(x)) return x;
        if (typeof x === 'number') out.push(x);
      }
    } else if (a !== undefined && a !== null) {
      const n = toNum(a as Scalar);
      if (isErr(n)) return n;
      out.push(n);
    }
  }
  return out;
}
function onNums(a: V[], fn: (v: number[]) => V): V {
  const v = numbers(a);
  return isErr(v) ? v : v.length ? fn(v) : ERR.num;
}
/** Texts of scalar arguments. */
function onText(a: (V | undefined)[], fn: (t: string[]) => V): V {
  const out: string[] = [];
  for (const x of a) {
    const s = one(x);
    if (isErr(s)) return s;
    out.push(toStr(s) as string);
  }
  return fn(out);
}
function numAt(a: V[], i: number, dflt: number): number | Err {
  return a[i] === undefined ? dflt : toNum(one(a[i]));
}

const variance = (a: V[], fn: (v: number) => number): V => {
  const v = numbers(a);
  return isErr(v) ? v : v.length ? fn(sumOf(v.map((x) => (x - meanOf(v)) ** 2)) / v.length) : ERR.div0;
};

const percentRank: Fn = (a) => {
  const x = numAt(a, 1, 0);
  const d = numAt(a, 2, 3);
  if (isErr(x)) return x;
  if (isErr(d) || d < 1) return ERR.num;
  return onNums([a[0]], (v) => {
    const s = [...v].sort((p, q) => p - q);
    if (x < s[0] || x > s[s.length - 1]) return ERR.na;
    if (s.length === 1) return 1;
    const below = s.filter((n) => n < x).length;
    let rank = below / (s.length - 1);
    if (s[below] !== x) {
      const [p, q] = [s[below - 1], s[below]];
      const from = s.filter((n) => n < p).length;
      rank = (from + ((x - p) / (q - p)) * (below - from)) / (s.length - 1);
    }
    const ten = 10 ** Math.min(15, Math.trunc(d));
    return Math.floor(rank * ten + 1e-9) / ten;
  });
};

const frequency: Fn = (a) => {
  const data = numbers([a[0]]);
  const bins = numbers([a[1]]);
  if (isErr(data)) return data;
  if (isErr(bins)) return bins;
  const order = bins.map((_, i) => i).sort((x, y) => bins[x] - bins[y] || x - y);
  const counts = new Array<number>(bins.length + 1).fill(0);
  for (const d of data) counts[order.find((i) => bins[i] >= d) ?? bins.length]++;
  return Arr.of(counts.map((n) => [n]));
};

const trimMean: Fn = (a) => {
  const p = numAt(a, 1, 0);
  if (isErr(p)) return p;
  if (p < 0 || p >= 1) return ERR.num;
  return onNums([a[0]], (v) => {
    const cut = Math.floor((v.length * p) / 2 + 1e-9);
    return meanOf([...v].sort((x, y) => x - y).slice(cut, v.length - cut));
  });
};

const skew: Fn = (a) => {
  const v = numbers(a);
  if (isErr(v)) return v;
  const n = v.length;
  if (n < 3) return ERR.div0;
  const m = meanOf(v);
  const s = Math.sqrt(sumOf(v.map((x) => (x - m) ** 2)) / (n - 1));
  return s === 0 ? ERR.div0 : (n / ((n - 1) * (n - 2))) * sumOf(v.map((x) => ((x - m) / s) ** 3));
};

const countUnique: Fn = (a) => {
  const seen = new Set<string>();
  for (const x of a.flatMap((v) => (isArr(v) ? v.v : [v as Scalar]))) {
    if (isErr(x)) return x;
    if (x === null || x === undefined || x === '') continue;
    seen.add(`${typeof x}${x}`);
  }
  return seen.size;
};

function pattern(src: string, flags = 'u'): RegExp | null {
  try {
    // Inline `(?i)` as Rust and Sheets write it.
    const any = /^\(\?i\)/.test(src);
    return new RegExp(any ? src.slice(4) : src, any && !flags.includes('i') ? `${flags}i` : flags);
  } catch {
    return null;
  }
}
const regexTest: Fn = (a) => {
  const any = numAt(a, 2, 0);
  if (isErr(any)) return any;
  return onText([a[0], a[1]], ([t, p]) => pattern(p, any === 1 ? 'iu' : 'u')?.test(t) ?? ERR.value);
};
const regexExtract: Fn = (a) =>
  onText([a[0], a[1]], ([t, p]) => {
    const re = pattern(p);
    if (!re) return ERR.value;
    const m = re.exec(t);
    return m ? (m.length > 1 ? (m[1] ?? '') : m[0]) : ERR.na;
  });
const regexReplace: Fn = (a) =>
  onText([a[0], a[1], a[2]], ([t, p, by]) => {
    const re = pattern(p, 'gu');
    return re ? t.replace(re, (...m: unknown[]) => by.replace(/\$(\d+)/g, (_, n: string) => (Number(n) === 0 ? String(m[0]) : typeof m[Number(n)] === 'string' && Number(n) < m.length - 2 ? (m[Number(n)] as string) : ''))) : ERR.value;
  });

const split: Fn = (a) => {
  const flag = (i: number) => (a[i] === undefined ? true : !!one(a[i]));
  return onText([a[0], a[1]], ([t, d]) => {
    if (!t || !d) return ERR.value;
    let parts = [t];
    for (const by of flag(2) ? [...d] : [d]) parts = parts.flatMap((p) => p.split(by));
    if (flag(3)) parts = parts.filter((p) => p !== '');
    if (!parts.length) return ERR.na;
    return Arr.of([parts.map((p) => (/^[-.\d]/.test(p.trim()) && Number.isFinite(Number(p.trim())) ? Number(p.trim()) : p))]);
  });
};
const join: Fn = (a) => onText([a[0]], ([d]) => {
  const parts = a.slice(1).flatMap((v) => arrOf(v).v);
  const bad = parts.find(isErr);
  return bad ?? parts.map((p) => toStr(p) as string).join(d);
});

function listOf(a: V[], down: boolean): V {
  const arr = arrOf(a[0]);
  const ignore = numAt(a, 1, 0);
  if (isErr(ignore)) return ignore;
  const byCol = !!one(a[2]);
  const out: Scalar[] = [];
  for (let i = 0; i < (byCol ? arr.cols : arr.rows); i++)
    for (let j = 0; j < (byCol ? arr.rows : arr.cols); j++) {
      const v = byCol ? arr.get(j, i) : arr.get(i, j);
      if ((ignore === 1 || ignore === 3) && v === null) continue;
      if ((ignore === 2 || ignore === 3) && isErr(v)) continue;
      out.push(v);
    }
  if (!out.length) return ERR.calc;
  return Arr.of(down ? out.map((v) => [v]) : [out]);
}
const padOf = (a: V[], i: number): Scalar => (a[i] === undefined ? ERR.na : one(a[i]));

function wrap(a: V[], rows: boolean): V {
  const arr = arrOf(a[0]);
  const n = numAt(a, 1, 1);
  if (isErr(n)) return n;
  if (arr.rows > 1 && arr.cols > 1) return ERR.value;
  const by = Math.trunc(n);
  if (by < 1) return ERR.num;
  const lines = Math.ceil(arr.v.length / by);
  const at = (i: number) => (i < arr.v.length ? arr.v[i] : padOf(a, 2));
  return Arr.of(rows ? Array.from({ length: lines }, (_, r) => Array.from({ length: by }, (_x, c) => at(r * by + c))) : Array.from({ length: by }, (_, r) => Array.from({ length: lines }, (_x, c) => at(c * by + r))));
}

const expand: Fn = (a) => {
  const arr = arrOf(a[0]);
  const rows = numAt(a, 1, arr.rows);
  const cols = numAt(a, 2, arr.cols);
  if (isErr(rows)) return rows;
  if (isErr(cols)) return cols;
  if (rows < arr.rows || cols < arr.cols) return ERR.value;
  if (rows * cols > 1_000_000) return ERR.num;
  return Arr.of(Array.from({ length: Math.trunc(rows) }, (_, r) => Array.from({ length: Math.trunc(cols) }, (_x, c) => (r < arr.rows && c < arr.cols ? arr.get(r, c) : padOf(a, 3)))));
};

const mmult: Fn = (a) => {
  const [x, y] = [arrOf(a[0]), arrOf(a[1])];
  for (const v of [...x.v, ...y.v]) if (typeof v !== 'number') return isErr(v) ? v : ERR.value;
  if (x.cols !== y.rows) return ERR.value;
  return Arr.of(Array.from({ length: x.rows }, (_, r) => Array.from({ length: y.cols }, (_x, c) => sumOf(Array.from({ length: x.cols }, (_y, i) => (x.get(r, i) as number) * (y.get(i, c) as number))))));
};

const base: Fn = (a) => {
  const [n, radix, min] = [numAt(a, 0, 0), numAt(a, 1, 10), numAt(a, 2, 0)];
  for (const v of [n, radix, min]) if (isErr(v)) return v;
  const [x, r, m] = [n, radix, min].map((v) => Math.trunc(v as number));
  return x < 0 || x >= 2 ** 53 || r < 2 || r > 36 || m < 0 || m > 255 ? ERR.num : x.toString(r).toUpperCase().padStart(m, '0');
};
function fromDec(a: V[], radix: number): V {
  const [n, places] = [numAt(a, 0, 0), numAt(a, 1, 0)];
  if (isErr(n)) return n;
  if (isErr(places)) return places;
  const x = Math.trunc(n);
  const p = Math.trunc(places);
  const all = radix ** 10;
  if (x < -all / 2 || x >= all / 2 || p < 0 || p > 10) return ERR.num;
  const t = (x < 0 ? all + x : x).toString(radix).toUpperCase();
  return x >= 0 && p > 0 && t.length > p ? ERR.num : t.padStart(x < 0 ? 0 : p, '0');
}
function toDec(a: V[], radix: number): V {
  return onText([a[0]], ([raw]) => {
    const t = raw.trim();
    if (!t) return 0;
    if (t.length > 10 || !(radix === 2 ? /^[01]+$/ : /^[0-9a-f]+$/i).test(t)) return ERR.num;
    const n = parseInt(t, radix);
    const all = radix ** 10;
    return n >= all / 2 ? n - all : n;
  });
}
const NUMERALS: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const roman: Fn = (a) => {
  const v = numAt(a, 0, 0);
  if (isErr(v)) return v;
  let n = Math.trunc(v);
  if (n < 0 || n > 3999) return ERR.value;
  let out = '';
  for (const [x, s] of NUMERALS)
    while (n >= x) {
      out += s;
      n -= x;
    }
  return out;
};

/** Unit: what it measures, and how many of the base unit it is (Rust `UNITS`). */
const UNITS: Record<string, [number, number]> = {
  'm': [0, 1],
  'km': [0, 1000],
  'cm': [0, 0.01],
  'mm': [0, 0.001],
  'um': [0, 1e-06],
  'nm': [0, 1e-09],
  'in': [0, 0.0254],
  'ft': [0, 0.3048],
  'yd': [0, 0.9144],
  'mi': [0, 1609.344],
  'Nmi': [0, 1852],
  'ly': [0, 9460730472580800.0],
  'g': [1, 1],
  'kg': [1, 1000],
  'mg': [1, 0.001],
  'lbm': [1, 453.59237],
  'ozm': [1, 28.349523125],
  'stone': [1, 6350.29318],
  'ton': [1, 907184.74],
  't': [1, 1000000.0],
  'l': [2, 1],
  'L': [2, 1],
  'lt': [2, 1],
  'ml': [2, 0.001],
  'cl': [2, 0.01],
  'dl': [2, 0.1],
  'gal': [2, 3.785411784],
  'uk_gal': [2, 4.54609],
  'qt': [2, 0.946352946],
  'pt': [2, 0.473176473],
  'cup': [2, 0.2365882365],
  'oz': [2, 0.0295735295625],
  'tbs': [2, 0.01478676478125],
  'tsp': [2, 0.00492892159375],
  'm3': [2, 1000],
  'ft3': [2, 28.316846592],
  'sec': [3, 1],
  's': [3, 1],
  'ms': [3, 0.001],
  'mn': [3, 60],
  'min': [3, 60],
  'hr': [3, 3600],
  'day': [3, 86400],
  'd': [3, 86400],
  'yr': [3, 31557600],
  'm2': [4, 1],
  'km2': [4, 1000000.0],
  'cm2': [4, 0.0001],
  'ha': [4, 10000.0],
  'ar': [4, 100],
  'uk_acre': [4, 4046.8564224],
  'us_acre': [4, 4046.872609874252],
  'ft2': [4, 0.09290304],
  'in2': [4, 0.00064516],
  'yd2': [4, 0.83612736],
  'mi2': [4, 2589988.110336],
  'J': [5, 1],
  'kJ': [5, 1000],
  'cal': [5, 4.1868],
  'kcal': [5, 4186.8],
  'Wh': [5, 3600],
  'kWh': [5, 3600000.0],
  'BTU': [5, 1055.05585262],
  'W': [6, 1],
  'kW': [6, 1000],
  'MW': [6, 1000000.0],
  'HP': [6, 745.6998715822702],
  'm/s': [7, 1],
  'm/hr': [7, 0.0002777777777777778],
  'km/h': [7, 0.2777777777777778],
  'km/hr': [7, 0.2777777777777778],
  'mph': [7, 0.44704],
  'kn': [7, 0.5144444444444445],
  'Pa': [8, 1],
  'hPa': [8, 100],
  'kPa': [8, 1000],
  'bar': [8, 100000.0],
  'atm': [8, 101325],
  'mmHg': [8, 133.322],
  'psi': [8, 6894.757293168361],
  'bit': [9, 1],
  'byte': [9, 8],
  'kB': [9, 8000],
  'MB': [9, 8000000.0],
  'GB': [9, 8000000000.0],
  'TB': [9, 8000000000000.0],
  'kibyte': [9, 8192],
  'Mibyte': [9, 8388608],
  'Gibyte': [9, 8589934592],
};
const DEGREES: Record<string, 'C' | 'F' | 'K'> = { C: 'C', cel: 'C', F: 'F', fah: 'F', K: 'K', kel: 'K' };
const convert: Fn = (a) => {
  const n = numAt(a, 0, 0);
  if (isErr(n)) return n;
  return onText([a[1], a[2]], (names) => {
    const [from, to] = names.map((t) => t.trim());
    const [f, t] = [DEGREES[from], DEGREES[to]];
    if (f && t) {
      const c = f === 'F' ? ((n - 32) * 5) / 9 : f === 'K' ? n - 273.15 : n;
      return Math.round((t === 'F' ? (c * 9) / 5 + 32 : t === 'K' ? c + 273.15 : c) * 1e10) / 1e10;
    }
    const [x, y] = [UNITS[from], UNITS[to]];
    return x && y && x[0] === y[0] ? (n * x[1]) / y[1] : ERR.na;
  });
};

const sheetNo: Fn = (a, cx) => {
  const v = a[0];
  const of = v === undefined ? cx.sheetId : isArr(v) && v.origin ? v.origin.sheetId : String(one(v) ?? '');
  const at = cx.sheetPosition?.(of) ?? -1;
  return at < 0 ? ERR.na : at + 1;
};
const formulaText: Fn = (a, cx) => {
  const v = a[0];
  if (isErr(v as Scalar)) return v;
  if (!isArr(v) || !v.origin) return ERR.value;
  return cx.formulaAt?.(v.origin.sheetId, v.origin.rect.r0, v.origin.rect.c0) ?? ERR.na;
};

export const MORE: Row[] = [
  ['Statistical', 'STDEVP(number1, [number2], …)', 'Population standard deviation (the older name of STDEV.P).', '=STDEVP(A1:A10)', (a) => variance(a, (v) => Math.sqrt(v)), { min: 1, max: 255 }],
  ['Statistical', 'VARP(number1, [number2], …)', 'Population variance (the older name of VAR.P).', '=VARP(A1:A10)', (a) => variance(a, (v) => v), { min: 1, max: 255 }],
  ['Statistical', 'PERCENTRANK(array, x, [significance])', 'Where a value stands among the others, from 0 to 1.', '=PERCENTRANK(A1:A10,7)', percentRank, { min: 2, max: 3 }],
  ['Statistical', 'PERCENTRANK.INC(array, x, [significance])', 'Where a value stands among the others, from 0 to 1.', '=PERCENTRANK.INC(A1:A10,7)', percentRank, { min: 2, max: 3 }],
  ['Statistical', 'FREQUENCY(data_array, bins_array)', 'How many values fall into each bin, and above the last one.', '=FREQUENCY(A1:A20,C1:C4)', frequency, { min: 2, max: 2 }],
  ['Statistical', 'TRIMMEAN(array, percent)', 'The mean without the highest and lowest values.', '=TRIMMEAN(A1:A20,0.1)', trimMean, { min: 2, max: 2 }],
  ['Statistical', 'HARMEAN(number1, [number2], …)', 'Harmonic mean.', '=HARMEAN(A1:A10)', (a) => onNums(a, (v) => (v.some((x) => x <= 0) ? ERR.num : v.length / v.reduce((s, x) => s + 1 / x, 0))), { min: 1, max: 255 }],
  ['Statistical', 'SKEW(number1, [number2], …)', 'How lopsided the values are.', '=SKEW(A1:A10)', skew, { min: 1, max: 255 }],
  ['Statistical', 'DEVSQ(number1, [number2], …)', 'Sum of the squared distances from the mean.', '=DEVSQ(A1:A10)', (a) => onNums(a, (v) => sumOf(v.map((x) => (x - meanOf(v)) ** 2))), { min: 1, max: 255 }],
  ['Statistical', 'AVEDEV(number1, [number2], …)', 'Average distance from the mean.', '=AVEDEV(A1:A10)', (a) => onNums(a, (v) => sumOf(v.map((x) => Math.abs(x - meanOf(v)))) / v.length), { min: 1, max: 255 }],
  ['Statistical', 'COUNTUNIQUE(value1, [value2], …)', 'How many different values there are.', '=COUNTUNIQUE(A2:A100)', countUnique, { min: 1, max: 255 }],
  ['Text', 'REGEXMATCH(text, regular_expression)', 'Whether a text matches a pattern.', '=REGEXMATCH(A2,"^INV-[0-9]+$")', regexTest, { min: 2, max: 2 }],
  ['Text', 'REGEXTEST(text, pattern, [case_sensitivity])', 'Whether a text matches a pattern (1 ignores upper and lower case).', '=REGEXTEST(A2,"[0-9]")', regexTest, { min: 2, max: 3 }],
  ['Text', 'REGEXEXTRACT(text, regular_expression)', 'The part of a text that matches a pattern (its first group, if it has one).', '=REGEXEXTRACT(A2,"[0-9]+")', regexExtract, { min: 2, max: 2 }],
  ['Text', 'REGEXREPLACE(text, regular_expression, replacement)', 'Replaces what matches a pattern ($1 is its first group).', '=REGEXREPLACE(A2,"[^0-9]","")', regexReplace, { min: 3, max: 3 }],
  ['Text', 'SPLIT(text, delimiter, [split_by_each], [remove_empty_text])', 'Splits a text into cells next to each other.', '=SPLIT("a,b,c",",")', split, { min: 2, max: 4 }],
  ['Text', 'JOIN(delimiter, value1, [value2], …)', 'Joins values with a delimiter between them.', '=JOIN(", ",A2:A5)', join, { min: 2, max: 255 }],
  ['Text', 'ENCODEURL(text)', 'A text written so that it can be part of a web address.', '=ENCODEURL("a b&c")', (a) => onText([a[0]], ([t]) => encodeURIComponent(t).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)), { min: 1, max: 1 }],
  ['Dynamic arrays', 'TOCOL(array, [ignore], [scan_by_column])', 'An array as one column.', '=TOCOL(A1:C3)', (a) => listOf(a, true), { min: 1, max: 3 }],
  ['Dynamic arrays', 'TOROW(array, [ignore], [scan_by_column])', 'An array as one row.', '=TOROW(A1:C3)', (a) => listOf(a, false), { min: 1, max: 3 }],
  ['Dynamic arrays', 'WRAPROWS(vector, wrap_count, [pad_with])', 'A list laid out in rows of so many values.', '=WRAPROWS(A1:A9,3)', (a) => wrap(a, true), { min: 2, max: 3 }],
  ['Dynamic arrays', 'WRAPCOLS(vector, wrap_count, [pad_with])', 'A list laid out in columns of so many values.', '=WRAPCOLS(A1:A9,3)', (a) => wrap(a, false), { min: 2, max: 3 }],
  ['Dynamic arrays', 'EXPAND(array, rows, [columns], [pad_with])', 'An array made bigger, filled up with a value.', '=EXPAND(A1:B2,4,3,0)', expand, { min: 2, max: 4 }],
  ['Math', 'MMULT(array1, array2)', 'The matrix product of two arrays.', '=MMULT(A1:B2,D1:E2)', mmult, { min: 2, max: 2 }],
  ['Math', 'BASE(number, radix, [min_length])', 'A number written in another base.', '=BASE(255,16)', base, { min: 2, max: 3 }],
  ['Math', 'DEC2BIN(number, [places])', 'A number in binary.', '=DEC2BIN(9)', (a) => fromDec(a, 2), { min: 1, max: 2 }],
  ['Math', 'BIN2DEC(number)', 'A binary number in decimal.', '=BIN2DEC(1001)', (a) => toDec(a, 2), { min: 1, max: 1 }],
  ['Math', 'DEC2HEX(number, [places])', 'A number in hexadecimal.', '=DEC2HEX(255)', (a) => fromDec(a, 16), { min: 1, max: 2 }],
  ['Math', 'HEX2DEC(number)', 'A hexadecimal number in decimal.', '=HEX2DEC("FF")', (a) => toDec(a, 16), { min: 1, max: 1 }],
  ['Math', 'ROMAN(number, [form])', 'A number in Roman numerals.', '=ROMAN(2026)', roman, { min: 1, max: 2 }],
  ['Math', 'CONVERT(number, from_unit, to_unit)', 'A measure in another unit (m, ft, mi, kg, lbm, l, gal, C, F, hr, …).', '=CONVERT(10,"mi","km")', convert, { min: 3, max: 3 }],
  ['Information', 'SHEET([value])', 'The number of a sheet, counted from the left.', '=SHEET()', sheetNo, { min: 0, max: 1 }],
  ['Information', 'FORMULATEXT(reference)', 'The formula of a cell, as text.', '=FORMULATEXT(A1)', formulaText, { min: 1, max: 1 }],
];
