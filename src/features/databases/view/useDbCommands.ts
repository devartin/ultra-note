/** Everything the header and the menus of a database can do, by name in the command palette (calm plan B2). */
import { useEffect, useRef } from 'react';
import { registerCommands, type AppCommand } from '@/app/commands';
import { useTree } from '@/stores/tree';
import type { DbViewCtx } from '../context';
import { isOnCalendar, LAYOUT_LABEL, LAYOUTS, showOnCalendar } from './viewActions';

export function useDbCommands(ctx: DbViewCtx | null, rename: () => void): void {
  const ref = useRef({ ctx, rename });
  ref.current = { ctx, rename };
  const live = !!ctx && !ctx.inline;
  const id = ctx?.databaseId;
  useEffect(() => {
    if (!live) return;
    const c = () => ref.current.ctx!;
    const can = () => !!ref.current.ctx && !ref.current.ctx.readOnly;
    const layout = () => ref.current.ctx?.view.layout;
    const base = { section: 'Database', scope: 'database' as const };
    const rare = { ...base, searchOnly: true };
    const views = () => c().schema.views;
    const place = () => views().findIndex((v) => v.id === c().view.id);
    const list: AppCommand[] = [
      { ...base, id: 'db.find', title: 'Search or filter rows', icon: 'list-filter', shortcut: 'mod+f', keywords: ['filter', 'find', 'show only', 'where'], run: () => c().openPanel('find') },
      { ...base, id: 'db.newRow', title: 'New row', icon: 'plus', shortcut: 'alt+shift+n', keywords: ['add', 'card', 'record', 'entry'], when: can, run: () => void c().newRow(undefined, { open: true, templateId: c().schema.database.defaultTemplateId }) },
      { ...base, id: 'db.addView', title: 'Add a view', icon: 'plus', keywords: ['new view', 'tab', 'board', 'calendar', 'kanban'], when: can, run: () => c().openPanel('add') },
      { ...rare, id: 'db.view', title: 'View settings', icon: 'sliders-horizontal', shortcut: 'alt+shift+v', keywords: ['layout', 'options', 'card size', 'weekends', 'chart type'], run: () => c().openPanel('view') },
      { ...rare, id: 'db.sort', title: 'Sort rows', icon: 'arrow-down-up', shortcut: 'alt+shift+s', keywords: ['order', 'ascending', 'descending'], when: () => layout() !== 'chart' && layout() !== 'calendar', run: () => c().openPanel('sort') },
      { ...rare, id: 'db.group', title: 'Group rows', icon: 'group', shortcut: 'alt+shift+g', keywords: ['sections', 'columns'], when: () => layout() === 'table' || layout() === 'list' || layout() === 'board', run: () => c().openPanel('group') },
      { ...rare, id: 'db.properties', title: 'Show or hide properties', icon: 'eye', shortcut: 'alt+shift+p', keywords: ['columns', 'fields', 'details'], when: () => layout() !== 'chart', run: () => c().openPanel('props') },
      { ...rare, id: 'db.addProperty', title: 'Add a property', icon: 'plus', keywords: ['column', 'field', 'new column', 'relation', 'formula', 'rollup'], when: can, run: () => c().addProperty() },
      {
        ...rare,
        id: 'db.onCalendar',
        title: 'Show this database on the Calendar',
        icon: 'calendar',
        keywords: ['dates', 'events', 'due dates'],
        when: () => can() && !c().schema.database.appInstanceId && c().schema.properties.some((p) => p.type === 'date' && !isOnCalendar(c().schema, p.id)),
        run: () => {
          const p = c().schema.properties.find((x) => x.type === 'date' && !isOnCalendar(c().schema, x.id));
          if (p) void showOnCalendar(c().schema.database.id, p);
        },
      },
      { ...rare, id: 'db.clearFilters', title: 'Clear the filter and the search', icon: 'x', keywords: ['reset', 'show all'], when: () => !!ref.current.ctx && (!!c().view.filter || !!c().search), run: () => (c().setSearch(''), c().patchView({ filter: undefined })) },
      { ...rare, id: 'db.newRowTemplate', title: 'New row from a template', icon: 'layout-template', keywords: ['template'], when: () => can() && c().schema.database.templates.length > 0, run: () => c().openTemplates() },
      { ...rare, id: 'db.newRowEmpty', title: 'New empty row', icon: 'plus', keywords: ['blank'], when: can, run: () => void c().newRow(undefined, { open: true }) },
      { ...rare, id: 'db.renameView', title: 'Rename this view', icon: 'pencil', keywords: ['tab'], when: can, run: () => ref.current.rename() },
      { ...rare, id: 'db.duplicateView', title: 'Duplicate this view', icon: 'copy', keywords: ['copy', 'tab'], when: can, run: () => void c().views.duplicate(c().view) },
      { ...rare, id: 'db.deleteView', title: 'Delete this view', icon: 'trash-2', danger: true, keywords: ['remove', 'tab'], when: can, disabled: () => (views().length < 2 ? 'A database keeps one view' : null), run: () => void c().views.remove(c().view) },
      { ...rare, id: 'db.viewLeft', title: 'Move this view left', icon: 'arrow-left', keywords: ['reorder', 'tab'], when: () => can() && place() > 0, run: () => void c().views.move(c().view, -1) },
      { ...rare, id: 'db.viewRight', title: 'Move this view right', icon: 'arrow-right', keywords: ['reorder', 'tab'], when: () => can() && place() < views().length - 1, run: () => void c().views.move(c().view, 1) },
      ...LAYOUTS.map((l): AppCommand => ({ ...rare, id: `db.as.${l}`, title: `Show as ${LAYOUT_LABEL[l].toLowerCase()}`, icon: 'layout-grid', keywords: l === 'board' ? ['kanban', 'layout'] : ['layout'], when: () => can() && layout() !== l, run: () => c().patchView({ layout: l }) })),
      { ...rare, id: 'db.openSide', title: 'Open rows at the side', icon: 'panel-right', keywords: ['side peek'], when: () => ref.current.ctx?.view.openIn === 'full_page', run: () => c().patchView({ openIn: 'side_peek' }) },
      { ...rare, id: 'db.openFull', title: 'Open rows as full page', icon: 'maximize-2', when: () => ref.current.ctx?.view.openIn !== 'full_page', run: () => c().patchView({ openIn: 'full_page' }) },
      { ...rare, id: 'db.import', title: 'Import rows from a file…', icon: 'upload', keywords: ['csv', 'excel', 'xlsx', 'spreadsheet'], when: can, run: () => c().openImport() },
      { ...rare, id: 'db.exportViewCsv', title: 'Export this view as CSV…', icon: 'download', keywords: ['download', 'save'], when: can, run: () => void c().exportView('csv') },
      { ...rare, id: 'db.exportViewXlsx', title: 'Export this view to Excel…', icon: 'download', keywords: ['download', 'xlsx', 'save'], when: can, run: () => void c().exportView('xlsx') },
      { ...rare, id: 'db.deletedRows', title: 'Deleted rows of this database', icon: 'history', keywords: ['trash', 'restore a row', 'bring back', 'undelete', 'recover'], run: async () => void (await import('@/features/shell/trashActions')).openDeletedRows(c().schema.database.id, useTree.getState().byId.get(c().schema.database.id)?.title ?? '') },
      { ...rare, id: 'db.templates', title: 'Row templates', icon: 'layout-template', keywords: ['template', 'default values'], when: can, run: () => c().openTemplates() },
      { ...rare, id: 'db.description', title: 'Edit the description of this database', icon: 'pencil', keywords: ['about', 'subtitle'], when: can, run: () => document.querySelector<HTMLElement>('.edb-page .edb-page-desc, .edb-page .edb-desc-add')?.focus() },
    ];
    return registerCommands(list);
  }, [live, id]);
}
