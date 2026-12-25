/**
 * One document on the phone: read, kept up to date while something else changes it, renamed, and thrown away again when it
 * was made here and left empty. The text itself is the desktop's `Editor` with its own autosave; this file is what the
 * desktop's PageView does around it.
 */
import type { Editor } from '@tiptap/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, hasCode, listen } from '@/backend';
import type { Id, PageFlags, PageGetResult, PageMeta, TipTapDoc } from '@/backend/types';
import { findBlockById } from '@/features/editor/lib/blocks';
import { normaliseDocJson } from '@/features/editor/lib/normalize';
import { rememberPage } from '@/features/editor/lib/pageInfo';
import { REMOTE_META, type DocSaver } from '@/features/editor/useDocSave';
import { registerFlush } from '@/stores/flush';
import { useTree } from '@/stores/tree';
import { usePhoneNav } from '../nav/store';
import { emptyDoc } from '../records/fresh';

const cache = new Map<Id, PageGetResult>();
const TITLE_REST_MS = 300;
/** A document made longer ago than this is the person's, even without a word in it. */
const NEW_MS = 30 * 60_000;

export interface Note {
  data: PageGetResult | null;
  meta: PageMeta | null;
  error: { gone: boolean; text: string } | null;
  reload(): Promise<void>;
  /** Saves by itself a moment after the last key. */
  setTitle(title: string): void;
  setFlags(flags: Partial<PageFlags>): void;
}

export function useNote(pageId: Id, live: React.RefObject<{ editor: Editor | null; saver: DocSaver | null }>): Note {
  const [data, setData] = useState<PageGetResult | null>(() => cache.get(pageId) ?? null);
  const [error, setError] = useState<Note['error']>(null);
  const treeMeta = useTree((s) => s.byId.get(pageId));
  const meta = useMemo<PageMeta | null>(() => {
    if (!data) return treeMeta ?? null;
    return treeMeta && treeMeta.updatedAt >= data.meta.updatedAt ? { ...data.meta, ...treeMeta } : data.meta;
  }, [data, treeMeta]);

  const reload = useCallback(async () => {
    try {
      const res = await api.page.get({ id: pageId });
      cache.set(pageId, res);
      rememberPage(res.meta);
      setData(res);
      setError(null);
    } catch (e) {
      setError({ gone: hasCode(e, 'NOT_FOUND'), text: errorMessage(e) || 'Something went wrong while loading it.' });
    }
  }, [pageId]);
  useEffect(() => void reload(), [reload]);

  const patch = useCallback(
    (p: { title?: string; flags?: Partial<PageFlags> }) => {
      void useTree.getState().updateMeta(pageId, p);
      const cur = cache.get(pageId);
      if (!cur) return;
      const next = { ...cur, meta: { ...cur.meta, ...(p.title !== undefined ? { title: p.title } : {}), flags: { ...cur.meta.flags, ...p.flags }, updatedAt: Date.now() } };
      cache.set(pageId, next);
      setData((d) => (d ? { ...d, meta: next.meta } : d));
    },
    [pageId],
  );

  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; run(): void } | null>(null);
  const setTitle = useCallback(
    (title: string) => {
      if (pending.current) clearTimeout(pending.current.timer);
      const run = () => {
        pending.current = null;
        patch({ title });
      };
      pending.current = { timer: setTimeout(run, TITLE_REST_MS), run };
    },
    [patch],
  );
  useEffect(() => {
    const now = () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      pending.current.run();
    };
    const off = registerFlush(now);
    return () => {
      off();
      now();
    };
  }, [pageId]);

  // Changed somewhere else (a captured note, a ticked step): the text here follows, unless something is not saved yet.
  useEffect(
    () =>
      listen('page:changed', (e) => {
        const { editor, saver } = live.current;
        if (e.id !== pageId || e.docRev === undefined || !editor || !saver) return;
        if (e.byApp && !editor.isDestroyed) {
          const b = findBlockById(editor.state.doc, e.byApp.tickedBlockId);
          if (b && b.content.type.name === 'todoItem' && b.content.attrs.checked !== true) {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(b.contentPos, undefined, { ...b.content.attrs, checked: true }).setMeta(REMOTE_META, true).setMeta('addToHistory', false));
          }
          if (!saver.saving && saver.rev === e.byApp.baseRev) return saver.setRev(e.docRev);
        }
        if (saver.saving || saver.isDirty || e.docRev <= saver.rev) return;
        void api.page.get({ id: pageId }).then((res) => {
          cache.set(pageId, res);
          if (res.docRev <= saver.rev || saver.isDirty || editor.isDestroyed) return;
          editor.chain().setMeta(REMOTE_META, true).setMeta('addToHistory', false).setContent(normaliseDocJson(res.doc), { emitUpdate: true }).run();
          saver.setRev(res.docRev);
        }, () => undefined);
      }),
    [pageId, live],
  );

  // Made moments ago and left without a title or a word: it goes away by itself, so Documents never fills with "Untitled".
  useEffect(
    () => () => {
      const { editor } = live.current;
      const doc = editor && !editor.isDestroyed ? (editor.getJSON() as TipTapDoc) : null;
      const typed = pending.current !== null;
      setTimeout(() => void dropBlank(pageId, doc, typed), 0);
    },
    [pageId, live],
  );

  return { data, meta, error, reload, setTitle, setFlags: useCallback((flags) => patch({ flags }), [patch]) };
}

async function dropBlank(id: Id, seen: TipTapDoc | null, typed: boolean): Promise<void> {
  const m = useTree.getState().byId.get(id);
  if (typed || !m || m.kind !== 'doc' || m.title || m.icon || m.cover || m.hasChildren || m.appInstanceId || m.deletedAt || m.flags.template || m.flags.project) return;
  if (Date.now() - m.createdAt > NEW_MS) return;
  if (Object.values(usePhoneNav.getState().stacks).some((s) => s.some((r) => r.t === 'page' && r.id === id))) return;
  try {
    const group = (seen ?? (await api.page.get({ id })).doc)?.content?.[0];
    const blocks = group?.content ?? [];
    if (blocks.length > 1 || !emptyDoc({ type: 'doc', content: blocks.flatMap((b) => b.content ?? []) } as TipTapDoc)) return;
    // Another page points at it: taking it away would leave a dead link.
    if ((await api.page.backlinks({ id })).length) return;
    await api.page.delete({ ids: [id] });
    await api.page.purge({ ids: [id] });
  } catch {
    // It stays, which is the safe side.
  }
}
