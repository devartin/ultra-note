/**
 * Database schemas on the client: one cached `DbSchema` per database, refreshed on `db:changed` when the schema rev
 * moves, with optimistic view/property edits (rolled back with a toast on error). Also caches relation titles.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { api, listen } from '@/backend';
import type { DbSchema, Icon, Id, Property, View } from '@/backend/types';
import { useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';

interface SchemaState {
  schemas: Record<Id, DbSchema>;
  errors: Record<Id, unknown>;
  load(id: Id, force?: boolean): Promise<DbSchema | null>;
  set(schema: DbSchema): void;
  patchView(dbId: Id, viewId: Id, patch: Partial<View>): Promise<void>;
  patchProp(dbId: Id, propId: Id, patch: Partial<Property>): void;
}

const inflight = new Map<Id, Promise<DbSchema | null>>();

export const useSchemas = create<SchemaState>()((set, get) => ({
  schemas: {},
  errors: {},
  load(id, force) {
    if (!force && get().schemas[id]) return Promise.resolve(get().schemas[id]);
    let p = inflight.get(id);
    if (p && !force) return p;
    p = api.db
      .getSchema({ id })
      .then((s) => {
        set((st) => ({ schemas: { ...st.schemas, [id]: s }, errors: { ...st.errors, [id]: undefined } }));
        return s;
      })
      .catch((e) => {
        set((st) => ({ errors: { ...st.errors, [id]: e } }));
        return null;
      })
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
  },
  set(schema) {
    set((st) => ({ schemas: { ...st.schemas, [schema.database.id]: schema } }));
  },
  async patchView(dbId, viewId, patch) {
    const before = get().schemas[dbId];
    if (!before) return;
    const optimistic: DbSchema = { ...before, views: before.views.map((v) => (v.id === viewId ? { ...v, ...patch } : v)) };
    // `undefined` in a patch clears the key
    for (const v of optimistic.views) if (v.id === viewId) for (const [k, val] of Object.entries(patch)) if (val === undefined) delete (v as unknown as Record<string, unknown>)[k];
    get().set(optimistic);
    try {
      const wire = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : v])) as Partial<View>;
      const view = await api.db.viewUpdate({ id: viewId, patch: wire });
      const cur = get().schemas[dbId];
      if (cur) get().set({ ...cur, views: cur.views.map((v) => (v.id === viewId ? view : v)) });
    } catch (e) {
      get().set(before);
      notify.fromError(e, "Couldn’t update the view");
    }
  },
  patchProp(dbId, propId, patch) {
    const cur = get().schemas[dbId];
    if (!cur) return;
    get().set({ ...cur, properties: cur.properties.map((p) => (p.id === propId ? { ...p, ...patch } : p)) });
  },
}));

/** The workspace's own currency: what a new money property is in. */
export function baseCurrency(): string {
  return useSettings.getState().vault?.baseCurrency || 'USD';
}

let listening = false;
function ensureListening() {
  if (listening) return;
  listening = true;
  listen('db:changed', (e) => {
    const cur = useSchemas.getState().schemas[e.databaseId];
    if (cur && cur.database.schemaRev < e.schemaRev) void useSchemas.getState().load(e.databaseId, true);
    relationCache.invalidateDb(e.databaseId);
  });
}

export function useSchema(id: Id | null | undefined): { schema: DbSchema | null; error: unknown } {
  const schema = useSchemas((s) => (id ? (s.schemas[id] ?? null) : null));
  const error = useSchemas((s) => (id ? s.errors[id] : undefined));
  useEffect(() => {
    ensureListening();
    if (id) void useSchemas.getState().load(id);
  }, [id]);
  return { schema, error };
}

export function reloadSchema(id: Id): Promise<DbSchema | null> {
  return useSchemas.getState().load(id, true);
}

/** Title of a database (tree store first, then schema). */
export function useDbTitle(id: Id): { title: string; icon?: Icon } {
  const meta = useTree((s) => s.byId.get(id));
  const schema = useSchemas((s) => s.schemas[id]);
  return { title: meta?.title ?? schema?.database.title ?? '', icon: meta?.icon ?? schema?.database.icon };
}

// ───────────────────────────────────────────────────────────────────────────── relation titles

type Listener = () => void;

type Title = { title: string; icon?: Icon };

/** The most rows one call names. */
const TITLES_BATCH = 500;

/**
 * Titles of linked rows, asked for as they come on screen: the ids that cells want during a frame go out in one call.
 * (Loading "all" titles stopped at the first 1,000 rows, and links to the others showed "…" for good.)
 */
export class RelationTitles {
  private byProp = new Map<Id, { targetDb: Id; map: Map<Id, Title>; gone: Set<Id>; asked: Set<Id> }>();
  private queue = new Map<Id, Set<Id>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<Listener>();
  version = 0;

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;

  private emit() {
    this.version++;
    for (const l of this.listeners) l();
  }

