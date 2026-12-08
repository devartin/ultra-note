/**
 * Plaintext exports out of an encrypted workspace ask for the password first, in the browser preview as on desktop
 * (Rust `require_export_reauth` on `db_export` and `sheet_export`, r3-x-exportreauth). An unencrypted workspace has
 * nothing to protect.
 */
import { describe, expect, test } from 'vitest';
import { expectCode, mockApi } from '@/test/helpers';

/** A job's start or its result, whichever refuses (the desktop refuses at the start, the preview in the job). */
async function run<T>(start: () => Promise<{ result: Promise<T> }>): Promise<T> {
  const job = await start();
  return job.result;
}

describe('exports need re-auth in an encrypted workspace (mock = desktop)', () => {
  test('a spreadsheet and a database export ask for the password, then write the file', async () => {
    const { api, backend } = await mockApi({ encrypted: true });
    const ws = backend.ctx.workspaceId();
    const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: ws, parentId: null, title: 'Secrets' });
    await api.sheet.setCells({ sheetId: sheets[0].id, visible: { r0: 0, c0: 0, r1: 9, c1: 9 }, edits: [{ row: 0, col: 0, input: 'x' }] });
    const db = backend.ctx.pages.table().find((p) => p.kind === 'database' && !p.deletedAt);
    expect(db).toBeDefined();
    const grant = (name: string) => backend.ctx.grants.saveGrant('export', name).grantId;
    await expectCode(run(() => api.sheet.export({ workbookId: page.id, format: 'xlsx', grantId: grant('a.xlsx') })), 'REAUTH_REQUIRED');
    await expectCode(run(() => api.sheet.export({ workbookId: page.id, format: 'csv', grantId: grant('a.csv') })), 'REAUTH_REQUIRED');
    await expectCode(run(() => api.db.export({ databaseId: db!.id, format: 'csv', grantId: grant('d.csv') })), 'REAUTH_REQUIRED');
    await api.vault.reauth({ password: 'demo' });
    expect((await run(() => api.sheet.export({ workbookId: page.id, format: 'xlsx', grantId: grant('b.xlsx') }))).bytes).toBeGreaterThan(0);
    expect((await run(() => api.db.export({ databaseId: db!.id, format: 'csv', grantId: grant('e.csv') }))).rows).toBeGreaterThanOrEqual(0);
  });

  test('an unencrypted workspace exports without asking', async () => {
    const { api, backend } = await mockApi();
    const ws = backend.ctx.workspaceId();
    const { page } = await api.sheet.workbookCreate({ workspaceId: ws, parentId: null, title: 'Open' });
    const g = backend.ctx.grants.saveGrant('export', 'open.xlsx').grantId;
    expect((await run(() => api.sheet.export({ workbookId: page.id, format: 'xlsx', grantId: g }))).bytes).toBeGreaterThan(0);
  });
});
