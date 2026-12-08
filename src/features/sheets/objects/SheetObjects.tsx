/**
 * What floats over the grid: charts (anchored to cells; select, drag to move, handles to resize, keyboard, menu, the
 * edit popover) and the filter's dropdown keys on its header row. Loaded with the first chart or filter, so plain
 * sheets don't pay for it.
 *
 * Scrolling costs one transform per pane: the layer has a clipped pane per frozen region (main, top, left, corner) and
 * each pane's inner box is translated by the scroll offset on the grid's overlay paint. Items are placed in content
 * pixels and only re-placed when the axes or the items change (a resize, rows a filter hides). Nothing animates at
 * rest. A chart moves and sizes with its cells (`anchorBox`): rows the filter hides shrink it, and one filtered down
 * past reading is not drawn (nor focusable) until they show again.
 *
 * A chart whose top-left cell is in the frozen rows (columns) stays put while the sheet scrolls, as in Google Sheets,
 * and is shown whole: the frozen panes are clipped at the headings, not at the frozen line, so such a chart reaches
 * over the cells that scroll under it. Charts in the scrolling part pass under the frozen rows and columns.
 */
import { ChevronDown, Ellipsis, Funnel, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api } from '@/backend';
import type { Rect, SheetChart, SheetChartData } from '@/backend/types';
import { isMac } from '@/lib/platform';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/ui/ContextMenu';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/ui/Menu';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/ui/Popover';
import { colName } from '../engine/addr';
import { useGridSelector, type GridController } from '../GridController';
import { ChartBody, swatchOf } from './ChartBody';
import { chartSummary, hasPoints, truncatedNote } from './chartModel';
import { ChartEditor } from './ChartEditor';
import { FilterMenu } from './FilterMenu';
import { anchorBox, chartFit, HANDLES, isDrawn, movedAnchor, nudged, paneOf, pointerContent, resizedAnchor, sameRect, type Box, type ChartFit, type Handle, type Nudge, type Pane } from './geometry';
import './objects.css';

const PANES: Pane[] = ['main', 'top', 'left', 'corner'];
const FILTER_KEY = 20;
const MAX_FILTER_KEYS = 200;

interface Placed {
  el: HTMLElement;
  /** Content box: a chart's anchor, or a filter key's header cell. */
  rect: Rect;
  kind: 'chart' | 'filter';
}

interface Drag {
  id: string;
  mode: 'move' | Handle;
  x: number;
  y: number;
  scrollLeft: number;
  scrollTop: number;
  /** The pane the chart is drawn in (whether its box scrolls across / down). */
  pane: Pane;
  /** Move: where the pointer took hold of the box, in content pixels from its top-left. */
  grabX: number;
  grabY: number;
  anchor: Rect;
  /** Where the chart is drawn as the drag starts. */
  box: Box;
  next: Rect;
  moved: boolean;
  ghost: HTMLElement | null;
}

const scrollsX = (p: Pane) => p === 'main' || p === 'top';
const scrollsY = (p: Pane) => p === 'main' || p === 'left';



export interface SheetObjectsProps {
  ctrl: GridController;
  scrollRef: RefObject<HTMLDivElement | null>;
}

