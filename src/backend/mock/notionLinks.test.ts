/**
 * r5-notion-links: the browser preview imports a Notion export's linking columns as the desktop app does. Links to rows
 * become a relation to the database holding most of them; the ones that match nothing are counted in one warning per
 * column ("2 links in Owner couldn’t be matched."), not listed one by one, and a column none of whose links match stays
 * text with one warning. Links in documents that match nothing are listed with the page they are on.
 * crates/emp-store/tests/fixtures/notion_links.json holds the export and what the real Rust import makes of it
 * (crates/emp-store/tests/notion_links.rs writes and checks it); the mock must give the same.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { CellValue, Id, RowDTO } from '../types';
import { plainText } from '@/features/databases/engine/values';
import { zipStore } from '@/features/sheets/engine/xlsx';

interface Fixture {
  files: Record<string, string>;
  out: { warnings: string[]; unresolved: { title: string; ref: string }[]; databases: Record<string, unknown> };
}

const doc = JSON.parse(readFileSync(new URL('../../../crates/emp-store/tests/fixtures/notion_links.json', import.meta.url), 'utf8')) as Fixture;

describe('Notion import links parity with Rust (shared golden fixture)', () => {
  it('turns linking columns into relations and reports what doesn’t match per column', async () => {
    const { api, backend } = await mockApi();
    const ctx = backend.ctx;
    const ws = ctx.workspaceId();
    const before = new Set(ctx.pages.table().all().map((p) => p.id));
    const enc = new TextEncoder();
    const zip = zipStore(Object.entries(doc.files).map(([name, text]) => ({ name, data: enc.encode(text) })));
    const grantId = ctx.grants.register(new File([new Uint8Array(zip)], 'Notion export.zip'), 'import').grantId;
    const r = await (await api.import.notion({ grantId, workspaceId: ws, parentId: null })).result;

    // Every imported database: its columns (a relation names the database it points at) and its rows by column name (a
    // relation as the titles of the rows it links to, anything else as its text), as the Rust test writes them.
    const dbs = ctx.pages.table().filter((p) => !before.has(p.id) && p.kind === 'database');
    const rowTitle = new Map<Id, string>();
    const dbTitle = new Map<Id, string>();
    const loaded = [];
    for (const p of dbs) {
      const schema = await api.db.getSchema({ id: p.id });
      dbTitle.set(p.id, p.title);
      const q = await api.db.query({ databaseId: p.id, window: { offset: 0, limit: 500 }, reqId: 1 });
      if (!('rows' in q)) throw new Error('no rows');
      const rows = q.rows as RowDTO[];
      const titleProp = schema.properties.find((x) => x.type === 'title');
      for (const row of rows) rowTitle.set(row.id, textOf(titleProp ? row.values[titleProp.id] : undefined));
      loaded.push({ title: p.title, schema, rows });
    }
    const databases: Record<string, unknown> = {};
    for (const { title, schema, rows } of loaded.sort((a, z) => (a.title < z.title ? -1 : 1))) {
      const columns = schema.properties.map((p) =>
        p.type === 'relation' ? { name: p.name, target: dbTitle.get(String(p.config.targetDatabaseId)) ?? '', type: p.type } : { name: p.name, type: p.type },
      );
      databases[title] = {
        columns,
        rows: rows.map((row) => {
          const o: Record<string, unknown> = {};
          for (const p of schema.properties) {
            const v = row.values[p.id];
            if (!v) continue;
            if (v.t === 'relation') o[p.name] = v.v.map((id) => rowTitle.get(id) ?? '');
            else if (textOf(v)) o[p.name] = textOf(v);
          }
          return o;
        }),
      };
    }

    expect(r.warnings).toEqual(doc.out.warnings);
    expect(r.unresolved).toEqual(doc.out.unresolved);
    expect(databases).toEqual(doc.out.databases);
    // Spelled out: one line per column, never one per link.
    expect(r.warnings).toContain('2 links in Owner couldn’t be matched.');
    expect(r.warnings).toContain('The links in Refs couldn’t be matched and were kept as text.');
    expect(r.databases).toBe(2);
    expect(r.rows).toBe(5);
  });
});

function textOf(v: CellValue | undefined): string {
  if (!v) return '';
  if (v.t === 'text') return plainText(v.v);
  return 'v' in v && (typeof v.v === 'string' || typeof v.v === 'number') ? String(v.v) : '';
}
