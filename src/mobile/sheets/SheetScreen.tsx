/**
 * A spreadsheet (calm plan §3): the grid, with its letters, numbers and frozen part in place while it scrolls both ways.
 * Pressing a cell shows all of it below, with its formula; pressing it there changes what is in it. Rows, formats and
 * charts are work for the Mac.
 */
import { ChevronsUpDown, Copy, Ellipsis, Star, StarOff } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { api } from '@/backend';
import type { CellStyle, Id, Rect, SheetCellInfo, SheetMeta, WorkbookInfo } from '@/backend/types';
import { adaptFill, adaptText } from '@/features/sheets/GridCanvas';
import { cellName, colName, rectContains } from '@/features/sheets/engine/addr';
import { cellShown, regionInput, regionText } from '@/features/sheets/region';
import { registerFlush } from '@/stores/flush';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { useRootAttr } from '@/ui/motion/useReducedEffects';
import { actionSheet, Empty, haptic, openSheet, primeKeyboard, RowsLoading, Screen, useTypeScale } from '../kit';
import { usePhoneNav } from '../nav/store';
import { PickSheet } from '../records/PickSheet';
import { useBook, useGrid, type Cell, type Grid } from './book';
import './sheets.css';

export default function SheetScreen({ pageId, sheetId }: { pageId: Id; sheetId?: Id }) {
  const { state, show, reload } = useBook(pageId, sheetId);
  const title = useTree((s) => s.byId.get(pageId)?.title.trim()) || 'Untitled';
  if (state.t === 'ready') return <Book key={pageId} pageId={pageId} title={title} info={state.info} sheet={state.sheet} onShow={show} reload={reload} />;
  return (
    <Screen title={title} busy={state.t === 'loading'}>
      {state.t === 'gone' ? (
        <Empty title="This spreadsheet isn’t here any more" body="It may have been deleted. Look in Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }, { replace: true }) }} />
      ) : state.t === 'failed' ? (
        <Empty title="This spreadsheet didn’t open" body={state.message} action={{ label: 'Try again', onPress: reload }} />
      ) : (
        <RowsLoading count={12} />
      )}
    </Screen>
  );
}

interface Spot {
  r: number;
  c: number;
}

function Book({ pageId, title, info, sheet, onShow, reload }: { pageId: Id; title: string; info: WorkbookInfo; sheet: SheetMeta; onShow(id: Id): void; reload(): void }) {
  const type = useTypeScale();
  const scale = 1.12 * Math.min(1.4, Math.max(1, type));
  const grid = useGrid(pageId, sheet, info.styles, scale, reload);
  const [spot, setSpot] = useState<Spot | null>(null);
  const favorite = useWorkspace((s) => !!s.workspace?.favorites.includes(pageId));
  const sheets = info.sheets.filter((s) => !s.hidden || s.id === sheet.id);
  useEffect(() => setSpot(null), [sheet.id]);

  const charts = sheet.charts?.length ?? 0;
  const more = () =>
    actionSheet({
      actions: [
        { label: favorite ? 'Remove from Favorites' : 'Favorite', icon: favorite ? StarOff : Star, onPress: () => void useWorkspace.getState().toggleFavorite(pageId) },
        ...(spot && grid.cell(spot.r, spot.c)?.d ? [{ label: `Copy ${cellName(spot.r, spot.c)}`, icon: Copy, onPress: () => void copy(grid.cell(spot.r, spot.c)?.d ?? '') }] : []),
      ],
      note: `On your Mac: rows, formats, sorting${charts ? `, and the ${charts === 1 ? 'chart' : `${charts} charts`} of this sheet` : ', charts'}`,
    });
  const pick = () => openSheet((close) => <PickSheet title="Sheets" items={sheets.map((s) => ({ value: s.id, label: s.name }))} value={[sheet.id]} onPick={onShow} onClose={close} />);

  return (
    <Screen
      title={title}
      actions={[{ icon: Ellipsis, label: 'More', onPress: more }]}
      dismissOnDrag={false}
      footer={
        spot || sheets.length > 1 ? (
          <div className="ph-sheet-bar">
            {sheets.length > 1 ? (
              <button type="button" className="ph-sheet-name" aria-label={`Sheet ${sheet.name}. Show another sheet`} onClick={pick}>
                <span>{sheet.name}</span>
                <ChevronsUpDown size={14} strokeWidth={1.75} aria-hidden />
              </button>
            ) : null}
            {spot ? <CellLine key={`${sheet.id}:${spot.r}:${spot.c}`} pageId={pageId} sheet={sheet} spot={spot} version={grid.version} onChanged={() => (reload(), grid.again())} onNext={() => setSpot({ r: spot.r + 1, c: spot.c })} /> : null}
          </div>
        ) : undefined
      }
    >
      {grid.error && !grid.version ? <Empty title="The cells didn’t load" body={grid.error} action={{ label: 'Try again', onPress: grid.again }} /> : <Cells key={sheet.id} name={title} sheet={sheet} grid={grid} spot={spot} onSpot={setSpot} />}
    </Screen>
  );
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify.success('Copied');
  } catch (e) {
    notify.fromError(e, 'Couldn’t copy');
  }
}

