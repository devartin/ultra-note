/**
 * Recents and edited times in the browser mock match the desktop store (`crates/emp-store/tests/start_shell.rs`,
 * review fix1-shell #2 and #5, r2 #1 and #2): Trash keeps a page's place in the workspace's recents (`workspace_open`
 * returns it while the tree leaves it out, so a page restored after a relaunch is back in Recent), Restore brings it
 * back where it was, Purge drops it; a spreadsheet edit and a database row or column change send `tree:changed` with
 * the page's new edited time, and a view change does not; a Getting Started tick (the app's, not the person's) keeps
 * the page's edited time.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { EventMap } from '@/backend/types';

const tick = () => new Promise((r) => setTimeout(r, 20));

describe('mock recents and edited times (parity with Rust)', () => {
  it('Trash keeps the place in recents, Restore brings it back, Purge drops it', async () => {
    const { api } = await mockApi();
    const ws = (await api.workspace.list({}))[0].id;
    const a = (await api.page.create({ workspaceId: ws, parentId: null, kind: 'doc', title: 'A' })).meta.id;
    const b = (await api.page.create({ workspaceId: ws, parentId: null, kind: 'doc', title: 'B' })).meta.id;
    await api.workspace.touchRecent({ pageId: a });
    await api.workspace.touchRecent({ pageId: b });
    const open = async () => api.workspace.open({ id: ws });
    expect((await open()).recents.slice(0, 2)).toEqual([b, a]);

    await api.page.delete({ ids: [a] });
    const trashed = await open();
    expect(trashed.pages.map((p) => p.id)).not.toContain(a);
    expect(trashed.recents.slice(0, 2)).toEqual([b, a]);
    await api.page.restore({ ids: [a] });
    const back = await open();
    expect(back.recents.slice(0, 2)).toEqual([b, a]);
    expect(back.recentAt?.[a]).toBeGreaterThan(0);

    await api.page.delete({ ids: [a] });
    await api.page.purge({ ids: [a] });
    const gone = await open();
    expect(gone.recents).not.toContain(a);
    expect(gone.recentAt?.[a]).toBeUndefined();
    expect(gone.recents[0]).toBe(b);
  });

  it('a Getting Started tick keeps the page edited time (review fix1-shell r4 #2, as getting_started_tick in Rust)', async () => {
    const { api, backend } = await mockApi();
    const tour = (await api.kv.get({ ns: 'ui.gettingStarted', key: 'tour' })) as { pageId: string; items: Record<string, string> };
    const before = await api.page.get({ id: tour.pageId });
    // The checklist's to-dos in order ("Add a heading, list or table" is the second).
    const checked = (doc: unknown): boolean[] => {
      const out: boolean[] = [];
      const walk = (n: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] }) => {
        if (n.type === 'todoItem') out.push(n.attrs?.checked === true);
        for (const c of n.content ?? []) walk(c as typeof n);
      };
      walk(doc as { content?: unknown[] });
      return out;
    };
    expect(tour.items.try_slash).toBeTruthy();
    expect(checked(before.doc)[1]).toBe(false);
    const seen: EventMap['tree:changed'][] = [];
    const off = backend.listen('tree:changed', (e) => seen.push(e));
    backend.ctx.clock.advance(120_000);
    // The slash menu records a block it inserted in another page: "Add a heading, list or table" ticks itself.
    await api.kv.set({ ns: 'ui.editor', key: 'slashRecent', value: ['heading'] });
    await tick();
    off();
    const after = await api.page.get({ id: tour.pageId });
    expect(checked(after.doc)[1]).toBe(true);
    expect(after.docRev).toBeGreaterThan(before.docRev);
    expect(after.meta.updatedAt).toBe(before.meta.updatedAt);
    expect(seen.flatMap((e) => e.upserted ?? []).some((p) => p.id === tour.pageId)).toBe(false);
  });

  it('a spreadsheet edit sends tree:changed with the new edited time', async () => {
    const { api, backend } = await mockApi();
    const ws = (await api.workspace.list({}))[0].id;
    const wb = await api.sheet.workbookCreate({ workspaceId: ws, parentId: null, title: 'Budget' });
    const before = wb.page.updatedAt;
    await tick();
    const seen: EventMap['tree:changed'][] = [];
    const off = backend.listen('tree:changed', (e) => seen.push(e));
    // Edited later than it was made, so the new time is visible.
    backend.ctx.clock.advance(60_000);
    await api.sheet.setCells({ sheetId: wb.sheets[0].id, edits: [{ row: 0, col: 0, input: '12' }], visible: { r0: 0, c0: 0, r1: 10, c1: 5 } });
    await tick();
    off();
    const upsert = seen.flatMap((e) => e.upserted ?? []).find((p) => p.id === wb.page.id);
    expect(upsert).toBeDefined();
    expect(upsert!.updatedAt).toBeGreaterThanOrEqual(before + 60_000);
    expect(upsert!.updatedAt).toBe((await api.page.get({ id: wb.page.id })).meta.updatedAt);
  });

  it('a database row or column change sends tree:changed with the new edited time; a view change does not', async () => {
    const { api, backend } = await mockApi();
    const ws = (await api.workspace.list({}))[0].id;
    const created = await api.db.create({ workspaceId: ws, parentId: null, title: 'Seed tracker', inline: false });
    const db = created.page.id;
    const title = created.schema.properties.find((p) => p.type === 'title')!.id;
    let seen: EventMap['tree:changed'][] = [];
    const off = backend.listen('tree:changed', (e) => seen.push(e));
    const sent = async () => {
      await tick();
      const at = seen.flatMap((e) => e.upserted ?? []).filter((p) => p.id === db).pop()?.updatedAt;
      seen = [];
      return at;
    };
    const edited = async () => (await api.page.get({ id: db })).meta.updatedAt;

    backend.ctx.clock.advance(120_000);
    const row = await api.db.rowCreate({ databaseId: db, values: { [title]: { t: 'text', v: [{ text: 'Tomato seeds' }] } } });
    const t1 = await edited();
    expect(t1).toBe(backend.ctx.clock.now());
    expect(await sent()).toBe(t1);

    backend.ctx.clock.advance(60_000);
    await api.db.rowsUpdate({ updates: [{ id: row.id, values: { [title]: { t: 'text', v: [{ text: 'Tomato seeds, early' }] } } }] });
    expect(await edited()).toBe(backend.ctx.clock.now());
    expect(await sent()).toBe(backend.ctx.clock.now());

    backend.ctx.clock.advance(60_000);
    await api.db.propertyCreate({ databaseId: db, name: 'Sown', type: 'date' });
    expect(await sent()).toBe(backend.ctx.clock.now());

    backend.ctx.clock.advance(60_000);
    await api.db.rowsDelete({ ids: [row.id] });
    expect(await sent()).toBe(backend.ctx.clock.now());
    const before = await edited();

    backend.ctx.clock.advance(60_000);
    const view = created.schema.views[0].id;
    await api.db.viewUpdate({ id: view, patch: { sorts: [{ prop: title, dir: 'asc' }] } });
    expect(await sent()).toBeUndefined();
    expect(await edited()).toBe(before);
    off();
  });
});
