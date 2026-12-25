/**
 * The shared database surface used by the full page, inline blocks and linked views: one line with the name, the view
 * tabs and the three keys, then the open layout. Owns the ViewController for the visible view.
 */
import { m } from 'motion/react';
import { Database } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, listen } from '@/backend';
import type { CellValue, DbSchema, Id, Property, View } from '@/backend/types';
import { getWeekStart } from '@/lib/dates';
import { navigate } from '@/app/router';
import { cn } from '@/lib/cn';
import { useTree } from '@/stores/tree';
import { useUi } from '@/stores/ui';
import { EmptyState } from '@/ui/EmptyState';
import { Skeleton } from '@/ui/Skeleton';
import { transitions } from '@/ui/motion/presets';
import { pressedIn } from '@/ui/lists/keys';
import { useScreenKeys, type ScreenKeys } from '@/ui/lists/useScreenKeys';
import { DbViewContext, type DbViewCtx, type PanelPage } from './context';
import { exportView } from './exportView';
import { ImportDialog } from './ImportDialog';
import { AddPropertyMenu } from './properties/PropertyMenu';
import { TemplatesDialog } from './TemplatesDialog';
import { useDbCommands } from './view/useDbCommands';
import { viewActions } from './view/viewActions';
import { normalizeRoot, defaultCondition } from './filter/FilterBuilder';
import { evalFilter, groupChildren, matchesSearch, searchTerms } from './engine/filter';
import { setPeekOrder, useSchema, useSchemas } from './store';
import { Toolbar } from './Toolbar';
import { ViewController } from './ViewController';
import { ViewTabs } from './ViewTabs';
import { BoardView } from './views/BoardView';
import { CalendarView } from './views/CalendarView';
import { ChartView } from './views/ChartView';
import { GalleryView } from './views/GalleryView';
import { ListView } from './views/ListView';
import { TableView } from './views/TableView';
import './databases.css';
import { startTypeAhead, stopTypeAhead } from './typeAhead';

export interface DatabaseViewProps {
  databaseId: Id;
  viewId?: Id;
  inline?: boolean;
  readOnly?: boolean;
  /** The name, at the start of the header line. `shown`: how many rows a filter or search leaves, when one is on. */
  title?: (schema: DbSchema, counts: { total: number; shown: number | null }) => ReactNode;
  /** Under the header line (the description). */
  below?: (schema: DbSchema) => ReactNode;
  onViewChange?: (viewId: Id) => void;
}

function isGrouped(v: View): boolean {
  if (v.layout === 'board') return true;
  return !!v.groupBy && (v.layout === 'table' || v.layout === 'list');
}

/** Rows in the database regardless of filters (for "142 rows · 37 shown"). */
function useTotalRows(databaseId: Id, enabled: boolean): number | null {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () =>
      api.db
        .query({ databaseId, window: { offset: 0, limit: 0 }, reqId: Date.now() % 1e9 })
        .then((r) => live && 'total' in r && setN(r.total))
        .catch(() => undefined);
    void load();
    const off = listen('db:changed', (e) => e.databaseId === databaseId && void load());
    return () => {
      live = false;
      off();
    };
  }, [databaseId, enabled]);
  return enabled ? n : null;
}

function Body({ layout }: { layout: View['layout'] }) {
  switch (layout) {
    case 'board':
      return <BoardView />;
    case 'list':
      return <ListView />;
    case 'gallery':
      return <GalleryView />;
    case 'calendar':
      return <CalendarView />;
    case 'chart':
      return <ChartView />;
    default:
      return <TableView />;
  }
}