// ───────────────────────────────────────────────────────────────────────────── the cell below the grid

function CellLine({ pageId, sheet, spot, version, onChanged, onNext }: { pageId: Id; sheet: SheetMeta; spot: Spot; version: number; onChanged(): void; onNext(): void }) {
  const [cell, setCell] = useState<SheetCellInfo | null>(null);
  const [text, setText] = useState<string | null>(null);
  const live = useRef({ text, cell });
  live.current = { text, cell };
  const at = cellName(spot.r, spot.c);
  useEffect(() => {
    let on = true;
    api.sheet.getCell({ sheetId: sheet.id, row: spot.r, col: spot.c }).then(
      (c) => on && setCell(c),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [sheet.id, spot.r, spot.c, version]);

  const save = useCallback(async () => {
    const { text: typed, cell: was } = live.current;
    setText(null);
    if (typed === null || !was || typed === regionText(was.input)) return;
    live.current.text = null;
    try {
      const res = await api.sheet.setCells({ sheetId: sheet.id, edits: [{ row: spot.r, col: spot.c, input: typed === '' ? null : regionInput(typed) }], visible: { r0: spot.r, c0: spot.c, r1: spot.r, c1: spot.c } });
      const wrong = res.errors?.[0];
      if (wrong) return void notify.warning(`${at} was not changed`, { description: wrong.message });
      haptic('success');
      onChanged();
      notify.undo(`${at} changed`, async () => {
        await api.sheet.undo({ workbookId: pageId });
        onChanged();
      });
    } catch (e) {
      notify.fromError(e, `Couldn’t change ${at}`);
    }
  }, [sheet.id, spot.r, spot.c, at, onChanged, pageId]);
  // iOS may end the app, or the sheet may be left, while a value is still being typed.
  useEffect(() => {
    const off = registerFlush(() => void save());
    return () => {
      off();
      if (live.current.text !== null) void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (text !== null)
    return (
      <label className="ph-sheet-edit">
        <span>{at}</span>
        <input
          autoFocus
          value={text}
          aria-label={`Value of ${at}`}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              live.current.text = null;
              setText(null);
            }
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void save().then(onNext);
          }}
        />
      </label>
    );
  const formula = cell?.input.startsWith('=') ? cell.input : '';
  const why = cell?.spillOf ? `From the formula in ${cell.spillOf}` : '';
  return (
    <button
      type="button"
      className="ph-sheet-cell"
      disabled={!cell}
      onClick={() => {
        if (why) return void notify.info(why, { description: 'Change it there.', id: 'ph-why' });
        primeKeyboard();
        setText(regionText(cell?.input ?? ''));
      }}
      aria-label={`${at}, ${cell?.display || 'empty'}. Change it`}
    >
      <span>{at}</span>
      <span>
        <b data-empty={cell?.display ? undefined : ''}>{cell ? cell.display || 'Empty' : ' '}</b>
        {cell?.error ? <span>{cell.error}</span> : formula || why ? <span>{formula || why}</span> : null}
      </span>
    </button>
  );
}

// ───────────────────────────────────────────────────────────────────────────── the grid

const HEAD = 28;
/** Cells drawn past the edge, so a finger does not outrun them. */
const OVER = 240;

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

function Cells({ name, sheet, grid, spot, onSpot }: { name: string; sheet: SheetMeta; grid: Grid; spot: Spot | null; onSpot(s: Spot): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, w: 400, h: 700 });
  const theme = useRootAttr('data-theme');
  const dark = theme === 'dark' || theme === 'midnight';
  const { rows, cols } = grid;
  const side = 20 + String(rows.count).length * 9;

  // A frozen part that would fill the phone scrolls like the rest.
  const wide = cols.offset(sheet.frozen.cols);
  const tall = rows.offset(sheet.frozen.rows);
  const fc = wide > view.w * 0.5 ? 0 : sheet.frozen.cols;
  const fr = tall > view.h * 0.4 ? 0 : sheet.frozen.rows;
  const fw = cols.offset(fc);
  const fh = rows.offset(fr);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = { x: el.scrollLeft, y: el.scrollTop, w: el.clientWidth, h: el.clientHeight };
      // The window moves in steps: most scroll events draw nothing.
      setView((v) => (Math.abs(v.x - next.x) < OVER / 3 && Math.abs(v.y - next.y) < OVER / 3 && v.w === next.w && v.h === next.h ? v : next));
    };
    const ask = () => (frame ||= requestAnimationFrame(read));
    read();
    el.addEventListener('scroll', ask, { passive: true });
    const ro = new ResizeObserver(ask);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', ask);
      ro.disconnect();
    };
  }, []);

  const r0 = Math.max(fr, rows.indexAt(view.y + fh - OVER));
  const r1 = Math.min(rows.count - 1, rows.indexAt(view.y + view.h + OVER));
  const c0 = Math.max(fc, cols.indexAt(view.x + fw - OVER));
  const c1 = Math.min(cols.count - 1, cols.indexAt(view.x + view.w + OVER));
  const { want } = grid;
  useEffect(() => {
    want({ r0, c0, r1, c1 });
    if (fr || fc) want({ r0: 0, c0: 0, r1: fr ? Math.max(0, fr - 1) : r1, c1: fc ? Math.max(0, fc - 1) : c1 });
    if (fr) want({ r0: 0, c0, r1: fr - 1, c1 });
    if (fc) want({ r0, c0: 0, r1, c1: fc - 1 });
  }, [want, r0, r1, c0, c1, fr, fc]);

  // The chosen cell stays clear of the letters, the numbers and the bar with its value.
  useEffect(() => {
    const el = box.current;
    if (!el || !spot) return;
    const t = requestAnimationFrame(() => {
      const x = cols.offset(spot.c);
      const y = rows.offset(spot.r);
      if (spot.r >= fr) {
        if (y - fh < el.scrollTop) el.scrollTop = y - fh;
        else if (y + rows.size(spot.r) + HEAD > el.scrollTop + el.clientHeight) el.scrollTop = y + rows.size(spot.r) + HEAD - el.clientHeight + 8;
      }
      if (spot.c >= fc) {
        if (x - fw < el.scrollLeft) el.scrollLeft = x - fw;
        else if (x + Math.min(cols.size(spot.c), el.clientWidth - side - fw) + side > el.scrollLeft + el.clientWidth) el.scrollLeft = x + cols.size(spot.c) + side - el.clientWidth + 8;
      }
    });
    return () => cancelAnimationFrame(t);
  }, [spot, rows, cols, fr, fc, fw, fh, side]);

  const pane = (a: Rect, dx: number, dy: number) => <Pane rect={a} dx={dx} dy={dy} grid={grid} dark={dark} spot={spot} version={grid.version} />;
  const press = (e: React.MouseEvent) => {
    const el = box.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    const x = e.clientX - b.left - side;
    const y = e.clientY - b.top - HEAD;
    if (x < 0 || y < 0) return;
    const c = x < fw ? cols.indexAt(x) : cols.indexAt(x + el.scrollLeft);
    const r = y < fh ? rows.indexAt(y) : rows.indexAt(y + el.scrollTop);
    const m = grid.merges.find((g) => rectContains(g, r, c));
    haptic('tick');
    onSpot(m ? { r: m.r0, c: m.c0 } : { r, c });
  };
  const letters = (from: number, to: number, dx: number) =>
    range(from, to).map((c) =>
      cols.size(c) ? (
        <span key={c} data-on={spot?.c === c ? '' : undefined} style={at(cols.offset(c) - dx, 0, cols.size(c), HEAD)}>
          {colName(c)}
        </span>
      ) : null,
    );
  const numbers = (from: number, to: number, dy: number) =>
    range(from, to).map((r) =>
      rows.size(r) ? (
        <span key={r} data-on={spot?.r === r ? '' : undefined} style={at(0, rows.offset(r) - dy, side, rows.size(r))}>
          {r + 1}
        </span>
      ) : null,
    );

  return (
    <div ref={box} className="ph-sheet-grid" role="group" aria-label={`${name}, ${sheet.name}`} onClick={press}>
      <div className="ph-sheet-all" style={size(side + cols.total(), HEAD + rows.total())}>
        <div className="ph-sheet-top" style={size(undefined, HEAD + fh)}>
          <div className="ph-sheet-corner" data-edge={fc ? '' : undefined} style={size(side + fw, HEAD + fh)}>
            <div className="ph-sheet-letters" style={at(side, 0, fw, HEAD)}>
              {letters(0, fc - 1, 0)}
            </div>
            <div className="ph-sheet-numbers" style={at(0, HEAD, side, fh)}>
              {numbers(0, fr - 1, 0)}
            </div>
            {fr && fc ? (
              <div className="ph-sheet-pane" style={at(side, HEAD, fw, fh)}>
                {pane({ r0: 0, c0: 0, r1: fr - 1, c1: fc - 1 }, 0, 0)}
              </div>
            ) : null}
          </div>
          <div className="ph-sheet-letters" style={at(side + fw, 0, cols.total() - fw, HEAD)}>
            {letters(c0, c1, fw)}
          </div>
          {fr ? (
            <div className="ph-sheet-pane" data-edge="" style={at(side + fw, HEAD, cols.total() - fw, fh)}>
              {pane({ r0: 0, c0, r1: fr - 1, c1 }, fw, 0)}
            </div>
          ) : null}
        </div>
        <div className="ph-sheet-side" data-edge={fc ? '' : undefined} style={size(side + fw, rows.total() - fh)}>
          <div className="ph-sheet-numbers" style={at(0, 0, side, rows.total() - fh)}>
            {numbers(r0, r1, fh)}
          </div>
          {fc ? (
            <div className="ph-sheet-pane" style={at(side, 0, fw, rows.total() - fh)}>
              {pane({ r0, c0: 0, r1, c1: fc - 1 }, 0, fh)}
            </div>
          ) : null}
        </div>
        <div className="ph-sheet-pane" style={at(side + fw, HEAD + fh, cols.total() - fw, rows.total() - fh)}>
          {pane({ r0, c0, r1, c1 }, fw, fh)}
        </div>
      </div>
    </div>
  );
}

