/**
 * Fix round 5 (docs-5 r2): "Change type" offers exactly the conversions the desktop app makes, and the browser preview
 * converts the same way. crates/emp-store/tests/fixtures/type_convert.json holds hand-written inputs and what the real
 * Rust code gives for them (crates/emp-store/tests/type_convert.rs computes and checks them): the table of targets and
 * "keeps values" for every type, and whole conversions (new options, currency, every row's value, or the refusal).
 * engine/convert.ts (the menu's table) and the mock's db_property_convert must give the same.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { CellValue, PropType, Property, RowDTO } from '../types';
import { conversionTargets, keepsValues } from '@/features/databases/engine/convert';
import { optionsOf, plainText } from '@/features/databases/engine/values';
import { importCell } from './lib/tableImport';

interface Case {
  from: PropType;
  fromConfig: Record<string, unknown>;
  values: (string | null | CellValue)[];
  to: PropType;
  toConfig?: Record<string, unknown>;
  dayFirst: boolean;
  out: unknown;
}
interface Fixture {
  matrix: { from: PropType; targets: PropType[]; keeps: PropType[] }[];
  cases: Case[];
}

const doc = JSON.parse(readFileSync(new URL('../../../crates/emp-store/tests/fixtures/type_convert.json', import.meta.url), 'utf8')) as Fixture;

/** A stored value with option ids replaced by names and rich text by its plain text (as the Rust test writes it). */
function norm(p: Property, v: CellValue): unknown {
  const name = (id: string) => optionsOf(p).find((o) => o.id === id)?.name ?? `?${id}`;
  if (v.t === 'text') return { t: 'text', v: plainText(v.v) };
  if ((v.t === 'select' || v.t === 'status') && v.v) return { t: v.t, v: name(v.v) };
  if (v.t === 'multi') return { t: 'multi', v: v.v.map(name) };
  return structuredClone(v); // keeps -0, as Rust stores -0.0
}

/** Rust `cells::is_empty` for the values a conversion can store. */
function isEmpty(v: CellValue): boolean {
  if (v.t === 'text') return !plainText(v.v).trim();
  if (v.t === 'multi' || v.t === 'relation' || v.t === 'files') return v.v.length === 0;
  if (v.t === 'check') return false;
  return 'v' in v && (v.v === null || v.v === undefined);
}

function diff(out: string[], label: string, got: unknown, want: unknown) {
  try {
    expect(got).toEqual(want);
  } catch {
    out.push(`${label}: mock ${JSON.stringify(got)} but Rust ${JSON.stringify(want)}`);
  }
}

describe('type conversions match Rust (shared golden fixture)', () => {
  it('offers the same targets and "keeps values" labels as conversion_targets / conversion_keeps_values', () => {
    const out: string[] = [];
    for (const m of doc.matrix) {
      const targets = [...conversionTargets(m.from)];
      diff(out, `${m.from} targets`, targets, m.targets);
      diff(out, `${m.from} keeps`, targets.filter((t) => keepsValues(m.from, t)), m.keeps);
    }
    expect(out).toEqual([]);
  });

  it('converts every case as db_property_convert does', async () => {
    const { api, backend } = await mockApi();
    const ws = backend.ctx.workspaceId();
    const out: string[] = [];
    for (const [i, c] of doc.cases.entries()) {
      const label = `cases[${i}] ${c.from} → ${c.to}${c.dayFirst ? ' (day first)' : ''}`;
      const made = await api.db.create({
        workspaceId: ws,
        parentId: null,
        title: `Convert ${i}`,
        inline: false,
        properties: [
          { name: 'Name', type: 'title' },
          { name: 'P', type: c.from, config: c.fromConfig },
        ],
      });
      const p = made.schema.properties.find((x) => x.name === 'P')!;
      for (const v of c.values) {
        let value: CellValue | null = null;
        if (typeof v === 'string') {
          const r = importCell(p, v, false);
          value = typeof r === 'string' ? null : r.value;
        } else value = v;
        await api.db.rowCreate({ databaseId: made.page.id, values: value ? { [p.id]: value } : {} });
      }
      await api.settings.setVault({ patch: { dateFormat: c.dayFirst ? 'dmy' : 'mdy' } });
      let to: Property;
      try {
        to = await (await api.db.propertyConvert({ id: p.id, to: c.to, ...(c.toConfig ? { config: c.toConfig } : {}) })).result;
      } catch (e) {
        diff(out, label, (e as { code?: string }).code, c.out);
        continue;
      }
      const q = await api.db.query({ databaseId: made.page.id, window: { offset: 0, limit: 100 }, reqId: 1 });
      if (!('rows' in q)) throw new Error('no rows');
      const got: Record<string, unknown> = {
        type: to.type,
        values: (q.rows as RowDTO[]).map((r) => {
          const v = r.values[to.id];
          return v && !isEmpty(v) ? norm(to, v) : null;
        }),
      };
      if (to.type === 'select' || to.type === 'multi_select' || to.type === 'status') {
        got.options = optionsOf(to).map((o) => ({ name: o.name, color: o.color, group: o.group ?? null }));
      }
      if (to.type === 'money') got.currency = to.config.currency;
      const want = c.out as Record<string, unknown> | string;
      if (typeof want === 'string') diff(out, label, got, want);
      else for (const k of Object.keys({ ...want, ...got })) diff(out, `${label} ${k}`, got[k], want[k]);
    }
    expect(out).toEqual([]);
  });
});
