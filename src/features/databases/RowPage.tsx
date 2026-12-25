/**
 * Row page (§8.6): opens at the side by default (up and down walk the view that opened it) or as a full page. Its keys
 * stand in the bar that is there already; then the name, the properties and the row's notes, a document
 * (`owner_kind='row'`) created on first edit.
 */
import { AnimatePresence, m } from 'motion/react';
import { ChevronDown, ChevronUp, Copy, Database, Eye, EyeOff, Link as LinkIcon, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api, hasCode, listen } from '@/backend';
import type { CellValue, DbRowGetResult, Id } from '@/backend/types';
import { navigate, useRoute } from '@/app/router';
import { cn } from '@/lib/cn';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useUi } from '@/stores/ui';
import { undoable } from '@/stores/undo';
import { useWorkspace } from '@/stores/workspace';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/ui/Menu';
import { Skeleton } from '@/ui/Skeleton';
import { Editor } from '@/features/editor/Editor';
import { BarSlot } from '@/features/shell/barSlot';
import '@/styles/editor.css';
import { plainText, rowTitle, rt } from './engine/values';
import { copyRowLink } from './rowLink';
import { RowProperties } from './properties/RowProperties';
import { peekNeighbours, useSchema, useSchemas } from './store';
import './databases.css';
import { PageGlyph } from '@/ui/icons/Icon';
import { stopTypeAhead, takeTypeAhead, typingAhead } from './typeAhead';

export interface RowPageProps {
  rowId: Id;
}

