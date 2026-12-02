/**
 * Database route entry (kind 'database' pages and `{t:'db'}` routes): icon, title, description and row counts above
 * the shared DatabaseView. The view id in the route selects the initial tab.
 */
import { Database, FileText } from 'lucide-react';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { api } from '@/backend';
import type { DbSchema, Id, RichText } from '@/backend/types';
import { navigate } from '@/app/router';
import { useNav } from '@/stores/nav';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { glyphName, PageGlyph } from '@/ui/icons/Icon';
import { PageIcon } from '@/features/shell/PageIcon';
import { IconPicker } from '@/ui/IconPicker';
import { DatabaseView } from './DatabaseView';
import { plainText, rt } from './engine/values';
import { useSchemas } from './store';
import { claimFocus } from '@/features/editor/lib/claimFocus';

export interface DatabasePageProps {
  pageId: Id;
  viewId?: Id;
}

function TitleInput({ id, title }: { id: Id; title: string }) {
  const [v, setV] = useState(title);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setV(title), [title]);
  // A database made a moment ago opens with its title ready for a name (DB-20), however it was made (palette, New,
  // slash): the caller can't focus it while the previous page is still on screen, and the sidebar's New menu hands
  // focus back to its button after this has mounted, so the title holds on to it for a moment (claimFocus).
  useEffect(() => {
    const meta = useTree.getState().byId.get(id);
    if (title || !meta || Date.now() - meta.createdAt >= 15_000) return;
    let stop: (() => void) | undefined;
    const raf = requestAnimationFrame(() => {
      if (ref.current) stop = claimFocus(ref.current);
    });
    return () => {
      cancelAnimationFrame(raf);
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = el.scrollHeight + 'px';
  }, [v]);
  const save = () => {
    const t = v.trim();
    if (t === title) return;
    // The sidebar learns of a database made elsewhere a moment later; until then rename it directly.
    if (useTree.getState().byId.has(id)) void useTree.getState().updateMeta(id, { title: t });
    else
      void api.page
        .updateMeta({ id, patch: { title: t } })
        .then((m) => useTree.getState().upsert([m]))
        .catch((e: unknown) => notify.fromError(e, "Couldn't rename the database"));
  };
  return (
    <textarea
      ref={ref}
      className="edb-page-title"
      value={v}
      rows={1}
      placeholder="Untitled"
      onChange={(e) => setV(e.target.value.replace(/\n/g, ''))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      aria-label="Database title"
    />
  );
}

function Description({ id, value }: { id: Id; value?: RichText }) {
  const text = plainText(value);
  const [v, setV] = useState(text);
  useEffect(() => setV(text), [text]);
  return (
    <input
      className="edb-page-desc"
      value={v}
      placeholder="Add a description…"
      onChange={(e) => setV(e.target.value)}
      onBlur={async () => {
        if (v.trim() === text) return;
        try {
          const s = await api.db.update({ id, patch: { description: rt(v.trim()) } });
          useSchemas.getState().set(s);
        } catch (e) {
          notify.fromError(e, "Couldn't save the description");
        }
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      aria-label="Description"
    />
  );
}

type Seen = { schema: DbSchema | null; total: number };

/**
 * A database made moments ago and left as it came (no name, icon or description, no rows, only its Name property and
 * first view) goes away when you go elsewhere, as a blank document does (ED-29), so New → Database followed by a
 * change of mind doesn't leave "Untitled" behind. One another page links to stays.
 */
function useBlankDatabaseCleanup(pageId: Id, seen: MutableRefObject<Seen>): void {
  useEffect(() => {
    const id = pageId;
    return () => {
      const { schema, total } = seen.current;
      setTimeout(() => {
        if (!schema || schema.database.id !== id || total !== 0) return;
        const m = useTree.getState().byId.get(id);
        if (!m || m.kind !== 'database' || m.title || m.icon || m.cover || m.hasChildren || m.appInstanceId || m.deletedAt) return;
        if (m.flags.template || m.flags.project || Date.now() - m.createdAt > 30 * 60_000) return;
        const db = schema.database;
        if (db.title || db.icon || plainText(db.description) || db.appInstanceId || db.dataRev > 0) return;
        if (schema.properties.length > 1 || schema.views.length > 1) return;
        // Reopened (Back, a link) before this ran: keep it.
        const r = useNav.getState().route;
        if (r && 'id' in r && r.id === id) return;
        void (async () => {
          const [links, rows] = await Promise.all([
            api.page.backlinks({ id }),
            api.db.query({ databaseId: id, window: { offset: 0, limit: 1 }, reqId: 0 }),
          ]);
          if (links.length || !('total' in rows) || rows.total > 0) return;
          await api.page.delete({ ids: [id] });
          await api.page.purge({ ids: [id] });
        })().catch(() => undefined);
      }, 0);
    };
  }, [pageId, seen]);
}

export default function DatabasePage({ pageId, viewId }: DatabasePageProps) {
  const meta = useTree((s) => s.byId.get(pageId));
  const seen = useRef<Seen>({ schema: null, total: -1 });
  useBlankDatabaseCleanup(pageId, seen);
  return (
    <div className="edb-page">
      <DatabaseView
        databaseId={pageId}
        viewId={viewId}
        onViewChange={(v) => navigate({ t: 'db', id: pageId, viewId: v }, { replace: true })}
        header={(schema, counts) => {
          seen.current = { schema, total: counts.total };
          const icon = meta?.icon ?? schema.database.icon;
          const title = meta?.title ?? schema.database.title;
          return (
            <header className="edb-page-head">
              <IconPicker
                value={glyphName(icon)}
                onSelect={(name) => void useTree.getState().updateMeta(pageId, { icon: { t: 'lucide', v: name } })}
                onRemove={icon ? () => void useTree.getState().updateMeta(pageId, { icon: null }) : undefined}
              >
                <button type="button" className="edb-page-icon" aria-label="Change icon">
                  {icon?.t === 'asset' ? <PageIcon icon={icon} kind="database" size={44} /> : glyphName(icon) ? <PageGlyph icon={icon} context="header" size={28} /> : <Database size={28} strokeWidth={1.75} absoluteStrokeWidth className="text-tertiary" aria-hidden />}
                </button>
              </IconPicker>
              <TitleInput id={pageId} title={title} />
              <div className="edb-page-meta">
                <Description id={pageId} value={schema.database.description} />
                <span className="edb-page-count tabular-nums">
                  <FileText size={13} aria-hidden />
                  {counts.total.toLocaleString()} {counts.total === 1 ? 'row' : 'rows'}
                  {counts.shown !== null ? <span className="text-tertiary"> · {counts.shown.toLocaleString()} shown</span> : null}
                </span>
              </div>
            </header>
          );
        }}
      />
    </div>
  );
}
