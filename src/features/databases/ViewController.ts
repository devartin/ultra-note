/**
 * ViewController (§13.2): a plain class per mounted view that owns the row windows of one `db_query`, read by
 * components through `useSyncExternalStore`.
 *
 * - Flat mode: rows in 100-row pages; the pages on screen first in one window, then windows of up to 200 rows for
 *   the ±1 page prefetch (+1 more in the scroll direction) — see windowing.ts. LRU of 2,000 rows, `knownQueryRev`
 *   on refresh.
 * - Grouped mode (board, grouped table/list): the group list first, then 50 rows per expanded group (infinite).
 * - Edits are optimistic and reconcile with the response; on error the row is read again and a toast says so.
 * - A row being named or edited can be held (`hold`): refreshes wait, so a sort or filter can't move it from under the
 *   person's hands. A row added here that the view's filter hides stays at the end (`pinned`) until the view changes.
 */
import { useSyncExternalStore } from 'react';
import { api, hasCode, listen, latestRequest } from '@/backend';
import type { CellValue, DbQueryGroup, DbQueryOverride, DbQueryResult, Id, RowDTO } from '@/backend/types';
import { formatInteger } from '@/lib/format';
import { notify } from '@/stores/toasts';
import { undoable, useUndo, type UndoCommand } from '@/stores/undo';
import { moveInIndex, NEED_WINDOW, PAGE, WINDOW, pageWindows, planPages, removeFromIndex } from './windowing';

export { PAGE, WINDOW };
export const LRU_MAX = 2000;
export const GROUP_PAGE = 50;
/** The most row ids one call takes (the desktop refuses more). */
export const BATCH = 1000;
const NONE: ReadonlySet<Id> = new Set();

/** Runs `fn` over `items` at most `BATCH` at a time, in order. */
async function inBatches<T, R>(items: readonly T[], fn: (part: T[]) => Promise<R[] | void>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += BATCH) out.push(...((await fn(items.slice(i, i + BATCH))) ?? []));
  return out;
}

type Cells = Record<Id, CellValue | null>;

export interface GroupState extends DbQueryGroup {
  ids: Id[];
  loaded: boolean;
  loading: boolean;
}

export interface ControllerSnapshot {
  version: number;
  total: number;
  /** index → row id (flat mode). */
  index: Map<number, Id>;
  rows: Map<Id, RowDTO>;
  groups: GroupState[] | null;
  aggs: Record<Id, string>;
  /** Rows shown only because they were just added here: the view's filter or search leaves them out. */
  pinned: ReadonlySet<Id>;
  loading: boolean;
  ready: boolean;
  error: unknown;
  tookMs: number;
}

type Loaded = Extract<DbQueryResult, { rows: RowDTO[] }>;

export interface ControllerOptions {
  databaseId: Id;
  viewId?: Id;
  grouped: boolean;
  override?: DbQueryOverride;
  /** Collapsed groups are not fetched. */
  collapsed?: string[];
}

export class ViewController {
  readonly databaseId: Id;
  private viewId?: Id;
  private grouped: boolean;
  private override: DbQueryOverride;
  private collapsed: Set<string>;
  private snap: ControllerSnapshot;
  private listeners = new Set<() => void>();
  private pages = new Map<number, { rev?: string; at: number }>();
  private groupRevs = new Map<string, string>();
  private lastRange: [number, number] = [0, 0];
  private dir: 1 | -1 = 1;
  private req = latestRequest();
  private epoch = 0;
  private off: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  /** Rows being edited optimistically: id → values sent. */
  private pending = new Map<Id, number>();
  private disposed = false;
  /** Rows that must stay where they are (being named or edited), and creations whose row will be held. */
  private holds = new Set<Id>();
  private creating = 0;
  /** A refresh was due while a row was held. */
  private dirty = false;
  /** Rows added in this view since it opened or changed → the group they were added to. */
  private added = new Map<Id, string | undefined>();
  private created = new Map<Id, UndoCommand>();
  private matcher: ((row: RowDTO) => boolean) | null = null;

  constructor(o: ControllerOptions) {
    this.databaseId = o.databaseId;
    this.viewId = o.viewId;
    this.grouped = o.grouped;
    this.override = o.override ?? {};
    this.collapsed = new Set(o.collapsed ?? []);
    this.snap = this.empty();
    this.attach();
  }

  /** (Re)subscribe to `db:changed` — StrictMode mounts effects twice, so detach/attach must be reversible. */
  attach() {
    this.disposed = false;
    if (this.off) return;
    this.off = listen('db:changed', (e) => {
      if (e.databaseId === this.databaseId) this.scheduleRefresh();
    });
  }

