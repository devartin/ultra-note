/** `db_*` in the browser preview, for what 1.0 fixed: the same as crates/emp-store/tests/db_undo.rs checks on the desktop. */
import { describe, expect, it } from 'vitest';
import { expectCode, mockApi } from '@/test/helpers';
import type { CellValue, DbSchema, Id, Property, PropType } from '../types';
import { optionsOf } from '@/features/databases/engine/values';

type Api = Awaited<ReturnType<typeof mockApi>>['api'];
const money = (v: string, cur: string): CellValue => ({ t: 'money', v, cur });
const text = (s: string): CellValue => ({ t: 'text', v: [{ text: s }] });

async function make(props: [string, PropType, Record<string, unknown>?][]) {
  const { api, backend } = await mockApi();
  const ctx = backend.ctx;
  const ws = ctx.workspaceId();
  const made = await api.db.create({ workspaceId: ws, parentId: null, title: 'T', inline: false, properties: [{ name: 'Name', type: 'title' }, ...props.map(([name, type, config]) => ({ name, type, ...(config ? { config } : {}) }))] });
  const id = made.page.id;
  const schema = () => api.db.getSchema({ id });
  const prop = async (name: string) => (await schema()).properties.find((p) => p.name === name)!;
  const rows = async () => {
    const r = await api.db.query({ databaseId: id, window: { offset: 0, limit: 500 }, reqId: 1 });
    return 'rows' in r ? r.rows : [];
  };
  const load = async (csv: string, mapping: Record<string, Id | 'new' | 'skip'>) => {
    const { grantId } = ctx.grants.register(new File([csv], 'a.csv'), 'import');
    return (await api.db.importCsv({ grantId, target: { databaseId: id, mapping } })).result;
  };
  return { api, ctx, id, schema, prop, rows, load, made };
}
const convert = async (api: Api, p: Property, to: PropType) => (await api.db.propertyConvert({ id: p.id, to })).result;
const filterOf = (s: DbSchema) => s.views[0].filter;

describe('views', () => {
  it('a deleted view comes back with its id and place', async () => {
    const { api, id, schema } = await make([['Stage', 'status']]);
    const board = await api.db.viewCreate({ databaseId: id, name: 'Stages', layout: 'board' });
    await api.db.viewCreate({ databaseId: id, name: 'List', layout: 'list' });
    const before = (await schema()).views;
    await api.db.viewDelete({ id: board.id });
    await expectCode(api.db.viewUpdate({ id: board.id, patch: { name: 'x' } }), 'NOT_FOUND');
    expect(await api.db.viewRestore({ id: board.id })).toEqual(board);
    expect((await schema()).views).toEqual(before);
    await expectCode(api.db.viewRestore({ id: 'nope' }), 'NOT_FOUND');
  });
});

describe('importing into an existing database', () => {
  it('adds the options a choice column doesn’t have yet, and shows the columns it makes', async () => {
    const { prop, rows, schema, load } = await make([['Tags', 'multi_select'], ['Kind', 'select', { options: [{ name: 'Novel' }] }], ['State', 'status']]);
    const map = { Name: (await prop('Name')).id, Tags: (await prop('Tags')).id, Kind: (await prop('Kind')).id, State: (await prop('State')).id, City: 'new' as const };
    const r = await load('Name,Tags,Kind,State,City\nA,"red, Blue",novel,Paused,Lyon\nB,blue,Essay,Done,Rome\n', map);
    expect(r.warnings).toEqual([]);
    const names = async (n: string) => optionsOf(await prop(n)).map((o) => o.name);
    expect(await names('Tags')).toEqual(['red', 'Blue']);
    expect(await names('Kind')).toEqual(['Novel', 'Essay']);
    expect(await names('State')).toEqual(['Not started', 'In progress', 'Done', 'Paused']);
    const tags = await prop('Tags');
    const [red, blue] = optionsOf(tags).map((o) => o.id);
    expect((await rows()).map((x) => x.values[tags.id])).toEqual([{ t: 'multi', v: [red, blue] }, { t: 'multi', v: [blue] }]);
    const city = await prop('City');
    expect((await schema()).views[0].visibleProps).toContain(city.id);
  });
});

describe('money', () => {
  it('a new column is in the workspace’s currency, and changing it changes its amounts', async () => {
    const { api, id, rows } = await make([]);
    await api.settings.setVault({ patch: { baseCurrency: 'EUR' } });
    const p = await api.db.propertyCreate({ databaseId: id, name: 'Cost', type: 'money' });
    expect(p.config.currency).toBe('EUR');
    await api.db.rowCreate({ databaseId: id, values: { [p.id]: money('12.50', 'EUR') } });
    await api.db.propertyUpdate({ id: p.id, patch: { config: { currency: 'GBP' } } });
    expect((await rows())[0].values[p.id]).toEqual(money('12.50', 'GBP'));
    await api.db.propertyUpdate({ id: p.id, patch: { config: { perRowCurrency: true } } });
    await api.db.propertyUpdate({ id: p.id, patch: { config: { currency: 'USD' } } });
    expect((await rows())[0].values[p.id]).toEqual(money('12.50', 'GBP'));
  });
});

