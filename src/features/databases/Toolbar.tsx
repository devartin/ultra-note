/**
 * The three keys of a database (calm plan B1): "Search or filter", "View" and "New row". The first says what is on
 * ("Stage is Won"); View holds how the rows are shown (view/ViewPanel.tsx); New row is the screen's one accent key.
 */
import { ChevronDown, LayoutTemplate, ListFilter, Plus, SlidersHorizontal, Star, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Filter, Id } from '@/backend/types';
import { cn } from '@/lib/cn';
import { Button } from '@/ui/Button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/ui/Menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover';
import { PageGlyph } from '@/ui/icons/Icon';
import { useDbView } from './context';
import { countConditions, filterProps, groupChildren, isGroup } from './engine/filter';
import { filterSummary } from './filter/FilterBuilder';
import { AddPropertyMenu, PropertyMenu } from './properties/PropertyMenu';
import { relationCache } from './store';
import { FindPanel } from './view/FindPanel';
import { ViewPanel, viewSummary } from './view/ViewPanel';
import { useController } from './ViewController';

/** The rows the only condition of a filter names ("Project is …"). */
function conditionRows(f: Filter | undefined): Id[] {
  if (!f) return [];
  if (isGroup(f)) return groupChildren(f).flatMap(conditionRows);
  return Array.isArray(f.value) ? f.value.filter((v): v is string => typeof v === 'string') : typeof f.value === 'string' ? [f.value] : [];
}

const short = (s: string) => (s.length > 30 ? `${s.slice(0, 29).trimEnd()}…` : s);

function FindButton() {
  const { schema, view, patchView, panel, openPanel, search, setSearch } = useDbView();
  const n = countConditions(view.filter);
  // The names of linked rows a rule mentions.
  useSyncExternalStore(relationCache.subscribe, relationCache.getVersion, relationCache.getVersion);
  useEffect(() => {
    const only = n === 1 && view.filter ? filterProps(view.filter) : new Set<string>();
    for (const p of schema.properties) if (p.type === 'relation' && only.has(p.id)) relationCache.want(p, conditionRows(view.filter));
  }, [n, view.filter, schema.properties]);
  const said = [search ? `“${search}”` : '', n === 1 ? filterSummary(schema, view.filter) : n > 1 ? `${n} filters` : ''].filter(Boolean);
  const label = said.length ? short(said.join(' · ')) : 'Search or filter';
  const toRows = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('.edb-page .edb-table, .edb-page .edb-li, .edb-page .edb-card-open')?.focus());
  return (
    <Popover open={panel === 'find'} onOpenChange={(o) => (o ? openPanel('find') : panel === 'find' && openPanel(null))}>
      <div className={cn('edb-key-wrap', said.length && 'is-active')}>
        <PopoverTrigger asChild>
          <button type="button" className="edb-tool edb-find-key" aria-label={said.length ? `Search or filter: ${said.join(', ')}` : 'Search or filter'} title={said.length ? said.join('\n') : 'Search or filter'}>
            <ListFilter size={16} aria-hidden />
            <span className="edb-tool-label">{label}</span>
          </button>
        </PopoverTrigger>
        {said.length ? (
          <button
            type="button"
            className="edb-tool-clear"
            aria-label={n && search ? 'Clear the search and the filter' : n ? 'Clear the filter' : 'Clear the search'}
            title="Clear"
            onClick={() => {
              if (search) setSearch('');
              if (n) patchView({ filter: undefined });
            }}
          >
            <X size={14} aria-hidden />
          </button>
        ) : null}
      </div>
      <PopoverContent align="end" className={cn('edb-panel edb-find-panel', n > 0 && 'has-rules')}>
        <FindPanel onClose={() => openPanel(null)} toRows={toRows} />
      </PopoverContent>
    </Popover>
  );
}

