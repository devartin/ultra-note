/** daily_note_open — finds or creates the note for a date under "Journal", newest first. */
import { BackendError } from '../../errors';
import type { MockHandlers, PageRecord, WorkspaceRecord } from '../ctx';
import { dailyNoteDoc, dailyTitle, isIsoDate, templateDoc } from '../lib/templates';

export const handlers: MockHandlers = {
  daily_note_open: (req, ctx) => {
    if (!isIsoDate(req.date)) throw new BackendError('INVALID', 'Dates look like 2026-11-26', { field: 'date' });
    const workspaceId = ctx.workspaceId();
    const pages = ctx.pages.table();
    const key = `daily:${req.date}`;
    const existing = pages.find((p) => p.templateKey === key && !p.deletedAt && p.workspaceId === workspaceId);
    if (existing) return ctx.pages.toMeta(existing);
    let root: PageRecord | undefined = pages.find((p) => p.templateKey === 'daily:root' && !p.deletedAt && p.workspaceId === workspaceId);
    if (!root) {
      root = ctx.pages.create({
        workspaceId,
        parentId: null,
        kind: 'doc',
        title: 'Journal',
        icon: { t: 'lucide', v: 'notebook' },
        templateKey: 'daily:root',
      });
    }
    const own = ctx.db.table<WorkspaceRecord>('workspaces').get(workspaceId)?.dailyTemplateId;
    // Keep notes in descending date order.
    const siblings = ctx.pages.children(root.id, workspaceId).filter((p) => p.templateKey?.startsWith('daily:'));
    const before = siblings.find((p) => (p.templateKey as string).slice(6) < req.date);
    const rec = ctx.pages.create({
      workspaceId,
      parentId: root.id,
      kind: 'doc',
      title: dailyTitle(req.date),
      icon: { t: 'lucide', v: req.date === ctx.clock.today() ? 'sun' : 'calendar' },
      templateKey: key,
      beforeId: before?.id,
      doc: (own && templateDoc(ctx, own, req.date)?.doc) || dailyNoteDoc(),
    });
    return ctx.pages.toMeta(rec);
  },
};
