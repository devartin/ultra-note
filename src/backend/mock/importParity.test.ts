/**
 * r4-sh-csvwarn: the browser mock reads tables as the desktop app does. crates/emp-store/tests/fixtures/
 * import_parity.json holds hand-written inputs and the outputs the real Rust code gives for them
 * (crates/emp-store/tests/shell_round4.rs computes and checks them): cell conversions (`from_text_order` + `validate`
 * as `import_rows` applies them), column types (`infer_type`), and whole files imported into new and existing
 * databases (column names, types and options, the warning, the stored values). The mock must give the same.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { CellValue, PropType, Property, RowDTO } from '../types';
import { plainText, optionsOf } from '@/features/databases/engine/values';
import { importCell, inferColumnType } from './lib/tableImport';

interface Fixture {
  cells: { type: PropType; config: Record<string, unknown>; dayFirst: boolean; decimalComma?: boolean; tz?: string; cases: [string, unknown][] }[];
  infer: { values: string[]; type: PropType; region?: string }[];
  imports: { name: string; csv: string; settings?: Record<string, unknown>; target: 'new' | { properties: [string, PropType, Record<string, unknown>?][]; mapping: Record<string, string> }; out: unknown }[];
}

const doc = JSON.parse(readFileSync(new URL('../../../crates/emp-store/tests/fixtures/import_parity.json', import.meta.url), 'utf8')) as Fixture;

/** A stored value with option ids replaced by names and rich text by its plain text (as the Rust test writes it). */
function norm(p: Property, v: CellValue): unknown {
  const name = (id: string) => optionsOf(p).find((o) => o.id === id)?.name ?? `?${id}`;
  if (v.t === 'text') return { t: 'text', v: plainText(v.v) };
  if ((v.t === 'select' || v.t === 'status') && v.v) return { t: v.t, v: name(v.v) };
  if (v.t === 'multi') return { t: 'multi', v: v.v.map(name) };
  return structuredClone(v); // keeps -0, as Rust stores -0.0
}

/** Rust `cells::is_empty` for the values an import can store. */
function isEmpty(v: CellValue): boolean {
  if (v.t === 'text') return !plainText(v.v).trim();
  if (v.t === 'multi' || v.t === 'relation' || v.t === 'files') return v.v.length === 0;
  if (v.t === 'check') return false;
  return 'v' in v && (v.v === null || v.v === undefined);
}

/** Collects every difference so one run lists them all. */
function diff(out: string[], label: string, got: unknown, want: unknown) {
  try {
    expect(got).toEqual(want);
  } catch {
    out.push(`${label}: mock ${JSON.stringify(got)} but Rust ${JSON.stringify(want)}`);
  }
}

describe('table import parity with Rust (shared golden fixture)', () => {
  it('converts every cell as from_text_order + validate do', () => {
    const out: string[] = [];
    for (const g of doc.cells) {
      const p = { id: 'p1', name: 'P', type: g.type, config: g.config, hidden: false, sortKey: 'a' } as unknown as Property;
      for (const [input, want] of g.cases) {
        const c = importCell(p, input, { dayFirst: g.dayFirst, decimalComma: g.decimalComma, tz: g.tz });
        diff(out, `${g.type}${g.dayFirst ? ' (day first)' : ''} ${JSON.stringify(input)}`, typeof c === 'string' ? c : norm(p, c.value), want);
      }
    }
    expect(out).toEqual([]);
  });

  it('infers column types as infer_type does', () => {
    const out: string[] = [];
    for (const c of doc.infer) {
      const [locale, currency = 'USD'] = (c.region ?? 'en-US USD').split(' ');
      const decimalComma = new Intl.NumberFormat(locale).format(1.5).includes(',');
      diff(out, JSON.stringify(c.values).slice(0, 120), inferColumnType(c.values, { dayFirst: false, decimalComma, currency }), c.type);
    }
    expect(out).toEqual([]);
  });

  it('imports whole files into new and existing databases as db_import_table does', async () => {
    const { api, backend } = await mockApi();
    const ctx = backend.ctx;
    const ws = ctx.workspaceId();
    const out: string[] = [];
    for (const imp of doc.imports) {
      let target: Parameters<typeof api.db.importCsv>[0]['target'];
      if (imp.target === 'new') target = { workspaceId: ws, parentId: null, title: imp.name.replace(/\.csv$/, '') };
      else {
        const made = await api.db.create({
          workspaceId: ws,
          parentId: null,
          title: imp.name,
          inline: false,
          properties: [{ name: 'Name', type: 'title' }, ...imp.target.properties.map(([name, type, config]) => ({ name, type, config }))],
        });
        const props = made.schema.properties;
        const mapping = Object.fromEntries(
          Object.entries(imp.target.mapping).map(([h, to]) => [h, to === 'new' || to === 'skip' ? to : to === 'title' ? props.find((p) => p.type === 'title')!.id : props.find((p) => p.name === to)!.id]),
        );
        target = { databaseId: made.page.id, mapping };
      }
      await api.settings.setVault({ patch: { locale: 'en-US', baseCurrency: 'USD', dateFormat: 'full', timezone: 'UTC', ...imp.settings } });
      const grantId = ctx.grants.register(new File([imp.csv], imp.name), 'import').grantId;
      const r = await (await api.db.importCsv({ grantId, target })).result;
      const schema = await api.db.getSchema({ id: r.databaseId });
      const columns = schema.properties.map((p) => ({
        name: p.name,
        type: p.type,
        ...(p.type === 'money' ? { currency: p.config.currency, perRowCurrency: !!p.config.perRowCurrency } : {}),
        ...(p.type === 'select' || p.type === 'multi_select' || p.type === 'status' ? { options: optionsOf(p).map((o) => ({ name: o.name, color: o.color })) } : {}),
      }));
      const rows: RowDTO[] = [];
      for (;;) {
        const q = await api.db.query({ databaseId: r.databaseId, window: { offset: rows.length, limit: 500 }, reqId: 1 });
        if (!('rows' in q)) throw new Error('no rows');
        rows.push(...(q.rows as RowDTO[]));
        if (q.rows.length < 500) break;
      }
      const sample = rows
        .map((row, i) => [row, i] as const)
        .filter(([, i]) => i < 10 || i + 5 >= rows.length)
        .map(([row, i]) => {
          const o: Record<string, unknown> = { '#': i };
          for (const p of schema.properties) {
            const v = row.values[p.id];
            if (p.type === 'rollup' || p.type === 'formula' || p.type === 'created_time' || p.type === 'updated_time' || p.type === 'unique_id') continue;
            if (v && !isEmpty(v)) o[p.name] = norm(p, v);
          }
          return o;
        });
      const got = { inserted: r.inserted, warnings: r.warnings, rows: rows.length, columns, sample };
      const want = imp.out as typeof got;
      // One line per part, so a difference says where it is.
      for (const k of ['inserted', 'warnings', 'rows', 'columns'] as const) diff(out, `${imp.name} ${k}`, got[k], want[k]);
      want.sample.forEach((w, j) => diff(out, `${imp.name} row ${String((w as { '#': number })['#'])}`, got.sample[j], w));
    }
    expect(out).toEqual([]);
  });
});
