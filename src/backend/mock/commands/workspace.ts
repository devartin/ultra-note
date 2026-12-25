/** workspace_* — v1 has a single "Personal" workspace, but the commands are general. */
import { BackendError } from '../../errors';
import type { Id, LifeAppInstance, Route, Workspace } from '../../types';
import type { KnownServices, MockCtx, MockHandlers, WorkspaceRecord } from '../ctx';
import { kvRead } from './kv';
import { pushRecent } from './page';

const table = (ctx: MockCtx) => ctx.db.table<WorkspaceRecord>('workspaces');
/** Favourites kept per workspace (Rust `MAX_FAVORITES`). */
const MAX_FAVORITES = 500;

export function toWorkspace(r: WorkspaceRecord): Workspace {
  const ws: Workspace = { id: r.id, name: r.name, favorites: [...r.favorites], defaults: { ...r.defaults } };
  if (r.icon) ws.icon = r.icon;
  if (r.dailyTemplateId) ws.dailyTemplateId = r.dailyTemplateId;
  return ws;
}

function validName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) throw new BackendError('INVALID', 'Give your workspace a name', { field: 'name' });
  if (n.length > 100) throw new BackendError('INVALID', 'That name is too long', { field: 'name' });
  return n;
}

export const handlers: MockHandlers = {
  workspace_list: (_req, ctx) =>
    table(ctx)
      .all()
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))
      .map(toWorkspace),

  workspace_create: (req, ctx) => {
    const last = table(ctx)
      .all()
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))
      .pop();
    const now = ctx.clock.now();
    const rec: WorkspaceRecord = {
      id: ctx.id(),
      sortKey: ctx.keyBetween(last?.sortKey ?? null, null),
      name: validName(req.name),
      favorites: [],
      recents: [],
      defaults: { font: 'sans', fullWidth: false, smallText: false },
      createdAt: now,
      updatedAt: now,
      rev: 1,
    };
    if (req.icon) rec.icon = req.icon;
    table(ctx).insert(rec);
    return toWorkspace(rec);
  },

  workspace_update: (req, ctx) => {
    const p = req.patch ?? {};
    const rec = table(ctx).update(req.id, (w) => {
      if (p.name !== undefined) w.name = validName(p.name);
      if ('icon' in p) {
        if (p.icon) w.icon = p.icon;
        else delete w.icon;
      }
      if (p.favorites) {
        // As Rust: at most 500, then only live pages of this workspace, each once.
        if (p.favorites.length > MAX_FAVORITES) throw new BackendError('TOO_LARGE', 'Too many favourites', { field: 'favorites' });
        const live = new Set(ctx.pages.table().filter((pg) => !pg.deletedAt && pg.workspaceId === w.id).map((pg) => pg.id));
        w.favorites = Array.from(new Set(p.favorites)).filter((id) => live.has(id));
      }
      if (p.dailyTemplateId) w.dailyTemplateId = p.dailyTemplateId;
      else if (p.dailyTemplateId === null) delete w.dailyTemplateId;
      if (p.defaults) w.defaults = { ...w.defaults, ...p.defaults };
      w.updatedAt = ctx.clock.now();
    });
    return toWorkspace(rec);
  },

  workspace_open: (req, ctx) => {
    const rec = table(ctx).require(req.id, 'Workspace');
    const pages = ctx.pages
      .table()
      .filter((p) => p.workspaceId === rec.id && !p.deletedAt)
      .map((p) => ctx.pages.toMeta(p));
    const live = new Set(pages.map((p) => p.id));
    const lastRoute = kvRead(ctx, 'ui.nav', 'lastRoute') as Route | null;
    const instances = ctx.services.get<KnownServices['lifeapp.instances']>('lifeapp.instances');
    let lifeapps: LifeAppInstance[] = [];
    try {
      lifeapps = instances ? instances(rec.id) : [];
    } catch (err) {
      console.error('[emp mock] lifeapp.instances failed', err);
    }
    const workspace = toWorkspace(rec);
    // Favourites saved before their page left are not shown (as Rust).
    workspace.favorites = workspace.favorites.filter((id) => live.has(id));
    // As Rust: pages in Trash keep their place (Home and the pickers list only pages of the tree), so a page restored
    // after a relaunch is back in Recent; only ids whose page is gone for good are left out.
    const recents = rec.recents.filter((id) => live.has(id) || ctx.pages.get(id)?.workspaceId === rec.id);
    const recentAt = Object.fromEntries(recents.flatMap((id) => (rec.recentAt?.[id] !== undefined ? [[id, rec.recentAt[id]]] : [])));
    const out: ReturnType<NonNullable<MockHandlers['workspace_open']>> = {
      workspace,
      pages,
      recents,
      recentAt,
      lifeapps,
    };
    if (lastRoute) (out as { lastRoute?: Route }).lastRoute = lastRoute;
    return out;
  },

  // As Rust: everything in it goes for good (pages in Trash too), and with the pages their databases, reminders and apps.
  workspace_delete: (req, ctx) => {
    const rec = table(ctx).require(req.id, 'Workspace');
    if (table(ctx).all().length <= 1) throw new BackendError('INVALID', 'This is your only workspace, so it can’t be deleted.');
    const apps = ctx.db.table<{ id: Id; workspaceId: Id }>('lifeapp_instances');
    for (const i of apps.filter((x) => x.workspaceId === rec.id)) apps.delete(i.id);
    const pages = ctx.pages.table().filter((p) => p.workspaceId === rec.id);
    ctx.pages.purge(pages.filter((p) => !p.parentId || ctx.pages.get(p.parentId)?.workspaceId !== rec.id).map((p) => p.id));
    table(ctx).delete(rec.id);
  },

  // As Rust: a visit to a page, spreadsheet or database; pages in Trash and templates are not recorded.
  workspace_touch_recent: (req, ctx) => {
    const rec = ctx.pages.get(req.pageId);
    if (!rec) throw new BackendError('NOT_FOUND', 'Page not found');
    if (rec.deletedAt || rec.flags.template) return;
    pushRecent(ctx, rec.workspaceId, rec.id);
  },
};