const at = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
const size = (width: number | undefined, height: number) => ({ width, height });
const range = (a: number, b: number): number[] => (b < a ? [] : Array.from({ length: b - a + 1 }, (_, i) => a + i));

let pen: CanvasRenderingContext2D | null = null;
let penFont = '';
/** How wide words are at the grid's size. */
function widthOf(text: string, bold: boolean, px: number): number {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return text.length * px * 0.6;
  const font = `${bold ? 600 : 400} ${px}px -apple-system, BlinkMacSystemFont, sans-serif`;
  if (font !== penFont) pen.font = penFont = font;
  return pen.measureText(text).width;
}

const PAD = 8;
const TEXT = 14;

/** The cells of one part. Lines between cells are drawn by each cell; a value longer than its cell runs on over empty ones. */
function Pane({ rect, dx, dy, grid, dark, spot }: { rect: Rect; dx: number; dy: number; grid: Grid; dark: boolean; spot: Spot | null; version: number }) {
  const { rows, cols } = grid;
  const type = Math.min(1.4, useTypeScale());
  const px = TEXT * type;
  const out: React.ReactNode[] = [];
  const merged = grid.merges.filter((m) => m.r1 >= rect.r0 && m.r0 <= rect.r1 && m.c1 >= rect.c0 && m.c0 <= rect.c1);
  const covering = (r: number, c: number) => merged.find((m) => rectContains(m, r, c));
  const draw = (r: number, c: number, m?: Rect) => {
    const h = m ? rows.offset(m.r1) + rows.size(m.r1) - rows.offset(m.r0) : rows.size(r);
    const w = m ? cols.offset(m.c1) + cols.size(m.c1) - cols.offset(m.c0) : cols.size(c);
    if (!h || !w) return;
    const cell = grid.cell(r, c);
    const st = styleOf(grid, cell);
    const on = spot?.r === r && spot.c === c;
    let over = w;
    let text = cell ? shown(cell) : '';
    const bold = !!st.font?.b || st.role === 'output';
    if (cell && text && !st.align?.wrap) {
      const need = widthOf(text, bold, px) + PAD * 2;
      if (cell.k === 2 && need > w && !m && (st.align?.h ?? 'left') === 'left') {
        for (let n = c + 1; over < need && n < cols.count && n < c + 12; n++) {
          if (grid.cell(r, n)?.d || covering(r, n)) break;
          over += cols.size(n);
        }
      } else if (cell.k === 1 && need > w) text = '#'.repeat(Math.max(2, Math.floor((w - PAD) / (px * 0.65))));
    }
    out.push(
      <div
        key={`${r}:${c}`}
        className="ph-sheet-c"
        data-k={cell?.k || undefined}
        data-on={on ? '' : undefined}
        data-input={st.role === 'input' && !st.fill ? '' : undefined}
        style={cellLook(st, dark, at(cols.offset(c) - dx, rows.offset(r) - dy, w, h))}
      >
        {text ? (
          <span style={textLook(st, dark, over, bold)}>{text}</span>
        ) : null}
      </div>,
    );
  };
  for (const m of merged) if (m.r0 >= rect.r0 || m.c0 >= rect.c0 || rectContains(m, rect.r0, rect.c0)) draw(m.r0, m.c0, m);
  for (let r = rect.r0; r <= rect.r1; r++) for (let c = rect.c0; c <= rect.c1; c++) if (!merged.length || !covering(r, c)) draw(r, c);
  return <>{out}</>;
}

