/**
 * A spreadsheet's data for the phone's grid: its sheets, and the cells near the ones on screen, read in blocks as the grid
 * is scrolled. Filters, formulas and formats are worked out by the backend; nothing is calculated here.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api, errorMessage, hasCode, listen } from '@/backend';
import type { CellStyle, Id, Rect, SheetMeta, WorkbookInfo } from '@/backend/types';
import { Axis } from '@/features/sheets/axis';
import { cellKey, rectsIntersect } from '@/features/sheets/engine/addr';
import { DEFAULT_COL_W, DEFAULT_ROW_H } from '@/features/sheets/GridController';

export interface Cell {
  d: string;
  /** 0 empty, 1 number, 2 text, 3 yes or no, 4 error, 5 still being worked out */
  k: number;
  /** 1 a formula, 2 filled by a formula beside it */
  f: number;
  s: number;
  cf?: number;
}

const BLOCK_ROWS = 80;
const BLOCK_COLS = 16;
/** Empty rows and columns after the last used ones, so there is room to look (and to write one more line). */
const SPARE_ROWS = 12;
const SPARE_COLS = 2;
const MIN_ROWS = 40;
const MIN_COLS = 8;

export type BookState = { t: 'loading' } | { t: 'gone' } | { t: 'failed'; message: string } | { t: 'ready'; info: WorkbookInfo; sheet: SheetMeta };

export function useBook(pageId: Id, asked: Id | undefined): { state: BookState; show(id: Id): void; reload(): void } {
  const [state, setState] = useState<BookState>({ t: 'loading' });
  const wanted = useRef(asked);
  const load = useCallback(() => {
    api.sheet.workbookGet({ id: pageId }).then(
      (info) => {
        const sheet = info.sheets.find((s) => s.id === wanted.current) ?? info.sheets.find((s) => !s.hidden) ?? info.sheets[0];
        setState(sheet ? { t: 'ready', info, sheet } : { t: 'failed', message: 'It has no sheets.' });
      },
      (e: unknown) => setState((s) => (hasCode(e, 'NOT_FOUND') ? { t: 'gone' } : s.t === 'ready' ? s : { t: 'failed', message: errorMessage(e) || 'Something went wrong' })),
    );
  }, [pageId]);
  useEffect(() => {
    wanted.current = asked;
    load();
  }, [asked, load]);
  const show = useCallback((id: Id) => {
    wanted.current = id;
    setState((s) => (s.t === 'ready' ? { ...s, sheet: s.info.sheets.find((x) => x.id === id) ?? s.sheet } : s));
  }, []);
  return { state, show, reload: load };
}

export interface Grid {
  rows: Axis;
  cols: Axis;
  cell(r: number, c: number): Cell | undefined;
  merges: readonly Rect[];
  style(id: number | undefined): CellStyle;
  /** Read what is not here yet of these cells. */
  want(rect: Rect): void;
  /** Read everything on screen again (after a change). */
  again(): void;
  error: string | null;
  version: number;
}