export function DatabaseView({ databaseId, viewId, inline = false, readOnly = false, title, below, onViewChange }: DatabaseViewProps) {
  const { schema, error } = useSchema(databaseId);
  const [activeId, setActiveId] = useState<Id | undefined>(viewId);
  useEffect(() => {
    if (viewId) setActiveId(viewId);
  }, [viewId]);
  const view = schema ? (schema.views.find((v) => v.id === activeId) ?? schema.views[0]) : undefined;

  const [controller] = useState(() => new ViewController({ databaseId, viewId: view?.id, grouped: view ? isGrouped(view) : false, collapsed: view?.collapsedGroups }));
  const started = useRef(false);
  useEffect(() => {
    controller.attach();
    return () => controller.dispose();
  }, [controller]);
  const grouped = view ? isGrouped(view) : false;
  const groupKey = view?.groupBy ? JSON.stringify(view.groupBy) : '';
  useEffect(() => {
    if (!view) return;
    if (!started.current) {
      started.current = true;
      controller.configure({ viewId: view.id, grouped, collapsed: view.collapsedGroups });
      controller.start();
      return;
    }
    controller.configure({ viewId: view.id, grouped, collapsed: view.collapsedGroups });
  }, [view?.id, grouped, controller, view?.collapsedGroups.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (started.current && grouped) controller.reset();
  }, [groupKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The search field's text, for this visit to the view (a view stores its filter, not a search).
  const [search, setSearch] = useState('');
  useEffect(() => {
    controller.configure({ override: search ? { search } : {} });
  }, [search, controller]);
  // Rows added in this view stay on screen even when its filter or search hides them, until either changes.
  const filter = view?.filter;
  const properties = schema?.properties;
  useEffect(() => {
    const props = new Map((properties ?? []).map((p) => [p.id, p] as const));
    const terms = searchTerms(search);
    controller.setMatcher(
      filter || terms.length
        ? (row) => evalFilter(row, filter, { props, now: Date.now(), weekStart: getWeekStart() }) && matchesSearch(row, properties ?? [], terms)
        : null,
    );
  }, [controller, properties, filter, search]);
  const filterKey = filter ? JSON.stringify(filter) : '';
  useEffect(() => controller.forgetNew(), [controller, filterKey]);

  const [panel, openPanel] = useState<PanelPage | null>(null);
  const [renaming, setRenaming] = useState<Id | null>(null);
  const [dialog, setDialog] = useState<'import' | 'templates' | 'property' | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const changed = useRef(onViewChange);
  changed.current = onViewChange;
  const select = useCallback((id: Id) => {
    setActiveId(id);
    changed.current?.(id);
  }, []);
  const views = useMemo(() => viewActions(databaseId, select), [databaseId, select]);

  const propsById = useMemo(() => new Map<Id, Property>((schema?.properties ?? []).map((p) => [p.id, p] as const)), [schema?.properties]);
  const patchView = useCallback((patch: Partial<View>) => {
    if (view) void useSchemas.getState().patchView(databaseId, view.id, patch);
  }, [databaseId, view]);

  const openRow = useCallback(
    (rowId: Id, mode?: 'peek' | 'page') => {
      const m0 = mode ?? (view?.openIn === 'full_page' ? 'page' : 'peek');
      if (m0 === 'page') {
        useUi.getState().closePeek();
        navigate({ t: 'row', id: rowId });
        return;
      }
      setPeekOrder(databaseId, controller.orderedIds(), view?.id);
      useUi.getState().openPeek({ t: 'row', id: rowId });
    },
    [view?.openIn, view?.id, databaseId, controller],
  );

  const newRow = useCallback(
    async (values?: Record<Id, CellValue>, opts: { group?: string; afterId?: Id; open?: boolean; templateId?: Id; hold?: boolean } = {}) => {
      // What the user types while the row is created and opened names it (the row page takes it).
      if (opts.open) startTypeAhead();
      const row = await controller.createRow({ values, group: opts.group, afterId: opts.afterId, templateId: opts.templateId, hold: opts.hold });
      if (opts.open) {
        if (row) openRow(row.id);
        else stopTypeAhead();
      }
      return row?.id ?? null;
    },
    [controller, openRow],
  );

  const openFilter = useCallback(
    (propId?: Id) => {
      if (propId && view && schema) {
        const p = schema.properties.find((x) => x.id === propId);
        if (p) {
          const root = normalizeRoot(view.filter);
          const kids = [...groupChildren(root), defaultCondition(p)];
          patchView({ filter: 'or' in root ? { or: kids } : { and: kids } });
        }
      }
      openPanel('find');
    },
    [view, schema, patchView],
  );

  const total = useTotalRows(databaseId, !!view);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    const off = controller.subscribe(() => setShown(controller.getSnapshot().ready ? controller.getSnapshot().total : null));
    return () => void off();
  }, [controller]);

  // A tab switch fades the new view in; the first view is simply there.
  const firstView = useRef(view?.id);
  if (!firstView.current) firstView.current = view?.id;
  const switched = useRef(false);
  if (view && view.id !== firstView.current) switched.current = true;

  const ctx: DbViewCtx | null =
    schema && view
      ? {
          databaseId,
          schema,
          view,
          controller,
          propsById,
          inline,
          readOnly,
          patchView,
          openRow,
          openFilter,
          newRow,
          search,
          setSearch,
          panel,
          openPanel,
          views,
          exportView: (format) => exportView({ databaseId, title: useTree.getState().byId.get(databaseId)?.title ?? schema.database.title, view, format }),
          addProperty: () => setDialog('property'),
          openImport: () => setDialog('import'),
          openTemplates: () => setDialog('templates'),
        }
      : null;
  useDbCommands(ctx, () => view && setRenaming(view.id));
  const keys: ScreenKeys = {
    'mod+f': () => openPanel('find'),
    'alt+shift+v': () => openPanel('view'),
    'alt+shift+s': () => openPanel('sort'),
    'alt+shift+g': () => openPanel('group'),
    'alt+shift+p': () => openPanel('props'),
    'alt+shift+n': () => (readOnly ? false : void newRow(undefined, { open: true })),
  };
  // On its own page the keys work wherever the focus is; in a document only inside the table (its own ⌘F stays).
  useScreenKeys(keys, { enabled: !inline && !!ctx });

  if (error && !schema) {
    return (
      <div className="edb-error-state">
        <EmptyState icon={Database} title="This database couldn’t be opened" body="It may have been deleted. Check the Trash, or go back and try again." />
      </div>
    );
  }
  if (!schema || !view || !ctx) {
    return (
      <div className={cn('edb-root', inline && 'is-inline')} aria-busy>
        <div className="flex items-center gap-3 py-2">
          <Skeleton width={90} height={12} />
          <Skeleton width={70} height={12} />
          <Skeleton width={80} height={12} />
        </div>
        <div className="edb-skel-grid">
          {Array.from({ length: inline ? 4 : 8 }, (_, i) => (
            <div key={i} className="edb-skel-row">
              <Skeleton width={180 - (i % 3) * 30} height={10} />
              <Skeleton width={80} height={10} />
              <Skeleton width={60} height={10} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const narrowed = (!!view.filter || !!search) && shown !== null && total !== null && shown < total;

  return (
    <DbViewContext.Provider value={ctx}>
      <div
        className={cn('edb-root', inline && 'is-inline')}
        data-layout={view.layout}
        onKeyDown={(e) => {
          if (!inline || e.defaultPrevented || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName))) return;
          const run = pressedIn(e.nativeEvent, keys);
          if (run && run(e.nativeEvent) !== false) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div className="edb-head" ref={head}>
          <div className="edb-bar" data-bare={schema.views.length === 1 ? '' : undefined}>
            {title ? <div className="edb-title">{title(schema, { total: total ?? shown ?? 0, shown: narrowed ? shown : null })}</div> : null}
            <ViewTabs schema={schema} activeId={view.id} actions={views} onSelect={select} readOnly={readOnly} renaming={renaming} onRenaming={setRenaming} />
            <Toolbar />
          </div>
          {below?.(schema)}
        </div>
        <div className="edb-body-host">
          {/* The old view leaves at once. Kept for an exit animation, it went on rendering with the new view's settings
              (a board regrouping itself while it faded) and its layout animations never let it finish: a blank view. */}
          <m.div key={view.id + view.layout} className="edb-body" initial={switched.current ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={transitions.skeleton}>
            <Body layout={view.layout} />
          </m.div>
        </div>
        {inline && narrowed ? (
          <div className="edb-inline-foot tabular-nums">
            {shown} of {total} rows
          </div>
        ) : null}
        {dialog === 'import' ? <ImportDialog open onOpenChange={(o) => !o && setDialog(null)} /> : null}
        {dialog === 'templates' ? <TemplatesDialog open onOpenChange={(o) => !o && setDialog(null)} /> : null}
        {dialog === 'property' ? <AddPropertyMenu schema={schema} view={view} patchView={patchView} anchor={head.current?.querySelector<HTMLElement>('.edb-view-key') ?? head.current} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
      </div>
    </DbViewContext.Provider>
  );
}

export default DatabaseView;
