/**
 * Database view tabs (LOOK.md §6): a groove with the open view as its one raised key. Names only: the layout shows by
 * itself below. Drag, double-click and right-click are shortcuts to what View has in plain sight. Views that don't fit
 * wait under "2 more". A database whose only view still has its first name shows no tabs at all.
 */
import { BarChart3, CalendarDays, ChevronDown, Copy, KanbanSquare, LayoutGrid, List, Pencil, Plus, Table2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DbSchema, Id, Layout, View } from '@/backend/types';
import { cn } from '@/lib/cn';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/ui/ContextMenu';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/ui/Menu';
import type { IconComponent } from '@/ui/Button';
import { LAYOUT_LABEL, LAYOUTS, type ViewActions } from './view/viewActions';

export { LAYOUT_LABEL } from './view/viewActions';

export const LAYOUT_ICON: Record<Layout, IconComponent> = {
  table: Table2,
  board: KanbanSquare,
  list: List,
  gallery: LayoutGrid,
  calendar: CalendarDays,
  chart: BarChart3,
};
const MAX_TABS = 8;
/** The most one tab takes, and what a tab adds around its name (databases.css .edb-tab, .emp-tabs-groove). */
const TAB_MAX = 200;
const TAB_PAD = 23;

export interface ViewTabsProps {
  schema: DbSchema;
  activeId: Id;
  actions: ViewActions;
  onSelect: (id: Id) => void;
  readOnly?: boolean;
  /** Set by "Rename this view": the tab turns into a field. */
  renaming: Id | null;
  onRenaming: (id: Id | null) => void;
}

/** One view, still named after its layout: its tab would only repeat what is on screen. */
export const bareViews = (views: readonly View[]): boolean => views.length === 1 && views[0].name === LAYOUT_LABEL[views[0].layout];

