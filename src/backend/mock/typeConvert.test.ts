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
  settings?: Record<string, unknown>;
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
      await api.settings.setVault({ patch: { dateFormat: c.dayFirst ? 'dmy' : 'mdy', locale: 'en-US', baseCurrency: 'USD', ...c.settings } });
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

  // Fix round 5 (r3), like type_convert.rs conversion_past_the_option_cap_is_refused: more different values than a
  // choice property holds is refused and nothing changes (no version left behind); exactly 1,000 converts.
  it('refuses a conversion past 1,000 different values and changes nothing', async () => {
    const { api, backend } = await mockApi();
    const ws = backend.ctx.workspaceId();
    for (const distinct of [1_000, 1_001]) {
      const made = await api.db.create({ workspaceId: ws, parentId: null, title: 'Many', inline: false, properties: [{ name: 'Name', type: 'title' }, { name: 'Code', type: 'text' }] });
      const p = made.schema.properties.find((x) => x.name === 'Code')!;
      const text = (s: string): CellValue => ({ t: 'text', v: [{ text: s }] }) as CellValue;
      for (let i = 0; i < distinct; i++) await api.db.rowCreate({ databaseId: made.page.id, values: { [p.id]: text(`code ${i}`) } });
      await api.db.rowCreate({ databaseId: made.page.id, values: { [p.id]: text('CODE 0') } }); // a case-only repeat is the same option
      const run = api.db.propertyConvert({ id: p.id, to: 'select' }).then((j) => j.result);
      const versions = async () => (await api.version.list({ targetId: made.page.id, targetKind: 'db_schema' })).filter((v) => v.reason === 'pre_bulk').length;
      const after = async () => (await api.db.getSchema({ id: made.page.id })).properties.find((x) => x.id === p.id)!;
      if (distinct === 1_000) {
        expect(optionsOf(await run)).toHaveLength(1_000);
        expect(await versions()).toBe(1);
      } else {
        await expect(run).rejects.toMatchObject({ code: 'INVALID', message: '“Code” has more than 1,000 different values, more than a select can hold. Nothing was changed.' });
        expect((await after()).type).toBe('text');
        expect(await versions()).toBe(0);
      }
    }
  }, 60_000); // 2,000 rows made one by one: slow when the whole suite runs at once

  // Like type_convert.rs cleared_values_come_back_on_undo: the "Undo" on the change's message restores the newest
  // pre_bulk version, which brings back the old type and every value the conversion cleared.
  it('restoring the pre_bulk version undoes a lossy conversion', async () => {
    const { api, backend } = await mockApi();
    const ws = backend.ctx.workspaceId();
    const made = await api.db.create({ workspaceId: ws, parentId: null, title: 'Scores', inline: false, properties: [{ name: 'Name', type: 'title' }, { name: 'Score', type: 'number' }] });
    const p = made.schema.properties.find((x) => x.name === 'Score')!;
    const inputs = [3, 0, -1, 7, 2.5];
    for (const n of inputs) await api.db.rowCreate({ databaseId: made.page.id, values: { [p.id]: { t: 'number', v: n } } });
    const values = async () => {
      const q = await api.db.query({ databaseId: made.page.id, window: { offset: 0, limit: 10 }, reqId: 1 });
      if (!('rows' in q)) throw new Error('no rows');
      return (q.rows as RowDTO[]).map((r) => (r.values[p.id] as { v?: unknown } | undefined)?.v ?? null);
    };
    await (await api.db.propertyConvert({ id: p.id, to: 'rating', config: { max: 5, icon: 'star' } })).result;
    expect(await values()).toEqual([3, null, null, null, 3]);
    const pre = (await api.version.list({ targetId: made.page.id, targetKind: 'db_schema' })).find((v) => v.reason === 'pre_bulk')!;
    await api.version.restore({ id: pre.id });
    expect((await api.db.getSchema({ id: made.page.id })).properties.find((x) => x.id === p.id)!.type).toBe('number');
    expect(await values()).toEqual(inputs);
  });
});
