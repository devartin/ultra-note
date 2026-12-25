/**
 * page_* (§11.3 Pages and docs): tree CRUD with fractional sort keys, docs with revs + CONFLICT, autosave versions,
 * duplicate (job), turn-into-page, trash/restore/purge, backlinks, outline, block lookup, template flag.
 * Also wires the Getting Started checklist auto-ticks.
 */
import { BackendError } from '../../errors';
import type { Backlink, Id, PageMeta, TipTapDoc, TipTapNode } from '../../types';
import type { MockCtx, MockHandlers, PageRecord, WorkspaceRecord } from '../ctx';
import { b, docText, extractBlocks, findBlock, inlineText, makeDoc, outgoingLinks, outline, regenerateIds, setTodoChecked, walkBlocks } from '../lib/doc';
import { fold, tokenize } from '../lib/search';
import type { RowRecord } from './db';
import { TITLE_MAX } from '../lib/pages';
import { byNewest, type VersionRecord } from '../lib/versions';
import { kvRead, kvWrite } from './kv';

/** Rust `MAX_RECENTS`. */
const RECENTS_MAX = 50;
/** Rust `RECENT_REWRITE_MS`: opening the most recent page again within a minute writes nothing. */
const RECENT_REWRITE_MS = 60_000;
const AUTO_VERSION_MIN_AGE = 10 * 60_000;
const AUTO_VERSION_MIN_CHARS = 64;

function breadcrumbs(ctx: MockCtx, rec: PageRecord) {
  return [...ctx.pages.ancestors(rec.id), rec].map((p) => {
    const crumb: { id: Id; title: string; icon?: PageRecord['icon'] } = { id: p.id, title: p.title };
    if (p.icon) crumb.icon = p.icon;
    return crumb;
  });
}

/** A visit (Rust `workspace_touch_recent`): the page goes first in the workspace's recents with the time. */
export function pushRecent(ctx: MockCtx, workspaceId: Id, pageId: Id): void {
  const t = ctx.db.table<WorkspaceRecord>('workspaces');
  const ws = t.get(workspaceId);
  if (!ws) return;
  const now = ctx.clock.now();
  const at = ws.recentAt?.[pageId];
  if (ws.recents[0] === pageId && at !== undefined && now - at < RECENT_REWRITE_MS) return;
  t.update(workspaceId, (w) => {
    w.recents = [pageId, ...w.recents.filter((r) => r !== pageId)].slice(0, RECENTS_MAX);
    const kept = new Set(w.recents);
    w.recentAt = Object.fromEntries(Object.entries({ ...w.recentAt, [pageId]: now }).filter(([id]) => kept.has(id)));
  });
}

function maybeAutoVersion(ctx: MockCtx, pageId: Id, doc: TipTapDoc): void {
  const versions = ctx.db.table<VersionRecord>('versions').filter((v) => v.targetId === pageId && v.targetKind === 'page_doc');
  const last = versions.sort(byNewest)[0];
  const now = ctx.clock.now();
  if (last && now - last.createdAt < AUTO_VERSION_MIN_AGE) return;
  const newLen = docText(doc).length;
  const oldLen = last ? docText(last.snapshot as TipTapDoc).length : 0;
  if (last && Math.abs(newLen - oldLen) < AUTO_VERSION_MIN_CHARS) {
    // Same length can still hide a rewrite; compare text when lengths are close.
    if (docText(last.snapshot as TipTapDoc) === docText(doc)) return;
    if (Math.abs(newLen - oldLen) < AUTO_VERSION_MIN_CHARS / 4) return;
  }
  ctx.versions.create({ targetId: pageId, targetKind: 'page_doc', reason: 'auto', snapshot: doc });
}

function pageDocOrNull(ctx: MockCtx, rec: PageRecord): { doc: TipTapDoc | null; rev: number } {
  const d = ctx.docs.get(rec.id);
  if (d) return { doc: d.doc, rev: d.rev };
  if (rec.kind === 'doc' || rec.kind === 'dashboard') return { doc: makeDoc([b.p()]), rev: 0 };
  return { doc: null, rev: 0 };
}

