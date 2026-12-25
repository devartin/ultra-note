/**
 * Rows of a database, in pages, as a list scrolls: the shared window of the desktop's Tasks list
 * (`lifeapps/taskWindow.ts`), for any database, with a view's own filter, sort and groups (`viewId`). Filtering and
 * sorting run in Rust; `db:changed` refetches only the pages on screen.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { api } from '@/backend';
import type { DbQueryOverride, Id, RowDTO } from '@/backend/types';
import { useDbEvents } from '@/features/lifeapps/data';
import type { TaskWindow } from '@/features/lifeapps/taskWindow';

const PAGE = 100;
let reqSeq = 0;

/** The desktop's window without `all`, which reads a whole list at once: nothing on the phone selects every row. */
export type RowWindow = Omit<TaskWindow, 'all'>;

export interface RowQuery {
  databaseId: Id;
  viewId?: Id;
  override?: DbQueryOverride;
}

export function useRowWindow(q: RowQuery | null, hold?: () => number): RowWindow {
  const [version, bump] = useReducer((x: number) => x + 1, 0);
  const key = q ? JSON.stringify([q.databaseId, q.viewId, q.override]) : '';
  const query = useRef(q);
  query.current = q;
  // `gen` changes with the query, `epoch` with every refresh: an answer asked for before either is thrown away.
  const st = useRef({ gen: 0, epoch: 0, total: null as number | null, pages: new Map<number, RowDTO[]>(), loading: new Set<number>(), want: [0, 0] as [number, number] });

  const ask = useCallback((page: number) => {
    const c = query.current;
    if (!c) return Promise.reject(new Error('no query'));
    return api.db.query({ databaseId: c.databaseId, viewId: c.viewId, override: c.override, window: { offset: page * PAGE, limit: PAGE }, reqId: ++reqSeq });
  }, []);

  const loadPage = useCallback(
    (page: number) => {
      const s = st.current;
      if (s.loading.has(page) || s.pages.has(page)) return;
      const { gen, epoch } = s;
      s.loading.add(page);
      ask(page).then(
        (res) => {
          if (st.current.gen !== gen) return;
          s.loading.delete(page);
          if (s.epoch === epoch && !('notModified' in res)) {
            s.pages.set(page, res.rows);
            s.total = res.total;
          }
          bump();
        },
        () => {
          if (st.current.gen !== gen) return;
          s.loading.delete(page);
          if (s.total === null) {
            s.total = 0;
            bump();
          }
        },
      );
    },
    [ask],
  );

  useEffect(() => {
    const s = st.current;
    Object.assign(s, { gen: s.gen + 1, total: null, pages: new Map(), loading: new Set(), want: [0, 0] });
    bump();
    if (key) loadPage(0);
  }, [key, loadPage]);

  const ensureRange = useCallback(
    (first: number, last: number) => {
      const a = Math.max(0, Math.floor(first / PAGE));
      const b = Math.max(a, Math.floor(last / PAGE));
      st.current.want = [a, b];
      for (let p = a; p <= b; p++) loadPage(p);
    },
    [loadPage],
  );

  const refresh = useCallback(async () => {
    const s = st.current;
    const { gen } = s;
    const epoch = ++s.epoch;
    s.loading = new Set();
    const [a, b] = s.want;
    const fresh = new Map<number, RowDTO[]>();
    let total = s.total;
    for (let p = a; p <= b; p++) {
      const res = await ask(p).catch(() => null);
      if (!res || s.gen !== gen || s.epoch !== epoch || 'notModified' in res) return;
      fresh.set(p, res.rows);
      total = res.total;
      if ((p + 1) * PAGE >= res.total) break;
    }
    s.pages = fresh;
    s.total = total;
    bump();
  }, [ask]);

  useDbEvents(q?.databaseId, () => void refresh(), 60, hold);

  const rowAt = useCallback((i: number) => st.current.pages.get(Math.floor(i / PAGE))?.[i % PAGE], []);

  const patch = useCallback((id: Id, fn: (r: RowDTO) => RowDTO) => {
    for (const [p, rows] of st.current.pages) {
      if (!rows.some((r) => r.id === id)) continue;
      st.current.pages.set(
        p,
        rows.map((r) => (r.id === id ? fn(r) : r)),
      );
      return bump();
    }
  }, []);

  const drop = useCallback((id: Id) => {
    const s = st.current;
    const numbers = [...s.pages.keys()].sort((x, y) => x - y);
    const from = numbers.find((p) => s.pages.get(p)?.some((r) => r.id === id));
    if (from === undefined) return;
    // The rows after it move up one place, page by page, as far as neighbouring pages are loaded.
    s.pages.set(from, (s.pages.get(from) ?? []).filter((r) => r.id !== id));
    for (let p = from; s.pages.has(p + 1); p++) {
      const [first, ...rest] = s.pages.get(p + 1) ?? [];
      if (!first) break;
      s.pages.set(p, [...(s.pages.get(p) ?? []), first]);
      s.pages.set(p + 1, rest);
    }
    if (s.total !== null) s.total = Math.max(0, s.total - 1);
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
  return useMemo(() => ({ total, rowAt, ensureRange, refresh, patch, drop, indexOf, version }), [total, rowAt, ensureRange, refresh, patch, drop, indexOf, version]);
}