export function ViewTabs({ schema, activeId, actions, onSelect, readOnly, renaming, onRenaming }: ViewTabsProps) {
  const views = schema.views;
  const rootRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(800);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // Measured in the next frame: a state change inside the observer callback re-lays out the row it observes, which
    // WebKit reports as "ResizeObserver loop completed with undelivered notifications" (DB-30).
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setAvail(el.clientWidth));
    });
    ro.observe(el);
    setAvail(el.clientWidth);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);
  const [measure, setMeasure] = useState<((name: string) => number) | null>(null);
  useEffect(() => {
    const g = document.createElement('canvas').getContext('2d');
    const el = rootRef.current;
    if (!g || !el) return;
    let live = true;
    const set = () => {
      const cs = getComputedStyle(el.querySelector('.edb-tab') ?? el);
      const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      if (live) setMeasure(() => (name: string) => ((g.font = font), g.measureText(name).width));
    };
    set();
    void document.fonts?.ready.then(set);
    return () => {
      live = false;
    };
  }, []);
  const est = (v: View) => Math.min(TAB_MAX, TAB_PAD + (measure ? measure(v.name) : v.name.length * 7));
  let fit = 0;
  let used = readOnly ? 8 : 40;
  for (const v of views) {
    const more = fit < views.length - 1 ? 78 : 0;
    if (used + est(v) + more > avail && fit > 0) break;
    used += est(v) + 1;
    fit++;
  }
  fit = Math.max(1, Math.min(fit, MAX_TABS));
  let shown = views.length > fit ? views.slice(0, Math.max(1, fit - 1)) : views;
  let hidden = views.length > fit ? views.slice(Math.max(1, fit - 1)) : [];
  // The open view is always a visible tab (DB-N13): it takes the last visible place and that view joins "N more".
  const activeIdx = hidden.findIndex((v) => v.id === activeId);
  if (activeIdx >= 0 && shown.length) {
    const bumped = shown[shown.length - 1];
    shown = [...shown.slice(0, -1), hidden[activeIdx]];
    hidden = [bumped, ...hidden.filter((_, i) => i !== activeIdx)];
  }

  const [dragId, setDragId] = useState<Id | null>(null);
  const [dropAt, setDropAt] = useState<{ id: Id; side: 'before' | 'after' } | null>(null);
  const endDrag = () => (setDragId(null), setDropAt(null));

  if (bareViews(views) && !renaming) return <div ref={rootRef} className="edb-tabs" />;
  return (
    <div ref={rootRef} className="edb-tabs">
      <div className="emp-tabs-groove edb-tabs-list" role="tablist" aria-label="Views">
        {shown.map((v) => (
          <div
            key={v.id}
            className={cn('edb-tab-wrap', dragId === v.id && 'is-dragging', dropAt?.id === v.id && `drop-${dropAt.side}`)}
            draggable={!readOnly && renaming !== v.id}
            onDragStart={(e) => {
              setDragId(v.id);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', v.name);
            }}
            onDragOver={(e) => {
              if (!dragId || dragId === v.id) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setDropAt({ id: v.id, side: e.clientX < r.left + r.width / 2 ? 'before' : 'after' });
            }}
            onDragLeave={() => setDropAt((d) => (d?.id === v.id ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dropAt) void actions.place(dragId, dropAt.id, dropAt.side);
              endDrag();
            }}
            onDragEnd={endDrag}
          >
            <TabButton
              v={v}
              active={v.id === activeId}
              renaming={renaming === v.id}
              readOnly={readOnly}
              onSelect={() => onSelect(v.id)}
              onRename={(n) => (onRenaming(null), void actions.rename(v, n))}
              onStartRename={() => !readOnly && onRenaming(v.id)}
              onMove={(by) => void actions.move(v, by)}
              onDuplicate={() => void actions.duplicate(v)}
              onDelete={views.length > 1 ? () => void actions.remove(v) : undefined}
            />
          </div>
        ))}
        {hidden.length ? (
          <Menu>
            <MenuTrigger asChild>
              <button type="button" className="emp-tab edb-tab">
                {hidden.length} more
                <ChevronDown size={12} aria-hidden />
              </button>
            </MenuTrigger>
            <MenuContent width={220}>
              {hidden.map((v) => (
                <MenuItem key={v.id} icon={LAYOUT_ICON[v.layout]} onSelect={() => onSelect(v.id)}>
                  {v.name}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      {!readOnly ? (
        <Menu>
          <MenuTrigger asChild>
            <IconButton size="sm" icon={Plus} label="Add a view" className="edb-tab-add" />
          </MenuTrigger>
          <MenuContent width={180}>
            {LAYOUTS.map((l) => (
              <MenuItem key={l} icon={LAYOUT_ICON[l]} onSelect={() => void actions.create(l)}>
                {LAYOUT_LABEL[l]}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      ) : null}
    </div>
  );
}

function TabButton({ v, active, renaming, readOnly, onSelect, onRename, onStartRename, onMove, onDuplicate, onDelete }: { v: View; active: boolean; renaming: boolean; readOnly?: boolean; onSelect: () => void; onRename: (n: string) => void; onStartRename: () => void; onMove: (by: -1 | 1) => void; onDuplicate: () => void; onDelete?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const tab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (renaming) requestAnimationFrame(() => input.current?.select());
  }, [renaming]);
  const btn = (
    <button
      ref={tab}
      type="button"
      role="tab"
      aria-selected={active}
      data-state={active ? 'active' : undefined}
      className={cn('emp-tab edb-tab', active && 'is-active')}
      title={v.name.length > 22 ? v.name : undefined}
      onClick={onSelect}
      onDoubleClick={onStartRename}
      onKeyDown={(e) => {
        if (!e.altKey || readOnly || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        onMove(e.key === 'ArrowLeft' ? -1 : 1);
      }}
      onFocus={(e) => {
        if (renaming && e.target === tab.current) input.current?.focus();
      }}
    >
      {renaming ? (
        <input
          ref={input}
          className="edb-tab-input"
          defaultValue={v.name}
          size={Math.max(4, v.name.length)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') onRename((e.target as HTMLInputElement).value);
            if (e.key === 'Escape') onRename(v.name);
          }}
          onBlur={(e) => {
            // The context menu hands focus back to the tab as it closes (DB-24); that is not the user leaving the field
            // (the tab sends it straight back, see its onFocus).
            if (e.relatedTarget && e.relatedTarget === tab.current) return;
            onRename(e.target.value);
          }}
          aria-label="View name"
        />
      ) : (
        <span className="truncate">{v.name}</span>
      )}
    </button>
  );
  if (readOnly) return btn;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{btn}</ContextMenuTrigger>
      <ContextMenuContent width={200}>
        {/* The menu hands focus back to the tab as it closes; the field keeps focus through that (see its onBlur). */}
        <ContextMenuItem icon={Pencil} onSelect={() => setTimeout(onStartRename, 30)}>
          Rename
        </ContextMenuItem>
        <ContextMenuItem icon={Copy} onSelect={onDuplicate}>
          Duplicate view
        </ContextMenuItem>
        {onDelete ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem icon={Trash2} destructive onSelect={onDelete}>
              Delete view
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
