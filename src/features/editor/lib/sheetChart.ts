/**
 * A sheet range read as chart data (walk-plain#12). The first column names the categories and every column holding
 * numbers is a series, named by the row of labels just above the first row of numbers. A title or a note above that
 * row is not plotted, a row of labels inside the data (a sub-heading) is skipped, blank cells are gaps rather than 0,
 * and a range without numbers says so instead of drawing a row of zero bars. Pure, so it is tested without a sheet.
 */
import { colName } from '@/features/sheets/engine/addr';

/**
 * One cell as `sheet_get_range` packs it: its display text and kind (0 empty, 1 number, 2 text, 3 true/false, 4 error,
 * 5 loading), and the number format its style gives it (`#,##0.0,"k"`), when it has one.
 */
export interface ChartCell {
  d: string;
  k: number;
  f?: string;
}

export interface SheetChartData {
  x: string[];
  series: { key: string; label: string; values: (number | null)[] }[];
  /** The label above the category column ("Month"): what the series are plotted by. */
  xLabel: string;
  /** The range has cells but not one number in it: say so, rather than drawing a row of zero bars. */
  noNumbers?: boolean;
}

const NUMBER_KIND = 1;
const SPACES = /[\s\u00a0\u202f\u2009'\u2019]/g;
/** Words a date or a time shows ("Mar", "Monday", "PM"): a cell that shows one is a date, not an amount. */
const DATE_WORD = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?|am|pm|a|p)$/i;