  private empty(): ControllerSnapshot {
    return { version: 0, total: 0, index: new Map(), rows: new Map(), groups: null, aggs: {}, pinned: NONE, loading: true, ready: false, error: null, tookMs: 0 };
  }

  dispose() {
    this.disposed = true;
    this.off?.();
    this.off = null;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
  }

  // ── store protocol
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  private commit(patch: Partial<ControllerSnapshot>) {
    if (this.disposed) return;
    this.snap = { ...this.snap, ...patch, version: this.snap.version + 1 };
    for (const l of this.listeners) l();
  }

  // ── configuration
  configure(o: Partial<ControllerOptions>) {
    let reset = false;
    let hard = false;
    if (o.viewId !== undefined && o.viewId !== this.viewId) {
      this.viewId = o.viewId;
      reset = hard = true;
    }
    if (o.grouped !== undefined && o.grouped !== this.grouped) {
      this.grouped = o.grouped;
      reset = hard = true;
    }
    if (o.override !== undefined && JSON.stringify(o.override) !== JSON.stringify(this.override)) {
      this.override = o.override;
      reset = true;
    }
    if (o.collapsed) {
      const next = new Set(o.collapsed);
      const opened = [...this.collapsed].filter((k) => !next.has(k));
      this.collapsed = next;
      if (!reset && opened.length && this.snap.groups) for (const k of opened) void this.loadGroup(k, true);
    }
    if (reset) this.reset(hard);
  }

  /** Clear windows and start over (filters/sorts changed). Keeps rows visible until the first response. */
  reset(hard = false) {
    this.epoch++;
    this.pages.clear();
    this.groupRevs.clear();
    this.holds.clear();
    this.dirty = false;
    this.added.clear();
    if (hard) {
      this.lastRange = [0, 0];
      this.commit({ loading: true, error: null, ready: false, index: new Map(), groups: null, total: 0, aggs: {}, pinned: NONE });
    } else this.commit({ loading: true, error: null, ...(this.grouped ? {} : { groups: null }) });
    if (this.grouped) void this.loadGroups();
    else void this.ensureRange(this.lastRange[0], Math.max(this.lastRange[1], 60), true);
  }

  start() {
    if (this.grouped) void this.loadGroups();
    else void this.ensureRange(0, 60);
  }

  private base() {
    const o: { databaseId: Id; viewId?: Id; override?: DbQueryOverride } = { databaseId: this.databaseId };
    if (this.viewId) o.viewId = this.viewId;
    if (Object.keys(this.override).length) o.override = this.override;
    return o;
  }

  // ── flat windows
  /**
   * Makes sure rows `start..end` load, then their neighbours. The pages on screen go first, in one window, so they
   * arrive (and render) once; the prefetch follows when they are in, planned around wherever the view is by then.
   * Repeated calls for the same rows do nothing: pages are marked while in flight.
   */
  async ensureRange(start: number, end: number, replace = false) {
    if (this.grouped) return;
    if (start !== this.lastRange[0]) this.dir = start > this.lastRange[0] ? 1 : -1;
    this.lastRange = [start, end];
    // A new filter or search starts over: the last one's total says nothing about it (after a search that found
    // nothing, the total 0 planned no page at all and the table stayed empty).
    const plan = planPages(start, end, this.dir, !replace && this.snap.ready ? this.snap.total : null, (p) => !replace && this.pages.has(p));
    if (!plan.need.length && !plan.prefetch.length) return;
    const epoch = this.epoch;
    if (plan.need.length) {
      this.mark(plan.need);
      this.needInFlight++;
      try {
        await Promise.all(pageWindows(plan.need, NEED_WINDOW).map(([offset, limit]) => this.fetchWindow(offset, limit, epoch)));
      } finally {
        this.needInFlight--;
      }
      if (this.disposed || epoch !== this.epoch) return;
    } else if (this.needInFlight) {
      // What is on screen is still on its way (the scroll handler asked for it before this render): the call fetching
      // it plans the neighbours from `lastRange` when it lands, so they never compete with the visible window.
      return;
    }
    const [lo, hi] = this.lastRange;
    const prefetch = plan.need.length ? planPages(lo, hi, this.dir, this.snap.ready ? this.snap.total : null, (p) => this.pages.has(p)).prefetch : plan.prefetch;
    if (!prefetch.length) return;
    this.mark(prefetch);
    await Promise.all(pageWindows(prefetch, WINDOW).map(([offset, limit]) => this.fetchWindow(offset, limit, epoch)));
  }

  /** `ensureRange` calls whose visible pages are still being fetched. */
  private needInFlight = 0;

  private mark(pages: number[]) {
    const at = Date.now();
    for (const p of pages) this.pages.set(p, { at });
  }

