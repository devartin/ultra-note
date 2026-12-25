/**
 * ViewController against a small stand-in backend that answers like `db_*` does: windows of at most 500 rows, batches
 * of at most 1,000 ids (as the desktop refuses more), and `db:changed` after every write.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { CellValue, DbQueryReq, Id, RowDTO } from '@/backend/types';

type Row = RowDTO;
const db = {
  rows: [] as Row[],
  deleted: new Map<Id, { row: Row; at: number }>(),
  handlers: new Set<(e: unknown) => void>(),
  /** The view's own filter and sort, as the backend would apply them. */
  filter: null as ((r: Row) => boolean) | null,
  sort: null as ((a: Row, b: Row) => number) | null,
  group: null as ((r: Row) => string) | null,
  groups: [] as string[],
  calls: [] as { cmd: string; n?: number; req?: unknown }[],
  failUpdate: false,
};
const title = (r: Row) => (r.values.name?.t === 'text' ? r.values.name.v.map((s) => s.text).join('') : '');
const text = (s: string): CellValue => ({ t: 'text', v: s ? [{ text: s }] : [] });
const num = (v: number | null): CellValue => ({ t: 'number', v });
const mk = (id: string, values: Record<Id, CellValue> = {}): Row => ({ id, rev: 1, sortKey: id, createdAt: 0, updatedAt: 0, values: { name: text(id), ...values }, hasBody: false });
const emit = (rowIds?: Id[]) => {
  for (const h of db.handlers) h({ databaseId: 'db', dataRev: 1, schemaRev: 1, rowIds });
};
const batch = (cmd: string, ids: unknown[]) => {
  db.calls.push({ cmd, n: ids.length });
  if (ids.length > 1_000) throw new Error(`${cmd}: too many rows`);
};

vi.mock('@/backend', () => {
  const view = (req: DbQueryReq) => {
    let list = db.rows.slice();
    if (req.viewId && db.filter) list = list.filter(db.filter);
    const q = req.override?.search?.toLowerCase();
    if (q) list = list.filter((r) => title(r).toLowerCase().includes(q));
    if (req.viewId && db.sort) list.sort(db.sort);
    return list;
  };
  const api = {
    db: {
      query: async (req: DbQueryReq) => {
        db.calls.push({ cmd: 'query', req });
        let list = view(req);
        const groups = db.group ? db.groups.map((key) => ({ key, label: key, count: list.filter((r) => db.group!(r) === key).length, aggs: {} })) : undefined;
        if (req.group !== undefined) list = list.filter((r) => db.group!(r) === req.group);
        const rows = list.slice(req.window.offset, req.window.offset + Math.min(500, req.window.limit)).map((r) => structuredClone(r));
        return { reqId: req.reqId, queryRev: String(Math.random()), total: list.length, rows, ...(groups ? { groups } : {}), aggs: {}, tookMs: 1 };
      },
      rowGet: async ({ id }: { id: Id }) => {
        const row = db.rows.find((r) => r.id === id);
        if (!row) throw Object.assign(new Error('gone'), { code: 'NOT_FOUND' });
        return { row: structuredClone(row), databaseId: 'db' };
      },
      rowCreate: async ({ values }: { values?: Record<Id, CellValue> }) => {
        const row = mk(`new${db.rows.length + db.deleted.size}`, { name: text(''), ...values });
        db.rows.push(row);
        emit([row.id]);
        return structuredClone(row);
      },
      rowsUpdate: async ({ updates }: { updates: { id: Id; values: Record<Id, CellValue | null> }[] }) => {
        batch('update', updates);
        if (db.failUpdate) throw new Error('no');
        const out = updates.map((u) => {
          const row = db.rows.find((r) => r.id === u.id)!;
          for (const [k, v] of Object.entries(u.values)) if (v === null) delete row.values[k];
          else row.values[k] = v;
          row.rev++;
          return structuredClone(row);
        });
        emit(updates.map((u) => u.id));
        return out;
      },
      rowsDelete: async ({ ids }: { ids: Id[] }) => {
        batch('delete', ids);
        const gone = new Set(ids);
        db.rows.forEach((row, at) => gone.has(row.id) && db.deleted.set(row.id, { row, at }));
        db.rows = db.rows.filter((r) => !gone.has(r.id));
        emit(ids);
      },
      rowsRestore: async ({ ids }: { ids: Id[] }) => {
        batch('restore', ids);
        for (const id of ids) {
          const d = db.deleted.get(id);
          if (d) db.rows.splice(d.at, 0, d.row);
          db.deleted.delete(id);
        }
        emit(ids);
        return [];
      },
      rowsMove: async (req: { ids: Id[]; beforeId?: Id; afterId?: Id; groupValue?: { prop: Id; value: CellValue } }) => {
        db.calls.push({ cmd: 'move', req });
        const [id] = req.ids;
        const row = db.rows.find((r) => r.id === id)!;
        db.rows = db.rows.filter((r) => r.id !== id);
        const at = req.beforeId ? db.rows.findIndex((r) => r.id === req.beforeId) : req.afterId ? db.rows.findIndex((r) => r.id === req.afterId) + 1 : db.rows.length;
        db.rows.splice(at, 0, row);
        if (req.groupValue) row.values[req.groupValue.prop] = req.groupValue.value;
        emit([id]);
        return [structuredClone(row)];
      },
    },
  };
  return {
    api,
    listen: (_e: string, h: (e: unknown) => void) => {
      db.handlers.add(h);
      return () => db.handlers.delete(h);
    },
    latestRequest: () => {
      let n = 0;
      return { next: () => ++n, isLatest: (x: number) => x === n };
    },
    hasCode: (e: { code?: string }, ...codes: string[]) => !!e.code && codes.includes(e.code),
  };
});
const toasts: string[] = [];
vi.mock('@/stores/toasts', () => {
  const say = (t: string) => (toasts.push(t), 'id');
  return { notify: { success: say, info: say, warning: say, error: say, undo: say, dismiss: () => undefined, fromError: (_e: unknown, t: string) => say(t) } };
});