function duplicateTree(ctx: MockCtx, rootId: Id, deep: boolean, onStep: (n: number, total: number) => void): PageRecord {
  const root = ctx.pages.require(rootId);
  const subtree = deep ? [root, ...ctx.pages.descendants(rootId)] : [root];
  const map: Record<string, string> = {};
  let n = 0;
  let copyRoot: PageRecord | null = null;
  for (const src of subtree) {
    const isRoot = src.id === rootId;
    const parentId = isRoot ? src.parentId : map[src.parentId as string];
    const copy = ctx.pages.create({
      workspaceId: src.workspaceId,
      parentId: parentId ?? null,
      kind: src.kind,
      title: isRoot ? `${src.title || 'Untitled'} (copy)` : src.title,
      icon: src.icon,
      cover: src.cover,
      flags: { ...src.flags },
      afterId: isRoot ? src.id : undefined,
      silent: true,
    });
    if (!isRoot) {
      // Keep the relative order of the source subtree.
      ctx.pages.table().update(copy.id, (r) => {
        r.sortKey = src.sortKey;
      });
    }
    map[src.id] = copy.id;
    const d = ctx.docs.get(src.id);
    if (d) ctx.docs.save(copy.id, 'page', regenerateIds(d.doc, () => ctx.blockId()));
    if (isRoot) copyRoot = copy;
    onStep(++n, subtree.length);
  }
  if (!copyRoot) throw new BackendError('INTERNAL', 'Duplicate failed');
  ctx.events.internal('page:duplicated', { sourceId: rootId, newId: copyRoot.id, map });
  ctx.pages.emitTree(root.workspaceId, [...Object.values(map), ...(root.parentId ? [root.parentId] : [])]);
  return copyRoot;
}

function rewritePageRefs(doc: TipTapDoc, map: Record<string, string>): TipTapDoc {
  const visit = (n: TipTapDoc['content'][number]) => {
    if ((n.type === 'pageRef' || n.type === 'pageLink') && n.attrs?.pageId && map[n.attrs.pageId as string]) {
      n.attrs = { ...n.attrs, pageId: map[n.attrs.pageId as string] };
    }
    n.content?.forEach(visit);
  };
  doc.content.forEach(visit);
  return doc;
}

