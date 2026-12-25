/**
 * "View": everything about how the rows are shown, in one panel. The first page has the name, the layout with its own
 * settings, and one line each for Properties, Sort and Group with what is on now; each line opens its page. Arrow keys
 * walk the lines, Left goes back.
 */
import { ArrowLeft, ChevronRight, Copy, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Id } from '@/backend/types';
import { cn } from '@/lib/cn';
import { Segmented } from '@/ui/Segmented';
import { Select } from '@/ui/Select';
import { Switch } from '@/ui/Switch';
import { useDbView, type PanelPage } from '../context';
import { isDateLike, sortWords } from '../engine/schema';
import { GroupMenu } from '../group/GroupMenu';
import { TypeIcon } from '../properties/meta';
import { SortMenu } from '../sort/SortMenu';
import { useController } from '../ViewController';
import { LAYOUT_ICON } from '../ViewTabs';
import { ChartSettings } from './ChartSettings';
import { PropsPage } from './PropsPage';
import { LAYOUT_LABEL, LAYOUTS } from './viewActions';

const TITLE: Record<Exclude<PanelPage, 'view' | 'find'>, string> = { sort: 'Sort', group: 'Group', props: 'Properties', add: 'Add a view' };

/** What is on now, in words, for the View key and its lines. */
export function viewSummary(ctx: { schema: ReturnType<typeof useDbView>['schema']; view: ReturnType<typeof useDbView>['view'] }): { sort: string | null; group: string | null; shown: number; total: number } {
  const { schema, view } = ctx;
  const name = (id: string) => schema.properties.find((p) => p.id === id)?.name ?? (id === '$created' ? 'Created time' : id === '$updated' ? 'Last edited time' : '');
  const sorts = view.sorts.filter((s) => s.prop !== '$manual');
  const first = sorts[0];
  const words = first ? sortWords(schema.properties.find((p) => p.id === first.prop), first.dir).toLowerCase() : '';
  const group = view.groupBy ? name(view.groupBy.prop) : '';
  const ids = new Set(schema.properties.map((p) => p.id));
  return { sort: !first ? null : sorts.length > 1 ? `${name(first.prop)} and ${sorts.length - 1} more` : `${name(first.prop)}, ${words.replace(/\bz\b/g, 'Z').replace(/\ba\b/g, 'A')}`, group: group || null, shown: view.visibleProps.filter((id) => ids.has(id)).length, total: schema.properties.length };
}

function Line({ icon, label, value, onClick, danger, disabled }: { icon?: ReactNode; label: string; value?: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className="emp-menu-item w-full" data-destructive={danger ? '' : undefined} data-line="" disabled={disabled} data-disabled={disabled ? '' : undefined} onClick={onClick}>
      {icon ? <span className="emp-menu-icon">{icon}</span> : null}
      <span className="emp-menu-label text-left">{label}</span>
      {value !== undefined ? <span className="emp-menu-trail edb-vp-value">{value}</span> : null}
    </button>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="edb-cfg-row">
      <span className="edb-cfg-label">{label}</span>
      <div className="edb-cfg-control">{children}</div>
    </div>
  );
}

function NameField() {
  const { view, views, readOnly } = useDbView();
  const [name, setName] = useState(view.name);
  useEffect(() => setName(view.name), [view.id, view.name]);
  const latest = useRef({ name, view, views });
  latest.current = { name, view, views };
  // Closing the panel saves a typed name: the field goes away without a blur.
  useEffect(() => () => void latest.current.views.rename(latest.current.view, latest.current.name), [view.id]);
  return (
    <input
      className="edb-input flex-1"
      value={name}
      disabled={readOnly}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => void views.rename(view, name)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void views.rename(view, name);
        if (e.key !== 'Escape' && e.key !== 'ArrowDown') e.stopPropagation();
      }}
      aria-label="Name of this view"
    />
  );
}

