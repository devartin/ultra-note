import { describe, expect, test } from 'vitest';
import { chartFromGrid, displayNumber, isDateFormat, type ChartCell } from './sheetChart';
import { captionSeries } from './sheetRange';

/** A grid from rows of display text: numbers (and number-looking text written as `#…`) are number cells. */
function grid(rows: (string | number | null)[][]): ChartCell[][] {
  const width = Math.max(...rows.map((r) => r.length));
  return rows.map((r) =>
    Array.from({ length: width }, (_, i) => {
      const v = r[i];
      if (v == null || v === '') return { d: '', k: 0 };
      if (typeof v === 'number') return { d: String(v), k: 1 };
      if (v.startsWith('#')) return { d: v.slice(1), k: 1 };
      return { d: v, k: 2 };
    }),
  );
}

describe('a number cell is read from its display text', () => {
  test('currency, separators, signs and percentages', () => {
    expect(displayNumber('$1,234.50')).toBe(1234.5);
    expect(displayNumber('1.234,50 €')).toBe(1234.5);
    expect(displayNumber('€622.38')).toBe(622.38);
    expect(displayNumber('(1,200)')).toBe(-1200);
    expect(displayNumber('−5')).toBe(-5);
    expect(displayNumber('$-5.25')).toBe(-5.25);
    expect(displayNumber('75%')).toBe(75);
    expect(displayNumber('1 234,5')).toBe(1234.5);
    expect(displayNumber('CHF 12.00')).toBe(12);
    expect(displayNumber('1.2E+03')).toBe(1200);
    expect(displayNumber('0.4')).toBe(0.4);
    expect(displayNumber('1,5')).toBe(1.5);
  });

  test('blanks, words, dates and times are not numbers (a blank is never 0)', () => {
    for (const s of ['', '  ', 'red', 'Score 1–10', 'Mar 1, 2026', '12:30', '2026-03-01', 'n/a', 'TRUE', 'Mar 10', 'Mar 2026', '1:30 PM', 'Monday, March 2', '1 Mar 2026', '3/1/2026'])
      expect(displayNumber(s)).toBeNull();
  });

  test('the app’s own number formats (as the Rust engine shows them) read as their values', () => {
    // Currency, lined up (accounting): the symbol sits outside the brackets of a negative, and zero is a dash.
    const acct = '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)';
    expect(displayNumber(' $1,234.50 ', acct)).toBe(1234.5);
    expect(displayNumber(' $(1,234.50)', acct)).toBe(-1234.5);
    expect(displayNumber(' $-   ', acct)).toBe(0);
    expect(Object.is(displayNumber(' $-0 ', acct), 0)).toBe(true);
    expect(displayNumber('($1,234.50)')).toBe(-1234.5);
    expect(displayNumber('-$1,234.50')).toBe(-1234.5);
    // The templates' money: an en dash for zero.
    const money = '$#,##0;-$#,##0;"–"';
    expect(displayNumber('–', money)).toBe(0);
    expect(displayNumber('-$1,200', money)).toBe(-1200);
    // In thousands / in millions: the shown number times 1,000 per scaling comma.
    expect(displayNumber('1,234.5k', '#,##0.0,"k"')).toBe(1234500);
    expect(displayNumber('-0.5k', '#,##0.0,"k"')).toBe(-500);
    expect(displayNumber('1.2M', '#,##0.0,,"M"')).toBe(1200000);
    // Currency words and units before or after the amount.
    expect(displayNumber('kr 12')).toBe(12);
    expect(displayNumber('12 kr')).toBe(12);
    expect(displayNumber('12.5 kg', '0.0 "kg"')).toBe(12.5);
    expect(displayNumber('Week 5', '"Week "0')).toBe(5);
    expect(displayNumber('(CHF 12)')).toBe(-12);
    expect(displayNumber('12.3%', '0.0%')).toBe(12.3);
    expect(displayNumber('1.23E+03', '0.00E+00')).toBe(1230);
  });

  test('a cell whose format shows a date or a time is not an amount', () => {
    for (const f of ['yyyy-mm-dd', 'mmm d', 'mmm yyyy', 'h:mm AM/PM', '[h]:mm:ss', 'mmmm d, yyyy', 'd-mmm-yy']) expect(isDateFormat(f)).toBe(true);
    for (const f of [undefined, '', 'General', '0', '#,##0.0,"k"', '$#,##0;-$#,##0;"–"', '0.00E+00', '[Red]0.00', '@', '0 "days"']) expect(isDateFormat(f)).toBe(false);
    expect(displayNumber('46352', 'yyyy-mm-dd')).toBeNull();
    expect(displayNumber('12', 'd')).toBeNull();
  });
});