  private entry(prop: Pick<Property, 'id' | 'config'>) {
    const targetDb = String(prop.config.targetDatabaseId ?? '');
    let cur = this.byProp.get(prop.id);
    if (!cur || cur.targetDb !== targetDb) this.byProp.set(prop.id, (cur = { targetDb, map: new Map(), gone: new Set(), asked: new Set() }));
    return cur;
  }

  /** Makes sure the titles of these linked rows are loaded or on their way. */
  want(prop: Property, ids: readonly Id[]): void {
    if (prop.type !== 'relation' || !ids.length) return;
    const e = this.entry(prop);
    const missing = ids.filter((id) => !e.map.has(id) && !e.gone.has(id) && !e.asked.has(id));
    if (missing.length) this.ask(prop.id, missing);
  }

  private ask(propId: Id, ids: Iterable<Id>) {
    const e = this.byProp.get(propId);
    let q = this.queue.get(propId);
    if (!q) this.queue.set(propId, (q = new Set()));
    for (const id of ids) {
      q.add(id);
      e?.asked.add(id);
    }
    this.timer ??= setTimeout(() => this.flush(), 16);
  }

  private flush() {
    this.timer = null;
    const batch = this.queue;
    this.queue = new Map();
    for (const [propId, set] of batch) {
      const all = [...set];
      const e = this.byProp.get(propId);
      for (let i = 0; e && i < all.length; i += TITLES_BATCH) {
        const ids = all.slice(i, i + TITLES_BATCH);
        api.db
          .relationOptions({ propertyId: propId, search: '', limit: TITLES_BATCH, ids })
          .then((list) => {
            const got = new Map(list.map((o) => [o.id, o] as const));
            for (const id of ids) {
              const o = got.get(id);
              if (o) {
                e.map.set(id, { title: o.title, icon: o.icon });
                e.gone.delete(id);
              } else {
                e.map.delete(id);
                e.gone.add(id);
              }
              e.asked.delete(id);
            }
            this.emit();
          })
          .catch(() => {
            // Not there to ask (deleted, retargeted, locked): the next cell that shows one asks again.
            for (const id of ids) e.asked.delete(id);
          });
      }
    }
  }

  title(propId: Id, rowId: Id): Title | undefined {
    return this.byProp.get(propId)?.map.get(rowId);
  }

  /** The linked row was deleted: it has no title to wait for. */
  isGone(propId: Id, rowId: Id): boolean {
    return !!this.byProp.get(propId)?.gone.has(rowId);
  }

  remember(prop: Pick<Property, 'id' | 'config'>, rowId: Id, title: string, icon?: Icon) {
    const e = this.entry(prop);
    const old = e.map.get(rowId);
    e.gone.delete(rowId);
    if (old && old.title === title && JSON.stringify(old.icon) === JSON.stringify(icon)) return;
    e.map.set(rowId, { title, icon });
    this.emit();
  }

  /** The target database changed: the titles in use are read again (chips keep the old ones until the new arrive). */
  invalidateDb(dbId: Id) {
    for (const [propId, e] of this.byProp) if (e.targetDb === dbId && e.map.size + e.gone.size) this.ask(propId, [...e.map.keys(), ...e.gone]);
  }
}

export const relationCache = new RelationTitles();

// ───────────────────────────────────────────────────────────────────────────── peek context

/** Row order of the view that opened the side peek (↑/↓ in the peek header follow it). */
let peekOrder: { databaseId: Id; ids: Id[]; viewId?: Id } | null = null;
export function setPeekOrder(databaseId: Id, ids: Id[], viewId?: Id): void {
  peekOrder = { databaseId, ids, viewId };
}
/** The view a row of this database was last opened from: its properties come first on the row's page. */
export const peekView = (databaseId: Id): Id | undefined => (peekOrder?.databaseId === databaseId ? peekOrder.viewId : undefined);
export function peekNeighbours(rowId: Id): { prev?: Id; next?: Id } | null {
  if (!peekOrder) return null;
  const i = peekOrder.ids.indexOf(rowId);
  if (i < 0) return null;
  return { prev: peekOrder.ids[i - 1], next: peekOrder.ids[i + 1] };
}

// ───────────────────────────────────────────────────────────────────────────── "10 more properties"

/** Databases whose rows show every property: opened once, it stays open, also after a restart. */
export const useRowMore = create<{ open: Record<Id, boolean>; load(id: Id): void; set(id: Id, open: boolean): void }>()((set, get) => ({
  open: {},
  load(id) {
    if (id in get().open) return;
    set((s) => ({ open: { ...s.open, [id]: false } }));
    void api.kv
      .get({ ns: 'ui.db', key: `rowMore:${id}` })
      .then((v) => v === true && set((s) => ({ open: { ...s.open, [id]: true } })))
      .catch(() => undefined);
  },
  set(id, open) {
    set((s) => ({ open: { ...s.open, [id]: open } }));
    void api.kv.set({ ns: 'ui.db', key: `rowMore:${id}`, value: open }).catch(() => undefined);
  },
}));
