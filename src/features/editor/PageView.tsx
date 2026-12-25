/**
 * Doc page route entry (§6.1, §7): cover, icon, title, the block editor, the pages that link here, find & replace, page
 * history and conflict handling. Keeps the doc in sync with `page:changed` and flushes autosave on route change.
 *
 *   <PageView pageId="…" blockId?="…" />     // blockId scrolls to and flashes that block
 */
import type { Editor as TEditor } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { AnimatePresence, m } from 'motion/react';
import { FileWarning, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, hasCode, listen } from '@/backend';
import type { Cover, Id, PageFlags, PageGetResult, PageMeta, TipTapDoc } from '@/backend/types';
import { countPage, countSentence, editorOpened } from './lib/wordCount';
import { registerCommands } from '@/app/commands';
import { navigate } from '@/app/router';
import { cn } from '@/lib/cn';
import { isMac, shortcutLabel } from '@/lib/platform';
import { notify } from '@/stores/toasts';
import { useWorkspace } from '@/stores/workspace';
import { useDesktopDrop } from '@/features/shell/ImportDialog';
import { useTree } from '@/stores/tree';
import { useNav } from '@/stores/nav';
import { useUi } from '@/stores/ui';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { Skeleton, useSkeletonDelay } from '@/ui/Skeleton';
import '@/styles/editor.css';
import { Editor } from './Editor';
import { existingSaver } from './useDocSave';
import { registerFlush } from '@/app/boot';
import { claimFocus } from './lib/claimFocus';
import { REMOTE_META, type DocSaver, type SaverSnapshot } from './useDocSave';
import { findBlockById, makeContainer, revealPos, toggleAll } from './lib/blocks';
import { insertBlocksSlice, insertImageFiles } from './extensions/clipboard';
import { internalHref } from './lib/links';
import { normaliseDocJson } from './lib/normalize';
import { rememberPage } from './lib/pageInfo';
import { scrollToBlock } from './nodeviews/dom';
import { Backlinks } from './page/Backlinks';
import { FindBar } from './page/FindBar';
import { addToTasks, currentLine, hasTasks } from './lib/blockTasks';
import { insertCommands } from './menus/insertCommands';
import { HistoryDrawer } from './page/HistoryDrawer';
import { PageHeader } from './page/PageHeader';

export interface PageViewProps {
  pageId: Id;
  blockId?: string;
}

const cache = new Map<Id, PageGetResult>();

function usePage(pageId: Id) {
  const [state, setState] = useState<{ data: PageGetResult | null; error: unknown; loading: boolean }>(() => ({ data: cache.get(pageId) ?? null, error: null, loading: !cache.has(pageId) }));
  const load = useCallback(async () => {
    try {
      const res = await api.page.get({ id: pageId });
      cache.set(pageId, res);
      rememberPage(res.meta);
      setState({ data: res, error: null, loading: false });
      return res;
    } catch (e) {
      setState((s) => ({ data: s.data, error: e, loading: false }));
      return null;
    }
  }, [pageId]);
  useEffect(() => {
    setState({ data: cache.get(pageId) ?? null, error: null, loading: !cache.has(pageId) });
    void load();
  }, [pageId, load]);
  return { ...state, reload: load };
}

function textOf(editor: TEditor, blockId: string): string {
  const b = findBlockById(editor.state.doc, blockId);
  return b ? b.content.textContent.trim().slice(0, 200) : '';
}

/**
 * Ticks the to-do `blockId` in the editor's own document, as the app just did in the saved one (Getting Started): not
 * an undo step and not an edit to save. Does nothing when the block is gone, is not a to-do or is ticked already.
 */
function tickTodo(editor: TEditor, blockId: string): void {
  const b = findBlockById(editor.state.doc, blockId);
  if (!b || b.content.type.name !== 'todoItem' || b.content.attrs.checked === true) return;
  const tr = editor.state.tr.setNodeMarkup(b.contentPos, undefined, { ...b.content.attrs, checked: true });
  editor.view.dispatch(tr.setMeta(REMOTE_META, true).setMeta('addToHistory', false));
}

