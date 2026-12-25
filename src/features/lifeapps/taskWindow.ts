/**
 * Windowed task rows for the Tasks list: pages of `PAGE` rows through `db_query` (filter and sort run in Rust, over
 * the database cache), fetched as the virtualised list scrolls, so opening a list with thousands of tasks moves one
 * page over IPC, not every row. After `db:changed` of the Tasks database it refetches only the pages in view and swaps
 * them in at once (no flash); a caller may hold that refresh while a completed row plays its exit. An order the
 * database can't sort by (`arrange`) reads the whole list at once, up to `ARRANGE_MAX` rows; a longer one keeps the
 * query's own order.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { api } from "@/backend";
import type { DbQueryOverride, Id, RowDTO } from "@/backend/types";
import { useDbEvents } from "./data";

/** Rows per `db_query` window. */
export const PAGE = 100;
/** The longest list `arrange` puts in order (one `db_query` window). */
export const ARRANGE_MAX = 500;

let reqSeq = 0;

/** Rows per window when a whole list is read. */
const CHUNK = 500;

/** Every row a query matches, in its order. */
export async function everyRow(databaseId: Id, override: DbQueryOverride): Promise<RowDTO[]> {
  const out: RowDTO[] = [];
  for (;;) {
    const res = await api.db.query({ databaseId, override, window: { offset: out.length, limit: CHUNK }, reqId: ++reqSeq });
    if ("notModified" in res) return out;
    out.push(...res.rows);
    if (!res.rows.length || out.length >= res.total) return out;
  }
}

export interface TaskWindow {
  /** Rows matching the query (`null` until the first window answered). */
  total: number | null;
  /** The row at a position, if its page is loaded. */
  rowAt: (i: number) => RowDTO | undefined;
  /** Loads the pages covering `[first, last]` (positions). */
  ensureRange: (first: number, last: number) => void;
  /** Refetches the pages in view now. Returns when they are swapped in. */
  refresh: () => Promise<void>;
  /** Edits a loaded row in place (optimistic updates). */
  patch: (id: Id, fn: (r: RowDTO) => RowDTO) => void;
  /**
   * Takes a loaded row out of the list at once (a completed task whose exit has played): the rows after it move up
   * one place without a refetch. The next refresh confirms it.
   */
  drop: (id: Id) => void;
  /** Position of a loaded row (`-1` when it is not in a loaded page). */
  indexOf: (id: Id) => number;
  /** Changes whenever the loaded rows change. */
  version: number;
}

export interface FullTaskWindow extends TaskWindow {
  /** Every row of the list, read at once (and kept), for something done to many of them. */
  all: () => Promise<RowDTO[]>;
}

interface State {
  /** A new database or query. */
  gen: number;
  /** A refresh swapped the pages: a page load started before it is stale (its rows and total predate the change). */
  epoch: number;
  total: number | null;
  pages: Map<number, RowDTO[]>;
  loading: Set<number>;
  /** Pages in view (inclusive). */
  want: [number, number];
  refreshSeq: number;
}