export default function RowPage({ rowId }: RowPageProps) {
  const [data, setData] = useState<DbRowGetResult | null>(null);
  const [missing, setMissing] = useState(false);
  const [adding, setAdding] = useState(false);
  const route = useRoute();
  const peek = useUi((s) => s.peek);
  const inPeek = !!peek && peek.t === 'row' && peek.id === rowId && !(route.t === 'row' && route.id === rowId);
  const wsId = useWorkspace((s) => s.workspace?.id);
  const { schema } = useSchema(data?.databaseId);
  const dbMeta = useTree((s) => (data ? s.byId.get(data.databaseId) : undefined));
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.db.rowGet({ id: rowId });
      setData(r);
      setMissing(false);
    } catch (e) {
      if (hasCode(e, 'NOT_FOUND')) setMissing(true);
      else notify.fromError(e, "Couldn’t open the row");
    }
  }, [rowId]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  useEffect(
    () =>
      listen('db:changed', (e) => {
        if (data && e.databaseId === data.databaseId && (!e.rowIds || e.rowIds.includes(rowId))) {
          void api.db.rowGet({ id: rowId }).then((r) => setData((d) => (d ? { ...r, doc: d.doc, docRev: d.docRev } : r))).catch(() => undefined);
        }
      }),
    [data?.databaseId, rowId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const row = data?.row ?? null;
  const update = useCallback(
    async (values: Record<Id, CellValue | null>, label = 'Edit') => {
      if (!row) return;
      const prev: Record<Id, CellValue | null> = {};
      for (const k of Object.keys(values)) prev[k] = row.values[k] ?? null;
      const apply = async (vals: Record<Id, CellValue | null>) => {
        setData((d) => {
          if (!d) return d;
          const nv = { ...d.row.values };
          for (const [k, v] of Object.entries(vals)) v === null ? delete nv[k] : (nv[k] = v);
          return { ...d, row: { ...d.row, values: nv } };
        });
        const [res] = await api.db.rowsUpdate({ updates: [{ id: rowId, values: vals }] });
        if (res) setData((d) => (d ? { ...d, row: res } : d));
      };
      try {
        await undoable({ label, do: () => apply(values), undo: () => apply(prev) });
      } catch (e) {
        notify.fromError(e, "Couldn’t save");
        void load();
      }
    },
    [row, rowId, load],
  );

  const nb = peekNeighbours(rowId) ?? { prev: data?.prevId, next: data?.nextId };
  const go = (id?: Id) => {
    if (!id) return;
    if (inPeek) useUi.getState().openPeek({ t: 'row', id });
    else navigate({ t: 'row', id }, { replace: true });
  };

  const openRow = (id: Id) => (inPeek ? useUi.getState().openPeek({ t: 'row', id }) : navigate({ t: 'row', id }));
  const duplicate = async () => {
    let copy: Id | null = null;
    try {
      await undoable(
        {
          label: 'Duplicate row',
          do: async () => {
            if (copy) await api.db.rowsRestore({ ids: [copy] });
            else copy = (await api.db.rowsDuplicate({ ids: [rowId] }))[0]?.id ?? null;
          },
          undo: () => (copy ? api.db.rowsDelete({ ids: [copy] }) : undefined),
        },
        { toast: 'Row duplicated' },
      );
      if (copy) openRow(copy);
    } catch (e) {
      notify.fromError(e, "Couldn’t duplicate");
    }
  };
  const remove = async () => {
    if (!data) return;
    const { databaseId } = data;
    try {
      await undoable({ label: 'Delete row', do: () => api.db.rowsDelete({ ids: [rowId] }), undo: () => api.db.rowsRestore({ ids: [rowId] }) }, { toast: 'Row deleted' });
      if (inPeek) useUi.getState().closePeek();
      else navigate({ t: 'db', id: databaseId }, { replace: true });
    } catch (e) {
      notify.fromError(e, "Couldn’t delete");
    }
  };

  useEffect(() => {
    if (!inPeek) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
      if (e.key === 'k' || (e.altKey && e.key === 'ArrowUp')) go(nb.prev);
      if (e.key === 'j' || (e.altKey && e.key === 'ArrowDown')) go(nb.next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A new row opens with its title focused, so what the user types names it. A row made from a template with a title
  // ("Review @today") is new too: the caret goes to the end of that title (ed-db#6), where the plain "New" puts it.
  const focusedFor = useRef<Id | null>(null);
  const primaryId = schema?.database.primaryPropId;
  const untitled = !!data && !!primaryId && (() => {
    const c = data.row.values[primaryId];
    return !(c?.t === 'text' && plainText(c.v));
  })();
  // The peek's sheet focuses its first button when it opens, and a closing menu ("New") hands focus back to its
  // trigger; both race the row's load. So the title holds the focus for the first moments, frame by frame, unless the
  // user clicks or tabs somewhere themselves.
  const holdFocus = useRef<(() => void) | null>(null);
  useEffect(() => () => holdFocus.current?.(), []);
  useEffect(() => {
    if (!data || !schema || data.row.id !== rowId || focusedFor.current === rowId) return;
    focusedFor.current = rowId;
    holdFocus.current?.();
    const fresh = untitled || typingAhead();
    if (!fresh) return stopTypeAhead();
    const until = performance.now() + 1200;
    let raf = 0;
    const stop = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('keydown', onKey, true);
      if (holdFocus.current === stop) holdFocus.current = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key === 'Escape') stop();
    };
    let typed = false;
    const tick = () => {
      const el = titleRef.current;
      if (el && el.isConnected && !el.contains(document.activeElement)) {
        el.focus({ preventScroll: true });
        // A titled row keeps its title: typing carries on after it.
        if (!untitled) el.setSelectionRange(el.value.length, el.value.length);
      }
      if (el && !typed && document.activeElement === el) {
        // Keys typed while the row was being created (typeAhead.ts) go into the title as if typed here.
        typed = true;
        const ahead = takeTypeAhead();
        if (ahead) {
          const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
          set?.call(el, el.value + ahead);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      if (performance.now() < until) raf = requestAnimationFrame(tick);
      else stop();
    };
    window.addEventListener('pointerdown', stop, true);
    window.addEventListener('keydown', onKey, true);
    holdFocus.current = stop;
    raf = requestAnimationFrame(tick);
  }, [data, schema, rowId, untitled]);

  if (missing) {
    return (
      <div className="flex h-full min-h-[360px] items-center justify-center p-8">
        <EmptyState icon={Database} title="This row doesn’t exist" body="It was deleted for good." actions={<Button variant="secondary" onClick={() => (useUi.getState().closePeek(), navigate({ t: 'home' }))}>Open Home</Button>} />
      </div>
    );
  }

  if (data?.deletedAt) {
    const name = rowTitle(data.row, schema?.database.primaryPropId ?? '');
    const bringBack = () => void api.db.rowsRestore({ ids: [rowId] }).then(load).catch((e: unknown) => notify.fromError(e, "Couldn’t restore the row"));
    return (
      <div className="flex h-full min-h-[360px] items-center justify-center p-8">
        <EmptyState icon={Trash2} title={name ? `“${name}” is in Trash` : 'This row is in Trash'} body="It comes back where it was, with its notes and links." actions={<Button variant="secondary" onClick={bringBack}>Restore</Button>} />
      </div>
    );
  }

  const toggleHideEmpty = async () => {
    if (!schema) return;
    try {
      useSchemas.getState().set(await api.db.update({ id: schema.database.id, patch: { hideEmptyProps: !schema.database.hideEmptyProps } }));
    } catch (e) {
      notify.fromError(e, 'Couldn’t update');
    }
  };
  const isTask = !!schema?.properties.some((p) => p.role === 'task.status');
  const primary = schema?.database.primaryPropId;
  const titleCell = row && primary ? row.values[primary] : undefined;
  const title = titleCell?.t === 'text' ? plainText(titleCell.v) : '';

  const keys = (
    <>
      <IconButton size="sm" icon={ChevronUp} label="Previous row" shortcut={inPeek ? 'k' : undefined} disabled={!nb.prev} onClick={() => go(nb.prev)} />
      <IconButton size="sm" icon={ChevronDown} label="Next row" shortcut={inPeek ? 'j' : undefined} disabled={!nb.next} onClick={() => go(nb.next)} />
    </>
  );
  const menu = data ? (
    <Menu>
      <MenuTrigger asChild>
        <IconButton size="sm" icon={MoreHorizontal} label="Row options" />
      </MenuTrigger>
      <MenuContent align="end" width={230}>
        <MenuItem icon={Plus} onSelect={() => setTimeout(() => setAdding(true), 0)}>
          Add a property
        </MenuItem>
        {isTask ? null : (
          <MenuItem icon={schema?.database.hideEmptyProps ? Eye : EyeOff} onSelect={() => void toggleHideEmpty()}>
            {schema?.database.hideEmptyProps ? 'Show empty properties' : 'Hide empty properties'}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={LinkIcon} onSelect={() => void copyRowLink(rowId)}>
          Copy link
        </MenuItem>
        <MenuItem icon={Copy} onSelect={() => void duplicate()}>
          Duplicate
        </MenuItem>
        <MenuItem icon={Trash2} destructive onSelect={() => void remove()}>
          Delete
        </MenuItem>
      </MenuContent>
    </Menu>
  ) : null;
  const bar = inPeek ? (
    <>
      {keys}
      {data ? (
        <button type="button" className="edb-rowpage-db" onClick={() => (useUi.getState().closePeek(), navigate({ t: 'db', id: data.databaseId }))}>
          {dbMeta?.icon ? <PageGlyph icon={dbMeta.icon} context="row" fallback="none" /> : <Database size={16} aria-hidden />}
          <span className="truncate">{dbMeta?.title || schema?.database.title || 'Database'}</span>
        </button>
      ) : null}
      <span className="flex-1" />
      {menu}
    </>
  ) : (
    <>
      {keys}
      {menu}
    </>
  );

  return (
    <div className={cn('edb-rowpage', inPeek && 'is-peek')}>
      <RowBar inPeek={inPeek}>{bar}</RowBar>
      <AnimatePresence mode="wait" initial={false}>
        {!data || !schema || !row ? (
          <m.div key="sk" className="edb-rowpage-inner" initial={false} exit={{ opacity: 0, transition: { duration: 0 } }}>
            <Skeleton width={48} height={48} radius={10} />
            <Skeleton width="60%" height={28} className="mt-4" />
            <div className="mt-6 flex flex-col gap-3">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="flex gap-6">
                  <Skeleton width={120} height={12} />
                  <Skeleton width={180 - i * 18} height={12} />
                </div>
              ))}
            </div>
          </m.div>
        ) : (
          <m.div key={rowId} className="edb-rowpage-inner" initial={false} exit={{ opacity: 0, transition: { duration: 0 } }}>
            <div className="edb-rowpage-head">
              {row.icon && row.icon.t !== 'asset' ? (
                <span className="edb-rowpage-icon" aria-hidden>
                  <PageGlyph icon={row.icon} context="header" fallback="none" />
                </span>
              ) : null}
              <TitleArea key={rowId} ref={titleRef} value={title} onSave={(t) => primary && t !== title && void update({ [primary]: { t: 'text', v: rt(t) } }, 'Rename row')} />
            </div>
            <RowProperties schema={schema} row={row} values={row.values} onChange={(pid, v) => void update({ [pid]: v })} adding={adding} onAdding={setAdding} />
            <div className="edb-rowpage-divider" />
            {wsId ? (
              <div className="edb-rowpage-doc">
                <Editor key={rowId} ownerId={rowId} ownerKind="row" workspaceId={wsId} parentPageId={null} doc={data.doc} docRev={data.docRev} pooled={false} placeholder="Write notes, or press / to insert something" />
              </div>
            ) : null}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * The row's keys belong in the bar that is already there: the side panel's own (`data-peek-slot`, SidePeek.tsx), or the
 * right end of the top bar. Without either they get a bar of their own.
 */
function RowBar({ inPeek, children }: { inPeek: boolean; children: ReactNode }) {
  const top = useContext(BarSlot);
  const at = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null | undefined>(undefined);
  useLayoutEffect(() => setSlot(inPeek ? (at.current?.closest('.emp-peek')?.querySelector<HTMLElement>('[data-peek-slot]') ?? null) : top), [inPeek, top]);
  return (
    <div ref={at} className={slot === null ? 'edb-rowpage-bar' : undefined}>
      {slot === undefined ? null : slot ? createPortal(children, slot) : children}
    </div>
  );
}

function TitleArea({ value, onSave, ref }: { value: string; onSave: (t: string) => void; ref?: React.Ref<HTMLTextAreaElement> }) {
  const [v, setV] = useState(value);
  const inner = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => setV(value), [value]);
  // A title typed just before the peek closes (Esc, click outside) is saved too: the field unmounts without a blur.
  const latest = useRef({ v, value, onSave });
  latest.current = { v, value, onSave };
  useEffect(
    () => () => {
      const { v: typed, value: saved, onSave: save } = latest.current;
      if (typed.trim() !== saved) save(typed.trim());
    },
    [],
  );
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = el.scrollHeight + 'px';
  }, [v]);
  return (
    <textarea
      ref={(el) => {
        inner.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
      }}
      className="edb-rowpage-title"
      rows={1}
      value={v}
      placeholder="Untitled"
      onChange={(e) => setV(e.target.value.replace(/\n/g, ''))}
      onBlur={() => onSave(v.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      aria-label="Title"
    />
  );
}
