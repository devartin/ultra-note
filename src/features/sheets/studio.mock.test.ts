/**
 * Spreadsheet Studio on the mock backend: every template is built from the desktop manifest
 * (`crates/emp-store/lifeapps/spreadsheet-studio.json`) and computes the same answers as the desktop specs
 * (scripts/e2e/specs/sheets-studio.mjs).
 */
import { describe, expect, it } from 'vitest';
import type { Id } from '@/backend/types';
import { mockApi } from '@/test/helpers';

const visible = { r0: 0, c0: 0, r1: 60, c1: 12 };
type Api = Awaited<ReturnType<typeof mockApi>>['api'];

async function studio(api: Api, ws: Id): Promise<Id> {
  const inst = (await api.lifeapp.instances({ workspaceId: ws })).find((i) => i.appId === 'spreadsheet-studio');
  if (!inst) throw new Error('the demo seed has no Spreadsheet Studio');
  return inst.id;
}

async function open(api: Api, instanceId: Id, intent: string) {
  const page = await api.lifeapp.addWorkbook({ instanceId, intent });
  const wb = await api.sheet.workbookGet({ id: page.id });
  const sheet = (name: string) => {
    const s = wb.sheets.find((x) => x.name === name);
    if (!s) throw new Error(`no ${name} sheet in ${intent}: ${wb.sheets.map((x) => x.name).join(', ')}`);
    return s.id;
  };
  const show = async (name: string, a1: string) => {
    const m = /^([A-Z])(\d+)$/.exec(a1)!;
    return (await api.sheet.getCell({ sheetId: sheet(name), row: Number(m[2]) - 1, col: m[1].charCodeAt(0) - 65 })).display;
  };
  const put = async (name: string, a1: string, input: string) => {
    const m = /^([A-Z])(\d+)$/.exec(a1)!;
    const res = await api.sheet.setCells({ sheetId: sheet(name), edits: [{ row: Number(m[2]) - 1, col: m[1].charCodeAt(0) - 65, input }], visible });
    expect(res.errors ?? []).toEqual([]);
  };
  return { page, wb, sheet, show, put };
}

const money = (s: string) => Number(s.replace(/[$,]/g, ''));

describe('Spreadsheet Studio templates (mock = desktop manifest)', () => {
  it('builds every template without formula errors, with the manifest sheets', async () => {
    const { api, backend } = await mockApi();
    const inst = await studio(api, backend.ctx.workspaceId());
    const expected: Record<string, string[]> = {
      loan: ['Inputs', 'Calculations', 'Output', 'Checks', 'Changelog'],
      timesheet: ['Inputs', 'Log', 'Calculations', 'Checks', 'Changelog'],
      inventory: ['Items', 'Calculations', 'Checks', 'Changelog'],
      blank: ['Inputs', 'Calculations', 'Output', 'Checks', 'Changelog'],
    };
    for (const intent of ['loan', 'budget', 'decision', 'project', 'timesheet', 'inventory', 'split', 'compound', 'blank']) {
      const t = await open(api, inst, intent);
      if (expected[intent]) expect(t.wb.sheets.map((s) => s.name)).toEqual(expected[intent]);
      for (const s of t.wb.sheets) {
        const r = await api.sheet.getRange({ sheetId: s.id, rect: { r0: 0, c0: 0, r1: 40, c1: 10 } });
        const errors = r.cells.d.filter((d) => /^#(NAME|VALUE|REF|DIV\/0|N\/A|NUM|SPILL|CALC)/.test(String(d)));
        expect({ intent, sheet: s.name, errors }).toEqual({ intent, sheet: s.name, errors: [] });
      }
    }
  });

  it('loan: the answers follow the extra payment', async () => {
    const { api, backend } = await mockApi();
    const t = await open(api, await studio(api, backend.ctx.workspaceId()), 'loan');
    expect(await t.show('Inputs', 'D5')).toBe('Payment per period');
    expect(await t.show('Inputs', 'E5')).toBe('$1,580.17');
    // The template's yyyy-mm-dd date shows in the workspace date format ('full' by default).
    expect(await t.show('Inputs', 'E7')).toBe('Dec 1, 2056');
    const interest = money(await t.show('Inputs', 'E6'));
    expect(interest).toBeCloseTo(money(await t.show('Calculations', 'B3')), 0);
    const e8 = await t.show('Inputs', 'E8');
    expect(e8, e8).toBe('$0.00');
    await t.put('Inputs', 'B8', '200');
    expect(await t.show('Inputs', 'E5')).toBe('$1,780.17');
    const withExtra = money(await t.show('Inputs', 'E6'));
    const saved = money(await t.show('Inputs', 'E8'));
    expect(withExtra).toBeLessThan(interest - 50_000);
    expect(withExtra + saved).toBeCloseTo(interest, 0);
    expect(Date.parse(await t.show('Inputs', 'E7'))).toBeLessThan(Date.parse('Dec 1, 2056'));
    expect(money(await t.show('Output', 'B4'))).toBeCloseTo(250_000 + withExtra, 0);
  });

  it('timesheet: a row you add gets its hours and week', async () => {
    const { api, backend } = await mockApi();
    const t = await open(api, await studio(api, backend.ctx.workspaceId()), 'timesheet');
    expect(await t.show('Log', 'E7')).toBe('');
    await t.put('Log', 'A7', '2026-11-30');
    await t.put('Log', 'B7', '09:00');
    await t.put('Log', 'C7', '18:00');
    await t.put('Log', 'D7', '60');
    expect(await t.show('Log', 'E7')).toBe('8.00');
    expect(await t.show('Log', 'F7')).toBe('49');
    expect(await t.show('Checks', 'B2')).toBe('TRUE');
  });

  it('blank: no promise of charts', async () => {
    const { api, backend } = await mockApi();
    const t = await open(api, await studio(api, backend.ctx.workspaceId()), 'blank');
    expect((await t.show('Output', 'A2')).toLowerCase()).not.toContain('chart');
  });
});