describe('a type change and the views that filter by the column', () => {
  it('the filter means the same afterwards, and Undo puts both back', async () => {
    const { api, id, prop, schema } = await make([['Stage', 'select', { options: [{ name: 'Won' }, { name: 'Lost' }] }]]);
    const stage = await prop('Stage');
    const [won, lost] = optionsOf(stage).map((o) => o.id);
    for (const v of [won, lost]) await api.db.rowCreate({ databaseId: id, values: { [stage.id]: { t: 'select', v } } });
    const view = (await schema()).views[0].id;
    const was = { and: [{ prop: stage.id, op: 'neq' as const, value: lost }, { prop: stage.id, op: 'any_of' as const, value: [won, lost] }] };
    await api.db.viewUpdate({ id: view, patch: { filter: was } });
    const shown = async () => {
      const r = await api.db.query({ databaseId: id, viewId: view, window: { offset: 0, limit: 10 }, reqId: 1 });
      return 'total' in r ? r.total : -1;
    };
    expect(await shown()).toBe(1);
    await convert(api, stage, 'text');
    expect(filterOf(await schema())).toEqual({ and: [{ prop: stage.id, op: 'neq', value: 'Lost' }, { or: [{ prop: stage.id, op: 'eq', value: 'Won' }, { prop: stage.id, op: 'eq', value: 'Lost' }] }] });
    expect(await shown()).toBe(1);
    const [v] = (await api.version.list({ targetId: id, targetKind: 'db_schema' })).filter((x) => x.reason === 'pre_bulk');
    await api.version.restore({ id: v.id });
    expect(filterOf(await schema())).toEqual(was);
    expect(await shown()).toBe(1);
  });

  it('a condition the new type can’t have is dropped, not kept as nonsense', async () => {
    const { api, id, prop, schema } = await make([['Notes', 'text']]);
    const p = await prop('Notes');
    for (const s of ['red', 'blue']) await api.db.rowCreate({ databaseId: id, values: { [p.id]: text(s) } });
    await api.db.viewUpdate({ id: (await schema()).views[0].id, patch: { filter: { or: [{ prop: p.id, op: 'contains', value: 'r' }, { prop: p.id, op: 'eq', value: 'RED' }] } } });
    const after = await convert(api, p, 'select');
    expect(filterOf(await schema())).toEqual({ or: [{ prop: p.id, op: 'eq', value: optionsOf(after).find((o) => o.name === 'red')!.id }] });
  });
});

describe('limits and guards the desktop has', () => {
  it('titles of the rows asked for', async () => {
    const { api, id, ctx } = await make([]);
    const other = await api.db.create({ workspaceId: ctx.workspaceId(), parentId: null, title: 'Visits', inline: false, properties: [{ name: 'Name', type: 'title' }, { name: 'Who', type: 'relation', config: { targetDatabaseId: id } }] });
    const primary = (await api.db.getSchema({ id })).database.primaryPropId;
    const ann = await api.db.rowCreate({ databaseId: id, values: { [primary]: text('Ann') } });
    await api.db.rowCreate({ databaseId: id, values: { [primary]: text('Bo') } });
    const who = other.schema.properties.find((p) => p.name === 'Who')!.id;
    expect(await api.db.relationOptions({ propertyId: who, search: 'zzz', limit: 1, ids: [ann.id, 'gone'] })).toEqual([{ id: ann.id, title: 'Ann' }]);
    await expectCode(api.db.relationOptions({ propertyId: who, search: '', limit: 1, ids: Array.from({ length: 501 }, String) }), 'TOO_LARGE');
  });

  it('refuses more than 1,000 rows in a call', async () => {
    const { api } = await make([]);
    const ids = Array.from({ length: 1001 }, String);
    await expectCode(api.db.rowsDelete({ ids }), 'TOO_LARGE');
    await expectCode(api.db.rowsUpdate({ updates: ids.map((id) => ({ id, values: {} })) }), 'TOO_LARGE');
  });

  it('a column an installed app reads keeps its type and stays', async () => {
    const { api, backend } = await mockApi();
    const role = backend.ctx.db.table<Property & { id: Id; databaseId: Id }>('db_properties').find((p) => p.role === 'task.status')!;
    await expectCode(api.db.propertyConvert({ id: role.id, to: 'text' }).then((j) => j.result), 'INVALID');
    await expectCode(api.db.propertyDelete({ id: role.id }), 'INVALID');
  });
});