/** The settings only this layout has. */
function LayoutSettings() {
  const { schema, view, patchView } = useDbView();
  if (view.layout === 'chart') return <ChartSettings />;
  if (view.layout === 'calendar') {
    const dates = schema.properties.filter((p) => isDateLike(p));
    return (
      <>
        <Row label="Date">
          <Select size="sm" value={view.calendar?.dateProp ?? null} placeholder="Choose a date" onValueChange={(v) => patchView({ calendar: { showWeekends: view.calendar?.showWeekends ?? true, dateProp: v } })} options={dates.map((p) => ({ value: p.id, label: p.name, icon: <TypeIcon type={p.type} /> }))} />
        </Row>
        <Switch size="sm" label="Weekends" checked={view.calendar?.showWeekends ?? true} onCheckedChange={(v) => patchView({ calendar: { dateProp: view.calendar?.dateProp ?? '', showWeekends: v } })} />
      </>
    );
  }
  if (view.layout !== 'board' && view.layout !== 'gallery') return null;
  const card = view.card ?? { preview: 'none', size: 'm' as const, fit: false };
  const files = schema.properties.filter((p) => p.type === 'files');
  return (
    <>
      <Row label="Card picture">
        <Select size="sm" value={card.preview} onValueChange={(v) => patchView({ card: { ...card, preview: v } })} options={[{ value: 'none', label: 'None' }, { value: 'cover', label: 'Page cover' }, { value: 'content', label: 'Page text' }, ...files.map((p) => ({ value: p.id, label: p.name, icon: <TypeIcon type="files" /> }))]} />
      </Row>
      <Row label="Card size">
        <Segmented size="sm" value={card.size} onValueChange={(v) => patchView({ card: { ...card, size: v } })} options={[{ value: 's', label: 'Small' }, { value: 'm', label: 'Medium' }, { value: 'l', label: 'Large' }]} aria-label="Card size" />
      </Row>
      {card.preview !== 'none' ? <Switch size="sm" label="Show the whole picture" checked={card.fit} onCheckedChange={(fit) => patchView({ card: { ...card, fit } })} /> : null}
    </>
  );
}