export function useTaskWindow(databaseId: Id | undefined, override: DbQueryOverride | null, hold?: () => number, arrange?: ((rows: readonly RowDTO[]) => RowDTO[]) | null): FullTaskWindow {
  const [version, bump] = useReducer((x: number) => x + 1, 0);
  const st = useRef<State>({ gen: 0, epoch: 0, total: null, pages: new Map(), loading: new Set(), want: [0, 0], refreshSeq: 0 });
  const key = override ? JSON.stringify(override) : "";
  const ovRef = useRef(override);
  ovRef.current = override;
  const arrangeRef = useRef(arrange);
  arrangeRef.current = arrange;
  // A list that is put in order here is another list than the same query in the database's order.
  const arranged = !!arrange;

  const query = useCallback(
    (page: number) => {
      if (!databaseId || !ovRef.current) return Promise.reject(new Error("no query"));
      return api.db.query({ databaseId, override: ovRef.current, window: { offset: page * PAGE, limit: PAGE }, reqId: ++reqSeq });
    },
    [databaseId],
  );

  /** Every page of a list short enough to put in order here, else `null` (the database's order, page by page). */
  const whole = useCallback(async (): Promise<{ pages: Map<number, RowDTO[]>; total: number } | null> => {
    const order = arrangeRef.current;
    if (!order || !databaseId || !ovRef.current) return null;
    const res = await api.db.query({ databaseId, override: ovRef.current, window: { offset: 0, limit: ARRANGE_MAX }, reqId: ++reqSeq });
    if ("notModified" in res || res.total > ARRANGE_MAX) return null;
    const rows = order(res.rows);
    const pages = new Map<number, RowDTO[]>([[0, rows.slice(0, PAGE)]]);
    for (let at = PAGE; at < rows.length; at += PAGE) pages.set(at / PAGE, rows.slice(at, at + PAGE));
    return { pages, total: res.total };
  }, [databaseId]);

  const loadPage = useCallback(
    (page: number) => {
      const s = st.current;
      if (s.loading.has(page) || s.pages.has(page)) return;
      const gen = s.gen;
      const epoch = s.epoch;
      s.loading.add(page);
      whole()
        .then(async (all) => all ?? (await query(page)))
        .then((res) => {
          if (st.current.gen !== gen) return;
          s.loading.delete(page);
          // Started before a refresh: the refreshed pages win; the list asks for this page again if it still needs it.
          if (s.epoch !== epoch) {
            bump();
            return;
          }
          if ("notModified" in res) return;
          if ("pages" in res) s.pages = res.pages;
          else s.pages.set(page, res.rows);
          s.total = res.total;
          bump();
        })
        .catch(() => {
          if (st.current.gen !== gen) return;
          s.loading.delete(page);
          if (s.total === null) {
            s.total = 0;
            bump();
          }
        });
    },
    [query, whole],
  );

  // A new database, query or order starts over from the first page.
  useEffect(() => {
    const s = st.current;
    s.gen += 1;
    s.total = null;
    s.pages = new Map();
    s.loading = new Set();
    s.want = [0, 0];
    bump();
    if (databaseId && key) loadPage(0);
  }, [databaseId, key, arranged, loadPage]);

  const ensureRange = useCallback(
    (first: number, last: number) => {
      const s = st.current;
      const a = Math.max(0, Math.floor(first / PAGE));
      const b = Math.max(a, Math.floor(Math.max(first, last) / PAGE));
      s.want = [a, b];
      for (let p = a; p <= b; p++) loadPage(p);
    },
    [loadPage],
  );

  const refresh = useCallback(async () => {
    const s = st.current;
    if (!databaseId || !ovRef.current) return;
    const gen = s.gen;
    const seq = ++s.refreshSeq;
    const [a, b] = s.want;
    let all;
    try {
      all = await whole();
    } catch {
      return;
    }
    if (s.gen !== gen || s.refreshSeq !== seq) return;
    const fresh = all?.pages ?? new Map<number, RowDTO[]>();
    let total = all?.total ?? s.total;
    for (let p = a; p <= b && !all; p++) {
      let res;
      try {
        res = await query(p);
      } catch {
        return;
      }
      if (s.gen !== gen || s.refreshSeq !== seq) return;
      if ("notModified" in res) return;
      fresh.set(p, res.rows);
      total = res.total;
      if ((p + 1) * PAGE >= res.total) break;
    }
    s.pages = fresh;
    s.loading = new Set();
    s.total = total;
    s.epoch += 1;
    bump();
  }, [databaseId, query, whole]);

  useDbEvents(databaseId, () => void refresh(), 60, hold);

  const all = useCallback(async (): Promise<RowDTO[]> => {
    const s = st.current;
    const { gen, epoch } = s;
    const override = ovRef.current;
    if (!databaseId || !override) return [];
    const rows = await everyRow(databaseId, override);
    const order = arrangeRef.current;
    const out = order && rows.length <= ARRANGE_MAX ? order(rows) : rows;
    if (st.current.gen === gen && s.epoch === epoch) {
      s.pages = new Map(Array.from({ length: Math.ceil(out.length / PAGE) }, (_, p) => [p, out.slice(p * PAGE, (p + 1) * PAGE)] as const));
      s.total = out.length;
      bump();
    }
    return out;
  }, [databaseId]);

  const rowAt = useCallback((i: number) => st.current.pages.get(Math.floor(i / PAGE))?.[i % PAGE], []);
  const patch = useCallback((id: Id, fn: (r: RowDTO) => RowDTO) => {
    const s = st.current;
    for (const [p, rows] of s.pages) {
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) continue;
      const next = rows.slice();
      next[i] = fn(rows[i]);
      s.pages.set(p, next);
      bump();
      return;
    }
  }, []);

  const drop = useCallback((id: Id) => {
    const s = st.current;
    let at = -1;
    let i = -1;
    for (const [p, rows] of s.pages) {
      i = rows.findIndex((r) => r.id === id);
      if (i >= 0) {
        at = p;
        break;
      }
    }
    if (at < 0) return;
    // Each following loaded page gives its first row to the page before it; the last loaded page ends a row short
    // (that place shows a placeholder until the refresh).
    let cur = s.pages.get(at)?.slice() ?? [];
    cur.splice(i, 1);
    let p = at;
    for (let next = s.pages.get(p + 1); next; next = s.pages.get(p + 1)) {
      const rest = next.slice();
      const first = rest.shift();
      if (first) cur.push(first);
      s.pages.set(p, cur);
      cur = rest;
      p += 1;
    }
    s.pages.set(p, cur);
    if (s.total !== null) s.total = Math.max(0, s.total - 1);
    // A page load started before this is off by one place: it is dropped and asked for again.
    s.epoch += 1;
    s.loading = new Set();
    bump();
  }, []);

  const indexOf = useCallback((id: Id) => {
    for (const [p, rows] of st.current.pages) {
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) return p * PAGE + i;
    }
    return -1;
  }, []);

  const total = st.current.total;
  // A new object only when the data changed (`version`), so consumers can depend on it.
  return useMemo(() => ({ total, rowAt, ensureRange, refresh, all, patch, drop, indexOf, version }), [total, rowAt, ensureRange, refresh, all, patch, drop, indexOf, version]);
}