function ViewButton() {
  const ctx = useDbView();
  const { schema, view, patchView, panel, openPanel, openFilter, readOnly } = ctx;
  const open = !!panel && panel !== 'find';
  const key = useRef<HTMLButtonElement>(null);
  const [prop, setProp] = useState<Id | null>(null);
  const [adding, setAdding] = useState(false);
  const on = viewSummary(ctx);
  const said = ['View', on.sort && `sorted by ${on.sort}`, on.group && view.layout !== 'board' && `grouped by ${on.group}`].filter(Boolean).join(', ');
  const editing = prop ? schema.properties.find((p) => p.id === prop) : undefined;
  return (
    <>
      <Popover open={open} onOpenChange={(o) => (o ? openPanel('view') : open && openPanel(null))}>
        <PopoverTrigger asChild>
          <button ref={key} type="button" className="edb-tool edb-view-key" aria-label={said} title={said}>
            <SlidersHorizontal size={16} aria-hidden />
            <span className="edb-tool-label">View</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="edb-panel edb-view-panel" onOpenAutoFocus={(e) => e.preventDefault()}>
          <ViewPanel onEditProperty={(id) => (openPanel(null), setTimeout(() => setProp(id), 0))} onAddProperty={() => (openPanel(null), setTimeout(() => setAdding(true), 0))} />
        </PopoverContent>
      </Popover>
      {editing ? <PropertyMenu schema={schema} view={view} prop={editing} anchor={key.current} open onOpenChange={(o) => !o && setProp(null)} patchView={patchView} openFilter={openFilter} startPage="edit" readOnly={readOnly} /> : null}
      {adding ? <AddPropertyMenu schema={schema} view={view} patchView={patchView} anchor={key.current} open onOpenChange={(o) => !o && setAdding(false)} onCreated={(p) => setTimeout(() => setProp(p.id), 60)} /> : null}
    </>
  );
}

function NewButton() {
  const { schema, view, newRow, inline, openImport, openTemplates, controller, search } = useDbView();
  const snap = useController(controller);
  const templates = schema.database.templates;
  const card = view.layout === 'board' || view.layout === 'gallery';
  // One accent key per screen: an empty database shows its own in the middle ("Add the first row"), and a table inside a
  // document is not the screen.
  const variant = inline || (snap.ready && snap.total === 0 && !view.filter && !search && view.layout !== 'chart') ? 'secondary' : 'primary';
  return (
    <div className="edb-new" data-quiet={variant === 'secondary' ? '' : undefined}>
      <Button size={inline ? 'sm' : 'md'} variant={variant} className="edb-new-main" icon={Plus} onClick={() => void newRow(undefined, { open: true, templateId: schema.database.defaultTemplateId })} aria-label={card ? 'New card' : 'New row'}>
        <span className="edb-new-long">{card ? 'New card' : 'New row'}</span>
        <span className="edb-new-short">New</span>
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <Button size={inline ? 'sm' : 'md'} variant={variant} className="edb-new-more" aria-label="More ways to add rows" icon={ChevronDown} />
        </MenuTrigger>
        <MenuContent align="end" width={260}>
          <MenuItem icon={Plus} onSelect={() => void newRow(undefined, { open: true })}>
            Empty row
          </MenuItem>
          {templates.map((t) => (
            <MenuItem key={t.id} icon={t.icon ? <PageGlyph icon={t.icon} context="row" fallback="file" /> : LayoutTemplate} trailing={schema.database.defaultTemplateId === t.id ? <Star size={12} aria-label="Used by New row" /> : undefined} onSelect={() => void newRow(undefined, { open: true, templateId: t.id })}>
              {t.name}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem icon={Upload} onSelect={openImport}>
            Import rows from a file…
          </MenuItem>
          <MenuItem icon={LayoutTemplate} onSelect={openTemplates}>
            Row templates…
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

export function Toolbar() {
  const { readOnly, controller, view, search } = useDbView();
  const snap = useController(controller);
  // Nothing to find in a database without rows; ⌘F and the palette still open the panel.
  const bare = snap.ready && snap.total === 0 && !view.filter && !search && view.layout !== 'chart' && view.layout !== 'calendar';
  return (
    <div className="edb-toolbar">
      {bare ? <BareFind /> : <FindButton />}
      <ViewButton />
      {readOnly ? null : <NewButton />}
    </div>
  );
}

/** The key is away while there is nothing to find, and here as soon as it is asked for. */
function BareFind() {
  const { panel } = useDbView();
  return panel === 'find' ? <FindButton /> : null;
}
