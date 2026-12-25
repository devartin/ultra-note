/**
 * Database route entry (kind 'database' pages and `{t:'db'}` routes): the name with its icon at the start of the shared
 * DatabaseView's header line, and the description under it. The view id in the route selects the initial tab.
 */
import { useContext, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { api } from '@/backend';
import type { DbSchema, Id, RichText } from '@/backend/types';
import { navigate } from '@/app/router';
import { useNav } from '@/stores/nav';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { glyphName } from '@/ui/icons/Icon';
import { BarSlot } from '@/features/shell/barSlot';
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
  const ref = useRef<HTMLInputElement>(null);
  const main = !!useContext(BarSlot);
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
  const save = () => {
    const t = v.trim();
    if (t === title) return;
    // The sidebar learns of a database made elsewhere a moment later; until then rename it directly.
    if (useTree.getState().byId.has(id)) void useTree.getState().updateMeta(id, { title: t });
    else
      void api.page
        .updateMeta({ id, patch: { title: t } })
        .then((m) => useTree.getState().upsert([m]))
        .catch((e: unknown) => notify.fromError(e, "Couldn’t rename the database"));
  };
  return (
    <>
    {main ? <h1 className="sr-only">{v || 'Untitled'}</h1> : null}
    <div className="edb-title-fit" data-value={v || 'Untitled'}>
      <input
        ref={ref}
        className="edb-page-title"
        value={v}
        placeholder="Untitled"
        title={v.length > 40 ? v : undefined}
        onChange={(e) => setV(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
            e.currentTarget.blur();
          }
        }}
        aria-label="Database title"
      />
    </div>
    </>
  );
}

function Description({ id, value }: { id: Id; value?: RichText }) {
  const text = plainText(value);
  const [v, setV] = useState(text);
  useEffect(() => setV(text), [text]);
  const [adding, setAdding] = useState(false);
  if (!text && !adding) {
    return (
      <button type="button" className="edb-desc-add" onClick={() => setAdding(true)}>
        Add a description
      </button>
    );
  }
  return (
    <div className="edb-below">
      <input
        className="edb-page-desc"
        value={v}
        autoFocus={adding}
        placeholder="What is this for?"
        onChange={(e) => setV(e.target.value)}
        onBlur={async () => {
          setAdding(false);
          if (v.trim() === text) return;
          try {
            const s = await api.db.update({ id, patch: { description: rt(v.trim()) } });
            useSchemas.getState().set(s);
          } catch (e) {
            notify.fromError(e, 'Couldn’t save the description');
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        aria-label="Description"
      />
    </div>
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
        title={(schema, counts) => {
          seen.current = { schema, total: counts.total };
          const icon = meta?.icon ?? schema.database.icon;
          return (
            <>
              <IconPicker
                value={glyphName(icon)}
                onSelect={(name) => void useTree.getState().updateMeta(pageId, { icon: { t: 'lucide', v: name } })}
                onRemove={icon ? () => void useTree.getState().updateMeta(pageId, { icon: null }) : undefined}
              >
                <button type="button" className="edb-page-icon" data-empty={icon ? undefined : ''} aria-label={icon ? 'Change icon' : 'Add icon'} title={icon ? undefined : 'Add icon'}>
                  <PageIcon icon={icon} kind="database" size={20} />
                </button>
              </IconPicker>
              <TitleInput id={pageId} title={meta?.title ?? schema.database.title} />
              {counts.shown !== null ? (
                <span className="edb-page-count tabular-nums">
                  {counts.shown.toLocaleString()} of {counts.total.toLocaleString()} rows
                </span>
              ) : null}
            </>
          );
        }}
        below={(schema) => <Description id={pageId} value={schema.database.description} />}
      />
    </div>
  );
}