describe('a sheet range as chart data (walk-plain#12)', () => {
  test('a plain table: header row names the series, the first column the categories', () => {
    const d = chartFromGrid(
      grid([
        ['Month', 'Revenue', 'Cost'],
        ['Jan', 100, 50],
        ['Feb', 120, 60],
      ]),
    );
    expect(d.xLabel).toBe('Month');
    expect(d.x).toEqual(['Jan', 'Feb']);
    expect(d.series.map((s) => [s.label, s.values])).toEqual([
      ['Revenue', [100, 120]],
      ['Cost', [50, 60]],
    ]);
    expect(d.noNumbers).toBeUndefined();
  });

  test('a range of words only says so instead of drawing zeros', () => {
    const d = chartFromGrid(
      grid([
        ['Name', 'Colour'],
        ['Ann', 'red'],
        ['Bob', 'blue'],
      ]),
    );
    expect(d.noNumbers).toBe(true);
    expect(d.series).toEqual([]);
    expect(d.x).toEqual([]);
    // An empty range is simply empty.
    expect(chartFromGrid(grid([[null, null]])).noNumbers).toBeUndefined();
  });

  test('blank cells are gaps, not 0; a column of words is not a series', () => {
    const d = chartFromGrid(
      grid([
        ['Month', 'Sales', 'Note'],
        ['Jan', 10, 'launch'],
        ['Feb', null, null],
        ['Mar', 30, ''],
        ['Total', null, 'see above'],
      ]),
    );
    expect(d.x).toEqual(['Jan', 'Feb', 'Mar']);
    expect(d.series).toEqual([{ key: 's0', label: 'Sales', values: [10, null, 30] }]);
  });

  test('a title and a legend above the table are not plotted; a sub-heading inside it is skipped', () => {
    // The Decision matrix template: title, legend, header, weights, blank, sub-heading, three options.
    const d = chartFromGrid(
      grid([
        ['Decision matrix'],
        ['Legend: blue cells are inputs · bold cells are outputs'],
        ['Criteria', 'Cost', 'Quality', 'Speed', 'Risk'],
        ['Weight (sum = 1)', 0.4, 0.3, 0.2, 0.1],
        [],
        ['Option', 'Score 1–10'],
        ['Option A', 7, 8, 6, 5],
        ['Option B', 9, 6, 7, 6],
        ['Option C', 6, 9, 7, 7],
      ]),
    );
    expect(d.xLabel).toBe('Criteria');
    expect(d.series.map((s) => s.label)).toEqual(['Cost', 'Quality', 'Speed', 'Risk']);
    expect(d.x).toEqual(['Weight (sum = 1)', 'Option A', 'Option B', 'Option C']);
    expect(d.x).not.toContain('Decision matrix');
    expect(d.series[0].values).toEqual([0.4, 7, 9, 6]);
  });

  test('a header of years, or with an empty top-left cell, still names the series', () => {
    const years = chartFromGrid(
      grid([
        ['Item', 2024, 2025],
        ['Rent', '#$1,000.00', '#$1,100.00'],
        ['Food', 400, 420],
      ]),
    );
    expect(years.series.map((s) => s.label)).toEqual(['2024', '2025']);
    expect(years.x).toEqual(['Rent', 'Food']);
    expect(years.series[0].values).toEqual([1000, 400]);
    const corner = chartFromGrid(
      grid([
        [null, 1, 2],
        ['North', 5, 6],
        ['South', 7, 8],
      ]),
    );
    expect(corner.series.map((s) => s.label)).toEqual(['1', '2']);
    expect(corner.x).toEqual(['North', 'South']);
  });

  test('a title above a header of years is not plotted, and the years name the series', () => {
    const d = chartFromGrid(
      grid([
        ['Sales by year'],
        ['Region', 2024, 2025],
        ['North', 10, 12],
        ['South', 7, 9],
      ]),
    );
    expect(d.xLabel).toBe('Region');
    expect(d.series.map((s) => [s.label, s.values])).toEqual([
      ['2024', [10, 7]],
      ['2025', [12, 9]],
    ]);
    expect(d.x).toEqual(['North', 'South']);
  });

  test('a first row of amounts that look like years is data, not a header (review r3)', () => {
    // Title "Costs", then rows without a header: the Rent row is plotted, not taken for a header of years.
    const d = chartFromGrid(
      grid([
        ['Costs'],
        ['Rent', 1950, 2000],
        ['Food', 300, 280],
      ]),
    );
    expect(d.x).toEqual(['Rent', 'Food']);
    expect(d.series.map((s) => [s.label, s.values])).toEqual([
      ['Column B', [1950, 300]],
      ['Column C', [2000, 280]],
    ]);
    expect(chartFromGrid(grid([['Rent', 1950, 2000], ['Food', 300, 280]])).x).toEqual(['Rent', 'Food']);
    // Amounts shown as money are never years; nor are two values far apart, or values that do not step evenly.
    expect(chartFromGrid(grid([['Rent', '#$2,000', '#$2,001'], ['Food', 300, 280]])).x).toEqual(['Rent', 'Food']);
    expect(chartFromGrid(grid([['Rent', '#2000.00', '#2001.00'], ['Food', 300, 280]])).x).toEqual(['Rent', 'Food']);
    expect(chartFromGrid(grid([['Rent', 1990, 1995], ['Food', 300, 280]])).x).toEqual(['Rent', 'Food']);
    expect(chartFromGrid(grid([['Rent', 2000, 2000, 2000], ['Food', 300, 280, 290]])).x).toEqual(['Rent', 'Food']);
    expect(chartFromGrid(grid([['Rent', 2001, 2002, 2004], ['Food', 300, 280, 290]])).x).toEqual(['Rent', 'Food']);
    // A single value is data unless the row starts with a word that names the categories.
    expect(chartFromGrid(grid([['Costs'], ['Rent', 2000], ['Food', 300]])).x).toEqual(['Rent', 'Food']);
  });

  test('a header of years under a title: consecutive, evenly stepped, or after a heading word', () => {
    const header = (rows: (string | number | null)[][]) => {
      const d = chartFromGrid(grid(rows));
      return { x: d.x, labels: d.series.map((s) => s.label) };
    };
    expect(header([['Sales'], ['North', 2024, 2025], ['South', 7, 9], ['East', 3, 4]])).toEqual({ x: ['South', 'East'], labels: ['2024', '2025'] });
    expect(header([['Sales'], ['North', 2025, 2024, 2023], ['South', 7, 9, 1]])).toEqual({ x: ['South'], labels: ['2025', '2024', '2023'] });
    expect(header([['Plan'], ['', 2020, 2025, 2030], ['Cash', 7, 9, 12]])).toEqual({ x: ['Cash'], labels: ['2020', '2025', '2030'] });
    expect(header([['Plan'], ['Item', 2020, 2025, 2030], ['Cash', 7, 9, 12]])).toEqual({ x: ['Cash'], labels: ['2020', '2025', '2030'] });
    expect(header([['Plan'], ['Rent', 2020, 2025, 2030], ['Cash', 7, 9, 12]])).toEqual({ x: ['Cash'], labels: ['2020', '2025', '2030'] });
    expect(header([['Sales by year'], ['Region', 2024], ['North', 10], ['South', 7]])).toEqual({ x: ['North', 'South'], labels: ['2024'] });
    expect(header([['Sales by year'], ['Year', 2020, 2030], ['North', 10, 12]])).toEqual({ x: ['North'], labels: ['2020', '2030'] });
  });

  test('formatted columns are all charted: thousands, accounting negatives and dash zeros (walk-plain#12)', () => {
    const acct = '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)';
    const k = '#,##0.0,"k"';
    const money = '$#,##0;-$#,##0;"–"';
    const cell = (d: string, f?: string): ChartCell => ({ d, k: 1, f });
    const text = (d: string): ChartCell => ({ d, k: 2 });
    const d = chartFromGrid([
      [text('Item'), text('Thousands'), text('Accounting'), text('Dash zero'), text('Percent')],
      [text('a'), cell('2.0k', k), cell(' $1.00 ', acct), cell('$5', money), cell('25.0%', '0.0%')],
      [text('b'), cell('1,234.5k', k), cell(' $(1,234.50)', acct), cell('–', money), cell('50.0%', '0.0%')],
      [text('c'), cell('0.5k', k), cell(' $-   ', acct), cell('$7', money), cell('12.5%', '0.0%')],
    ]);
    expect(d.series.map((s) => s.label)).toEqual(['Thousands', 'Accounting', 'Dash zero', 'Percent']);
    expect(d.series.map((s) => s.values)).toEqual([
      [2000, 1234500, 500],
      [1, -1234.5, 0],
      [5, 0, 7],
      [25, 50, 12.5],
    ]);
  });

  test('no header: series are named by their column, categories by their row', () => {
    const d = chartFromGrid(
      grid([
        ['Ann', 5],
        [null, 7],
      ]),
      { row: 3, col: 2 },
    );
    expect(d.series.map((s) => s.label)).toEqual(['Column D']);
    expect(d.x).toEqual(['Ann', 'Row 5']);
  });

  test('one column of numbers is charted by row', () => {
    const d = chartFromGrid(grid([['Visitors'], [120], [140], [null], [90]]), { row: 0, col: 1 });
    expect(d.series).toEqual([{ key: 's0', label: 'Visitors', values: [120, 140, 90] }]);
    expect(d.x).toEqual(['Row 2', 'Row 3', 'Row 5']);
    expect(d.xLabel).toBe('');
  });

  test('a long list of series is shortened in a caption', () => {
    expect(captionSeries(['Revenue', 'Cost'])).toBe('Revenue, Cost');
    expect(captionSeries(['Cost', 'Quality', 'Speed', 'Risk'])).toBe('Cost, Quality and 2 more');
  });
});
