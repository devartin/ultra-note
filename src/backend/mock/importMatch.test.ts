/**
 * Importing the same list again on the browser backend: rows that are there are updated, the others added, and one undo
 * puts the old values back. The same case as `importing_a_list_again_updates_its_rows` in crates/emp-store/tests/imports.rs.
 */
import { expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { Id } from '../types';

it('updates the rows that are already here, and takes it back', async () => {
  const { api, backend } = await mockApi();
  const ctx = backend.ctx;
  const grant = (text: string) => ctx.grants.register(new File([text], 'people.csv'), 'import').grantId;
  const first = await (await api.db.importCsv({ grantId: grant('Name,Email,City,Age\nAnn,ann@x.io,Rome,31\nBob,bob@x.io,Oslo,40\n'), target: { workspaceId: ctx.workspaceId(), parentId: null, title: 'People' } })).result;
  const databaseId = first.databaseId;
  const schema = await api.db.getSchema({ id: databaseId });
  const mapping = Object.fromEntries(schema.properties.map((p) => [p.name, p.id])) as Record<string, Id>;
  const text = (v: unknown): string => {
    const x = (v as { v?: unknown } | undefined)?.v;
    return Array.isArray(x) ? x.map((r) => (r as { text?: string; t?: string }).text ?? (r as { t?: string }).t ?? '').join('') : String(x ?? '');
  };
  const rows = async () => {
    const q = await api.db.query({ databaseId, window: { offset: 0, limit: 50 }, reqId: 1 });
    return ('rows' in q ? q.rows : []).map((r) => ({ id: r.id, line: ['Name', 'Email', 'City', 'Age'].map((n) => text(r.values[mapping[n]])).join('|') }));
  };
  const before = await rows();
  const again = 'Name,Email,City,Age\nAnn,ANN@x.io ,Paris,31\nAnn B,ann@x.io,Milan,32\nBob,bob@x.io,,40\nEve,eve@x.io,Bern,20\n,,Lima,1\n';
  const g = grant(again);
  const preview = await api.db.importPreview({ grantId: g, match: { databaseId, mapping } });
  expect(preview.matches).toMatchObject({ [mapping.Email]: 2, [mapping.Name]: 2 });
  const job = await api.db.importCsv({ grantId: g, target: { databaseId, mapping, matchBy: mapping.Email } });
  expect(await job.result).toMatchObject({ updated: 1, unchanged: 1, inserted: 2 });
  const after = await rows();
  expect(after.map((r) => r.line).sort()).toEqual(['Ann B|ann@x.io|Milan|32', 'Bob|bob@x.io|Oslo|40', 'Eve|eve@x.io|Bern|20', '||Lima|1'].sort());
  expect(after.find((r) => r.line.startsWith('Ann B'))?.id).toBe(before.find((r) => r.line.startsWith('Ann|'))?.id);
  await api.import.undo({ importJobId: job.jobId });
  expect((await rows()).map((r) => r.line).sort()).toEqual(before.map((r) => r.line).sort());
});
