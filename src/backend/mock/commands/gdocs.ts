/** Google Docs import / export (§17.1), as Rust does them: link and permission checks first, plain errors, progress. */
import { BackendError } from '../../errors';
import type { Id } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { makeDoc } from '../lib/doc';
import { gLog, requireFeature, requireLink, requireOnline } from '@/features/integrations/mock/googleStore';
import { md } from '@/features/lifeapps/mock/content';

const SAMPLE = `# Q1 planning notes
## Goals
- Ship the new onboarding by **February 14**
- Cut support tickets about billing by 30%
- Hire two engineers
## Risks
1. Design bandwidth in January
2. Payment provider migration overlaps with launch
## Decisions
| Topic | Owner | Status |
|---|---|---|
| Pricing page | Maya | Agreed |
| Analytics | Jordan | In review |
---
> Footnote: numbers are estimates from the November review.`;

/** Rust `sync_links` (provider `gdocs`): "Export again" replaces the file exported before. */
const links = (ctx: MockCtx) => ctx.db.table<{ id: Id; fileId: string }>('gdocs_links');

export const handlers: MockHandlers = {
  // Rust `gdocs_import`: link, account and permission are checked first; then the job reads and converts.
  gdocs_import: async (req, ctx) => {
    requireLink(req.url, 'doc');
    requireFeature(ctx, req.accountId, 'docs_import');
    ctx.progress(0, 2, 'Reading the document from Google');
    requireOnline(ctx);
    gLog(ctx, 'GET', 'docs.googleapis.com', '/v1/documents/{id}', 200, 48_200);
    await ctx.sleep(500, ctx.signal);
    ctx.checkCancelled();
    ctx.progress(1, 2, 'Creating the page');
    const page = ctx.pages.create({ workspaceId: req.workspaceId, parentId: req.parentId, kind: 'doc', title: 'Q1 planning notes', doc: makeDoc(md(SAMPLE).slice(1)) });
    ctx.progress(2, 2, 'Done');
    return { page: ctx.pages.meta(page.id), warnings: ['Suggested edits were dropped.'] };
  },
  gdocs_export: async (req, ctx) => {
    requireFeature(ctx, req.accountId, 'export');
    ctx.progress(0, 2, 'Preparing the page');
    const page = ctx.pages.require(req.pageId);
    if (page.kind !== 'doc') throw new BackendError('INVALID', 'Only pages with text can go to Google Docs.', { field: 'pageId' });
    requireOnline(ctx);
    await ctx.sleep(300, ctx.signal);
    ctx.progress(1, 2, 'Uploading to Google Docs');
    const prev = links(ctx).get(req.pageId);
    gLog(ctx, prev ? 'PATCH' : 'POST', 'www.googleapis.com', '/upload/drive/v3/files', 200, 920);
    await ctx.sleep(400, ctx.signal);
    const fileId = prev?.fileId ?? `1${ctx.id().replace(/-/g, '').slice(0, 32)}`;
    links(ctx).put({ id: req.pageId, fileId });
    ctx.progress(2, 2, 'Done');
    return { fileId, webViewLink: `https://docs.google.com/document/d/${fileId}/edit` };
  },
};
