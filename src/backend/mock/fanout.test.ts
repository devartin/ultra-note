/**
 * `db:changed` relation fan-out in the browser mock matches Rust (SPEC §11.4, 3c perf M3): a write to a database sends
 * a primary event for it, and databases that read it through a relation (transitively) get `dependent: true` with
 * their own revisions unchanged, since their rows did not change.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { EventMap } from '@/backend/types';

describe('mock db:changed fan-out', () => {
  it('marks relation dependents and leaves their revisions alone', async () => {
    const { api, backend } = await mockApi();
    const ws = (await api.workspace.list({}))[0].id;
    const mk = async (title: string) => (await api.db.create({ workspaceId: ws, parentId: null, title, inline: false, properties: [] })).page.id;
    const accounts = await mk('Accounts');
    const txns = await mk('Transactions');
    const report = await mk('Report');
    // Transactions → Accounts, Report → Transactions: a write to Accounts reaches both, Report through Transactions.
    await api.db.propertyCreate({ databaseId: txns, name: 'Account', type: 'relation', config: { targetDatabaseId: accounts } });
    await api.db.propertyCreate({ databaseId: report, name: 'Rows', type: 'relation', config: { targetDatabaseId: txns } });
    const before = await api.db.getSchema({ id: txns });
    // Let the events of the setup above go out first (they are delivered asynchronously).
    await new Promise((r) => setTimeout(r, 20));
    const seen: EventMap['db:changed'][] = [];
    const off = backend.listen('db:changed', (e) => seen.push(e));
    await api.db.rowCreate({ databaseId: accounts });
    // Events reach listeners asynchronously, as from Tauri.
    await new Promise((r) => setTimeout(r, 20));
    off();
    const primary = seen.filter((e) => !e.dependent);
    expect(primary.map((e) => e.databaseId)).toEqual([accounts]);
    const dependent = seen.filter((e) => e.dependent);
    expect(dependent.map((e) => e.databaseId).sort()).toEqual([txns, report].sort());
    const tx = dependent.find((e) => e.databaseId === txns)!;
    expect(tx.dataRev).toBe(before.database.dataRev);
    expect((await api.db.getSchema({ id: txns })).database.dataRev).toBe(before.database.dataRev);
  });
});