/** The person's own formats, in the theme's version of their colours. */
const cellLook = (st: CellStyle, dark: boolean, box: CSSProperties): CSSProperties => ({ ...box, background: st.fill ? adaptFill(st.fill, dark) : undefined });
const textLook = (st: CellStyle, dark: boolean, width: number, bold: boolean): CSSProperties => ({
  width,
  textAlign: st.align?.h,
  alignSelf: st.align?.v === 'top' ? 'flex-start' : st.align?.v === 'middle' ? 'center' : undefined,
  color: st.font?.color ? adaptText(st.font.color, dark) : undefined,
  fontWeight: bold ? 600 : undefined,
  fontStyle: st.font?.i ? 'italic' : undefined,
  textDecoration: st.font?.u ? 'underline' : st.font?.s ? 'line-through' : undefined,
  whiteSpace: st.align?.wrap ? 'normal' : undefined,
});

/** Numbers paint a true minus; the backend sends the one that formulas read. */
const shown = (c: Cell): string => cellShown({ k: c.k, d: c.k === 1 && c.d.startsWith('-') ? `−${c.d.slice(1)}` : c.d });

function styleOf(grid: Grid, cell: Cell | undefined): CellStyle {
  if (!cell) return grid.style(undefined);
  const base = grid.style(cell.s);
  if (!cell.cf) return base;
  const cond = grid.style(cell.cf);
  return { ...base, ...cond, font: { ...base.font, ...cond.font }, align: { ...base.align, ...cond.align } };
}