  /** `refresh`: this call re-reads rows already shown, so it waits its turn while a row is held. */
  private async fetchWindow(offset: number, limit: number, epoch: number, known?: string, refresh = false) {
    const reqId = this.req.next();
    try {
      const res = await api.db.query({ ...this.base(), window: { offset, limit }, reqId, ...(known ? { knownQueryRev: known } : {}) });
      if (this.disposed || epoch !== this.epoch) return;
      if ('notModified' in res) return;
      if (refresh && this.held()) {
        this.dirty = true;
        return;
      }
      this.applyWindow(res, offset);
    } catch (e) {
      if (epoch !== this.epoch) return;
      for (let p = offset / PAGE; p < (offset + limit) / PAGE; p++) this.pages.delete(p);
      this.commit({ loading: false, error: e, ready: true });
    }
  }

  private applyWindow(res: Loaded, offset: number) {
    const index = new Map(this.snap.index);
    const rows = new Map(this.snap.rows);
    // Entries past the end go, except held rows, which are put back after it (as are the rows the filter hides).
    const past = [...index].filter(([k]) => k >= res.total).sort((a, b) => a[0] - b[0]);
    for (const [k] of past) index.delete(k);
    res.rows.forEach((r, i) => {
      const prev = index.get(offset + i);
      if (prev && prev !== r.id && this.holds.has(prev)) {
        rows.set(r.id, r);
        return;
      }
      if (prev && prev !== r.id && ![...index.entries()].some(([k, v]) => v === prev && k !== offset + i)) rows.delete(prev);
      index.set(offset + i, r.id);
      const old = rows.get(r.id);
      // keep object identity for unchanged rows so memoised rows don't re-render
      if (!this.pending.has(r.id) && !(old && old.rev === r.rev && old.updatedAt === r.updatedAt && JSON.stringify(old.values) === JSON.stringify(r.values))) rows.set(r.id, r);
    });
    for (let p = offset / PAGE; p < (offset + res.rows.length) / PAGE; p++) this.pages.set(p, { rev: res.queryRev, at: Date.now() });
    const tail = past.map(([, id]) => id).filter((id) => this.holds.has(id));
    const pinned = this.hiddenNew(rows, new Set([...index.values(), ...tail]));
    let total = res.total;
    for (const id of [...tail, ...pinned]) index.set(total++, id);
    this.evict(index, rows);
    this.commit({ index, rows, total, pinned: pinned.length || this.snap.pinned.size ? new Set(pinned) : NONE, aggs: res.aggs, loading: false, ready: true, error: null, tookMs: res.tookMs });
  }

  private evict(index: Map<number, Id>, rows: Map<Id, RowDTO>) {
    if (rows.size <= LRU_MAX) return;
    const [lo, hi] = this.lastRange;
    const mid = (lo + hi) / 2;
    const far = [...index.entries()].sort((a, b) => Math.abs(b[0] - mid) - Math.abs(a[0] - mid));
    for (const [k, id] of far) {
      if (rows.size <= LRU_MAX * 0.8) break;
      if (k >= lo - WINDOW && k <= hi + WINDOW) continue;
      if (this.holds.has(id) || this.added.has(id)) continue;
      index.delete(k);
      rows.delete(id);
      this.pages.delete(Math.floor(k / PAGE));
    }
  }

  // ── groups
  private async loadGroups() {
    const epoch = this.epoch;
    const reqId = this.req.next();
    try {
      const res = await api.db.query({ ...this.base(), window: { offset: 0, limit: 0 }, reqId });
      if (this.disposed || epoch !== this.epoch || 'notModified' in res) return;
      if (this.held()) {
        this.dirty = true;
        return;
      }
      const prev = new Map((this.snap.groups ?? []).map((g) => [g.key, g] as const));
      const groups: GroupState[] = (res.groups ?? []).map((g) => {
        const p = prev.get(g.key);
        return { ...g, ids: p?.ids ?? [], loaded: false, loading: false };
      });
      this.commit({ groups, total: res.total, aggs: res.aggs, ready: true, loading: false, error: null, tookMs: res.tookMs });
      await Promise.all(groups.filter((g) => !this.collapsed.has(g.key)).map((g) => this.loadGroup(g.key, true, Math.max(GROUP_PAGE, prev.get(g.key)?.ids.length ?? 0), true)));
    } catch (e) {
      if (epoch === this.epoch) this.commit({ loading: false, error: e, ready: true });
    }
  }

