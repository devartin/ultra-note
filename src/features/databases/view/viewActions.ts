/** What can be done with a database's views, from the tabs, the View panel and the command palette alike. */
import { api } from '@/backend';
import type { DbSchema, Id, Layout, Property, View } from '@/backend/types';
import { notify } from '@/stores/toasts';
import { offerUndo, undoable } from '@/stores/undo';
import { quietProps } from '../engine/quietProps';
import { reloadSchema, useSchemas } from '../store';

export const LAYOUTS: Layout[] = ['table', 'board', 'list', 'gallery', 'calendar', 'chart'];
export const LAYOUT_LABEL: Record<Layout, string> = { table: 'Table', board: 'Board', list: 'List', gallery: 'Gallery', calendar: 'Calendar', chart: 'Chart' };

export interface ViewActions {
  create(layout: Layout): Promise<void>;
  duplicate(v: View): Promise<void>;
  /** Takes a view away, with Undo; its rows stay in the database. Nothing for the last one. */
  remove(v: View): Promise<void>;
  rename(v: View, name: string): Promise<void>;
  /** One place earlier (-1) or later (1) among the tabs. */
  move(v: View, by: -1 | 1): Promise<void>;
  /** To the place before or after another view. */
  place(id: Id, targetId: Id, side: 'before' | 'after'): Promise<void>;
}

const schemaOf = (dbId: Id): DbSchema | undefined => useSchemas.getState().schemas[dbId];

export function viewActions(dbId: Id, onSelect: (id: Id) => void): ViewActions {
  const add = (v: View) => {
    const cur = schemaOf(dbId);
    if (cur && !cur.views.some((x) => x.id === v.id)) useSchemas.getState().set({ ...cur, views: [...cur.views, v] });
    onSelect(v.id);
  };
  const place: ViewActions['place'] = async (id, targetId, side) => {
    const cur = schemaOf(dbId);
    const moving = cur?.views.find((v) => v.id === id);
    if (!cur || !moving || id === targetId) return;
    const rest = cur.views.filter((v) => v.id !== id);
    const at = rest.findIndex((v) => v.id === targetId) + (side === 'after' ? 1 : 0);
    useSchemas.getState().set({ ...cur, views: [...rest.slice(0, at), moving, ...rest.slice(at)] });
    try {
      await api.db.viewReorder(side === 'before' ? { id, beforeId: targetId } : { id, afterId: targetId });
    } catch (e) {
      useSchemas.getState().set(cur);
      notify.fromError(e, 'Couldn’t move the view');
    }
  };
  return {
    place,
    async create(layout) {
      const schema = schemaOf(dbId);
      try {
        const v = await api.db.viewCreate({ databaseId: dbId, name: LAYOUT_LABEL[layout], layout });
        add(v);
        const few = schema ? quietProps(schema.properties, layout, v.groupBy?.prop) : null;
        if (few) await useSchemas.getState().patchView(dbId, v.id, { visibleProps: few });
      } catch (e) {
        notify.fromError(e, 'Couldn’t add the view');
      }
    },
    async duplicate(v) {
      try {
        add(await api.db.viewCreate({ databaseId: dbId, name: `${v.name} copy`, layout: v.layout, fromViewId: v.id }));
      } catch (e) {
        notify.fromError(e, 'Couldn’t duplicate the view');
      }
    },
    async remove(v) {
      const cur = schemaOf(dbId);
      if (!cur || cur.views.length <= 1) return;
      const i = cur.views.findIndex((x) => x.id === v.id);
      const rest = cur.views.filter((x) => x.id !== v.id);
      useSchemas.getState().set({ ...cur, views: rest });
      onSelect(rest[Math.max(0, i - 1)].id);
      try {
        await undoable(
          {
            label: 'Delete view',
            do: () => api.db.viewDelete({ id: v.id }),
            undo: async () => {
              await api.db.viewRestore({ id: v.id });
              await reloadSchema(dbId);
            },
          },
          { toast: `Deleted the view “${v.name}”. Its rows are still here.` },
        );
      } catch (e) {
        useSchemas.getState().set(cur);
        notify.fromError(e, 'Couldn’t delete the view');
      }
    },
    async rename(v, name) {
      const n = name.trim();
      if (n && n !== v.name) await useSchemas.getState().patchView(dbId, v.id, { name: n });
    },
    async move(v, by) {
      const views = schemaOf(dbId)?.views ?? [];
      const target = views[views.findIndex((x) => x.id === v.id) + by];
      if (target) await place(v.id, target.id, by < 0 ? 'before' : 'after');
    },
  };
}

/** The app's Calendar shows a database once one of its views is a calendar: this column's days are on it already. */
export const isOnCalendar = (schema: DbSchema, propId: Id): boolean => schema.views.some((v) => v.calendar?.dateProp === propId);

/** "Show on Calendar" of a date column: a calendar view on that column, without leaving the view on screen. */
export async function showOnCalendar(dbId: Id, prop: Pick<Property, 'id' | 'name'>): Promise<void> {
  try {
    const made = await api.db.viewCreate({ databaseId: dbId, name: 'Calendar', layout: 'calendar' });
    await api.db.viewUpdate({ id: made.id, patch: { calendar: { dateProp: prop.id, showWeekends: true } } });
    await reloadSchema(dbId);
    const redo = async (go: () => Promise<unknown>) => {
      await go();
      await reloadSchema(dbId);
    };
    offerUndo(
      { label: 'Show dates on the calendar', do: () => redo(() => api.db.viewRestore({ id: made.id })), undo: () => redo(() => api.db.viewDelete({ id: made.id })) },
      `“${prop.name}” shows on the Calendar`,
      { description: 'This database has a calendar view now too.' },
    );
  } catch (e) {
    notify.fromError(e, 'Couldn’t show it on the Calendar');
  }
}