import { useUndo } from '@/stores/undo';
import { ViewController } from './ViewController';

const settle = () => new Promise((r) => setTimeout(r, 70));
const idAt = (c: ViewController, i: number) => c.getSnapshot().index.get(i);
const shown = (c: ViewController) => Array.from({ length: c.getSnapshot().total }, (_, i) => c.rowAt(i)).map((r) => (r ? title(r) : '…'));
const order = () => db.rows.map((r) => r.id);

async function open(o: Partial<ConstructorParameters<typeof ViewController>[0]> = {}) {
  const c = new ViewController({ databaseId: 'db', viewId: 'v', grouped: false, ...o });
  c.start();
  await settle();
  return c;
}

beforeEach(() => {
  Object.assign(db, { rows: [], deleted: new Map(), handlers: new Set(), filter: null, sort: null, group: null, groups: [], calls: [], failUpdate: false });
  toasts.length = 0;
  useUndo.getState().clear();
});

describe('a long table with only some windows loaded', () => {
  beforeEach(() => {
    db.rows = Array.from({ length: 10_000 }, (_, i) => mk(`r${i}`));
  });

  test('dragging a row down three places moves it three places', async () => {
    const c = await open();
    await c.ensureRange(4_990, 5_030);
    await settle();
    await c.moveRow('r5004', 5_007);
    expect(order().indexOf('r5004')).toBe(5_007);
    expect(idAt(c, 5_007)).toBe('r5004');
    expect(idAt(c, 5_004)).toBe('r5005');
    expect(idAt(c, 5_010)).toBe('r5010');
  });

  test('dragging up, and undoing it', async () => {
    const c = await open();
    await c.ensureRange(4_990, 5_030);
    await settle();
    await c.moveRow('r5010', 5_004);
    expect(order().indexOf('r5010')).toBe(5_004);
    expect(order().indexOf('r5004')).toBe(5_005);
    await useUndo.getState().undo();
    expect(order().indexOf('r5010')).toBe(5_010);
  });

  test('deleting one row keeps the others at their place', async () => {
    const c = await open();
    await c.ensureRange(6_000, 6_040);
    await settle();
    const done = c.deleteRows(['r6005']);
    expect(idAt(c, 6_004)).toBe('r6004');
    expect(idAt(c, 6_005)).toBe('r6006');
    expect(idAt(c, 6_030)).toBe('r6031');
    expect(c.getSnapshot().total).toBe(9_999);
    await done;
  });

  test('"Select all" means every row, and deleting, editing and restoring them goes in batches', async () => {
    const c = await open();
    await c.ensureRange(4_990, 5_030);
    await settle();
    const ids = await c.allIds();
    expect(ids).toHaveLength(10_000);
    expect(new Set(ids).size).toBe(10_000);
    db.calls.length = 0;
    await c.updateMany(ids, 'n', num(7), 'Edit');
    expect(db.calls.filter((x) => x.cmd === 'update').map((x) => x.n)).toEqual(Array(10).fill(1_000));
    await useUndo.getState().undo();
    expect(db.rows.every((r) => r.values.n === undefined)).toBe(true);
    await c.deleteRows(ids);
    expect(db.rows).toHaveLength(0);
    expect(c.getSnapshot().total).toBe(0);
    await useUndo.getState().undo();
    expect(db.rows).toHaveLength(10_000);
  });
});