  async loadGroup(key: string, replace = false, limit = GROUP_PAGE, refresh = false) {
    const g = this.snap.groups?.find((x) => x.key === key);
    if (!g || g.loading) return;
    // Rows the filter hides sit after the group's own rows: they don't count towards what the backend has sent.
    const own = g.ids.filter((id) => !this.snap.pinned.has(id));
    const offset = replace ? 0 : own.length;
    if (!replace && offset >= g.count - (g.ids.length - own.length)) return;
    const epoch = this.epoch;
    this.patchGroup(key, { loading: true });
    const reqId = this.req.next();
    try {
      const res = await api.db.query({ ...this.base(), window: { offset, limit: Math.min(500, limit) }, group: key, reqId });
      if (this.disposed || epoch !== this.epoch || 'notModified' in res) return;
      if (refresh && this.held() && g.ids.length) {
        this.dirty = true;
        this.patchGroup(key, { loaded: true, loading: false });
        return;
      }
      const rows = new Map(this.snap.rows);
      for (const r of res.rows) if (!this.pending.has(r.id)) rows.set(r.id, r);
      const got = res.rows.map((r) => r.id);
      const ids = replace ? got : [...own, ...got.filter((id) => !own.includes(id))];
      const elsewhere = new Set([...(this.snap.groups ?? []).flatMap((x) => (x.key === key ? [] : x.ids.filter((id) => !this.snap.pinned.has(id)))), ...ids]);
      const extra = this.hiddenNew(rows, elsewhere).filter((id) => this.added.get(id) === key);
      const pinned = new Set([...this.snap.pinned].filter((id) => this.added.get(id) !== key && !elsewhere.has(id)));
      for (const id of extra) pinned.add(id);
      this.groupRevs.set(key, res.queryRev);
      this.snap = { ...this.snap, rows, pinned: pinned.size ? pinned : NONE };
      this.patchGroup(key, { ids: [...ids, ...extra], loaded: true, loading: false, count: res.total + extra.length });
    } catch (e) {
      this.patchGroup(key, { loading: false });
      notify.fromError(e, "Couldn’t load rows");
    }
  }

  private patchGroup(key: string, patch: Partial<GroupState>) {
    if (!this.snap.groups) return;
    this.commit({ groups: this.snap.groups.map((g) => (g.key === key ? { ...g, ...patch } : g)) });
  }