/** A block's text for backlink snippets: page mentions become "@Title"; `at` is where the first link to `target` starts. */
/** ±60 characters of `text` around a place in it. */
function around(text: string, at: number, length: number): string {
  const start = Math.max(0, at - 60);
  const end = Math.min(text.length, at + length + 60);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

interface NoteSource {
  doc: TipTapDoc;
  updatedAt: number;
  source: Pick<Backlink, 'sourceId' | 'sourceTitle' | 'sourceIcon' | 'sourceKind' | 'sourcePath'>;
}

/** The live documents of the target's workspace that could link to it: its other pages, and the notes of database rows. */
function notesOf(ctx: MockCtx, target: PageRecord): NoteSource[] {
  const out: NoteSource[] = [];
  for (const p of ctx.pages.table().values()) {
    if (p.deletedAt || p.id === target.id || p.workspaceId !== target.workspaceId) continue;
    const doc = ctx.docs.get(p.id)?.doc;
    if (doc) out.push({ doc, updatedAt: p.updatedAt, source: { sourceId: p.id, sourceTitle: p.title || 'Untitled', ...(p.icon ? { sourceIcon: p.icon } : {}) } });
  }
  const dbs = ctx.db.table<{ id: Id; primaryPropId: Id }>('db_databases');
  for (const r of ctx.db.table<RowRecord>('db_rows').values()) {
    const doc = r.deletedAt ? undefined : ctx.docs.get(r.id)?.doc;
    const home = doc && ctx.pages.get(r.databaseId);
    if (!doc || !home || home.deletedAt || home.workspaceId !== target.workspaceId) continue;
    const title = r.values[dbs.get(r.databaseId)?.primaryPropId ?? ''] as { v?: { text?: string }[] } | undefined;
    const icon = r.icon ?? home.icon;
    out.push({
      doc,
      updatedAt: r.updatedAt,
      source: {
        sourceId: r.id,
        sourceTitle: (title?.v ?? []).map((t) => t.text ?? '').join('') || 'Untitled',
        ...(icon ? { sourceIcon: icon } : {}),
        sourceKind: 'row',
        sourcePath: [...ctx.pages.ancestors(home.id), home].map((x) => x.title || 'Untitled'),
      },
    });
  }
  return out;
}

function snippetText(container: TipTapNode | null, target: Id, ctx: MockCtx): { text: string; at: number | null } {
  let text = '';
  let at: number | null = null;
  const walk = (n: TipTapNode) => {
    if (n.type === 'mention') {
      const a = n.attrs as { kind?: string; pageId?: string; label?: string } | undefined;
      if ((a?.kind === 'page' || a?.pageId) && a?.pageId && !a.label) {
        if (a.pageId === target && at === null) at = text.length;
        const p = ctx.pages.get(a.pageId);
        text += '@' + (p && !p.deletedAt ? p.title || 'Untitled' : 'Deleted page');
        return;
      }
      text += inlineText(n);
      return;
    }
    if (n.type === 'text' || n.type === 'hardBreak' || n.type === 'emoji' || n.type === 'mathInline') {
      text += inlineText(n);
      return;
    }
    n.content?.forEach(walk);
  };
  const content = container?.content?.[0];
  content?.content?.forEach(walk);
  return { text, at };
}

export const handlers: MockHandlers = {
  // The browser prints the page itself (the desktop app opens the system print dialog).
  page_print: () => {
    window.setTimeout(() => window.print(), 50);
  },

  // As Rust: a page in Trash still opens (read-only, with Restore: ED-23); only a purged one is NOT_FOUND. A read, not
  // a visit: the shell records visits with workspace_touch_recent.
  page_get: (req, ctx) => {
    const rec = ctx.pages.get(req.id);
    if (!rec) throw new BackendError('NOT_FOUND', 'Page not found');
    const { doc, rev } = pageDocOrNull(ctx, rec);
    return { meta: ctx.pages.toMeta(rec), doc, docRev: rev, breadcrumbs: breadcrumbs(ctx, rec) };
  },

  page_get_meta: (req, ctx) => {
    const out: PageMeta[] = [];
    for (const id of req.ids.slice(0, 1000)) {
      const rec = ctx.pages.get(id);
      if (rec) out.push(ctx.pages.toMeta(rec));
    }
    return out;
  },

  page_create: (req, ctx) => {
    let doc = req.doc;
    let icon = req.icon;
    let cover: PageRecord['cover'];
    let flags: PageRecord['flags'] = {};
    if (req.templatePageId) {
      const tpl = ctx.pages.require(req.templatePageId);
      const tdoc = ctx.docs.get(tpl.id)?.doc;
      if (tdoc && !doc) doc = regenerateIds(tdoc, () => ctx.blockId());
      icon ??= tpl.icon;
      cover = tpl.cover;
      flags = { ...tpl.flags, template: false };
    }
    if (doc) doc = regenerateIds(doc, () => ctx.blockId());
    const ws = ctx.db.table<WorkspaceRecord>('workspaces').require(req.workspaceId, 'Workspace');
    // New documents start with the workspace's page defaults; only values that differ from the plain default are set
    // (as Rust's page_create does).
    if (req.kind === 'doc' && !req.templatePageId) {
      const d = ws.defaults;
      flags = { ...(d.font && d.font !== 'sans' ? { font: d.font } : {}), ...(d.fullWidth ? { fullWidth: true } : {}), ...(d.smallText ? { smallText: true } : {}), ...flags };
    }
    if (req.kind !== 'doc' && req.kind !== 'dashboard') throw new BackendError('INVALID', 'Use db_create or sheet_workbook_create', { field: 'kind' });
    // Initial flags (brief §3), merged over the defaults like Rust's `PageFlags::apply`; only documents can be projects.
    if (req.flags) {
      if (req.flags.project === true && req.kind !== 'doc') throw new BackendError('INVALID', 'only documents can be projects', { field: 'flags' });
      flags = { ...flags, ...req.flags };
    }
    const rec = ctx.pages.create({
      workspaceId: req.workspaceId,
      parentId: req.parentId,
      kind: req.kind,
      title: req.title,
      icon,
      cover,
      flags,
      afterId: req.afterId,
      doc,
    });
    // As in Rust: "Write a document" ticks for a document, not a project or a dashboard (r1-shell-x-apps).
    if (!ctx.seeding && req.kind === 'doc' && req.flags?.project !== true) ctx.events.internal('gettingStarted:tick', { item: 'create_page' });
    return { meta: ctx.pages.toMeta(rec), docRev: ctx.docs.get(rec.id)?.rev ?? 0 };
  },

  page_update_meta: (req, ctx) => {
    const p = req.patch ?? {};
    if (p.title !== undefined && p.title.length > TITLE_MAX) throw new BackendError('INVALID', 'Title is too long', { field: 'title' });
    if (p.cover && p.cover.t === 'asset' && !(p.cover.posY >= 0 && p.cover.posY <= 1)) {
      throw new BackendError('INVALID', 'Cover position must be between 0 and 1', { field: 'cover' });
    }
    const patch: Parameters<MockCtx['pages']['update']>[1] = {};
    if (p.title !== undefined) patch.title = p.title;
    if ('icon' in p) patch.icon = p.icon ?? undefined;
    if ('cover' in p) patch.cover = p.cover ?? undefined;
    if (p.flags) {
      if (p.flags.project === true && ctx.pages.require(req.id).kind !== 'doc') throw new BackendError('INVALID', 'only documents can be projects', { field: 'flags' });
      patch.flags = p.flags as PageRecord['flags'];
    }
    return ctx.pages.toMeta(ctx.pages.update(req.id, patch));
  },

  page_save_doc: (req, ctx) => {
    if (req.ownerKind === 'page') {
      const rec = ctx.pages.require(req.ownerId);
      if (rec.flags.locked) throw new BackendError('INVALID', 'This page is locked. Unlock it to edit.');
      const { doc, baseRev } = rebaseOnAppTicks(ctx, req.ownerId, req.doc, req.baseRev);
      const saved = ctx.docs.save(req.ownerId, 'page', doc, baseRev);
      // As Rust: the tree gets the new edited time (touch sends tree:changed) before page:changed.
      ctx.pages.touch(rec.id);
      maybeAutoVersion(ctx, rec.id, saved.doc);
      ctx.events.internal('doc:saved', { ownerId: rec.id, ownerKind: 'page', rev: saved.rev });
      ctx.emit('page:changed', { id: rec.id, docRev: saved.rev });
      return { rev: saved.rev };
    }
    const saved = ctx.docs.save(req.ownerId, 'row', req.doc, req.baseRev);
    ctx.events.internal('doc:saved', { ownerId: req.ownerId, ownerKind: 'row', rev: saved.rev });
    return { rev: saved.rev };
  },

  page_move: (req, ctx) => {
    if (req.parentId) {
      const parent = ctx.pages.require(req.parentId);
      if (parent.kind === 'database') throw new BackendError('INVALID', 'Pages can’t be moved into a database', { field: 'parentId' });
    }
    return ctx.pages.toMeta(ctx.pages.move(req.id, req.parentId, { beforeId: req.beforeId, afterId: req.afterId }));
  },

  page_duplicate: async (req, ctx) => {
    ctx.progress(0, 1, 'Copying');
    const copy = duplicateTree(ctx, req.id, req.deep, (n, total) => ctx.progress(n, total, 'Copying pages'));
    // Sub-page blocks inside copied docs should point at the copies.
    if (req.deep) {
      const map: Record<string, string> = {};
      const src = [ctx.pages.require(req.id), ...ctx.pages.descendants(req.id)];
      const dst = [copy, ...ctx.pages.descendants(copy.id)];
      src.forEach((s, i) => {
        if (dst[i]) map[s.id] = dst[i].id;
      });
      for (const d of dst) {
        const rec = ctx.docs.get(d.id);
        if (rec) ctx.docs.save(d.id, 'page', rewritePageRefs(structuredClone(rec.doc), map));
      }
    }
    return ctx.pages.toMeta(copy);
  },

  page_turn_into_page: (req, ctx) => {
    const src = ctx.pages.require(req.sourceId);
    if (!req.title || req.title.length > TITLE_MAX) throw new BackendError('INVALID', 'Give the new page a title', { field: 'title' });
    const docRec = ctx.docs.get(src.id);
    if (!docRec) throw new BackendError('NOT_FOUND', 'Nothing to move');
    const ids = new Set(req.blockIds);
    ctx.versions.create({ targetId: src.id, targetKind: 'page_doc', reason: 'pre_bulk', snapshot: docRec.doc });
    const child = ctx.pages.create({
      workspaceId: src.workspaceId,
      parentId: src.id,
      kind: 'doc',
      title: req.title,
      flags: { font: src.flags.font, smallText: src.flags.smallText, fullWidth: src.flags.fullWidth },
      silent: true,
    });
    const { doc, removed } = extractBlocks(docRec.doc, ids, b.pageRef(child.id));
    if (!removed.length) {
      ctx.pages.purge([child.id]);
      throw new BackendError('NOT_FOUND', 'Those blocks are no longer on the page');
    }
    ctx.docs.save(child.id, 'page', makeDoc(removed));
    const saved = ctx.docs.save(src.id, 'page', doc);
    // As Rust (`page_turn_into_page`): the source's edited time moves and the tree hears of both pages before
    // `page:changed` (the top bar's "Edited" follows the tree).
    ctx.pages.touch(src.id);
    ctx.pages.emitTree(src.workspaceId, [child.id]);
    ctx.emit('page:changed', { id: src.id, docRev: saved.rev });
    return { meta: ctx.pages.toMeta(child), newSourceRev: saved.rev };
  },

  page_delete: (req, ctx) => {
    for (const id of req.ids) ctx.pages.require(id);
    ctx.pages.trash(req.ids);
  },

  page_restore: (req, ctx) => ctx.pages.restore(req.ids).map((r) => ctx.pages.toMeta(r)),

  page_purge: (req, ctx) => {
    ctx.pages.purge(req.ids);
  },

  page_backlinks: (req, ctx) => {
    const target = ctx.pages.require(req.id);
    const out: Backlink[] = [];
    for (const p of notesOf(ctx, target)) {
      const seenBlocks = new Set<string>();
      for (const link of outgoingLinks(p.doc)) {
        if (link.targetPageId !== target.id || seenBlocks.has(link.blockId)) continue;
        seenBlocks.add(link.blockId);
        // Page mentions read as "@<current title>", as Rust's page_backlinks writes them (ED-29).
        const { text: raw, at } = snippetText(findBlock(p.doc, link.blockId), target.id, ctx);
        const text = raw.replace(/\s+/g, ' ').trim();
        out.push({ ...p.source, blockId: link.blockId, snippet: around(text, at ?? link.offset, 0) || p.source.sourceTitle });
      }
    }
    return out.sort((a, b2) => a.sourceTitle.localeCompare(b2.sourceTitle));
  },

  // Rust `page_unlinked_mentions`: the title as whole words, where nothing links here yet.
  page_unlinked_mentions: (req, ctx) => {
    const target = ctx.pages.require(req.id);
    const words = tokenize(target.title);
    if (target.title.replace(/[^\p{L}\p{N}]/gu, '').length < 4) return [];
    const says = new RegExp(`(?<![\\p{L}\\p{N}])${words.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'u');
    const out: Backlink[] = [];
    for (const p of notesOf(ctx, target).sort((a, b2) => b2.updatedAt - a.updatedAt)) {
      if (outgoingLinks(p.doc).some((l) => l.targetPageId === target.id)) continue;
      walkBlocks(p.doc, (v) => {
        const m = says.exec(fold(v.text));
        if (m) out.push({ ...p.source, blockId: v.id, snippet: around(v.text, m.index, m[0].length) });
      });
    }
    return out.slice(0, Math.max(1, Math.min(200, req.limit)));
  },

  page_outline: (req, ctx) => {
    ctx.pages.require(req.id);
    return outline(ctx.docs.get(req.id)?.doc);
  },

  page_get_block: (req, ctx) => {
    ctx.pages.require(req.pageId);
    const node = findBlock(ctx.docs.get(req.pageId)?.doc, req.blockId);
    return node ? { node } : null;
  },

  page_set_template: (req, ctx) => ctx.pages.toMeta(ctx.pages.update(req.id, { flags: { template: req.template } })),
};

/** Checklist items the store records (`TRACKED` in crates/emp-store/src/repo/tour.rs). */
const GS_TRACKED = new Set(['create_page', 'try_slash', 'open_palette', 'hide_numbers', 'lock', 'add_transaction', 'templates', 'capture', 'import']);

/** Rust `MAX_TICKS_KEPT`: app ticks remembered per page. */
const MAX_TICKS_KEPT = 32;
/** To-dos the app ticked per page, `[doc rev the tick saved, block id]` oldest first (Rust `Session::app_ticks`), kept
 * per mock database (each command gets its own `ctx`, the database is shared). */
const appTicks = new WeakMap<MockCtx['db'], Map<Id, [number, string][]>>();

/**
 * As Rust `save_doc` (r4-sh-gsconflict): a save based on a rev that only app ticks (Getting Started) changed since is
 * saved on top of them, with the same to-dos ticked in it; anything else changed in between stays a CONFLICT.
 */
function rebaseOnAppTicks(ctx: MockCtx, pageId: Id, doc: TipTapDoc, baseRev: number): { doc: TipTapDoc; baseRev: number } {
  const current = ctx.docs.get(pageId)?.rev ?? 0;
  if (baseRev >= current) return { doc, baseRev };
  const ticks = appTicks.get(ctx.db)?.get(pageId) ?? [];
  const blocks: string[] = [];
  for (let rev = baseRev + 1; rev <= current; rev++) {
    const t = ticks.find(([r]) => r === rev);
    if (!t) return { doc, baseRev };
    blocks.push(t[1]);
  }
  const rebased = structuredClone(doc);
  for (const block of blocks) setTodoChecked(rebased, block, true);
  return { doc: rebased, baseRev: current };
}

function recordTick(ctx: MockCtx, pageId: Id, rev: number, block: string): void {
  let pages = appTicks.get(ctx.db);
  if (!pages) appTicks.set(ctx.db, (pages = new Map()));
  const ticks = (pages.get(pageId) ?? []).filter(([r]) => r < rev);
  ticks.push([rev, block]);
  pages.set(pageId, ticks.slice(-MAX_TICKS_KEPT));
}

export function setup(ctx: MockCtx): void {
  // Getting Started checklist (§6.2): items tick themselves as the user tries each thing.
  ctx.events.on('gettingStarted:tick', ({ item }) => {
    const gs = ctx.db.meta<{ pageId: Id; items: Record<string, string> }>('gettingStarted');
    if (!gs) return;
    // Like Rust (`getting_started_tick`): every tracked tick is recorded where Home's checklist reads it.
    if (GS_TRACKED.has(item) && kvRead(ctx, 'ui.gettingStarted', item) === null) kvWrite(ctx, 'ui.gettingStarted', item, ctx.clock.now());
    const blockId = gs.items[item];
    const rec = ctx.docs.get(gs.pageId);
    const page = ctx.pages.get(gs.pageId);
    if (!blockId || !rec || !page || page.deletedAt) return;
    const doc = structuredClone(rec.doc);
    if (!setTodoChecked(doc, blockId, true)) return;
    const saved = ctx.docs.save(gs.pageId, 'page', doc, rec.rev);
    recordTick(ctx, gs.pageId, saved.rev, blockId);
    // As Rust (`StoreEvent::PageTicked`): the event names the to-do and the rev the tick was made on.
    ctx.emit('page:changed', { id: gs.pageId, docRev: saved.rev, byApp: { baseRev: rec.rev, tickedBlockId: blockId } });
  });
}