describe('search', () => {
  test('clearing a search that found nothing brings the rows back', async () => {
    db.rows = Array.from({ length: 18 }, (_, i) => mk(`row ${i}`));
    const c = await open();
    c.configure({ override: { search: 'zzz' } });
    await settle();
    expect(c.getSnapshot().total).toBe(0);
    c.configure({ override: {} });
    await settle();
    expect(c.getSnapshot().total).toBe(18);
    expect(shown(c)[0]).toBe('row 0');
  });

  test('a search that found nothing, then one that finds some', async () => {
    db.rows = Array.from({ length: 18 }, (_, i) => mk(`row ${i}`));
    const c = await open();
    c.configure({ override: { search: 'zzz' } });
    await settle();
    c.configure({ override: { search: 'row 1' } });
    await settle();
    expect(c.getSnapshot().total).toBe(9);
  });
});

describe('a row being named or edited', () => {
  test('a held new row stays last in a sorted view until it is released', async () => {
    db.rows = ['b', 'c', 'd'].map((x) => mk(x));
    db.sort = (a, b) => title(a).localeCompare(title(b));
    const c = await open();
    const row = (await c.createRow({ hold: true }))!;
    await settle();
    expect(idAt(c, 3)).toBe(row.id);
    await c.updateCells(row.id, { name: text('a') });
    await settle();
    expect(idAt(c, 3)).toBe(row.id);
    await c.release(row.id);
    expect(shown(c)).toEqual(['a', 'b', 'c', 'd']);
  });

  test('a refresh already on its way when the row is created does not take it away', async () => {
    db.rows = ['b', 'c'].map((x) => mk(x));
    db.sort = (a, b) => title(a).localeCompare(title(b));
    const c = await open();
    void c.refresh();
    const row = (await c.createRow({ hold: true }))!;
    await settle();
    expect(idAt(c, 2)).toBe(row.id);
  });

  test('a new row the filter hides stays, marked, until the view changes', async () => {
    db.rows = [mk('Piranesi', { by: text('Clarke') }), mk('Emma', { by: text('Austen') })];
    const byClarke = (r: Row) => JSON.stringify(r.values.by ?? '').includes('Clarke');
    db.filter = byClarke;
    const c = await open();
    c.setMatcher(byClarke);
    const row = (await c.createRow({}))!;
    await settle();
    expect(shown(c)).toEqual(['Piranesi', '']);
    expect([...c.getSnapshot().pinned]).toEqual([row.id]);
    await c.updateCells(row.id, { name: text('Ladies of Grace Adieu') });
    await settle();
    expect(shown(c)).toEqual(['Piranesi', 'Ladies of Grace Adieu']);
    // Once it matches it is an ordinary row, shown once.
    await c.updateCells(row.id, { by: text('Clarke') });
    await settle();
    expect(shown(c)).toEqual(['Piranesi', 'Ladies of Grace Adieu']);
    expect(c.getSnapshot().pinned.size).toBe(0);
    await c.updateCells(row.id, { by: text('Austen') });
    await settle();
    expect(shown(c)).toHaveLength(2);
    c.forgetNew();
    await settle();
    expect(shown(c)).toEqual(['Piranesi']);
  });

  test('a new row that was deleted elsewhere does not linger', async () => {
    db.rows = [mk('a')];
    db.filter = (r) => title(r) === 'a';
    const c = await open();
    c.setMatcher((r) => title(r) === 'a');
    const row = (await c.createRow({}))!;
    await settle();
    expect(c.getSnapshot().total).toBe(2);
    db.rows = db.rows.filter((r) => r.id !== row.id);
    emit([row.id]);
    await settle();
    expect(shown(c)).toEqual(['a']);
  });

  test('a row added to a group the filter hides stays in that group', async () => {
    db.rows = [mk('a', { s: text('x') })];
    db.groups = ['x', 'y'];
    db.group = (r) => (r.values.s?.t === 'text' ? (r.values.s.v[0]?.text ?? '') : '');
    db.filter = (r) => title(r) !== '';
    const c = await open({ grouped: true });
    c.setMatcher((r) => title(r) !== '');
    const row = (await c.createRow({ values: { s: text('y') }, group: 'y' }))!;
    await settle();
    const y = () => c.getSnapshot().groups!.find((g) => g.key === 'y')!;
    expect(y().ids).toEqual([row.id]);
    expect(y().count).toBe(1);
    await c.updateCells(row.id, { name: text('b') });
    await settle();
    expect(y().ids).toEqual([row.id]);
    expect(c.getSnapshot().pinned.size).toBe(0);
  });

  test('discarding an unnamed row removes it and its undo entry', async () => {
    db.rows = [mk('a')];
    const c = await open();
    const row = (await c.createRow({}))!;
    expect(useUndo.getState().past).toHaveLength(1);
    await c.discardRow(row.id);
    await settle();
    expect(shown(c)).toEqual(['a']);
    expect(useUndo.getState().past).toHaveLength(0);
  });

  test('a refused edit shows what the backend holds', async () => {
    db.rows = [mk('a', { n: num(1) })];
    const c = await open();
    db.rows[0].values.n = text('changed type');
    db.failUpdate = true;
    await c.updateCells('a', { n: num(5) });
    expect(c.rowAt(0)!.values.n).toEqual(text('changed type'));
  });
});