  // ── refresh
  scheduleRefresh() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (this.held()) this.dirty = true;
      else void this.refresh();
    }, 40);
  }

  async refresh() {
    if (this.disposed) return;
    const epoch = this.epoch;
    this.dirty = false;
    await this.readHiddenNew();
    if (this.disposed || epoch !== this.epoch) return;
    if (this.grouped) return this.loadGroups();
    const pages = [...this.pages.keys()].sort((a, b) => a - b);
    const [lo, hi] = this.lastRange;
    const near = pages.filter((p) => p * PAGE <= hi + WINDOW && (p + 1) * PAGE >= lo - WINDOW);
    // pages far from view are dropped and refetched on demand
    for (const p of pages) if (!near.includes(p)) this.pages.delete(p);
    const list = near.length ? near : [0];
    await Promise.all(list.map((p) => this.fetchWindow(p * PAGE, PAGE, epoch, this.pages.get(p)?.rev, true)));
  }

  // ── held rows, and new rows the filter hides
  private held(): boolean {
    return this.holds.size > 0 || this.creating > 0;
  }

  /** Keeps the view as it is while `rowId` is being named or edited: refreshes wait until every row is released. */
  hold(rowId: Id): void {
    this.holds.add(rowId);
  }

  heldRows(): Id[] {
    return [...this.holds];
  }

  /** Lets go of `rowId` (of every row without one); the refresh that waited runs, and the promise ends with it. */
  async release(rowId?: Id): Promise<void> {
    if (rowId === undefined) this.holds.clear();
    else this.holds.delete(rowId);
    if (!this.held() && this.dirty) await this.refresh();
  }

  /** Whether a row passes the view's filter and search (the same rules the backend applies). */
  setMatcher(fn: ((row: RowDTO) => boolean) | null): void {
    this.matcher = fn;
  }

  /** The filter or search changed: rows added before that no longer stay regardless of it. */
  forgetNew(): void {
    if (!this.added.size) return;
    this.added.clear();
    this.scheduleRefresh();
  }

  /** Rows added here that are not in `present` because the filter hides them. */
  private hiddenNew(rows: Map<Id, RowDTO>, present: ReadonlySet<Id>): Id[] {
    const { matcher } = this;
    if (!matcher || !this.added.size) return [];
    return [...this.added.keys()].filter((id) => {
      const row = rows.get(id);
      return !!row && !present.has(id) && !matcher(row);
    });
  }

  /** The query leaves these rows out, so their edits (from the row page, say) and deletion are read one by one. */
  private async readHiddenNew(): Promise<void> {
    const ids = [...this.added.keys()].filter((id) => this.snap.pinned.has(id) && !this.pending.has(id));
    if (!ids.length) return;
    const got = await Promise.all(
      ids.map((id) =>
        api.db
          .rowGet({ id })
          .then((r) => r.row)
          .catch((e: unknown) => (hasCode(e, 'NOT_FOUND') ? null : undefined)),
      ),
    );
    if (this.disposed) return;
    const rows = new Map(this.snap.rows);
    ids.forEach((id, i) => {
      const row = got[i];
      if (row === null) this.added.delete(id);
      else if (row) rows.set(id, row);
    });
    this.snap = { ...this.snap, rows };
  }

  // ── accessors
  hasSearch(): boolean {
    return !!this.override.search;
  }

  rowAt(i: number): RowDTO | undefined {
    const id = this.snap.index.get(i);
    return id ? this.snap.rows.get(id) : undefined;
  }

  /** All loaded row ids in order (flat) or group order (grouped). */
  orderedIds(): Id[] {
    if (this.snap.groups) return this.snap.groups.flatMap((g) => (this.collapsed.has(g.key) ? [] : g.ids));
    return [...this.snap.index.entries()].sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  }

  /** Where a row is in the flat order (`near`: where it was last), or -1 when it isn't loaded there. */
  indexOf(rowId: Id, near?: number): number {
    if (near !== undefined && this.snap.index.get(near) === rowId) return near;
    for (const [k, id] of this.snap.index) if (id === rowId) return k;
    return -1;
  }

  /** The rows at `from..to` (flat order), loaded or not. */
  async rowsBetween(from: number, to: number): Promise<RowDTO[]> {
    const lo = Math.max(0, Math.min(from, to));
    const hi = Math.min(this.snap.total - 1, Math.max(from, to));
    const out: RowDTO[] = [];
    for (let i = lo; i <= hi; ) {
      const row = this.rowAt(i);
      if (row) {
        out.push(row);
        i++;
        continue;
      }
      let end = i;
      while (end < hi && end - i < NEED_WINDOW - 1 && !this.rowAt(end + 1)) end++;
      const res = await api.db.query({ ...this.base(), window: { offset: i, limit: end - i + 1 }, reqId: this.req.next() });
      if ('rows' in res) out.push(...res.rows);
      i = end + 1;
    }
    return out;
  }

  /** Every row of the view in order, not only the ones in memory; with `groups`, the rows of those groups. */
  private async eachRow(visit: (row: RowDTO) => void, groups?: string[]): Promise<void> {
    const all = async (group?: string) => {
      for (let offset = 0; ; offset += NEED_WINDOW) {
        const res = await api.db.query({ ...this.base(), window: { offset, limit: NEED_WINDOW }, ...(group === undefined ? {} : { group }), reqId: this.req.next() });
        if (!('rows' in res)) return;
        res.rows.forEach(visit);
        if (offset + res.rows.length >= res.total || !res.rows.length) return;
      }
    };
    if (groups) for (const g of groups) await all(g);
    else await all();
  }

  /** These rows in the view's order, loaded or not. */
  async rowsOf(ids: ReadonlySet<Id>): Promise<RowDTO[]> {
    const out = new Map<Id, RowDTO>();
    await this.eachRow((r) => ids.has(r.id) && out.set(r.id, r));
    for (const id of this.snap.pinned) if (ids.has(id)) out.set(id, this.snap.rows.get(id)!);
    return [...out.values()];
  }

  async allIds(groups?: string[]): Promise<Id[]> {
    const ids = new Set<Id>();
    await this.eachRow((r) => ids.add(r.id), groups);
    for (const id of this.snap.pinned) if (!groups || groups.includes(this.added.get(id) ?? '')) ids.add(id);
    return [...ids];
  }

  // ── mutations
  /** Optimistic cell edit with undo (§13.4). */
  async updateCells(rowId: Id, values: Record<Id, CellValue | null>, opts: { label?: string; undo?: boolean } = {}) {
    const before = this.snap.rows.get(rowId);
    const prevValues: Record<Id, CellValue | null> = {};
    for (const k of Object.keys(values)) prevValues[k] = before?.values[k] ?? null;
    const apply = async (vals: Record<Id, CellValue | null>) => {
      const cur = this.snap.rows.get(rowId);
      if (cur) {
        const nextVals = { ...cur.values };
        for (const [k, v] of Object.entries(vals)) {
          if (v === null) delete nextVals[k];
          else nextVals[k] = v;
        }
        const rows = new Map(this.snap.rows);
        rows.set(rowId, { ...cur, values: nextVals, updatedAt: Date.now() });
        this.commit({ rows });
      }
      this.pending.set(rowId, (this.pending.get(rowId) ?? 0) + 1);
      try {
        const [res] = await api.db.rowsUpdate({ updates: [{ id: rowId, values: vals }] });
        if (res) {
          const rows = new Map(this.snap.rows);
          rows.set(rowId, res);
          this.commit({ rows });
        }
      } catch (e) {
        // Show what is stored, not what was here before: the column may have another type by now.
        const real = await api.db.rowGet({ id: rowId }).then((r) => r.row, () => before);
        if (real) {
          const rows = new Map(this.snap.rows);
          rows.set(rowId, real);
          this.commit({ rows });
        }
        throw e;
      } finally {
        const n = (this.pending.get(rowId) ?? 1) - 1;
        if (n <= 0) this.pending.delete(rowId);
        else this.pending.set(rowId, n);
      }
    };
    try {
      if (opts.undo === false) await apply(values);
      else
        await undoable({
          label: opts.label ?? 'Edit',
          do: () => apply(values),
          undo: () => apply(prevValues),
        });
    } catch (e) {
      notify.fromError(e, "Couldn’t save that change");
    }
  }

  /** Local-only patch (e.g. while dragging). */
  patchRowLocal(rowId: Id, values: Record<Id, CellValue | null>) {
    const cur = this.snap.rows.get(rowId);
    if (!cur) return;
    const nextVals = { ...cur.values };
    for (const [k, v] of Object.entries(values)) {
      if (v === null) delete nextVals[k];
      else nextVals[k] = v;
    }
    const rows = new Map(this.snap.rows);
    rows.set(rowId, { ...cur, values: nextVals });
    this.commit({ rows });
  }

  /**
   * Adds a row at the end (or after `afterId`, or at the end of `group`). `hold`: it stays there while it is named, even
   * in a sorted view, until `release`.
   */
  async createRow(input: { values?: Record<Id, CellValue>; afterId?: Id; templateId?: Id; group?: string; hold?: boolean } = {}): Promise<RowDTO | null> {
    if (input.hold) this.creating++;
    try {
      const row = await api.db.rowCreate({ databaseId: this.databaseId, ...(this.viewId ? { viewId: this.viewId } : {}), ...(input.values ? { values: input.values } : {}), ...(input.afterId ? { afterId: input.afterId } : {}), ...(input.templateId ? { templateId: input.templateId } : {}) });
      if (input.hold) this.holds.add(row.id);
      this.added.set(row.id, input.group);
      const rows = new Map(this.snap.rows);
      rows.set(row.id, row);
      const groups = this.snap.groups;
      if (groups && input.group !== undefined) {
        this.snap = { ...this.snap, rows };
        this.commit({ groups: groups.map((g) => (g.key === input.group && !g.ids.includes(row.id) ? { ...g, ids: [...g.ids, row.id], count: g.count + 1 } : g)) });
      } else if (!this.snap.groups) {
        const index = new Map(this.snap.index);
        const at = input.afterId ? [...index.entries()].find(([, id]) => id === input.afterId)?.[0] : undefined;
        if (at === undefined) index.set(this.snap.total, row.id);
        else {
          const shifted = new Map<number, Id>();
          for (const [k, id] of index) shifted.set(k > at ? k + 1 : k, id);
          shifted.set(at + 1, row.id);
          index.clear();
          for (const [k, v] of shifted) index.set(k, v);
        }
        this.commit({ rows, index, total: this.snap.total + 1 });
      } else this.commit({ rows });
      const cmd: UndoCommand = {
        label: 'New row',
        do: async () => {
          await api.db.rowsRestore({ ids: [row.id] });
          this.added.set(row.id, input.group);
        },
        undo: async () => {
          this.forgetRows([row.id]);
          await api.db.rowsDelete({ ids: [row.id] });
        },
      };
      this.created.set(row.id, cmd);
      useUndo.getState().push(cmd);
      return row;
    } catch (e) {
      notify.fromError(e, "Couldn’t add a row");
      return null;
    } finally {
      if (input.hold) this.creating--;
    }
  }

  private forgetRows(ids: Iterable<Id>): void {
    for (const id of ids) {
      this.added.delete(id);
      this.holds.delete(id);
      this.created.delete(id);
    }
  }

  /** Takes back a row that was added and never filled in: no trace in the table, in Trash or in Undo. */
  async discardRow(rowId: Id): Promise<void> {
    const cmd = this.created.get(rowId);
    if (cmd) useUndo.setState((s) => ({ past: s.past.filter((c) => c !== cmd) }));
    this.removeLocal(new Set([rowId]));
    this.forgetRows([rowId]);
    try {
      await api.db.rowsDelete({ ids: [rowId] });
    } catch (e) {
      notify.fromError(e, "Couldn’t remove the empty row");
      this.scheduleRefresh();
    }
  }

  /** Rows leave the screen at once, the others keeping their places. */
  private removeLocal(gone: ReadonlySet<Id>, count = gone.size) {
    if (this.snap.groups) this.commit({ groups: this.snap.groups.map((g) => ({ ...g, ids: g.ids.filter((id) => !gone.has(id)), count: g.count - g.ids.filter((id) => gone.has(id)).length })) });
    else this.commit({ index: removeFromIndex(this.snap.index, gone), total: Math.max(0, this.snap.total - count) });
  }

  /**
   * Adds several rows with values as one step that Undo takes back (pasting past the end of a table). `also`: cells of
   * other rows written in the same step.
   */
  async createMany(list: Record<Id, CellValue>[], label: string, opts: { also?: { id: Id; values: Cells }[]; before?: { id: Id; values: Cells }[]; group?: string; toast?: string } = {}): Promise<boolean> {
    let ids: Id[] | null = null;
    const write = (updates: { id: Id; values: Cells }[] = []) => inBatches(updates, (part) => api.db.rowsUpdate({ updates: part }));
    try {
      await undoable(
        {
          label,
          do: async () => {
            await write(opts.also);
            if (ids) await inBatches(ids, (part) => api.db.rowsRestore({ ids: part }));
            else {
              ids = [];
              for (const values of list) ids.push((await api.db.rowCreate({ databaseId: this.databaseId, ...(this.viewId ? { viewId: this.viewId } : {}), values })).id);
            }
            for (const id of ids) this.added.set(id, opts.group);
          },
          undo: async () => {
            this.forgetRows(ids ?? []);
            await write(opts.before);
            await inBatches(ids ?? [], (part) => api.db.rowsDelete({ ids: part }));
          },
        },
        opts.toast ? { toast: opts.toast } : {},
      );
      return true;
    } catch (e) {
      // All of it or none of it: what was written before the failure goes back.
      await write(opts.before).catch(() => undefined);
      const made = ids as Id[] | null;
      if (made?.length) await inBatches(made, (part) => api.db.rowsDelete({ ids: part })).catch(() => undefined);
      this.forgetRows(made ?? []);
      notify.fromError(e, `Couldn’t ${label.toLowerCase()}`);
      return false;
    }
  }

  /** The same value in many rows, as one step that Undo takes back. */
  async updateMany(ids: Id[], propId: Id, value: CellValue | null, label: string): Promise<void> {
    if (!ids.length) return;
    try {
      const want = new Set(ids);
      const before = new Map<Id, CellValue | null>();
      for (const id of ids) {
        const row = this.snap.rows.get(id);
        if (row) before.set(id, row.values[propId] ?? null);
      }
      if (before.size < want.size) await this.eachRow((r) => want.has(r.id) && before.set(r.id, r.values[propId] ?? null));
      const known = ids.filter((id) => before.has(id));
      const write = (cell: (id: Id) => CellValue | null) => inBatches(known, (part) => api.db.rowsUpdate({ updates: part.map((id) => ({ id, values: { [propId]: cell(id) } })) }));
      await undoable(
        { label, do: () => write(() => value).then(() => undefined), undo: () => write((id) => before.get(id) ?? null).then(() => undefined) },
        { toast: `Updated ${known.length === 1 ? '1 row' : `${formatInteger(known.length)} rows`}` },
      );
    } catch (e) {
      notify.fromError(e, "Couldn’t update rows");
      this.scheduleRefresh();
    }
  }

  /** `true` when the rows are gone. */
  async deleteRows(ids: Id[]): Promise<boolean> {
    if (!ids.length) return false;
    const before = this.snap;
    const wasAdded = ids.filter((id) => this.added.has(id)).map((id) => [id, this.added.get(id)] as const);
    this.removeLocal(new Set(ids));
    this.forgetRows(ids);
    const n = ids.length === 1 ? 'Row' : `${formatInteger(ids.length)} rows`;
    const remove = async () => {
      const done: Id[] = [];
      try {
        await inBatches(ids, async (part) => {
          await api.db.rowsDelete({ ids: part });
          done.push(...part);
        });
      } catch (e) {
        // All of them or none of them.
        await inBatches(done, (part) => api.db.rowsRestore({ ids: part })).catch(() => undefined);
        throw e;
      }
    };
    try {
      await undoable({ label: ids.length === 1 ? 'Delete row' : `Delete ${n}`, do: remove, undo: () => inBatches(ids, (part) => api.db.rowsRestore({ ids: part })).then(() => undefined) }, { toast: `${n} deleted` });
      return true;
    } catch (e) {
      for (const [id, group] of wasAdded) this.added.set(id, group);
      this.snap = before;
      this.commit({});
      notify.fromError(e, "Couldn’t delete");
      return false;
    }
  }

  async duplicateRows(ids: Id[]) {
    let copies: Id[] | null = null;
    try {
      await undoable(
        {
          label: ids.length === 1 ? 'Duplicate row' : 'Duplicate rows',
          do: async () => {
            if (copies) await inBatches(copies, (part) => api.db.rowsRestore({ ids: part }));
            else copies = (await inBatches(ids, (part) => api.db.rowsDuplicate({ ids: part }))).map((r) => r.id);
          },
          undo: () => inBatches(copies ?? [], (part) => api.db.rowsDelete({ ids: part })).then(() => undefined),
        },
        { toast: ids.length === 1 ? 'Row duplicated' : `${formatInteger(ids.length)} rows duplicated` },
      );
    } catch (e) {
      notify.fromError(e, "Couldn’t duplicate");
    }
  }

  /**
   * Board move: optimistic re-parenting between groups + manual position. `groupValue` sets the grouped property
   * (`empty` is its value for a card that had none, for Undo).
   */
  async moveCard(rowId: Id, from: string, to: string, index: number, groupValue?: { prop: Id; value: CellValue; empty?: CellValue | null }) {
    const groups = this.snap.groups;
    if (!groups) return;
    const target = groups.find((g) => g.key === to);
    if (!target) return;
    const without = target.ids.filter((id) => id !== rowId);
    const clamped = Math.max(0, Math.min(index, without.length));
    const beforeId = without[clamped];
    const afterId = clamped > 0 ? without[clamped - 1] : undefined;
    const next = groups.map((g) => {
      if (g.key === to) {
        const ids = [...without];
        ids.splice(clamped, 0, rowId);
        return { ...g, ids, count: g.key === from ? g.count : g.count + 1 };
      }
      if (g.key === from) return { ...g, ids: g.ids.filter((id) => id !== rowId), count: g.count - 1 };
      return g;
    });
    const prevGroups = groups;
    const prevRow = this.snap.rows.get(rowId);
    const source = groups.find((g) => g.key === from)?.ids ?? [];
    const was = source.indexOf(rowId);
    const back: MoveReq = { ids: [rowId], ...between(source[was + 1], source[was - 1]) };
    if (groupValue && from !== to) {
      const value = prevRow?.values[groupValue.prop] ?? groupValue.empty;
      if (value) back.groupValue = { prop: groupValue.prop, value };
    }
    if (groupValue && from !== to) this.patchRowLocal(rowId, { [groupValue.prop]: groupValue.value });
    this.commit({ groups: next });
    this.pending.set(rowId, (this.pending.get(rowId) ?? 0) + 1);
    try {
      const req: MoveReq = { ids: [rowId], ...between(beforeId, afterId) };
      if (groupValue && from !== to) req.groupValue = { prop: groupValue.prop, value: groupValue.value };
      const [res] = await undoable({ label: 'Move card', do: () => api.db.rowsMove(req), undo: () => api.db.rowsMove(back) });
      if (res) {
        const rows = new Map(this.snap.rows);
        rows.set(rowId, res);
        this.commit({ rows });
      }
    } catch (e) {
      const rows = new Map(this.snap.rows);
      if (prevRow) rows.set(rowId, prevRow);
      this.commit({ groups: prevGroups, rows });
      notify.fromError(e, "Couldn’t move the card");
    } finally {
      const n = (this.pending.get(rowId) ?? 1) - 1;
      if (n <= 0) this.pending.delete(rowId);
      else this.pending.set(rowId, n);
    }
  }

  /** Manual reorder in flat mode (table drag handle): `toIndex` is the row's index afterwards. */
  async moveRow(rowId: Id, toIndex: number) {
    const from = this.indexOf(rowId);
    const to = Math.max(0, Math.min(toIndex, this.snap.total - 1));
    const moved = from < 0 ? null : moveInIndex(this.snap.index, from, to);
    if (!moved) return;
    const prev = this.snap.index;
    const back = between(prev.get(from + 1), prev.get(from - 1));
    const there = between(moved.beforeId, moved.afterId);
    this.commit({ index: moved.index });
    try {
      await undoable({ label: 'Move row', do: () => api.db.rowsMove({ ids: [rowId], ...there }), undo: () => api.db.rowsMove({ ids: [rowId], ...back }) });
    } catch (e) {
      this.commit({ index: prev });
      notify.fromError(e, "Couldn’t move the row");
    }
  }
}

interface MoveReq {
  ids: Id[];
  beforeId?: Id;
  afterId?: Id;
  groupValue?: { prop: Id; value: CellValue };
}

/** A place in the manual order: before the next row when there is one, else after the previous one. */
const between = (next: Id | undefined, prev: Id | undefined): { beforeId?: Id; afterId?: Id } => (next ? { beforeId: next } : prev ? { afterId: prev } : {});

export function useController(c: ViewController): ControllerSnapshot {
  return useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
}