/** At most one block, no text and nothing but paragraphs: what a new page holds before anything is written. */
function isBlankDoc(doc: TipTapDoc | null | undefined): boolean {
  if (!doc) return true;
  let blocks = 0;
  let blank = true;
  const walk = (n: { type?: string; text?: string; content?: unknown[] }) => {
    if (!blank) return;
    if (n.type === 'blockContainer') blocks++;
    if (n.type === 'text' && (n.text ?? '').trim()) blank = false;
    if (n.type && !['doc', 'blockGroup', 'blockContainer', 'paragraph', 'text', 'hardBreak'].includes(n.type)) blank = false;
    for (const c of (n.content ?? []) as (typeof n)[]) walk(c);
  };
  walk(doc as unknown as { type?: string; content?: unknown[] });
  return blank && blocks <= 1;
}

export default function PageView({ pageId, blockId }: PageViewProps) {
  const { data, error, loading, reload } = usePage(pageId);
  const treeMeta = useTree((s) => s.byId.get(pageId));
  const meta: PageMeta | null = useMemo(() => {
    if (!data) return treeMeta ?? null;
    if (treeMeta && treeMeta.updatedAt >= data.meta.updatedAt) return { ...data.meta, ...treeMeta };
    return data.meta;
  }, [data, treeMeta]);
  const [editor, setEditor] = useState<TEditor | null>(null);
  const saverRef = useRef<DocSaver | null>(null);
  const [status, setStatus] = useState<SaverSnapshot | null>(null);
  const [find, setFindOpen] = useState<{ replace: boolean; token: number } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const wsDefaults = useWorkspace((s) => s.workspace?.defaults);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const showSkeleton = useSkeletonDelay(loading && !data);

  const readOnly = !!meta?.flags.locked || !!meta?.deletedAt;

  // ── meta edits (optimistic through the tree store)
  const patchMeta = useCallback(
    (patch: { title?: string; icon?: PageMeta['icon'] | null; cover?: Cover | null; flags?: Partial<PageFlags> }) => {
      void useTree.getState().updateMeta(pageId, patch);
      const cur = cache.get(pageId);
      if (cur) {
        const next: PageMeta = { ...cur.meta };
        if (patch.title !== undefined) next.title = patch.title;
        if ('icon' in patch) next.icon = patch.icon ?? undefined;
        if ('cover' in patch) next.cover = patch.cover ?? undefined;
        if (patch.flags) next.flags = { ...next.flags, ...patch.flags };
        next.updatedAt = Date.now();
        cache.set(pageId, { ...cur, meta: next });
      }
    },
    [pageId],
  );
  // The title saves 300 ms after the last key; leaving the page, the window closing or a lock saves it at once.
  const titlePending = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const onTitle = useCallback(
    (title: string) => {
      if (titlePending.current) clearTimeout(titlePending.current.timer);
      const run = () => {
        titlePending.current = null;
        patchMeta({ title });
      };
      titlePending.current = { timer: setTimeout(run, 300), run };
    },
    [patchMeta],
  );
  const flushTitle = useCallback(() => {
    const p = titlePending.current;
    if (!p) return;
    clearTimeout(p.timer);
    p.run();
  }, []);
  useEffect(() => {
    const off = registerFlush(flushTitle);
    return () => {
      off();
      flushTitle();
    };
  }, [pageId, flushTitle]);

  // ── a page left blank goes away (ED-29): a document made moments ago (Ctrl+N, New) and left with no title, text,
  // icon, cover or sub-pages, and that no other document links to, is removed when you go elsewhere, so the sidebar
  // doesn't fill up with "Untitled".
  const latest = useRef<{ meta: PageMeta | null; editor: TEditor | null; readOnly: boolean }>({ meta: null, editor: null, readOnly: true });
  latest.current = { meta, editor, readOnly };
  useEffect(() => {
    const id = pageId;
    return () => {
      const { meta: m, editor: ed, readOnly: ro } = latest.current;
      const pendingTitle = titlePending.current !== null;
      setTimeout(() => {
        if (!m || m.id !== id || ro || pendingTitle) return;
        const fresh = useTree.getState().byId.get(id) ?? m;
        const blankMeta =
          fresh.kind === 'doc' &&
          !fresh.title &&
          !fresh.icon &&
          !fresh.cover &&
          !fresh.hasChildren &&
          !fresh.appInstanceId &&
          !fresh.deletedAt &&
          !fresh.flags.project &&
          !fresh.flags.template &&
          Date.now() - fresh.createdAt < 30 * 60_000;
        if (!blankMeta) return;
        // Still on screen (the same page reopened, or in the side peek): keep it.
        const shown = (r: { t: string; id?: string } | null) => !!r && r.t === 'page' && r.id === id;
        if (shown(useNav.getState().route) || shown(useUi.getState().peek)) return;
        // The editor's own document when it is still alive; the saved one when the page was left before it loaded.
        const docNow = ed && !ed.isDestroyed ? Promise.resolve(ed.getJSON() as TipTapDoc) : api.page.get({ id }).then((r) => r.doc);
        void docNow
          .then(async (doc) => {
            if (!isBlankDoc(doc)) return;
            // A page another document points at (a `/page` sub-page block, a mention) stays: removing it would leave
            // that link opening "This page doesn't exist".
            const links = await api.page.backlinks({ id });
            if (links.length) return;
            await api.page.delete({ ids: [id] });
            await api.page.purge({ ids: [id] });
          })
          .catch(() => undefined);
      }, 0);
    };
  }, [pageId]);

  // ── remote changes
  useEffect(() => {
    return listen('page:changed', (e) => {
      if (e.id !== pageId || e.docRev === undefined) return;
      const saver = saverRef.current;
      if (!editor || !saver) return;
      // The app ticked a Getting Started to-do (r4-sh-gsconflict): tick it here too, at once and outside undo history,
      // so typing on the page never meets a conflict. At the tick's base this copy is now the tick's rev plus any
      // unsaved typing; otherwise the backend saves the next version on top of the tick.
      if (e.byApp && !editor.isDestroyed) {
        tickTodo(editor, e.byApp.tickedBlockId);
        if (!saver.saving && saver.rev === e.byApp.baseRev) {
          saver.setRev(e.docRev);
          return;
        }
      }
      if (saver.saving || e.docRev <= saver.rev) return;
      if (saver.isDirty) return; // the next save will surface a conflict
      void api.page.get({ id: pageId }).then((res) => {
        cache.set(pageId, res);
        if (res.docRev <= saver.rev || saver.isDirty || editor.isDestroyed) return;
        const sel = editor.state.selection;
        editor.chain().setMeta(REMOTE_META, true).setMeta('addToHistory', false).setContent(normaliseDocJson(res.doc), { emitUpdate: true }).run();
        saver.setRev(res.docRev);
        try {
          editor.commands.setTextSelection({ from: Math.min(sel.from, editor.state.doc.content.size - 1), to: Math.min(sel.to, editor.state.doc.content.size - 1) });
        } catch {
          /* selection reset */
        }
      });
    });
  }, [pageId, editor]);

  // ── files dropped from the OS onto the page in the desktop app (file:dropped, routed by the Import dialog)
  useDesktopDrop(
    rootRef,
    editor && !readOnly && meta
      ? (grants, at) =>
          void (async () => {
            try {
              const job = await api.asset.importGrants({ grantIds: grants.map((g) => g.grantId), workspaceId: meta.workspaceId });
              const assets = await job.result;
              const pos = editor.view.posAtCoords({ left: at.x, top: at.y })?.pos;
              if (pos != null) editor.commands.setTextSelection(pos);
              const nodes = assets.map((a) =>
                makeContainer(editor.schema, a.mime.startsWith('image/') ? editor.schema.nodes.image.create({ assetId: a.id, width: null, align: 'center', caption: '', pendingUrl: null }) : editor.schema.nodes.file.create({ assetId: a.id })),
              );
              insertBlocksSlice(editor.view, new Slice(Fragment.from(nodes), 0, 0));
            } catch (e) {
              notify.fromError(e, "Couldn’t add those files");
            }
          })()
      : null,
  );

  // ── very large documents (§7.11): suggest splitting
  const large = useMemo(() => (data?.doc ? JSON.stringify(data.doc).length > 2 * 1024 * 1024 : false), [data?.doc]);

  // ── scroll to a block (backlinks, search, links)
  useEffect(() => {
    if (!editor || !blockId) return;
    const t = setTimeout(() => {
      const b = findBlockById(editor.state.doc, blockId);
      if (!b) return;
      const tr = revealPos(editor.state, b.pos + 1);
      if (tr) editor.view.dispatch(tr.setMeta('addToHistory', false));
      requestAnimationFrame(() => scrollToBlock(editor.view, blockId));
    }, 60);
    return () => clearTimeout(t);
  }, [editor, blockId]);

  // ── focus: empty pages focus the title, otherwise nothing steals focus
  // A page made a moment ago holds on to the focus briefly: the sidebar's New menu hands it back to its button once
  // its exit animation ends, which can be after this (DB-20).
  useEffect(() => {
    if (!data || !editor || readOnly) return;
    if (data.meta.title || (data.doc?.content?.[0]?.content?.length ?? 0) > 1 || blockId || !titleRef.current) return;
    if (Date.now() - data.meta.createdAt < 15_000) return claimFocus(titleRef.current);
    titleRef.current.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, data?.meta.id]);

  const flush = useCallback(async () => {
    await saverRef.current?.flush();
  }, []);

  // ── turn into page (⌘⌥9, block menu)
  const turnIntoPage = useCallback(
    async (ids: string[]) => {
      const ed = editor;
      if (!ed || !ids.length) return;
      const title = ids.length === 1 ? textOf(ed, ids[0]) || 'Untitled' : 'Untitled';
      try {
        await saverRef.current?.flush();
        const res = await api.page.turnIntoPage({ sourceId: pageId, blockIds: ids, title });
        useTree.getState().upsert([res.meta]);
        rememberPage(res.meta);
        // Mirror the backend's edit locally: the first block becomes a pageRef, the others go away.
        const blocks = ids.map((id) => findBlockById(ed.state.doc, id)).filter((b): b is NonNullable<typeof b> => !!b).sort((a, b) => a.pos - b.pos);
        if (blocks.length) {
          const tr = ed.state.tr;
          for (const b of [...blocks].slice(1).reverse()) tr.delete(tr.mapping.map(b.pos), tr.mapping.map(b.end));
          const first = blocks[0];
          tr.replaceWith(first.pos, first.end, Fragment.from(makeContainer(ed.schema, ed.schema.nodes.pageRef.create({ pageId: res.meta.id }))));
          ed.view.dispatch(tr.setMeta(REMOTE_META, true));
        }
        saverRef.current?.setRev(res.newSourceRev);
        notify.success(`Moved to “${res.meta.title || 'Untitled'}”`, { action: { label: 'Open', onClick: () => navigate({ t: 'page', id: res.meta.id }) } });
      } catch (e) {
        notify.fromError(e, "Couldn’t turn that into a page");
      }
    },
    [editor, pageId],
  );

  const hooks = useMemo(
    () => ({
      find: (replace: boolean) => setFindOpen((f) => ({ replace: replace || !!f?.replace, token: (f?.token ?? 0) + 1 })),
      turnIntoPage: (ids: string[]) => void turnIntoPage(ids),
      blockLink: (id: string) => internalHref(pageId, id),
    }),
    [turnIntoPage, pageId],
  );

  // ⌘F / ⌘⌥F anywhere on the page (the editor handles them itself when focused).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.code !== 'KeyF' || e.shiftKey) return;
      e.preventDefault();
      hooks.find(e.altKey);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hooks]);

  // Palette commands while a page is open. Registered once per page: what they need is read when they run.
  const now = useRef({ hooks, patchMeta, flags: meta?.flags, defaults: wsDefaults, editor });
  now.current = { hooks, patchMeta, flags: meta?.flags, defaults: wsDefaults, editor };
  useEffect(() => {
    const page = { section: 'Page', scope: 'doc' as const, searchOnly: true };
    const open = () => !now.current.flags?.locked;
    const click = (sel: string) => rootRef.current?.querySelector<HTMLElement>(sel)?.click();
    return registerCommands([
      { ...page, id: 'page.find', title: 'Find in page', icon: 'search', shortcut: 'mod+f', searchOnly: false, run: () => now.current.hooks.find(false) },
      { ...page, id: 'page.findReplace', title: 'Find and replace', icon: 'replace', shortcut: 'mod+alt+f', keywords: ['change', 'substitute'], run: () => now.current.hooks.find(true) },
      { ...page, id: 'page.wordCount', title: 'Word count', icon: 'sigma', scope: ['doc', 'row'], keywords: ['count words', 'characters', 'length', 'reading time', 'how long'], run: () => void countPage(pageId).then((c) => notify.info(countSentence(c), { id: 'word-count' })).catch((e) => notify.fromError(e, 'Couldn’t count the words')) },
      { ...page, id: 'page.history', title: 'Page history', icon: 'history', keywords: ['versions', 'restore', 'undo'], searchOnly: false, run: () => setHistoryOpen(true) },
      { ...page, id: 'page.saveVersion', title: 'Save a version of this page', icon: 'save', keywords: ['snapshot', 'version'], run: () => setHistoryOpen(true) },
      { ...page, id: 'page.rename', title: 'Rename this page', icon: 'pencil', keywords: ['title', 'name'], when: open, run: () => (titleRef.current?.focus(), titleRef.current?.select()) },
      { ...page, id: 'page.icon', title: 'Page icon', icon: 'shapes', keywords: ['add icon', 'change icon', 'remove icon', 'emoji'], when: open, run: () => click('.emp-page-head button.emp-page-icon, [data-add-icon]') },
      { ...page, id: 'page.cover', title: 'Page cover', icon: 'image', keywords: ['add cover', 'header image', 'banner', 'picture'], when: open, run: () => click('.emp-cover-actions button, [data-add-cover]') },
      { ...page, id: 'page.font.sans', title: 'Page font: Default', icon: 'type', run: () => now.current.patchMeta({ flags: { font: 'sans' } }) },
      { ...page, id: 'page.font.serif', title: 'Page font: Serif', icon: 'type', run: () => now.current.patchMeta({ flags: { font: 'serif' } }) },
      { ...page, id: 'page.font.mono', title: 'Page font: Mono', icon: 'type', run: () => now.current.patchMeta({ flags: { font: 'mono' } }) },
      // These two stand in front of the general ones: a page without a setting of its own follows the workspace's.
      { ...page, id: 'page.fullWidth', title: 'Full width on or off', icon: 'move-horizontal', keywords: ['wide', 'wider', 'page width', 'margins'], run: () => now.current.patchMeta({ flags: { fullWidth: !(now.current.flags?.fullWidth ?? now.current.defaults?.fullWidth) } }) },
      { ...page, id: 'page.smallText', title: 'Small text on or off', icon: 'a-large-small', keywords: ['smaller text', 'font size'], run: () => now.current.patchMeta({ flags: { smallText: !(now.current.flags?.smallText ?? now.current.defaults?.smallText) } }) },
      { ...page, id: 'page.toggleAll', title: 'Expand or collapse all toggles', icon: 'chevrons-up-down', shortcut: 'mod+alt+t', keywords: ['fold', 'unfold'], run: () => now.current.editor && toggleAll(now.current.editor.state, (tr) => now.current.editor?.view.dispatch(tr)) },
      {
        ...page,
        id: 'page.addToTasks',
        title: 'Add this line to Tasks',
        icon: 'list-todo',
        keywords: ['task', 'todo', 'to-do', 'make a task', 'action point'],
        when: () => open() && hasTasks(),
        run: () => {
          const e = now.current.editor;
          const line = e && currentLine(e);
          if (e && line) void addToTasks(e, [line]);
          else notify.info('Click in the line first', { description: 'The line the cursor is in becomes the task.' });
        },
      },
      ...insertCommands(() => (open() ? now.current.editor : null)),
    ]);
  }, [pageId]);

  // Flush when leaving the page.
  useEffect(() => () => void saverRef.current?.flush(), [pageId]);

  useEffect(() => (editor ? editorOpened(pageId, editor) : undefined), [pageId, editor]);

  const onReady = useCallback((ed: TEditor, saver: DocSaver | null) => {
    setEditor(ed);
    saverRef.current = saver ?? existingSaver(ed) ?? null;
  }, []);

  const focusEditorStart = () => {
    if (!editor) return;
    const first = editor.state.doc.firstChild?.firstChild;
    if (!first) return;
    const content = first.firstChild;
    const tr = editor.state.tr;
    if (content && !content.isTextblock) tr.insert(1, makeContainer(editor.schema, editor.schema.nodes.paragraph.create()));
    tr.setSelection(TextSelection.create(tr.doc, 3)).scrollIntoView();
    editor.view.dispatch(tr);
    // Focus synchronously so the next keystroke lands in the editor, not the title.
    editor.view.focus();
  };

  // ── render
  if (error && !data) {
    const missing = hasCode(error, 'NOT_FOUND');
    return (
      <div className="emp-page-missing">
        <EmptyState
          icon={FileWarning}
          title={missing ? 'This page doesn’t exist' : 'This page couldn’t be opened'}
          body={missing ? 'It may have been deleted permanently, or the link is out of date.' : 'Something went wrong while loading it. Try again in a moment.'}
          actions={
            <Button variant="secondary" onClick={() => (missing ? navigate({ t: 'home' }) : void reload())}>
              {missing ? 'Open Home' : 'Try again'}
            </Button>
          }
        />
      </div>
    );
  }

  if (!data || !meta) {
    return (
      <div className="emp-page" aria-busy="true">
        {showSkeleton ? (
          <div className="emp-page-column">
            <div className="emp-page-head">
              <Skeleton height={40} width="55%" radius={6} className="mt-16" />
            </div>
            <div className="mt-8 flex flex-col gap-3">
              {[92, 84, 96, 60, 88, 72].map((w, i) => (
                <Skeleton key={i} height={14} width={`${w}%`} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // A page's own style wins; otherwise the workspace's defaults for new pages (Settings) apply.
  const font = meta.flags.font ?? wsDefaults?.font ?? 'sans';
  const fullWidth = meta.flags.fullWidth ?? wsDefaults?.fullWidth ?? false;
  const smallText = meta.flags.smallText ?? wsDefaults?.smallText ?? false;
  return (
    <div
      ref={rootRef}
      className={cn('emp-page', fullWidth && 'is-full-width', meta.cover && 'has-cover')}
      data-font={font}
      data-small-text={smallText ? '' : undefined}
      onMouseDown={(e) => {
        // Clicks in the page margins place the caret on that line (and below the last block, at the end).
        if (!editor || readOnly || e.button !== 0) return;
        // React bubbles events out of portals (slash, mention and block menus, popovers): only real clicks on the page
        // itself count, otherwise the menu would lose its click.
        if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
        const t = e.target as HTMLElement;
        if (t.closest('.ProseMirror, .emp-page-head, .emp-cover, .emp-find, button, input, textarea, a, [role="dialog"], [role="menu"], [role="listbox"], .emp-editor-tail')) return;
        const r = editor.view.dom.getBoundingClientRect();
        if (e.clientY < r.top) return;
        e.preventDefault();
        if (e.clientY > r.bottom) {
          (rootRef.current?.querySelector('.emp-editor-tail') as HTMLElement | null)?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          return;
        }
        const hit = editor.view.posAtCoords({ left: Math.min(Math.max(e.clientX, r.left + 4), r.right - 4), top: e.clientY });
        if (!hit) return;
        try {
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(hit.pos))));
        } catch {
          return;
        }
        editor.view.focus();
      }}
      onDragEnter={(e) => {
        if (!readOnly && e.dataTransfer.types.includes('Files')) setDragOver(true);
      }}
      onDragOver={(e) => {
        if (!readOnly && e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={(e) => {
        setDragOver(false);
        if (readOnly || !editor || !e.dataTransfer.files.length) return;
        if ((e.target as HTMLElement).closest('.ProseMirror')) return; // the editor handles drops inside itself
        e.preventDefault();
        insertImageFiles(editor, Array.from(e.dataTransfer.files));
      }}
    >
      <div className="emp-find-anchor">
        <AnimatePresence>
          {find && editor ? <FindBar key="find" editor={editor} replace={find.replace} focusToken={find.token} onClose={() => setFindOpen(null)} /> : null}
        </AnimatePresence>
      </div>
      {meta.deletedAt ? (
        <Banner
          tone="danger"
          icon={Trash2}
          action={
            <Button
              size="sm"
              variant="secondary"
              icon={RotateCcw}
              onClick={async () => {
                try {
                  const restored = await api.page.restore({ ids: [pageId] });
                  useTree.getState().upsert(restored);
                  await reload();
                } catch (e) {
                  notify.fromError(e, "Couldn’t restore the page");
                }
              }}
            >
              Restore
            </Button>
          }
        >
          This page is in Trash.
        </Banner>
      ) : null}
      {large ? (
        <Banner tone="warning" icon={FileWarning}>
          This page is very large, which can make it slower to edit. Splitting sections into sub-pages helps ({shortcutLabel('mod+alt+9')} turns a block into a page).
        </Banner>
      ) : null}
      <PageHeader
        meta={meta}
        readOnly={readOnly}
        status={status}
        titleRef={titleRef}
        onTitle={onTitle}
        onTitleExit={focusEditorStart}
        onIcon={(emoji) => patchMeta({ icon: emoji ? { t: 'emoji', v: emoji } : null })}
        onCover={(cover) => patchMeta({ cover })}
        onUnlock={meta.flags.locked && !meta.deletedAt ? () => patchMeta({ flags: { locked: false } }) : undefined}
        onConflict={() => saverRef.current?.askAgain()}
      />
      <div className="emp-page-column emp-page-body">
        <Editor
          key={pageId}
          ownerId={pageId}
          ownerKind="page"
          workspaceId={meta.workspaceId}
          doc={data.doc}
          docRev={data.docRev}
          readOnly={readOnly}
          font={font}
          smallText={smallText}
          fullWidth={fullWidth}
          hooks={hooks}
          hoverRoot={rootRef.current}
          onReady={onReady}
          onStatus={setStatus}
        />
      </div>
      <Backlinks pageId={pageId} />
      <AnimatePresence>
        {dragOver ? (
          <m.div className="emp-drop-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
            <div className="emp-drop-card">Drop to add to this page</div>
          </m.div>
        ) : null}
      </AnimatePresence>
      <HistoryDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        pageId={pageId}
        workspaceId={meta.workspaceId}
        title={meta.title}
        beforeAction={flush}
        onRestored={(doc: TipTapDoc, rev: number) => {
          if (!editor) return;
          saverRef.current?.setRev(rev);
          editor.chain().setMeta(REMOTE_META, true).setContent(doc, { emitUpdate: true }).run();
          cache.delete(pageId);
        }}
      />
    </div>
  );
}