describe('undo', () => {
  test('a bulk edit puts every earlier value back', async () => {
    db.rows = [mk('a', { n: num(1) }), mk('b'), mk('c', { n: num(3) })];
    const c = await open();
    await c.updateMany(['a', 'b', 'c'], 'n', num(9), 'Edit');
    expect(db.rows.map((r) => r.values.n)).toEqual([num(9), num(9), num(9)]);
    await useUndo.getState().undo();
    expect(db.rows.map((r) => r.values.n)).toEqual([num(1), undefined, num(3)]);
    await useUndo.getState().redo();
    expect(db.rows.map((r) => r.values.n)).toEqual([num(9), num(9), num(9)]);
  });

  test('a card moved to another column goes back to its column and place', async () => {
    const s = (v: string) => ({ s: { t: 'select', v } as CellValue });
    db.rows = [mk('a', s('x')), mk('b', s('x')), mk('c', s('x')), mk('d', s('y'))];
    db.groups = ['x', 'y'];
    db.group = (r) => (r.values.s?.t === 'select' ? (r.values.s.v ?? '') : '');
    const c = await open({ grouped: true });
    await c.moveCard('b', 'x', 'y', 0, { prop: 's', value: { t: 'select', v: 'y' }, empty: { t: 'select', v: null } });
    await settle();
    expect(c.getSnapshot().groups!.map((g) => g.ids)).toEqual([['a', 'c'], ['b', 'd']]);
    await useUndo.getState().undo();
    await settle();
    expect(c.getSnapshot().groups!.map((g) => g.ids)).toEqual([['a', 'b', 'c'], ['d']]);
  });

  test('duplicates can be taken back', async () => {
    db.rows = [mk('a')];
    const c = await open();
    await c.createMany([{ name: text('b') }, { name: text('c') }], 'Paste');
    await settle();
    expect(shown(c)).toEqual(['a', 'b', 'c']);
    await useUndo.getState().undo();
    await settle();
    expect(shown(c)).toEqual(['a']);
  });
});
