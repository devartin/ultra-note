/**
 * A folder of Markdown files links to its folder's own page as the desktop app does (r3-x-selflink; Rust
 * `resolve_page` in crates/emp-store/src/import/files.rs): `[[Notes]]`, `../Notes` and `.` from a file in `Notes/`
 * are that folder's page, and an empty `[[ ]]` is no link — it stays as written instead of being dropped.
 */
import { describe, expect, test } from 'vitest';
import { mockApi } from '@/test/helpers';
import { zipStore } from '@/features/sheets/engine/xlsx';
import type { TipTapNode } from '@/backend/types';

const enc = (s: string) => new TextEncoder().encode(s);

describe('folder import links (mock = desktop)', () => {
  test("links to the folder's own page find it; an empty wikilink stays as text", async () => {
    const { api, backend } = await mockApi();
    const [ws] = await api.workspace.list();
    const zip = zipStore([
      { name: 'Notes/Plan.md', data: enc('Up [[Notes]], [the folder](../Notes) and [here](.). Empty [[ ]] and [[ | x]]. See [[Other]].\n') },
      { name: 'Notes/Other.md', data: enc('Other page\n') },
    ]);
    const g = backend.ctx.grants.register(new File([new Uint8Array(zip)], 'vault.zip'), 'import');
    const job = await api.import.markdown({ grantId: g.grantId, workspaceId: ws.id, parentId: null });
    const res = await job.result;
    expect(res.warnings).toEqual([]);
    const pages = backend.ctx.pages.table().all();
    const folder = pages.find((p) => p.title === 'Notes' && !p.deletedAt);
    const plan = pages.find((p) => p.title === 'Plan' && !p.deletedAt);
    const other = pages.find((p) => p.title === 'Other' && !p.deletedAt);
    expect(folder && plan && other).toBeTruthy();
    const doc = (await api.page.get({ id: plan!.id })).doc;
    expect(doc).toBeTruthy();
    const para: TipTapNode = doc!.content[0].content![0].content![0];
    // Text runs merged (the importer may write a run as several text nodes).
    const inline: string[] = [];
    for (const n of para.content ?? []) {
      if (n.type === 'mention') inline.push(`@${(n.attrs as { pageId: string }).pageId}`);
      else if (inline.length && !inline[inline.length - 1].startsWith('@')) inline[inline.length - 1] += n.text ?? '';
      else inline.push(n.text ?? '');
    }
    expect(inline).toEqual(['Up ', `@${folder!.id}`, ', ', `@${folder!.id}`, ' and ', `@${folder!.id}`, '. Empty [[ ]] and [[ | x]]. See ', `@${other!.id}`, '.']);
  });
});