export default function SheetObjects({ ctrl, scrollRef }: SheetObjectsProps) {
  useGridSelector(ctrl, (c) => c.objectsVersion);
  const charts = ctrl.charts;
  const filter = ctrl.filter;
  const { rows: fr, cols: fc } = ctrl.frozen;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const paneRefs = useRef<Partial<Record<Pane, { clip: HTMLDivElement | null; inner: HTMLDivElement | null }>>>({});
  const placed = useRef(new Map<string, Placed>());
  const paneKey = useRef('');
  const itemsKey = useRef('');
  const drag = useRef<Drag | null>(null);
  const [filterCol, setFilterCol] = useState<number | null>(null);

  /** Pane clips and scroll transforms, then (when the axes or items changed) every item's box. */
  const place = useCallback(() => {
    const l = ctrl.layout();
    const vp = ctrl.vp;
    const W = vp.width;
    const H = vp.height;
    // [left, top, width, height] of each pane's clip and [x, y] of its content's translation. A frozen pane reaches
    // past the frozen line to the grid's edge: a chart starting there is shown whole over the scrolling cells.
    const geo: Record<Pane, [number, number, number, number, number, number]> = {
      main: [l.headerW + l.frozenW, l.headerH + l.frozenH, W - l.headerW - l.frozenW, H - l.headerH - l.frozenH, -(vp.scrollLeft + l.frozenW), -(vp.scrollTop + l.frozenH)],
      top: [l.headerW + l.frozenW, l.headerH, W - l.headerW - l.frozenW, H - l.headerH, -(vp.scrollLeft + l.frozenW), 0],
      left: [l.headerW, l.headerH + l.frozenH, W - l.headerW, H - l.headerH - l.frozenH, 0, -(vp.scrollTop + l.frozenH)],
      corner: [l.headerW, l.headerH, W - l.headerW, H - l.headerH, 0, 0],
    };
    const pk = PANES.map((p) => geo[p].join(',')).join(';');
    if (pk !== paneKey.current) {
      paneKey.current = pk;
      for (const p of PANES) {
        const refs = paneRefs.current[p];
        if (!refs?.clip || !refs.inner) continue;
        const [x, y, w, h, tx, ty] = geo[p];
        const cs = refs.clip.style;
        cs.left = `${x}px`;
        cs.top = `${y}px`;
        cs.width = `${Math.max(0, w)}px`;
        cs.height = `${Math.max(0, h)}px`;
        refs.inner.style.transform = `translate(${tx}px, ${ty}px)`;
      }
    }
    const ik = `${ctrl.rows.rev}|${ctrl.cols.rev}|${placed.current.size}|${ctrl.objectsVersion}`;
    if (ik !== itemsKey.current) {
      itemsKey.current = ik;
      let hiddenPick = false;
      for (const [key, it] of placed.current) {
        const st = it.el.style;
        if (it.kind === 'chart') {
          const b = anchorBox(it.rect, ctrl);
          // Filtered down past reading: not drawn, so no outline and nothing to focus, until its rows show again.
          const drawn = isDrawn(b);
          st.display = drawn ? '' : 'none';
          if (!drawn) {
            if (ctrl.selectedChart === key) hiddenPick = true;
            continue;
          }
          st.transform = `translate(${b.x}px, ${b.y}px)`;
          st.width = `${b.w}px`;
          st.height = `${b.h}px`;
        } else {
          const x = ctrl.cols.end(it.rect.c0) - FILTER_KEY - 2;
          const rh = ctrl.rows.size(it.rect.r0);
          const y = ctrl.rows.offset(it.rect.r0) + Math.max(0, (rh - FILTER_KEY) / 2);
          st.transform = `translate(${x}px, ${y}px)`;
          st.visibility = rh > 0 && ctrl.cols.size(it.rect.c0) > FILTER_KEY + 4 ? '' : 'hidden';
        }
      }
      // A picked chart the filter hid lets go of the keyboard: back to the cells (after this paint).
      if (hiddenPick) {
        const id = ctrl.selectedChart;
        queueMicrotask(() => {
          const c = ctrl.charts.find((x) => x.id === id);
          if (id && ctrl.selectedChart === id && (!c || !isDrawn(anchorBox(c.anchor, ctrl)))) ctrl.selectChart(null);
        });
      }
    }
  }, [ctrl]);

  useLayoutEffect(() => {
    place();
    return ctrl.onPaint((layer) => {
      if (layer === 'overlay') place();
    });
  }, [ctrl, place]);
  // After every render: new items were registered.
  useLayoutEffect(() => {
    itemsKey.current = '';
    place();
  });

  const register = useCallback((key: string, kind: Placed['kind'], rect: Rect) => (el: HTMLElement | null) => {
    if (el) placed.current.set(key, { el, rect, kind });
    else placed.current.delete(key);
  }, []);

  // Keyboard: Alt+↓ on a filter heading opens its menu.
  useEffect(() => {
    ctrl.openFilterMenu = (col) => setFilterCol(col);
    return () => {
      ctrl.openFilterMenu = null;
    };
  }, [ctrl]);

  // Wheel over a chart or a filter key scrolls the grid under it.
  const onWheel = (e: React.WheelEvent) => {
    if (!rootRef.current?.contains(e.target as Node)) return;
    const el = scrollRef.current;
    if (!el) return;
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
    el.scrollBy({ left: (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k, top: (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k });
  };

  // ── drag to move / resize (the box keeps its place; a dashed outline shows where it will land)
  /** A pointer event's position from the grid's top-left (the layer covers the grid, headings included). */
  const gridPoint = (e: { clientX: number; clientY: number }) => {
    const r = rootRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };

  const startDrag = (e: React.PointerEvent<HTMLElement>, chart: SheetChart, mode: Drag['mode']) => {
    if (e.button !== 0) return;
    const box = (e.currentTarget.closest('.emp-chart-box') as HTMLElement | null) ?? e.currentTarget;
    e.stopPropagation();
    if (ctrl.edit) void ctrl.commitEdit(null);
    if (ctrl.selectedChart !== chart.id) ctrl.selectChart(chart.id);
    box.focus({ preventScroll: true });
    try {
      box.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is gone (WebKitGTK after a context menu): no drag */
      return;
    }
    const { rows: fr0, cols: fc0 } = ctrl.frozen;
    const pane = paneOf(chart.anchor.r0, chart.anchor.c0, fr0, fc0);
    const l = ctrl.layout();
    const at = gridPoint(e);
    const b = anchorBox(chart.anchor, ctrl);
    const grabX = at.x - l.headerW + (scrollsX(pane) ? ctrl.vp.scrollLeft : 0) - b.x;
    const grabY = at.y - l.headerH + (scrollsY(pane) ? ctrl.vp.scrollTop : 0) - b.y;
    drag.current = { id: chart.id, mode, x: e.clientX, y: e.clientY, scrollLeft: ctrl.vp.scrollLeft, scrollTop: ctrl.vp.scrollTop, pane, grabX, grabY, anchor: chart.anchor, box: b, next: chart.anchor, moved: false, ghost: null };
  };

  const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 3 && Math.abs(e.clientY - d.y) < 3) return;
    d.moved = true;
    const prev = d.next;
    if (d.mode === 'move') {
      // The box goes where the pointer is: over a frozen part it lands in the frozen cells, over the rest in the
      // cells scrolled there.
      const l = ctrl.layout();
      const at = gridPoint(e);
      const b = d.box;
      const x = pointerContent(at.x - l.headerW, l.frozenW, ctrl.vp.scrollLeft, d.grabX);
      const y = pointerContent(at.y - l.headerH, l.frozenH, ctrl.vp.scrollTop, d.grabY);
      // Where its cells would be too short to draw (their rows filtered out), the outline stays where it last fitted.
      const next = movedAnchor(d.anchor, x - b.x, y - b.y, ctrl);
      if (isDrawn(anchorBox(next, ctrl))) d.next = next;
    } else {
      // Its edges move with the pointer, in the box's own pane (scrolling there moves them too).
      const dx = e.clientX - d.x + (scrollsX(d.pane) ? ctrl.vp.scrollLeft - d.scrollLeft : 0);
      const dy = e.clientY - d.y + (scrollsY(d.pane) ? ctrl.vp.scrollTop - d.scrollTop : 0);
      d.next = resizedAnchor(d.anchor, d.mode, dx, dy, ctrl);
    }
    if (d.ghost && sameRect(prev, d.next)) return;
    // The outline is drawn in the pane the chart would land in, over its cells there.
    const { rows: fr1, cols: fc1 } = ctrl.frozen;
    const ghost = rootRef.current?.querySelector<HTMLElement>(`[data-pane="${paneOf(d.next.r0, d.next.c0, fr1, fc1)}"] .emp-chart-ghost`) ?? null;
    if (d.ghost && d.ghost !== ghost) d.ghost.style.display = 'none';
    d.ghost = ghost;
    if (ghost) {
      const b = anchorBox(d.next, ctrl);
      const st = ghost.style;
      st.transform = `translate(${b.x}px, ${b.y}px)`;
      st.width = `${b.w}px`;
      st.height = `${b.h}px`;
      st.display = 'block';
    }
  };

  /** Ends a drag: a release commits where the outline is; a cancelled pointer (or a lost capture) leaves the chart. */
  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.ghost) d.ghost.style.display = 'none';
    if (e.type !== 'pointerup' || !d.moved || sameRect(d.next, d.anchor)) return;
    void ctrl.moveChart(d.id, d.next);
  };

  const byPane = new Map<Pane, SheetChart[]>();
  for (const c of charts) {
    const p = paneOf(c.anchor.r0, c.anchor.c0, fr, fc);
    byPane.set(p, [...(byPane.get(p) ?? []), c]);
  }
  const filterPane = filter ? paneOf(filter.rect.r0, filter.rect.c0, fr, fc) : null;
  const filterCols = filter ? Array.from({ length: Math.min(filter.rect.c1 - filter.rect.c0 + 1, MAX_FILTER_KEYS) }, (_, i) => filter.rect.c0 + i) : [];

  return (
    <div ref={rootRef} className="emp-sheet-objects" onWheel={onWheel}>
      {PANES.map((p) => (
        <div
          key={p}
          className="emp-obj-pane"
          data-pane={p}
          ref={(el) => {
            paneRefs.current[p] = { clip: el, inner: (el?.firstElementChild as HTMLDivElement | null) ?? null };
          }}
        >
          <div className="emp-obj-inner">
            {filter && filterPane === p
              ? filterCols.map((c) => {
                  const fc2 = filter.cols.find((x) => x.col === c);
                  const heading = headingOf(ctrl, filter.rect.r0, c);
                  return (
                    <Popover key={`f${c}`} open={filterCol === c} onOpenChange={(o) => setFilterCol(o ? c : null)}>
                      <PopoverTrigger asChild>
                        <button
                          ref={register(`f${c}`, 'filter', { r0: filter.rect.r0, c0: c, r1: filter.rect.r0, c1: c })}
                          type="button"
                          className="emp-filter-key"
                          data-active={fc2?.hidden.length ? '' : undefined}
                          aria-label={fc2?.hidden.length ? `Filter ${heading} (on)` : `Filter ${heading}`}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {fc2?.hidden.length ? <Funnel aria-hidden size={12} strokeWidth={2} /> : <ChevronDown aria-hidden size={13} strokeWidth={2} />}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent form align="start" className="emp-filter-pop">
                        {filterCol === c ? (
                          <FilterMenu
                            ctrl={ctrl}
                            col={c}
                            heading={heading}
                            onDone={() => {
                              setFilterCol(null);
                              ctrl.focusGrid?.();
                            }}
                          />
                        ) : null}
                      </PopoverContent>
                    </Popover>
                  );
                })
              : null}
            {(byPane.get(p) ?? []).map((c) => (
              <ChartBox
                key={c.id}
                ctrl={ctrl}
                chart={c}
                selected={ctrl.selectedChart === c.id}
                editing={ctrl.editingChart === c.id}
                boxRef={register(c.id, 'chart', c.anchor)}
                onDragStart={startDrag}
                onDragMove={moveDrag}
                onDragEnd={endDrag}
              />
            ))}
            {charts.length ? <div className="emp-chart-ghost" aria-hidden /> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function headingOf(ctrl: GridController, r: number, c: number): string {
  const d = ctrl.cell(r, c)?.d?.trim();
  return d ? d.slice(0, 60) : `column ${colName(c)}`;
}

interface ChartBoxProps {
  ctrl: GridController;
  chart: SheetChart;
  selected: boolean;
  editing: boolean;
  boxRef: (el: HTMLElement | null) => void;
  onDragStart: (e: React.PointerEvent<HTMLElement>, chart: SheetChart, mode: Drag['mode']) => void;
  onDragMove: (e: React.PointerEvent<HTMLElement>) => void;
  onDragEnd: (e: React.PointerEvent<HTMLElement>) => void;
}

const EMPTY_DATA: SheetChartData = { categories: [], series: [], seriesIn: 'cols', headers: false, labels: false, truncated: false };

function ChartBox({ ctrl, chart, selected, editing, boxRef, onDragStart, onDragMove, onDragEnd }: ChartBoxProps) {
  const dataVersion = useGridSelector(ctrl, (c) => c.dataVersion);
  const sheetId = ctrl.sheetId;
  const specKey = JSON.stringify(chart.spec);
  const [data, setData] = useState<SheetChartData | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const elRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number; fit: ChartFit }>({ w: 0, h: 0, fit: 'full' });
  const lastPointerDown = useRef(0);
  /** The run of arrow presses in progress, the cells its last press gave and the rows and columns it was worked out
   *  over (a change from elsewhere, or rows the filter now hides or shows, starts a new run). */
  const nudging = useRef<{ run: Nudge; at: Rect; axes: string } | null>(null);

  // The chart's numbers: on a spec change and after any edit (a cell in its range may have changed).
  useEffect(() => {
    let live = true;
    api.sheet
      .chartData({ sheetId, spec: chart.spec })
      .then((d) => {
        if (!live) return;
        setData((prev) => (prev && JSON.stringify(prev) === JSON.stringify(d) ? prev : d));
      })
      .catch(() => {
        if (live) setData({ ...EMPTY_DATA, error: 'unreadable' });
      });
    return () => {
      live = false;
    };
  }, [sheetId, specKey, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // The plot's size, and what the box has room for by the height the layer gives it (`chartFit`): a filter that
  // shrinks the chart with its rows leaves out its legend and axes rather than piling them up or spilling them out.
  useLayoutEffect(() => {
    const el = plotRef.current;
    const box = elRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      const boxH = box ? parseFloat(box.style.height) : NaN;
      const fit = Number.isFinite(boxH) && boxH > 0 ? chartFit(boxH) : 'full';
      setSize((s) => (s.w === w && s.h === h && s.fit === fit ? s : { w, h, fit }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (box) ro.observe(box);
    return () => ro.disconnect();
  }, []);

  // A picked chart has the keyboard.
  useEffect(() => {
    if (selected && document.activeElement !== elRef.current && !elRef.current?.contains(document.activeElement)) elRef.current?.focus({ preventScroll: true });
  }, [selected]);

  const mod = (e: React.KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const k = e.key;
    if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
      if (mod(e)) return;
      e.preventDefault();
      // By a row that shows, so each press moves it on screen; nothing else moves. Worked out from where this run of
      // presses started, so ↓ then ↑ gives back the same cells, hidden ones included.
      const cur = nudging.current;
      const axes = `${ctrl.rows.rev}|${ctrl.cols.rev}`;
      const run = cur && cur.run.resize === e.shiftKey && cur.axes === axes && sameRect(cur.at, chart.anchor) ? cur.run : { from: chart.anchor, rows: 0, cols: 0, resize: e.shiftKey };
      const next = nudged(run, k, ctrl);
      if (!next || sameRect(next.anchor, chart.anchor)) return;
      nudging.current = { run: next.nudge, at: next.anchor, axes };
      void ctrl.moveChart(chart.id, next.anchor);
    } else if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      void ctrl.deleteChart(chart.id);
    } else if (k === 'Enter' || k === 'F2') {
      e.preventDefault();
      ctrl.selectChart(chart.id, { edit: true });
    } else if (k === 'Escape') {
      e.preventDefault();
      ctrl.selectChart(null);
    } else if (mod(e) && (k === 'z' || k === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) void ctrl.redo();
      else void ctrl.undo();
    } else if (mod(e) && (k === 'y' || k === 'Y')) {
      e.preventDefault();
      void ctrl.redo();
    } else if (mod(e) && e.shiftKey && !e.altKey && (k === 'f' || k === 'F')) {
      // ⌘⇧F works with a chart picked too (right after Insert chart): the filter of the table around the cells.
      e.preventDefault();
      void ctrl.toggleFilter();
    }
  };

  const fit = size.fit;
  const title = fit === 'tiny' ? undefined : chart.spec.title?.trim();
  const note = truncatedNote(data);
  const legend = chart.spec.type === 'pie' || fit !== 'full' ? 'none' : (chart.spec.legend ?? 'bottom');
  const names = data?.series.map((s) => s.name) ?? [];
  const legendEl =
    legend !== 'none' && names.length ? (
      <ul className="emp-chart-legend" data-at={legend} aria-hidden>
        {names.map((n, i) => (
          <li key={i}>
            <span className="emp-chart-swatch" data-c={swatchOf(chart.spec, i, names.length)} />
            <span className="truncate">{n}</span>
          </li>
        ))}
      </ul>
    ) : null;

  const menuItems = (Item: typeof MenuItem, Sep: typeof MenuSeparator) => (
    <>
      <Item icon={Pencil} onSelect={() => ctrl.selectChart(chart.id, { edit: true })}>
        Edit chart…
      </Item>
      <Sep />
      <Item icon={Trash2} destructive shortcut="delete" onSelect={() => void ctrl.deleteChart(chart.id)}>
        Delete chart
      </Item>
    </>
  );

  return (
    <Popover open={editing} onOpenChange={(o) => ctrl.selectChart(chart.id, { edit: o })}>
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>
          <div
            ref={(el) => {
              elRef.current = el;
              boxRef(el);
            }}
            className="emp-chart-box"
            data-fit={fit === 'full' ? undefined : fit}
            data-selected={selected ? '' : undefined}
            data-chart-id={chart.id}
            tabIndex={0}
            role="figure"
            aria-roledescription="chart"
            aria-label={chartSummary(chart.spec, data)}
            onPointerDown={(e) => {
              lastPointerDown.current = performance.now();
              if (!e.currentTarget.contains(e.target as Node)) return;
              if ((e.target as Element).closest('button, [role="menuitem"]')) return;
              if (e.button === 2) {
                e.stopPropagation();
                if (!selected) ctrl.selectChart(chart.id);
                return;
              }
              onDragStart(e, chart, 'move');
            }}
            onMouseDown={(e) => {
              if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
              if ((e.target as Element).closest('button, [role="menuitem"]')) return;
              // The plot's svg is focusable (the kit's keyboard tooltip): a press keeps the keyboard on the chart
              // itself, where arrows move it and Delete removes it.
              e.preventDefault();
              // WebKitGTK can drop the next pointerdown after a context menu: a left press still picks the chart.
              if (performance.now() - lastPointerDown.current >= 120 && !selected) ctrl.selectChart(chart.id);
              e.currentTarget.focus({ preventScroll: true });
            }}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
            onLostPointerCapture={onDragEnd}
            onDoubleClick={(e) => {
              if (!e.currentTarget.contains(e.target as Node) || (e.target as Element).closest('button')) return;
              ctrl.selectChart(chart.id, { edit: true });
            }}
            onKeyDown={onKeyDown}
          >
            <PopoverAnchor asChild>
              <span className="emp-chart-anchor" aria-hidden />
            </PopoverAnchor>
            {title ? <div className="emp-chart-title">{title}</div> : null}
            <div className="emp-chart-main" data-legend={legend} data-drawn={data && hasPoints(chart.spec.type, data) ? '' : undefined}>
              <div ref={plotRef} className="emp-chart-plot">
                <ChartBody spec={chart.spec} data={data} width={size.w} height={size.h} fit={fit} />
              </div>
              {legendEl}
            </div>
            {note && fit === 'full' ? <div className="emp-chart-note">{note}</div> : null}
            {selected ? (
              <>
                {HANDLES.map((h) => (
                  <span key={h} className="emp-chart-handle" data-h={h} aria-hidden onPointerDown={(e) => onDragStart(e, chart, h)} />
                ))}
                <div className="emp-chart-tools">
                  <IconButton size="xs" variant="secondary" icon={Pencil} label="Edit chart" onClick={() => ctrl.selectChart(chart.id, { edit: !editing })} />
                  <Menu>
                    <MenuTrigger asChild>
                      <IconButton size="xs" variant="secondary" icon={Ellipsis} label="Chart options" />
                    </MenuTrigger>
                    <MenuContent align="end" width={200}>
                      {menuItems(MenuItem, MenuSeparator)}
                    </MenuContent>
                  </Menu>
                </div>
              </>
            ) : null}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent width={200}>{menuItems(ContextMenuItem as typeof MenuItem, ContextMenuSeparator as typeof MenuSeparator)}</ContextMenuContent>
      </ContextMenu>
      <PopoverContent form side="right" align="start" className="emp-chart-editor-pop">
        {editing ? <ChartEditor ctrl={ctrl} chart={chart} note={note} /> : null}
      </PopoverContent>
    </Popover>
  );
}