/** A number format's sections (`positive;negative;zero;text`), split outside quotes, escapes and [tags]. */
function sections(code: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let tag = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\' && !quoted) {
      cur += ch + (code[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '[') tag = true;
    else if (!quoted && ch === ']') tag = false;
    if (ch === ';' && !quoted && !tag) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** A section's codes without its literal text: quoted words, escapes, padding (`_)`), fills (`* `) and tags. */
function codes(section: string): string {
  return section
    .replace(/"[^"]*"?/g, '')
    .replace(/\\./g, '')
    .replace(/[_*]./g, '')
    .replace(/\[(h+|m+|s+)\]/gi, '$1')
    .replace(/\[[^\]]*\]/g, '');
}

/** Whether a number format shows a date or a time ("yyyy-mm-dd", "mmm d", "h:mm AM/PM", "[h]:mm:ss"). */
export function isDateFormat(code: string | undefined): boolean {
  if (!code || /^\s*general\s*$/i.test(code)) return false;
  const c = codes(sections(code)[0] ?? '').toLowerCase();
  return !/[0#?]/.test(c) && /[ymdhs]|am\/pm|a\/p/.test(c);
}

/** How many times the shown number was divided by 1,000: one per comma after the last digit (`#,##0.0,"k"` → 1,000). */
function formatScale(code: string | undefined, negative: boolean): number {
  if (!code) return 1;
  const all = sections(code);
  const c = codes((negative && all.length > 1 ? all[1] : all[0]) ?? '');
  const last = Math.max(c.lastIndexOf('0'), c.lastIndexOf('#'), c.lastIndexOf('?'));
  const commas = last < 0 ? 0 : (/^,*/.exec(c.slice(last + 1))?.[0].length ?? 0);
  return 1000 ** commas;
}

/**
 * A number cell's value from its display text and number format: "$1,234.50", "1.234,50 €", "(12)", " $(1,234.50)",
 * "−5", "75%" (75), "1.2E+03", "12 kr", "1,234.5k" in thousands (1,234,500), and a dash shown for zero ("–", " $-  ").
 * Text that only contains digits ("Score 1–10", "Mar 1, 2026", "12:30", "1:30 PM") is not a number, and nor is a cell
 * whose format shows a date or a time.
 */
export function displayNumber(display: string, format?: string): number | null {
  if (isDateFormat(format)) return null;
  // Currency symbols, wherever the format puts them ("$(1,234.50)", "-$5", "12 €"), and the Unicode minus.
  let s = display
    .replace(/\p{Sc}/gu, ' ')
    .replace(/\u2212/g, '-')
    .trim();
  if (!s) return null;
  let neg = false;
  // Peel what surrounds the amount: brackets for a negative, a sign, a percent sign, and words before or after it
  // (currency codes, units, "k" in thousands: "CHF 12", "12 kr", "12 kg"). A month, a weekday or AM/PM is a date.
  for (let i = 0; i < 12 && s; i++) {
    let m: RegExpExecArray | null;
    if (/^[-–—]$/.test(s)) return 0; // An accounting or template zero shows as a dash.
    if ((m = /^\((.*)\)$/.exec(s))) {
      neg = !neg;
      s = m[1].trim();
    } else if ((m = /^[-+–—]/.exec(s))) {
      if (m[0] !== '+') neg = !neg;
      s = s.slice(1).trim();
    } else if ((m = /^\p{L}+\.?/u.exec(s)) || (m = /\p{L}+\.?$/u.exec(s))) {
      if (DATE_WORD.test(m[0].replace(/\.$/, ''))) return null;
      s = (m.index === 0 ? s.slice(m[0].length) : s.slice(0, m.index)).trim();
    } else if (s.endsWith('%')) {
      s = s.slice(0, -1).trim();
    } else break;
  }
  s = s.replace(SPACES, '');
  if (!/^(\d[\d.,]*|[.,]\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  const exp = /[eE][+-]?\d+$/.exec(s)?.[0] ?? '';
  let body = exp ? s.slice(0, -exp.length) : s;
  const lastDot = body.lastIndexOf('.');
  const lastComma = body.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // Both: the later one is the decimal mark ("1,234.50" or "1.234,50").
    const dec = lastDot > lastComma ? '.' : ',';
    body = body.split(dec === '.' ? ',' : '.').join('');
    if (dec === ',') body = body.replace(',', '.');
  } else if (lastComma >= 0 || lastDot >= 0) {
    const mark = lastComma >= 0 ? ',' : '.';
    const parts = body.split(mark);
    // Repeated, or followed by exactly three digits ("1,234", "1.234.567"): a thousands separator.
    const thousands = parts.length > 2 || (parts[0] !== '' && parts[0] !== '0' && parts[1].length === 3 && mark === ',');
    body = thousands ? parts.join('') : parts.join('.');
  }
  const n = Number(body + exp) * formatScale(format, neg);
  if (!Number.isFinite(n)) return null;
  return neg && n !== 0 ? -n : n; // "-0" (a negative rounded to nothing) is 0.
}

/** A cell's number, or null for blanks, text, true/false, errors and numbers shown as dates or times. */
function cellNumber(cell: ChartCell | undefined): number | null {
  return cell && cell.k === NUMBER_KIND ? displayNumber(cell.d, cell.f) : null;
}

const filled = (cell: ChartCell | undefined) => !!cell && cell.k !== 0 && cell.d.trim() !== '';

/** A cell that shows a year: four bare digits ("2024"), not an amount ("$1,950", "1950.00"). */
const yearCell = (cell: ChartCell | undefined, n: number | null) => n != null && Number.isInteger(n) && n >= 1900 && n <= 2200 && /^\d{4}$/.test(cell?.d.trim() ?? '');

/** Words that name a category column ("Region", "Year"): the top-left cell of a header, never a row of data. */
const HEADING_WORD = /^(year|fy|fiscal year|region|area|country|city|category|item|name|product|type|group|team|department|account|line|month|quarter|period|date|label|series)s?:?$/i;

/**
 * A first row of numbers that is a header of years: "Region 2024 2025" under "Sales by year", not "Rent 1950 2000"
 * (a rent that happens to look like years). The years run in a steady step ("2024 2025 2026", "2020 2025 2030"),
 * or the row starts with a word that names the categories ("Region", "Year"). Two values a whole year apart count,
 * a wider step needs three, so a row of data is not lost to a guess.
 */
function yearsHeader(top: { cells: ChartCell[]; nums: (number | null)[] }): boolean {
  const years: number[] = [];
  for (let c = 1; c < top.cells.length; c++) {
    const n = top.nums[c];
    if (n == null) continue;
    if (!yearCell(top.cells[c], n)) return false;
    years.push(n);
  }
  if (!years.length) return false;
  if (HEADING_WORD.test(top.cells[0]?.d.trim() ?? '')) return true;
  if (years.length < 2) return false;
  const step = years[1] - years[0];
  if (step === 0 || Math.abs(step) > 10 || years.some((y, i) => i > 0 && y - years[i - 1] !== step)) return false;
  return Math.abs(step) === 1 || years.length >= 3;
}

/**
 * `grid` is the range row by row (every row as wide as the range); `at` is the range's top-left cell (0-based), so an
 * unnamed series reads "Column C" and a row without a category "Row 7".
 */
export function chartFromGrid(grid: ChartCell[][], at: { row: number; col: number } = { row: 0, col: 0 }): SheetChartData {
  return read(grid, at, false);
}

function read(grid: ChartCell[][], at: { row: number; col: number }, byRow: boolean): SheetChartData {
  const empty: SheetChartData = { x: [], series: [], xLabel: '' };
  const width = grid.reduce((w, r) => Math.max(w, r.length), 0);
  const rows = grid.map((cells, index) => {
    const nums = cells.map((c, i) => (i === 0 ? null : cellNumber(c)));
    const values = cells.slice(1);
    return {
      index,
      cells,
      nums,
      blank: !cells.some(filled),
      hasNum: nums.some((n) => n != null),
      // Words above value columns: the row names the columns (a header or a sub-heading).
      labels: values.some((c) => filled(c)),
    };
  });
  if (!rows.some((r) => r.hasNum)) {
    // One column of numbers ("A1:A12", or numbers beside a column of notes): it is the series, by row.
    if (!byRow && grid.some((r) => cellNumber(r[0]) != null)) {
      return read(
        grid.map((r) => [{ d: '', k: 0 }, ...r]),
        { row: at.row, col: at.col - 1 },
        true,
      );
    }
    return rows.some((r) => !r.blank) ? { ...empty, noNumbers: true } : empty;
  }

  let first = rows.findIndex((r) => r.hasNum);
  // The header: the nearest row of labels above the first row of numbers. A title or a note (one cell, nothing
  // over the value columns) above it is passed over, and so is everything before the header.
  let header = -1;
  for (let i = first - 1; i >= 0; i--) {
    if (rows[i].labels && !rows[i].hasNum) {
      header = i;
      break;
    }
  }
  // No row of labels above (only blanks, or a title or a note in the first column): a first row of years, or one with
  // an empty top-left cell, is the header ("Region", 2024, 2025 under "Sales by year"). Any other row of numbers is
  // data, even when its amounts look like years ("Rent 1950 2000").
  if (header < 0) {
    const top = rows[first];
    if (rows.slice(first + 1).some((r) => r.hasNum) && !byRow && (!filled(top.cells[0]) || yearsHeader(top))) {
      header = first;
      first = rows.findIndex((r, i) => i > header && r.hasNum);
    }
  }

  // The body: from the first row of numbers on, without blank rows and sub-headings (labels, no numbers). A row
  // with a category and no numbers is a gap, except before the first or after the last row of numbers.
  const body = rows.slice(first).filter((r) => !r.blank && !(r.labels && !r.hasNum));
  let end = body.length;
  while (end > 0 && !body[end - 1].hasNum) end--;
  const data = body.slice(0, end);

  const head = header >= 0 ? rows[header] : null;
  const series: SheetChartData['series'] = [];
  for (let c = 1; c < width; c++) {
    // A column with no numbers (names, notes, dates) is not a series.
    if (!data.some((r) => r.nums[c] != null)) continue;
    const name = head?.cells[c]?.d.trim();
    series.push({ key: `s${c - 1}`, label: name || `Column ${colName(at.col + c)}`, values: data.map((r) => r.nums[c] ?? null) });
  }
  return {
    xLabel: head?.cells[0]?.d.trim() ?? '',
    x: data.map((r) => r.cells[0]?.d.trim() || `Row ${at.row + r.index + 1}`),
    series,
  };
}
