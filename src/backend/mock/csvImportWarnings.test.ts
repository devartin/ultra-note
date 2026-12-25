/**
 * r4-sh-csvwarn, as Rust's `db_import_table` words it (crates/emp-store/src/import/table.rs): a value whose text
 * doesn't read as its column's type is left empty and counted, and the import result carries the warning ("2 values
 * couldn’t be converted and were left empty."). Both import paths: into a database's existing Number property, and a
 * new database made from the file.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { CellValue, PropType, RowDTO } from '../types';
import { checkMoney, parseBoolText, parseDateText, parseNumberText } from './lib/tableImport';

/** The fixture crates/emp-store/tests/shell_round4.rs imports on the Rust side: same file, same expectations. */
const MIXED = readFileSync(new URL('../../../crates/emp-store/tests/fixtures/import_mixed.csv', import.meta.url), 'utf8');

describe('table import warnings (mock parity with Rust)', () => {
  it('counts values that could not be converted and words them as Rust does', async () => {
    const { api, backend } = await mockApi();
    const ctx = backend.ctx;
    const ws = ctx.workspaceId();
    const db = (await api.db.create({ workspaceId: ws, parentId: null, title: 'Reading log', inline: false })).page;
    const pages = await api.db.propertyCreate({ databaseId: db.id, name: 'Pages', type: 'number' });
    const grant = (text: string, name: string) => ctx.grants.register(new File([text], name), 'import').grantId;

    // Two rows with "abc" in the Number column: both left empty, one warning for the two.
    const g1 = grant('Name,Pages\nDune,412\nEmma,abc\nHamlet,abc\n', 'Books.csv');
    const preview = await api.db.importPreview({ grantId: g1 });
    expect(preview.rows).toBe(3);
    const job = await api.db.importCsv({ grantId: g1, target: { databaseId: db.id, mapping: { Name: 'new', Pages: pages.id } } });
    const r = await job.result;
    expect(r.inserted).toBe(3);
    expect(r.warnings).toEqual(['2 values couldn’t be converted and were left empty.']);

    // One value: singular.
    const g2 = grant('Name,Pages\nUlysses,xyz\n', 'One.csv');
    const one = await (await api.db.importCsv({ grantId: g2, target: { databaseId: db.id, mapping: { Name: 'new', Pages: pages.id } } })).result;
    expect(one.warnings).toEqual(['1 value couldn’t be converted and was left empty.']);

    // Clean files and blank cells give no warning.
    const g3 = grant('Name,Pages\nMiddlemarch,880\nNostromo,\n', 'Clean.csv');
    const clean = await (await api.db.importCsv({ grantId: g3, target: { databaseId: db.id, mapping: { Name: 'new', Pages: pages.id } } })).result;
    expect(clean.warnings).toEqual([]);

    // A new database made from a file reads each column as what its values are, so nothing is left over.
    const g4 = grant('Title,Pages\nDune,412\nEmma,abc\n', 'Mixed.csv');
    const made = await (await api.db.importCsv({ grantId: g4, target: { workspaceId: ws, parentId: null, title: 'Mixed' } })).result;
    expect(made.inserted).toBe(2);
    expect(made.warnings).toEqual([]);
  });

  it('reads a mixed file as Rust does: same count, same kept values, new choices made on existing columns', async () => {
    const { api, backend } = await mockApi();
    const ctx = backend.ctx;
    const ws = ctx.workspaceId();
    // Only a title to start with, like the Rust test's database (the mock's default database also has a Tags column).
    const db = (await api.db.create({ workspaceId: ws, parentId: null, title: 'Books', inline: false, properties: [] })).page;
    const opts = (...names: string[]) => ({ options: names.map((name, i) => ({ id: `opt${name}${i}`, name, color: 'gray' })) });
    const props: [string, PropType, Record<string, unknown>?][] = [
      ['Pages', 'number'],
      ['Done', 'checkbox'],
      ['Kind', 'select', opts('Novel')],
      ['Tags', 'multi_select', opts('Fiction', 'Classic')],
      ['Site', 'url'],
      ['When', 'date'],
      ['Price', 'money', { currency: 'USD' }],
      ['Stars', 'rating'],
      ['Read', 'progress'],
      ['Symbol', 'ticker'],
      ['Repeat', 'recurrence'],
      ['Mail', 'email'],
    ];
    const ids = new Map<string, string>();
    for (const [name, type, config] of props) ids.set(name, (await api.db.propertyCreate({ databaseId: db.id, name, type, config })).id);
    const schema = await api.db.getSchema({ id: db.id });
    const id = (name: string) => ids.get(name)!;
    const mapping = Object.fromEntries([['Name', schema.properties.find((p) => p.type === 'title')!.id], ...props.map(([n]) => [n, id(n)])]);
    const grantId = ctx.grants.register(new File([MIXED], 'Mixed.csv'), 'import').grantId;
    const r = await (await api.db.importCsv({ grantId, target: { databaseId: db.id, mapping } })).result;
    expect(r.inserted).toBe(4);
    // A new kind and a new tag become choices (Poem, Poetry). Emma: abc, maybe, not a url, someday, cheap, 9 stars (of 5),
    // lots, "BRK B", weekly (9);
    // Hamlet's 0 stars (below one star: fix round 5); Ulysses: example.com (no scheme) and a price with 9 decimals (2).
    // The desktop app says the same.
    expect(r.warnings).toEqual(['12 values couldn’t be converted and were left empty.']);

    const after = await api.db.getSchema({ id: db.id });
    const names = (p: string) => ((after.properties.find((x) => x.id === id(p))!.config.options ?? []) as { name: string }[]).map((o) => o.name);
    expect(names('Kind')).toEqual(['Novel', 'Poem']);
    expect(names('Tags')).toEqual(['Fiction', 'Classic', 'Poetry']);
    const opt = (p: string, n: string) => ((after.properties.find((x) => x.id === id(p))!.config.options ?? []) as { id: string; name: string }[]).find((o) => o.name === n)!.id;

    const q = await api.db.query({ databaseId: db.id, window: { offset: 0, limit: 50 }, reqId: 1 });
    if (!('rows' in q)) throw new Error('no rows');
    const rows = q.rows as RowDTO[];
    expect(rows).toHaveLength(4);
    const cell = (row: number, p: string) => (rows[row].values[id(p)] as Extract<CellValue, { v: unknown }> | undefined)?.v ?? null;

    expect([cell(0, 'Pages'), cell(0, 'Done'), cell(0, 'Price'), cell(0, 'Read')]).toEqual([412, true, '12.50', 0.5]);
    expect(cell(0, 'Tags')).toEqual([opt('Tags', 'Fiction'), opt('Tags', 'Classic')]);
    for (const p of ['Pages', 'Done', 'Site', 'When', 'Price', 'Stars', 'Read', 'Symbol', 'Repeat']) expect([p, cell(1, p)]).toEqual([p, null]);
    expect([cell(1, 'Kind'), cell(1, 'Tags')]).toEqual([opt('Kind', 'Poem'), [opt('Tags', 'Poetry')]]);
    expect(cell(1, 'Mail')).toBe('anything');
    expect([cell(2, 'Pages'), cell(2, 'Done'), cell(2, 'Kind'), cell(2, 'Stars'), cell(2, 'Symbol')]).toEqual([-3, false, opt('Kind', 'Novel'), null, 'MSFT:XNAS']);
    expect(cell(2, 'Tags')).toEqual([opt('Tags', 'Fiction'), opt('Tags', 'Poetry')]);
    expect(cell(2, 'Site')).toBe('mailto:x@example.com');
    expect(cell(2, 'When')).toEqual({ start: '2026-11-26T15:00:00Z', time: true });
    expect([cell(3, 'Pages'), cell(3, 'Done'), cell(3, 'Site'), cell(3, 'Price')]).toEqual([1000, true, null, null]);
    expect(cell(3, 'When')).toEqual({ start: '2026-11-26', end: '2026-11-28', time: false });
  });

  it('reads text the way crates/emp-store/src/query/cells.rs does', () => {
    // parse_bool: yes/no words only.
    expect(['yes', 'TRUE', '1', 'y', 'x', 'checked', '✓', '✔'].map(parseBoolText)).toEqual(Array(8).fill(true));
    expect(['no', 'false', '0', 'N', 'unchecked'].map(parseBoolText)).toEqual(Array(5).fill(false));
    expect(['maybe', 'on', 'off', '2'].map(parseBoolText)).toEqual([null, null, null, null]);
    // parse_number: separators, currency, percent, parentheses, a true minus; no hex.
    expect(['1,234.5', '$12', '45%', '(3)', '1e3', '€ 7', '.5', '+2'].map((x) => parseNumberText(x))).toEqual([1234.5, 12, 0.45, -3, 1000, 7, 0.5, 2]);
    expect(['abc', '0x10', 'inf', 'NaN', '1.2.3', '', '%'].map((x) => parseNumberText(x))).toEqual(Array(7).fill(null));
    expect(parseNumberText('−5')).toBe(-5);
    // check_money on digits, dots and minus signs only.
    expect(['12.50', '1234.56', '5.', '.5', '007', '-3'].map(checkMoney)).toEqual(['12.50', '1234.56', '5', '0.5', '7', '-3']);
    expect(['', '.', '-', '1-2', '1.2.3', '1.123456789', '1000000000000000'].map(checkMoney)).toEqual(Array(7).fill(null));
    // parse_date_text_order: the setting's day/month order first, then the other; chrono's names; ranges.
    const d = (s: string, dayFirst = false) => parseDateText(s, dayFirst);
    expect(d('3/12/2026')).toEqual({ start: '2026-03-12', time: false });
    expect(d('3/12/2026', true)).toEqual({ start: '2026-12-03', time: false });
    expect(d('26/11/2026')).toEqual({ start: '2026-11-26', time: false });
    expect(d('Nov 26, 2026')).toEqual({ start: '2026-11-26', time: false });
    expect(d('november 26, 2026')).toEqual({ start: '2026-11-26', time: false });
    expect(d('26.11.2026')).toEqual({ start: '2026-11-26', time: false });
    expect(d('2026/11/26')).toEqual({ start: '2026-11-26', time: false });
    expect(d('2026-11-26T10:00:00Z')).toEqual({ start: '2026-11-26T10:00:00+00:00', time: true });
    expect(d('2026-11-26 10:30')).toEqual({ start: '2026-11-26T10:30:00Z', time: true });
    expect(d('11/26/2026 3:05 pm')).toEqual({ start: '2026-11-26T15:05:00Z', time: true });
    expect(d('Nov 26, 2026 → Nov 28, 2026')).toEqual({ start: '2026-11-26', end: '2026-11-28', time: false });
    for (const bad of ['someday', '2026', 'Sept 5, 2026', '2/30/2026', '13/13/2026', 'tomorrow', '2026-11-26 25:00']) expect([bad, d(bad)]).toEqual([bad, null]);
  });
});