/** The cells of one sheet. `scale` makes the desktop's sizes fit the phone's larger text. */
export function useGrid(pageId: Id, sheet: SheetMeta, styles: Record<number, CellStyle>, scale: number, reloadBook: () => void): Grid {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const [error, setError] = useState<string | null>(null);
  const st = useMemo(() => {
    const rows = new Axis(Math.round(DEFAULT_ROW_H * scale * 1.18), Math.max(MIN_ROWS, sheet.maxRow + 1 + SPARE_ROWS));
    const cols = new Axis(Math.round(DEFAULT_COL_W * scale), Math.max(MIN_COLS, sheet.maxCol + 1 + SPARE_COLS));
    return { rows, cols, cells: new Map<number, Cell>(), merges: [] as Rect[], have: new Map<string, 'asked' | 'here'>(), seen: null as Rect | null, epoch: 0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.id, scale]);
  // A sheet that grew keeps what is read of it.
  st.rows.count = Math.max(MIN_ROWS, sheet.maxRow + 1 + SPARE_ROWS);
  st.cols.count = Math.max(MIN_COLS, sheet.maxCol + 1 + SPARE_COLS);
  const known = useRef(styles);
  known.current = styles;

  const read = useCallback(
    (br: number, bc: number) => {
      const key = `${br}:${bc}`;
      if (st.have.has(key)) return;
      st.have.set(key, 'asked');
      const { epoch } = st;
      const rect: Rect = { r0: br * BLOCK_ROWS, c0: bc * BLOCK_COLS, r1: (br + 1) * BLOCK_ROWS - 1, c1: (bc + 1) * BLOCK_COLS - 1 };
      api.sheet.getRange({ sheetId: sheet.id, rect }).then(
        (res) => {
          if (st.epoch !== epoch) return;
          for (let r = rect.r0; r <= rect.r1; r++) for (let c = rect.c0; c <= rect.c1; c++) st.cells.delete(cellKey(r, c));
          const { r, c, d, k, f, s } = res.cells;
          for (let i = 0; i < r.length; i++) st.cells.set(cellKey(r[i], c[i]), { d: d[i], k: k[i], f: f[i], s: s[i] });
          for (const e of res.cf) {
            const at = st.cells.get(cellKey(e.r, e.c));
            if (at && e.bar === undefined) at.cf = e.styleId;
          }
          st.rows.setMany(res.rowHeights.map(([i, h]) => [i, Math.round(h * scale * 1.18)] as [number, number]), [rect.r0, rect.r1]);
          st.cols.setMany(res.colWidths.map(([i, w]) => [i, Math.round(w * scale)] as [number, number]), [rect.c0, rect.c1]);
          st.merges = [...st.merges.filter((m) => !rectsIntersect(m, rect)), ...res.merges];
          st.have.set(key, 'here');
          setError(null);
          bump();
          // A format made since the file was opened: its look is read with the file.
          if (s.some((id) => id && !known.current[id]) || res.cf.some((e) => e.styleId && !known.current[e.styleId])) reloadBook();
        },
        (e: unknown) => {
          if (st.epoch !== epoch) return;
          st.have.delete(key);
          setError(errorMessage(e) || 'Something went wrong');
        },
      );
    },
    [st, sheet.id, scale, reloadBook],
  );

  const want = useCallback(
    (rect: Rect) => {
      st.seen = rect;
      const lastRow = Math.floor(Math.max(0, sheet.maxRow) / BLOCK_ROWS);
      const lastCol = Math.floor(Math.max(0, sheet.maxCol) / BLOCK_COLS);
      for (let br = Math.floor(rect.r0 / BLOCK_ROWS); br <= Math.min(lastRow, Math.floor(rect.r1 / BLOCK_ROWS)); br++) for (let bc = Math.floor(rect.c0 / BLOCK_COLS); bc <= Math.min(lastCol, Math.floor(rect.c1 / BLOCK_COLS)); bc++) read(br, bc);
    },
    [st, read, sheet.maxRow, sheet.maxCol],
  );
  const again = useCallback(() => {
    st.epoch += 1;
    st.have.clear();
    if (st.seen) want(st.seen);
  }, [st, want]);

  const live = useRef({ again, reloadBook });
  live.current = { again, reloadBook };
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = listen('sheet:changed', (e) => {
      if (e.workbookId !== pageId) return;
      clearTimeout(t);
      t = setTimeout(() => {
        live.current.reloadBook();
        live.current.again();
      }, 120);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [pageId]);

  const cell = useCallback((r: number, c: number) => st.cells.get(cellKey(r, c)), [st]);
  const style = useCallback((id: number | undefined): CellStyle => (id && known.current[id]) || NONE, []);
  return { rows: st.rows, cols: st.cols, cell, merges: st.merges, style, want, again, error, version };
}
const NONE: CellStyle = {};