export function ViewPanel({ onEditProperty, onAddProperty }: { onEditProperty: (id: Id) => void; onAddProperty: () => void }) {
  const ctx = useDbView();
  const { schema, view, patchView, controller, panel, openPanel, views, exportView, readOnly } = ctx;
  const snap = useController(controller);
  const box = useRef<HTMLDivElement>(null);
  const page: PanelPage = panel === 'find' || !panel ? 'view' : panel;
  const layout = view.layout;
  const on = viewSummary(ctx);
  const rows = snap.ready ? snap.total : null;
  // Each page starts on its first line (the search field of Properties, the first property to sort by).
  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>(page === 'view' ? '[data-on]' : 'input, [data-line], .emp-select-trigger, .edb-back');
    first?.focus({ preventScroll: true });
  }, [page]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    const field = /^(INPUT|TEXTAREA)$/.test(t.tagName);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...(box.current?.querySelectorAll<HTMLElement>('[data-line]:not(:disabled), .edb-layout-card[data-on], input:not(:disabled)') ?? [])];
      const i = all.indexOf(t);
      const next = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next && (i >= 0 || t === box.current)) {
        e.preventDefault();
        next.focus();
      }
    } else if (e.key === 'ArrowLeft' && !field && page !== 'view' && !t.closest('[role=radiogroup]')) {
      e.preventDefault();
      openPanel('view');
    }
  };

  if (page !== 'view') {
    return (
      <div ref={box} className="edb-vp" onKeyDown={onKey}>
        <div className="edb-vp-back">
          <button type="button" className="edb-back" onClick={() => openPanel('view')} aria-label="Back to View">
            <ArrowLeft size={16} aria-hidden />
          </button>
          <span>{TITLE[page as keyof typeof TITLE]}</span>
        </div>
        {page === 'sort' ? <SortMenu schema={schema} sorts={view.sorts} onChange={(sorts) => patchView({ sorts })} /> : null}
        {page === 'group' ? (
          <GroupMenu
            schema={schema}
            layout={layout}
            groupBy={view.groupBy}
            groups={snap.groups}
            hidden={view.collapsedGroups.filter((k) => k.startsWith('h:')).map((k) => k.slice(2))}
            onChange={(g) => patchView({ groupBy: g })}
            onHidden={(keys) => patchView({ collapsedGroups: [...view.collapsedGroups.filter((k) => !k.startsWith('h:')), ...keys.map((k) => 'h:' + k)] })}
          />
        ) : null}
        {page === 'props' ? <PropsPage onEdit={onEditProperty} onAdd={readOnly ? undefined : onAddProperty} /> : null}
        {page === 'add'
          ? LAYOUTS.map((l) => {
              const I = LAYOUT_ICON[l];
              return <Line key={l} icon={<I size={16} aria-hidden />} label={LAYOUT_LABEL[l]} onClick={() => (openPanel(null), void views.create(l))} />;
            })
          : null}
      </div>
    );
  }
  const go = (p: PanelPage) => () => openPanel(p);
  const value = (v: ReactNode) => (
    <>
      <span className="truncate">{v}</span>
      <ChevronRight size={14} aria-hidden />
    </>
  );
  const own = layout === 'board' || layout === 'gallery' || layout === 'calendar' || layout === 'chart';
  return (
    <div ref={box} className="edb-vp" onKeyDown={onKey}>
      <div className="edb-vp-head">
        <NameField />
        {rows !== null && layout !== 'chart' ? (
          <span className="edb-vp-count tabular-nums">
            {rows.toLocaleString()} {rows === 1 ? 'row' : 'rows'}
          </span>
        ) : null}
      </div>
      <div className="edb-layout-grid" role="radiogroup" aria-label="Layout">
        {LAYOUTS.map((l) => {
          const I = LAYOUT_ICON[l];
          return (
            <button key={l} type="button" role="radio" aria-checked={layout === l} className="edb-layout-card" data-on={layout === l ? '' : undefined} disabled={readOnly} onClick={() => layout !== l && patchView({ layout: l })}>
              <I size={16} aria-hidden />
              <span>{LAYOUT_LABEL[l]}</span>
            </button>
          );
        })}
      </div>
      {own ? (
        <div className="edb-vp-own">
          <LayoutSettings />
        </div>
      ) : null}
      <div className={cn('edb-vp-lines', own && 'mt-1')}>
        {layout !== 'chart' ? <Line label="Properties" value={value(`${on.shown} of ${on.total}`)} onClick={go('props')} /> : null}
        {layout !== 'chart' && layout !== 'calendar' ? <Line label="Sort" value={value(on.sort ?? 'None')} onClick={go('sort')} /> : null}
        {layout === 'table' || layout === 'list' || layout === 'board' ? <Line label="Group" value={value(on.group ?? 'None')} onClick={go('group')} /> : null}
      </div>
      {layout !== 'chart' ? (
        <Row label="Open rows">
          <Segmented size="sm" value={view.openIn} onValueChange={(v) => patchView({ openIn: v })} options={[{ value: 'side_peek', label: 'At the side' }, { value: 'full_page', label: 'Full page' }]} aria-label="Open rows" />
        </Row>
      ) : null}
      {readOnly ? null : (
        <>
          <div className="emp-menu-sep" />
          <Line icon={<Plus size={16} aria-hidden />} label="Add a view" onClick={go('add')} />
          <Line icon={<Copy size={16} aria-hidden />} label="Duplicate this view" onClick={() => (openPanel(null), void views.duplicate(view))} />
          <div className="edb-vp-export">
            <span className="flex-1">Export this view</span>
            <button type="button" className="edb-text-action" data-line="" onClick={() => (openPanel(null), void exportView('csv'))}>
              CSV
            </button>
            <button type="button" className="edb-text-action" data-line="" onClick={() => (openPanel(null), void exportView('xlsx'))}>
              Excel
            </button>
          </div>
          <Line icon={<Trash2 size={16} aria-hidden />} label="Delete this view" danger disabled={schema.views.length < 2} onClick={() => (openPanel(null), void views.remove(view))} />
        </>
      )}
    </div>
  );
}
