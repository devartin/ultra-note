/**
 * Table view (§8.3, §5.11 "Database table grid"): row virtualisation (overscan 8) over the ViewController windows
 * and column virtualisation (overscan 2), sticky header + title column, resizable and reorderable columns, per-column
 * wrap, inline editors per type, keyboard grid (arrows / Enter / Esc / Tab, Space → peek, ⌘↵ → open, ⌘⇧⌫ → delete,
 * ⌥⇧N → new, ⇧↑/⇧↓ → extend the selection, ⇧Space → select, ⌘A → select all, ⌘D → duplicate, ⌘⇧ + arrows → move the row or
 * column, ⌥↓ → column menu, ⇧F10 → row menu, ⌘C / ⌘V), a block of cells (drag, ⇧click or ⇧←/⇧→: copy, paste, ⌫, ⌘D down, ⌘R right, its sums in the foot), checkbox selection with bulk
 * edit/duplicate/delete, a right-click menu, manual drag reorder, footer calculations, and grouped sections when the
 * view has a group-by.
 *
 * The cursor and the open editor belong to a row id, never to a position (tableRows.ts). "+ New" keeps going: Enter on
 * a name adds the next row, and a row it added that stays unnamed is taken back.
 */
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { AnimatePresence, m } from 'motion/react';
import { ArrowDown, ArrowUp, Copy, GripVertical, PanelRight, Plus, Trash2, X } from 'lucide-react';
import {
  memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as RKeyboardEvent,
  type PointerEvent as RPointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import type { AggFn, CellValue, Id, Property, RowDTO } from '@/backend/types';
import { cn } from '@/lib/cn';
import { isMac } from '@/lib/platform';
import { formatNumber } from '@/lib/format';
import { formatCell, formatDateCell, formatMoneyValue, formatNumberValue, moneyCurrency, numberConfig } from '../engine/format';
import { registerCommands } from '@/app/commands';
import { clearCells, copyRows, fillCells, pasteText } from '../clipboard';
import { selectionTotals, TOTALS_MAX, type SelectionTotal } from '../engine/selectionTotals';
import { notify } from '@/stores/toasts';
import { AlertDialog } from '@/ui/AlertDialog';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/ui/Menu';
import { Tooltip } from '@/ui/Tooltip';
import { spring } from '@/ui/motion/tokens';
import { Caret, Collapse } from '@/ui/Disclosure';
import { transitions } from '@/ui/motion/presets';
import { useDbView } from '../context';
import { aggsFor, AGG_LABEL, AGG_SHORT, sortWords, TYPE_META } from '../engine/schema';
import { cellFor } from '../engine/filter';
import { isEmptyCell, isReadOnlyType, plainText, rowTitle } from '../engine/values';
import { CellEditor, CellEditorPopover, editorKind } from '../properties/CellEditor';
import { CellView, isRightAligned, MiniCheck, RowIcon } from '../properties/CellView';
import { GroupLabel } from '../properties/Mark';
import { TypeIcon } from '../properties/meta';
import { AddPropertyMenu, PropertyMenu } from '../properties/PropertyMenu';
import { useController, type ControllerSnapshot } from '../ViewController';
import { HOLD_MS, holdRows, NO_HOLD, rowSlots, visibleRows, type HoldState } from '../windowing';
import { useDbTitle } from '../store';
import { startTypeAhead, stopTypeAhead, takeTypeAhead } from '../typeAhead';
import { EmptyRows } from './EmptyRows';
import { groupCellValue } from './groupValue';
import { RollText } from './RollText';
import { blockEdges, blockOnRow, blockRect, cellsIn, type CellBlock, type Corner } from './cellBlock';
import { RowContextMenu } from './RowMenu';
import { editMovesRow, findRow, groupedRows, groupStarts, type Cursor, type RowRef } from './tableRows';
import { revealScrollLeft } from './tableScroll';
import { swallowDragClick } from '@/lib/swallowClick';
import { markUserEdit, RollingNumber } from '@/ui/motion/RollingNumber';

/** Left of the first column: the drag handle and the checkbox. With the cell's own 8px, names start on the page margin. */
const GUTTER = 36;
/** Rows rendered above and below the scroller (the virtualiser's overscan). */
const OVERSCAN = 8;
const NO_ROWS: RowRef[] = [];
/** What a cell holds, in words. */
function cellWords(v: CellValue | undefined, p: Property): string {
  if (p.type === 'checkbox') return v?.t === 'check' && v.v ? 'ticked' : 'not ticked';
  if (p.type === 'title') return (v?.t === 'text' && plainText(v.v)) || 'Untitled';
  return (v && !isEmptyCell(v) && formatCell(v, p)) || 'empty';
}
/** Deleting more rows than this asks first. */
const CONFIRM_DELETE = 100;
const MIN_W = 64;
const MAX_W = 900;

export function defaultWidth(p: Property): number {
  switch (p.type) {
    case 'title':
      return 280;
    case 'text':
      return 240;
    case 'checkbox':
      return 96;
    case 'number':
    case 'money':
    case 'rating':
    case 'unique_id':
      return 128;
    case 'progress':
      return 150;
    case 'date':
    case 'created_time':
    case 'updated_time':
      return 170;
    case 'multi_select':
    case 'relation':
    case 'files':
      return 210;
    case 'url':
    case 'email':
      return 200;
    default:
      return 160;
  }
}

function readRowHeight(): number {
  if (typeof document === 'undefined') return 36;
  const v = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--row-table'), 10);
  return Number.isFinite(v) && v > 0 ? v : 36;
}

interface Col {
  prop: Property;
  width: number;
  left: number;
}

/** The open cell editor: a row and a property, with where its cell was. `run`: it names a row "+ New" just added. */
interface Editing {
  id: Id;
  group?: string;
  prop: Id;
  c: number;
  rect: DOMRect;
  initial?: string;
  run?: Run;
}

/** Adding rows one after another. `auto`: this row was added by Enter on the one before, not asked for by itself. */
interface Run {
  group?: string;
  values?: Record<Id, CellValue>;
  auto: boolean;
  /** The row named before this one. */
  after?: RowRef;
}

// ───────────────────────────────────────────────────────────────────────────── header

function HeaderCell({ col, index, sticky, onOpen, onResize, onResizeEnd, onDragStart, dragging, sort }: { col: Col; /** Its place among the columns. */ index: number; sticky?: boolean; onOpen: (el: HTMLElement) => void; onResize: (w: number) => void; onResizeEnd: (w: number) => void; onDragStart?: (e: RPointerEvent, el: HTMLElement) => void; dragging?: boolean; sort?: 'asc' | 'desc' }) {
  const ref = useRef<HTMLDivElement>(null);
  const startResize = (e: RPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = col.width;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let w = w0;
    const move = (ev: PointerEvent) => {
      w = Math.max(MIN_W, Math.min(MAX_W, Math.round(w0 + ev.clientX - x0)));
      onResize(w);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      onResizeEnd(w);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return (
    <div
      ref={ref}
      role="columnheader"
      aria-colindex={index + 1}
      aria-sort={sort ? (sort === 'asc' ? 'ascending' : 'descending') : undefined}
      data-prop-id={col.prop.id}
      className={cn('edb-th', sticky && 'is-sticky', dragging && 'is-dragging', isRightAligned(col.prop) && 'is-num')}
      style={{ width: col.width, ...(sticky ? { left: GUTTER } : null) }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !onDragStart || !ref.current) return;
        onDragStart(e, ref.current);
      }}
      onClick={() => ref.current && onOpen(ref.current)}
      title={`${TYPE_META[col.prop.type].label}${col.prop.description ? `. ${col.prop.description}` : ''}`}
    >
      <span className="edb-th-label">{col.prop.name}</span>
      {sort ? <span className="edb-th-sort" role="img" aria-label={sortWords(col.prop, sort)}>{sort === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />}</span> : null}
      <span className="edb-th-resize" onPointerDown={startResize} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => (e.stopPropagation(), onResizeEnd(defaultWidth(col.prop)))} aria-hidden />
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── row

interface RowProps {
  row: RowDTO | undefined;
  /** The group this row is drawn in (grouped tables). */
  group?: string;
  index: number;
  cols: Col[];
  title: Col;
  range: [number, number];
  padLeft: number;
  padRight: number;
  /** Active column in this row (-1 when the active cell is elsewhere). */
  active: number;
  /** The id its cell gets, for the grid's `aria-activedescendant`. */
  activeId: string;
  selected: boolean;
  /** What this row shows of the marked block of cells (cellBlock.ts `blockOnRow`). */
  block?: string;
  /** Only here because it was just added: the view's filter hides it. */
  pinned: boolean;
  wrap: Record<Id, boolean>;
  readOnly: boolean;
  canDrag: boolean;
  top: number | null;
  height: number;
  wrapRows: boolean;
  measure?: (el: HTMLElement | null) => void;
  onCell: (at: Cursor, el: HTMLElement, dbl: boolean, shift?: boolean) => void;
  onSelect: (at: RowRef, index: number, on: boolean, shift: boolean) => void;
  onOpen: (id: Id, mode?: 'peek' | 'page') => void;
  onToggle: (row: RowDTO, prop: Property, v: CellValue | null) => void;
  onDragHandle?: (e: RPointerEvent, row: RowDTO, index: number) => void;
  dropLine?: 'above' | 'below' | null;
}

const Row = memo(function Row({ row, group, index, cols, title, range, padLeft, padRight, active, activeId, selected, block, pinned, wrap, readOnly, canDrag, top, height, wrapRows, measure, onCell, onSelect, onOpen, onToggle, onDragHandle, dropLine }: RowProps) {
  // Every row carries its controls (row checkbox, Open, drag handle), shown on hover, selection or keyboard focus, so
  // a screen reader finds "Select row" and "Open" on each row and Tab reaches them. Pooled row elements
  // (r5-perf-scroll) keep them across jumps: only their labels and state change.
  const el = useRef<HTMLDivElement | null>(null);
  const setEl = useCallback((n: HTMLDivElement | null) => {
    el.current = n;
    measure?.(n);
  }, [measure]);
  const rowId = row?.id;
  // This element showed another row until this render (pooled slots): its cells change state in place, and that must
  // not play as a change (a checkbox tick drawing in, a cap fading) while rows scroll by. `data-swap` turns the
  // row's transitions off for that one style change (databases.css); the row's next render (an edit, or the pointer
  // or focus arriving, which re-render it once) drops it, so a person's own change and the hover fade still animate.
  const shownId = useRef(rowId);
  const swapped = shownId.current !== rowId;
  const [, unswap] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    shownId.current = rowId;
    // A row element that now shows another row (pooled slots, or a move/delete shifting rows under it) lets go of
    // focus its old row held, as an unmounted row did: a key press must never act on a row the person did not pick.
    const a = document.activeElement;
    if (a instanceof HTMLElement && el.current?.contains(a)) a.blur();
  }, [rowId]);
  const style: CSSProperties = top === null ? { position: 'relative', height } : { transform: `translateY(${top}px)`, height: wrapRows ? undefined : height, minHeight: height };
  if (!row) {
    // Static placeholders (no shimmer): fast scrolling through 10k rows shouldn't repaint animated gradients.
    return (
      <div className="edb-tr is-loading" style={style} role="row" aria-busy>
        <div className="edb-gutter" />
        <div className="edb-td is-sticky" style={{ width: title.width, left: GUTTER }}>
          <span className="edb-ph" style={{ width: Math.min(title.width - 40, 120 + ((index * 37) % 80)) }} />
        </div>
        <div className="edb-pad" style={{ width: padLeft }} />
        {cols.slice(range[0], range[1]).map((c, i) => (
          <div key={c.prop.id} className="edb-td" style={{ width: c.width }}>
            {(index + i) % 3 ? <span className="edb-ph" style={{ width: Math.min(c.width - 24, 48 + (((index + i) * 13) % 60)) }} /> : null}
          </div>
        ))}
        <div className="edb-pad" style={{ width: padRight }} />
      </div>
    );
  }
  const cell = (c: Col, ci: number, sticky?: boolean) => {
    const isActive = active === ci;
    const p = c.prop;
    const v = cellFor(row, p.type === 'created_time' ? '$created' : p.type === 'updated_time' ? '$updated' : p.id);
    const ro = readOnly || isReadOnlyType(p.type);
    const marked = blockEdges(block, ci);
    return (
      <div
        key={p.id}
        // The grid keeps the focus and points at the cell the cursor is on, which says its column and what it holds.
        id={isActive ? activeId : undefined}
        role="gridcell"
        aria-colindex={ci + 1}
        aria-label={isActive ? `${p.name}, ${cellWords(v, p)}` : undefined}
        aria-selected={isActive || marked !== null || undefined}
        data-active={isActive ? '' : undefined}
        data-block={marked ?? undefined}
        data-col={ci}
        className={cn('edb-td', sticky && 'is-sticky is-title', isRightAligned(p) && 'is-num', wrap[p.id] && 'is-wrap', ro && 'is-ro')}
        style={{ width: c.width, ...(sticky ? { left: GUTTER } : null) }}
        onClick={(e) => onCell({ id: row.id, group, c: ci, index }, e.currentTarget, false, e.shiftKey)}
        onDoubleClick={(e) => onCell({ id: row.id, group, c: ci, index }, e.currentTarget, true)}
      >
        {sticky ? (
          <>
            <RowIcon icon={row.icon} />
            <span className={cn('edb-title-text', !plainText((v as { v?: never[] } | undefined)?.v ?? []) && 'is-empty')}>
              {plainText(v?.t === 'text' ? v.v : []) || 'Untitled'}
            </span>
            {row.hasBody ? <span className="edb-has-body" title="Has page content" /> : null}
            {pinned ? (
              <span className="edb-pinned-note" title="This view’s filter hides this row. It stays until you leave the view.">
                Hidden by the filter when you leave
              </span>
            ) : null}
            <span className="edb-open">
              <button type="button" className="edb-open-btn" onClick={(e) => (e.stopPropagation(), onOpen(row.id))} title="Open this row">
                <PanelRight size={14} aria-hidden /> Open
              </button>
            </span>
          </>
        ) : (
          <CellView prop={p} cell={v} wrap={wrap[p.id]} onChange={ro ? undefined : (nv) => onToggle(row, p, nv)} readOnly={ro} />
        )}
      </div>
    );
  };
  return (
    <div
      ref={setEl}
      data-index={index}
      data-row={row.id}
      data-group={group}
      className={cn('edb-tr', selected && 'is-selected', row.sample && 'is-sample')}
      style={style}
      role="row"
      aria-rowindex={index + 2}
      aria-selected={selected || undefined}
      data-drop={dropLine ?? undefined}
      data-swap={swapped ? '' : undefined}
      onPointerEnter={swapped ? unswap : undefined}
      onFocus={swapped ? unswap : undefined}
    >
      <div className="edb-gutter">
        {canDrag && onDragHandle ? (
          <span className="edb-drag" onPointerDown={(e) => onDragHandle(e, row, index)} aria-label="Drag to reorder" role="button" tabIndex={-1}>
            <GripVertical size={14} aria-hidden />
          </span>
        ) : null}
        <span className="edb-rowcheck" onClick={(e) => e.stopPropagation()}>
          <MiniCheck checked={selected} onChange={(on, shift) => onSelect({ id: row.id, group }, index, on, shift)} label={`Select ${rowTitle(row, title.prop.id) || 'row'}`} />
        </span>
      </div>
      {cell(title, 0, true)}
      <div className="edb-pad" style={{ width: padLeft }} />
      {cols.slice(range[0], range[1]).map((c, i) => cell(c, range[0] + i + 1))}
      <div className="edb-pad" style={{ width: padRight }} />
      <div className="edb-td-fill" />
    </div>
  );
});

// ───────────────────────────────────────────────────────────────────────────── footer

const RAW_NUMBER = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
const RAW_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
const COUNTS: AggFn[] = ['count', 'count_values', 'count_unique', 'empty', 'not_empty', 'checked', 'unchecked'];

/** Footer values from the desktop backend are plain ("125.34", "2026-12-04"): show them in the column's format. */
function displayAgg(fn: AggFn, value: string, prop: Property): string {
  if (RAW_DATE.test(value)) return formatDateCell({ start: value, time: value.includes('T') }, prop) || value;
  if (!RAW_NUMBER.test(value)) return value;
  const n = Number(value);
  if (COUNTS.includes(fn)) return formatNumber(n);
  const decimals = typeof prop.config?.decimals === 'number' ? (prop.config.decimals as number) : undefined;
  if (prop.type === 'money') return formatMoneyValue(value, moneyCurrency(prop), decimals);
  if (prop.type === 'number' || prop.type === 'progress' || prop.type === 'rating') return formatNumberValue(n, numberConfig(prop));
  return formatNumber(n, { maximumFractionDigits: 2 });
}

function FooterCell({ col, fn, value, picked, onChange, sticky }: { col: Col; fn?: AggFn; value?: string; /** While rows are selected: what this column says about them. */ picked?: SelectionTotal | 'count' | null; onChange: (fn: AggFn | null) => void; sticky?: boolean }) {
  const fns = aggsFor(col.prop);
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className={cn('edb-tf', sticky && 'is-sticky', isRightAligned(col.prop) && 'is-num', !fn && picked === undefined && 'is-empty')} style={{ width: col.width, ...(sticky ? { left: GUTTER } : null) }}>
          {picked !== undefined ? (
            // The figures of the selection change with every tick: no rolling numbers here.
            picked && picked !== 'count' ? (
              <>
                <span className="edb-tf-label">{AGG_SHORT[picked.fn]}</span>
                <span className="edb-tf-value tabular-nums" data-sensitive={col.prop.type === 'money' ? '' : undefined}>
                  {picked.text}
                </span>
              </>
            ) : picked ? (
              <span className="edb-tf-value">{value}</span>
            ) : null
          ) : fn ? (
            <>
              <span className="edb-tf-label">{AGG_SHORT[fn]}</span>
              <span className="edb-tf-value tabular-nums" data-sensitive={col.prop.type === 'money' ? '' : undefined}>
                {value == null ? '…' : <RollText text={displayAgg(fn, value, col.prop)} sensitive={col.prop.type === 'money'} countUpKey={`edb-tf:${col.prop.id}:${fn}`} />}
              </span>
            </>
          ) : (
            <span className="edb-tf-hint">Calculate</span>
          )}
        </button>
      </MenuTrigger>
      <MenuContent width={220} side="top">
        <MenuLabel>{col.prop.name}</MenuLabel>
        <MenuItem onSelect={() => onChange(null)} trailing={!fn ? '✓' : undefined}>
          None
        </MenuItem>
        <MenuSeparator />
        {fns.map((f) => (
          <MenuItem key={f} onSelect={() => onChange(f)} trailing={fn === f ? '✓' : undefined}>
            {AGG_LABEL[f]}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

// ───────────────────────────────────────────────────────────────────────────── table

export function TableView() {
  const ctx = useDbView();
  const { schema, view, controller, readOnly, inline, patchView, openRow, propsById } = ctx;
  const snap = useController(controller);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const activeId = `edb-cell-${useId()}`;
  const [rowH] = useState(readRowHeight);
  const [widths, setWidths] = useState<Record<Id, number>>({});
  const [active, setActive] = useState<Cursor | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  const setEditing = useCallback((e: Editing | null) => {
    editingRef.current = e;
    setEditingState(e);
  }, []);
  const [selected, setSelected] = useState<Set<Id>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Id[] | null>(null);
  const { title: dbTitle } = useDbTitle(schema.database.id);
  const [menu, setMenu] = useState<{ prop: Property; el: HTMLElement } | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [scrolled, setScrolled] = useState({ top: false, left: false });
  const [scroll, setScroll] = useState({ left: 0, width: 1200 });
  const [colDrag, setColDrag] = useState<{ id: Id; x: number; offset: number; target: number } | null>(null);
  const colDragRef = useRef<{ id: Id; x: number; offset: number; target: number } | null>(null);
  const [rowDrag, setRowDrag] = useState<{ id: Id; from: number; to: number } | null>(null);
  const [bulkEdit, setBulkEdit] = useState<{ prop: Property; rect: DOMRect } | null>(null);
  /** The marked block of cells; its first corner is the cursor's cell. */
  const [block, setBlock] = useState<CellBlock | null>(null);
  /** The row a Shift-click or Shift+arrow range starts from. */
  const anchor = useRef<(RowRef & { index: number }) | null>(null);

  useEffect(() => setWidths({}), [view.propWidths]);

  // ── columns
  const titleProp = propsById.get(schema.database.primaryPropId)!;
  const visible = useMemo(() => view.visibleProps.map((id) => propsById.get(id)).filter((p): p is Property => !!p && p.id !== titleProp.id), [view.visibleProps, propsById, titleProp.id]);
  const widthOf = useCallback((p: Property) => widths[p.id] ?? view.propWidths[p.id] ?? defaultWidth(p), [widths, view.propWidths]);
  const titleW = widthOf(titleProp);
  const title: Col = useMemo(() => ({ prop: titleProp, width: titleW, left: GUTTER }), [titleProp, titleW]);
  const cols: Col[] = useMemo(() => {
    let left = GUTTER + widthOf(titleProp);
    return visible.map((p) => {
      const c = { prop: p, width: widthOf(p), left };
      left += c.width;
      return c;
    });
  }, [visible, widthOf, titleProp]);
  const allCols = useMemo(() => [title, ...cols], [title, cols]);
  const totalW = GUTTER + title.width + cols.reduce((s, c) => s + c.width, 0);

  // column virtualisation (overscan 2)
  const range: [number, number] = useMemo(() => {
    if (cols.length <= 16) return [0, cols.length];
    const lo = scroll.left + GUTTER + title.width;
    const hi = scroll.left + scroll.width;
    let a = cols.findIndex((c) => c.left + c.width >= lo);
    let b = cols.findIndex((c) => c.left > hi);
    if (a < 0) a = 0;
    if (b < 0) b = cols.length;
    return [Math.max(0, a - 2), Math.min(cols.length, b + 2)];
  }, [cols, scroll, title.width]);
  const padLeft = range[0] > 0 ? cols[range[0]].left - (GUTTER + title.width) : 0;
  const padRight = range[1] < cols.length ? cols.slice(range[1]).reduce((s, c) => s + c.width, 0) : 0;

  // ── rows (flat)
  const grouped = !!snap.groups;
  const wrapAny = Object.values(view.wrap).some(Boolean);
  const virtualizer = useVirtualizer({
    count: grouped ? 0 : snap.total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: OVERSCAN,
    // Revealing a row at the bottom (ArrowDown past the last row in view, a new row): the rows start below the sticky
    // header (one row tall), which the virtualiser's offsets leave out, and the sticky footer (one row tall) covers
    // the scroller's last row, so the row ends that much higher or it stays out of sight.
    scrollPaddingEnd: 2 * rowH,
    measureElement: wrapAny ? (el) => (el as HTMLElement).getBoundingClientRect().height : undefined,
  });
  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (!grouped && snap.ready) void controller.ensureRange(first, last);
  }, [first, last, grouped, controller, snap.ready]);

  // r5-perf-scroll: a jump from rest onto rows that are still loading keeps the rows already in the DOM (out of view
  // now) for up to HOLD_MS instead of mounting placeholders, and row elements are pooled (keyed by slot), so the rows
  // that arrive replace the text of row elements already there and paint once (windowing.ts holdRows, rowSlots). A
  // scroll still on the move (a thumb drag) never holds: it shows each range as it comes, placeholders included. Flat
  // tables with fixed row heights only: grouped tables and wrapped (measured) rows keep per-row keys and placeholders.
  const pooled = !grouped && !wrapAny;
  const shownRef = useRef<VirtualItem[]>([]);
  const holdState = useRef<HoldState>(NO_HOLD);
  const [holdTick, rehold] = useReducer((n: number) => n + 1, 0);
  let shown = items;
  if (pooled && items.length) {
    const prev = shownRef.current;
    const h = holdRows(prev.length ? [prev[0].index, prev[prev.length - 1].index] : null, [first, last], () => items.some((it) => !controller.rowAt(it.index)), holdState.current, performance.now());
    holdState.current = h.state;
    if (h.hold) shown = prev;
  } else holdState.current = NO_HOLD;
  const holding = shown !== items;
  useLayoutEffect(() => {
    shownRef.current = shown;
  });
  useEffect(() => {
    const since = holdState.current.since;
    if (!holding || since === null) return;
    // Placeholders after HOLD_MS if the rows are slow (a re-render re-checks; the hold ends earlier when they land).
    const t = window.setTimeout(rehold, Math.max(0, since + HOLD_MS - performance.now()) + 1);
    return () => window.clearTimeout(t);
  }, [holding, holdTick]);
  const slots = useRef(0);
  slots.current = rowSlots(slots.current, shown.length);
  const rowKey = (it: VirtualItem) => (pooled ? `s${it.index % slots.current}` : it.key);

  // The rows a grouped table draws, in order: the one list its indexes, the cursor and "Select all" go by. Flat tables
  // keep one empty list, so `refAt` and the row callbacks built on it stay the same while windows arrive and memoised
  // rows skip those renders (a new `[]` per snapshot re-rendered every row on every window).
  const refs: RowRef[] = useMemo(() => (snap.groups ? groupedRows(snap.groups, view.collapsedGroups) : NO_ROWS), [snap.groups, view.collapsedGroups]);
  const rowCount = grouped ? refs.length : snap.total;
  const refAt = useCallback((i: number): RowRef | undefined => {
    if (grouped) return refs[i];
    const id = controller.getSnapshot().index.get(i);
    return id ? { id } : undefined;
  }, [grouped, refs, controller]);
  const whereIs = (at: { id: Id | null; group?: string; index: number }): number => (at.id === null ? -1 : grouped ? findRow(refs, at) : controller.indexOf(at.id, at.index));
  // Where the cursor's row is now. A flat row whose window was dropped from memory still has its place; a row that left
  // the view (deleted, filtered out, in a folded group) has none, and the keys then act on nothing.
  const found = active ? whereIs(active) : -1;
  const activeIndex = !active ? -1 : found >= 0 ? found : !grouped && active.index < snap.total && !snap.index.has(active.index) ? active.index : -1;
  const activeRow = found >= 0 && active?.id ? snap.rows.get(active.id) : undefined;
  const marked = blockRect(block, whereIs);
  const lost = !!block && !marked;
  useEffect(() => {
    if (lost) setBlock(null);
  }, [lost]);
  // The cursor was moved to a row that was still loading: it takes that row once it is in.
  const loadedRef = active && active.id === null ? refAt(active.index) : undefined;
  useEffect(() => {
    if (loadedRef) setActive((x) => (x && x.id === null ? { ...x, ...loadedRef } : x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedRef?.id]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    // The rows a scroll lands on are asked for here, before the virtualiser's own listener (added after this one)
    // renders their placeholders, rather than from the effect above once that render has committed (r5-perf-scroll).
    if (!grouped && !wrapAny && snap.ready) {
      const span = visibleRows(el.scrollTop, el.clientHeight, rowH, snap.total, OVERSCAN);
      if (span) void controller.ensureRange(span[0], span[1]);
    }
    const top = el.scrollTop > 0;
    const left = el.scrollLeft > 0;
    setScrolled((s) => (s.top === top && s.left === left ? s : { top, left }));
    if (cols.length > 16) setScroll((s) => (Math.abs(s.left - el.scrollLeft) < 40 && s.width === el.clientWidth ? s : { left: el.scrollLeft, width: el.clientWidth }));
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) setScroll({ left: el.scrollLeft, width: el.clientWidth });
  }, []);

  // ── editing
  const propAt = (c: number) => allCols[c]?.prop;
  const cellEl = (r: number, c: number) => gridRef.current?.querySelector<HTMLElement>(`[data-index="${r}"] [data-col="${c}"]`) ?? null;
  const beginEdit = (r: number, c: number, initial?: string) => {
    const p = propAt(c);
    const ref = refAt(r);
    const row = ref && snap.rows.get(ref.id);
    if (!p || !row || readOnly || isReadOnlyType(p.type)) return;
    if (p.type === 'checkbox') {
      const cur = row.values[p.id];
      void controller.updateCells(row.id, { [p.id]: { t: 'check', v: !(cur?.t === 'check' && cur.v) } }, { label: `Edit ${p.name}` });
      return;
    }
    if (editorKind(p) === 'none') return;
    const el = cellEl(r, c);
    if (!el) return;
    setEditing({ ...ref, prop: p.id, c, rect: el.getBoundingClientRect(), initial });
  };
  const moveActive = (r: number, c: number) => {
    setBlock(null);
    const nr = Math.max(0, Math.min(rowCount - 1, r));
    const nc = Math.max(0, Math.min(allCols.length - 1, c));
    setActive({ id: null, ...refAt(nr), c: nc, index: nr });
    if (!grouped) virtualizer.scrollToIndex(nr, { align: 'auto' });
    requestAnimationFrame(() => {
      const sc = scrollRef.current;
      if (!sc) return;
      // Vertical reveal for grouped tables (the virtualiser handles flat ones); the browser's inline reveal ignores
      // the sticky gutter + title, so it is undone and redone against the sticky edge below.
      if (grouped) {
        const left = sc.scrollLeft;
        cellEl(nr, nc)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        sc.scrollLeft = left;
      }
      revealCol(nc);
    });
  };
  /**
   * Enter on the last row: there is no row below to go to. The focus goes to the button that adds one, where Enter adds
   * it and a letter starts a row with that letter (kept on the last cell, it would have replaced what was just typed).
   */
  const toNewButton = () => {
    const btn = gridRef.current?.querySelector<HTMLElement>(grouped ? `[data-new-in="${CSS.escape(refs[refs.length - 1]?.group ?? '')}"]` : '.edb-tnew[data-new]');
    if (!btn) return false;
    setActive(null);
    setTimeout(() => btn.focus(), 0);
    return true;
  };

  // A row being named or edited stays where it is while the cursor is on it, even when the view sorts or filters by
  // what was typed; it takes its place once the person moves on (another row, another part of the window).
  const opening = useRef(false);
  useEffect(() => {
    for (const id of controller.heldRows()) if (id !== active?.id && id !== editing?.id && !opening.current) void controller.release(id);
  }, [controller, active?.id, editing?.id]);
  useEffect(() => () => void controller.release(), [controller]);
  /** The keyboard may have left the table: if it did, held rows take their places. */
  const letGo = () => {
    if (!controller.heldRows().length) return;
    setTimeout(() => {
      if (!editingRef.current && !opening.current && !gridRef.current?.contains(document.activeElement)) void controller.release();
    }, 60);
  };
  /** Sticky-aware horizontal reveal of column `c`; the title column (0) is sticky, so it never moves the table. */
  const revealCol = (c: number) => {
    const sc = scrollRef.current;
    const col = allCols[c];
    if (!sc || !col || c === 0) return;
    // Column offsets start at the grid; the scroller's left padding sits before it and is never sticky.
    const padL = parseFloat(getComputedStyle(sc).paddingLeft) || 0;
    const next = revealScrollLeft({ scrollLeft: sc.scrollLeft, viewWidth: sc.clientWidth - padL, stickyWidth: GUTTER + title.width, colLeft: col.left, colWidth: col.width });
    if (next !== sc.scrollLeft) sc.scrollLeft = next;
  };
  // Native focus reveal (Tab into a cell control, focus returning after the side peek) can park a scrolling cell under
  // the sticky gutter + title; correct it against the sticky edge. Focus inside the sticky title column (its Open
  // button, the title cell itself) needs no reveal, so the user's horizontal position is kept.
  const onScrollerFocus = (e: ReactFocusEvent<HTMLDivElement>) => {
    const cellNode = (e.target as HTMLElement).closest?.<HTMLElement>('[data-col]');
    const c = cellNode ? Number(cellNode.dataset.col) : NaN;
    if (!Number.isFinite(c) || c === 0) return;
    requestAnimationFrame(() => revealCol(c));
  };
  const onCell = useCallback((at: Cursor, el: HTMLElement, dbl: boolean, shift?: boolean) => {
    if (shift && !dbl && at.id !== null) {
      gridRef.current?.focus({ preventScroll: true });
      const from = cursorCorner.current();
      if (from) return markTo.current(from, { ...at, id: at.id });
    }
    setBlock(null);
    setActive(at);
    anchor.current = null;
    gridRef.current?.focus({ preventScroll: true });
    const { c } = at;
    const p = c === 0 ? title.prop : cols[c - 1]?.prop;
    if (!p) return;
    if (c === 0 && !dbl) return; // title: single click selects, Enter/double-click edits
    if (p.type === 'checkbox' || p.type === 'rating') return;
    if (dbl || editorKind(p) === 'popover' || c > 0) {
      if (at.id === null || readOnly || isReadOnlyType(p.type)) return;
      setEditing({ id: at.id, group: at.group, prop: p.id, c, rect: el.getBoundingClientRect() });
    }
  }, [title.prop, cols, readOnly, setEditing]);

  const commit = (e: Editing, v: CellValue | null) => {
    const p = propsById.get(e.prop);
    if (!p) return;
    if (editMovesRow(view, p.id)) controller.hold(e.id);
    markUserEdit(); // the person's own edit: group counts and footer totals roll (brief §4)
    void controller.updateCells(e.id, { [p.id]: v }, { label: `Edit ${p.name}` });
  };

  const onToggle = useCallback((row: RowDTO, p: Property, v: CellValue | null) => {
    markUserEdit();
    void controller.updateCells(row.id, { [p.id]: v }, { label: `Edit ${p.name}` });
  }, [controller]);

  // ── a block of cells
  /** The cell a block grows from: its own first corner, else the cursor. */
  const cursorCorner = useRef((): Corner | null => null);
  cursorCorner.current = () => block?.from ?? (active?.id && activeIndex >= 0 ? { id: active.id, group: active.group, c: active.c, index: activeIndex } : null);
  /** Marks the cells between two corners; one cell alone is just the cursor. */
  const markTo = useRef((_from: Corner, _to: Corner): void => undefined);
  markTo.current = (from, to) => {
    setActive(from);
    anchor.current = null;
    setSelected((x) => (x.size ? new Set() : x));
    setBlock(from.id === to.id && from.group === to.group && from.c === to.c ? null : { from, to });
  };
  /** Shift and an arrow: the far corner moves, and stays in sight. */
  const growBlock = (dr: number, dc: number) => {
    const from = cursorCorner.current();
    const far = block?.to ?? from;
    if (!from || !far) return;
    const r = Math.max(0, Math.min(rowCount - 1, whereIs(far) + dr));
    const c = Math.max(0, Math.min(allCols.length - 1, far.c + dc));
    const ref = refAt(r);
    if (!ref) return; // still loading: the next press goes on
    markTo.current(from, { ...ref, c, index: r });
    if (!grouped) virtualizer.scrollToIndex(r, { align: 'auto' });
    requestAnimationFrame(() => {
      if (grouped) cellEl(r, c)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      revealCol(c);
    });
  };
  // Press on a cell and move into another: the cells between them are marked. Below the threshold, or back on the first
  // cell, it stays a click. Near the table's edges it scrolls on.
  const dragCells = (e: RPointerEvent) => {
    if (e.button !== 0 || e.pointerType !== 'mouse' || e.shiftKey || editingRef.current) return;
    const cornerAt = (x: number, y: number): Corner | null => {
      const cellNode = document.elementFromPoint(x, y)?.closest<HTMLElement>('.edb-td[data-col]');
      const rowNode = cellNode?.closest<HTMLElement>('[data-row]');
      if (!cellNode || !rowNode || !gridRef.current?.contains(rowNode)) return null;
      return { id: rowNode.dataset.row!, group: rowNode.dataset.group, c: Number(cellNode.dataset.col), index: Number(rowNode.dataset.index) };
    };
    const from = (e.target as HTMLElement).closest('.edb-td[data-col]') ? cornerAt(e.clientX, e.clientY) : null;
    const sc = scrollRef.current;
    if (!from || !sc) return;
    let dragging = false;
    let at = { x: e.clientX, y: e.clientY };
    let frame = 0;
    const follow = () => {
      const box = sc.getBoundingClientRect();
      const inset = GUTTER + title.width;
      const floor = Math.min(box.bottom, window.innerHeight);
      const x = Math.max(box.left + 4 + (parseFloat(getComputedStyle(sc).paddingLeft) || 0) + GUTTER, Math.min(box.right - 4, at.x));
      const y = Math.max(box.top + 4, Math.min(floor - 4, at.y));
      // Under the header, over the foot and the "New" line there is no cell: the nearest row further in is meant.
      let to: Corner | null = null;
      for (let k = 0; k < 6 && !to; k++) to = cornerAt(x, y > (box.top + floor) / 2 ? y - (k * rowH) / 2 : y + (k * rowH) / 2);
      if (to) markTo.current(from, to);
      const pull = (v: number, lo: number, hi: number) => (v < lo ? Math.max(-18, (v - lo) / 2) : v > hi ? Math.min(18, (v - hi) / 2) : 0);
      const dy = pull(at.y, box.top + rowH, floor - rowH);
      const dx = pull(at.x, sc.scrollLeft > 0 && from.c > 0 ? box.left + inset : box.left, box.right - 8);
      if (dx || dy) {
        sc.scrollBy(dx, dy);
        frame = requestAnimationFrame(follow);
      } else frame = 0;
    };
    const move = (ev: PointerEvent) => {
      at = { x: ev.clientX, y: ev.clientY };
      if (!dragging) {
        const to = cornerAt(at.x, at.y);
        if (!to || (to.id === from.id && to.group === from.group && to.c === from.c)) return;
        dragging = true;
        gridRef.current?.setAttribute('data-marking', '');
        window.getSelection()?.removeAllRanges();
        gridRef.current?.focus({ preventScroll: true });
      }
      if (!frame) frame = requestAnimationFrame(follow);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      gridRef.current?.removeAttribute('data-marking');
      if (!dragging) return;
      if (frame) cancelAnimationFrame(frame);
      swallowDragClick();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const blockProps = (): Property[] => (marked ? allCols.slice(marked.c0, marked.c1 + 1).map((x) => x.prop) : []);
  /** The rows of the block in the order they are drawn. A promise when some are not in memory. */
  const blockRows = (): RowDTO[] | Promise<RowDTO[]> => {
    if (!marked) return [];
    const n = marked.r1 - marked.r0 + 1;
    const loaded = Array.from({ length: n }, (_, i) => refAt(marked.r0 + i)).flatMap((r) => (r && snap.rows.get(r.id)) || []);
    return loaded.length === n || grouped ? loaded : controller.rowsBetween(marked.r0, marked.r1);
  };
  const onBlock = (what: 'clear' | 'down' | 'right') => {
    if (readOnly || !marked) return;
    const props = blockProps();
    markUserEdit();
    void (async () => {
      const rows = await blockRows();
      if (what === 'clear') await clearCells(rows, props, controller);
      else await fillCells(rows, props, what, controller);
    })().catch((e: unknown) => notify.fromError(e, what === 'clear' ? "Couldn’t clear those cells" : "Couldn’t fill those cells"));
  };
  const blockDo = useRef(onBlock);
  blockDo.current = onBlock;
  const canFill = !!marked && !readOnly;
  useEffect(() => {
    if (!canFill) return;
    const base = { section: 'Database', scope: 'database' as const, searchOnly: true };
    return registerCommands([
      { ...base, id: 'db.fillDown', title: 'Fill down', icon: 'arrow-down', shortcut: 'mod+d', keywords: ['copy down', 'repeat value'], run: () => blockDo.current('down') },
      { ...base, id: 'db.fillRight', title: 'Fill right', icon: 'arrow-right', shortcut: 'mod+r', keywords: ['copy right', 'repeat value'], run: () => blockDo.current('right') },
      { ...base, id: 'db.clearCells', title: 'Clear the marked cells', icon: 'eraser', shortcut: 'backspace', keywords: ['empty', 'delete values'], run: () => blockDo.current('clear') },
    ]);
  }, [canFill]);

  // ── selection
  /** Ids of the drawn rows `a..b`; rows of a flat table that are not in memory are asked for. */
  const idsBetween = useCallback(async (a: number, b: number): Promise<Id[]> => {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    if (grouped) return refs.slice(lo, hi + 1).map((r) => r.id);
    return (await controller.rowsBetween(lo, hi)).map((r) => r.id);
  }, [grouped, refs, controller]);
  const place = useRef(whereIs);
  place.current = whereIs;
  const onSelect = useCallback((at: RowRef, index: number, on: boolean, shift: boolean) => {
    setBlock(null);
    const apply = (ids: Id[]) =>
      setSelected((s) => {
        const n = new Set(s);
        for (const id of ids) if (on) n.add(id);
        else n.delete(id);
        return n;
      });
    const from = shift && anchor.current ? place.current(anchor.current) : -1;
    if (from >= 0) void idsBetween(from, index).then(apply, (e) => notify.fromError(e, "Couldn’t select those rows"));
    else apply([at.id]);
    anchor.current = { ...at, index };
  }, [idsBetween]);
  const extendStep = useRef(0);
  const extendTo = (r: number) => {
    const to = Math.max(0, Math.min(rowCount - 1, r));
    if (activeIndex < 0 || !active?.id) return;
    let from = anchor.current ? whereIs(anchor.current) : -1;
    if (from < 0) {
      anchor.current = { id: active.id, group: active.group, index: activeIndex };
      from = activeIndex;
    }
    moveActive(to, active.c);
    const step = ++extendStep.current;
    void idsBetween(from, to).then((ids) => step === extendStep.current && setSelected(new Set(ids)), () => undefined);
  };
  const onOpen = useCallback((id: Id, mode?: 'peek' | 'page') => openRow(id, mode), [openRow]);

  /**
   * Adds a row and opens its name. What is typed until the name is open goes into it (typeAhead.ts), so a list can be
   * typed at full speed: name, Enter, name, Enter.
   */
  const newRow = async (run: Omit<Run, 'auto'> & { auto?: boolean } = {}, first?: string) => {
    if (opening.current) return;
    opening.current = true;
    startTypeAhead(undefined, first);
    const id = await ctx.newRow(run.values, { group: run.group, hold: view.sorts.length > 0 || view.groupBy?.prop === titleProp.id });
    if (id) openTitle({ id, group: run.group }, { ...run, auto: !!run.auto });
    else {
      opening.current = false;
      stopTypeAhead();
    }
  };
  const openFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(openFrame.current), []);
  /** Opens the name of a row just added, once its cell is on screen and has stopped moving. */
  const openTitle = (ref: RowRef, run: Run) => {
    const until = performance.now() + 1500;
    let last: DOMRect | null = null;
    const tick = () => {
      const el = [...(gridRef.current?.querySelectorAll<HTMLElement>(`[data-row="${ref.id}"]`) ?? [])].find((x) => ref.group === undefined || x.dataset.group === ref.group)?.querySelector<HTMLElement>('[data-col="0"]');
      const box = el?.getBoundingClientRect();
      const index = grouped ? -1 : controller.indexOf(ref.id);
      if (!last && !grouped && index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
      if (!last && grouped) el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (el && box && last && Math.abs(box.top - last.top) < 0.5) {
        opening.current = false;
        named.current = false;
        // Drawn and focused before this returns: a key that came in between went to the table, whose cursor is still on
        // the row above, and replaced that row's name.
        const initial = takeTypeAhead() || undefined;
        flushSync(() => {
          setActive({ ...ref, c: 0, index: Number(el.closest<HTMLElement>('[data-index]')?.dataset.index ?? index) });
          setEditing({ ...ref, prop: titleProp.id, c: 0, rect: box, initial, run });
        });
        return;
      }
      last = box ?? null;
      if (performance.now() < until) openFrame.current = requestAnimationFrame(tick);
      else {
        opening.current = false;
        stopTypeAhead();
        void controller.release();
      }
    };
    openFrame.current = requestAnimationFrame(tick);
  };
  /** Whether the name just closed was filled in. */
  const named = useRef(false);
  /** The editor closed: by its own keys (`enter`, `tab`, `escape`) or by a click elsewhere. */
  const closeEditor = (e: Editing, reason: 'enter' | 'tab' | 'escape' | 'outside' | undefined) => {
    if (editingRef.current !== e) return; // closed already (a click elsewhere also blurs the field)
    setEditing(null);
    const r = whereIs({ id: e.id, group: e.group, index: activeIndex });
    const p = propsById.get(e.prop);
    if (reason === 'outside') letGo();
    else {
      gridRef.current?.focus({ preventScroll: true });
      // The editor popover gives focus back to the page when it unmounts: take it back for the grid keys.
      setTimeout(() => !editingRef.current && document.activeElement !== gridRef.current && !document.activeElement?.closest('.edb-tnew,[data-new-in]') && gridRef.current?.focus({ preventScroll: true }), 0);
    }
    if (e.run && !named.current && e.run.auto && reason !== 'tab') {
      // The row this list added by itself stays only if it gets a name.
      void controller.discardRow(e.id);
      const prev = e.run.after;
      setActive(prev && reason !== 'outside' ? { ...prev, c: 0, index: Math.max(0, r - 1) } : null);
      return;
    }
    if (reason === 'tab') moveActive(r, e.c + 1);
    else if (reason === 'enter' && p && editorKind(p) === 'overlay' && p.type !== 'text') {
      if (e.run && named.current) void newRow({ group: e.run.group, values: e.run.values, auto: true, after: { id: e.id, group: e.group } });
      else if (r < 0 || r + 1 < rowCount || readOnly || !toNewButton()) moveActive(r + 1, e.c);
    }
  };

  const remove = (ids: Id[]) => {
    setSelected(new Set());
    anchor.current = null;
    const at = activeIndex;
    const gone = !!active?.id && ids.includes(active.id);
    void controller.deleteRows(ids);
    // The cursor moves on to the row that took the deleted one's place.
    if (!gone || at < 0) return;
    if (grouped) setActive(null);
    else {
      const total = controller.getSnapshot().total;
      const index = Math.min(at, total - 1);
      const id = controller.getSnapshot().index.get(index) ?? null;
      setActive(total > 0 && active ? { c: active.c, id, index } : null);
    }
  };
  const deleteRows = (ids: Id[]) => {
    if (!ids.length || readOnly) return;
    if (ids.length > CONFIRM_DELETE) setConfirmDelete(ids);
    else remove(ids);
  };
  const deleteSelected = () => deleteRows(selected.size ? [...selected] : activeRow ? [activeRow.id] : []);

  /** The selected rows in the order they are drawn. A promise when some are not in memory. */
  const selectedRows = (): RowDTO[] | Promise<RowDTO[]> => {
    const loaded = (grouped ? [...new Set(refs.map((r) => r.id))] : controller.orderedIds()).flatMap((id) => (selected.has(id) ? (snap.rows.get(id) ?? []) : []));
    return loaded.length >= selected.size ? loaded : controller.rowsOf(selected);
  };
  /** Several rows are selected and the cursor is on one of them: paste and Backspace are about all of them. */
  const onSelection = selected.size > 1 && !!activeRow && selected.has(activeRow.id);

  /** ⌘C: the selected rows as a table, else the cell the cursor is on. A promise when some rows are not in memory. */
  const copy = (): string | Promise<string> | null => {
    if (marked) {
      const props = blockProps();
      const rows = blockRows();
      return Array.isArray(rows) ? copyRows(rows, props) : rows.then((r) => copyRows(r, props));
    }
    if (!selected.size) return activeRow && active ? copyRows([activeRow], [propAt(active.c)]) : null;
    const props = allCols.map((c) => c.prop);
    const pick = (rows: RowDTO[]) => copyRows(rows.filter((r) => selected.has(r.id)), props);
    const rows = selectedRows();
    return Array.isArray(rows) ? pick(rows) : rows.then(pick);
  };
  const paste = (text: string) => {
    if (readOnly || editingRef.current || !active || activeIndex < 0 || !text) return;
    const from = marked?.r0 ?? activeIndex;
    const group = active.group;
    void pasteText({
      text,
      props: allCols.slice(marked?.c0 ?? active.c).map((c) => c.prop),
      block: marked ? { rows: marked.r1 - marked.r0 + 1, cols: marked.c1 - marked.c0 + 1 } : undefined,
      schema,
      controller,
      rows: async (n) => (grouped ? refs.slice(from, from + n).flatMap((r) => snap.rows.get(r.id) ?? []) : controller.rowsBetween(from, Math.min(snap.total, from + n) - 1)),
      selected: onSelection ? selectedRows : undefined,
      newRow: grouped ? { group, values: newInGroup(group) } : {},
    });
  };
  const groupProp = view.groupBy ? propsById.get(view.groupBy.prop) : undefined;
  const newInGroup = (group: string | undefined): Record<Id, CellValue> | undefined => {
    const v = groupProp && group !== undefined ? groupCellValue(groupProp, group) : undefined;
    return v && groupProp ? { [groupProp.id]: v } : undefined;
  };
  // Copy and paste as the browser's own events: `beforecopy` / `beforepaste` tell WebKit that this element takes them
  // although nothing in it is a text field, or it would not send them. Handled here, the document around an inline
  // table never sees them.
  const clip = useRef({ copy, paste });
  clip.current = { copy, paste };
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const mine = (e: Event) => !(e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName));
    const allow = (e: Event) => mine(e) && e.preventDefault();
    const onCopy = (e: ClipboardEvent) => {
      const text = mine(e) && window.getSelection()?.isCollapsed !== false ? clip.current.copy() : null;
      if (text === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof text === 'string') e.clipboardData?.setData('text/plain', text);
      else void text.then((t) => navigator.clipboard.writeText(t)).catch((err: unknown) => notify.fromError(err, "Couldn’t copy"));
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!mine(e)) return;
      e.preventDefault();
      e.stopPropagation();
      clip.current.paste(e.clipboardData?.getData('text/plain') ?? '');
    };
    el.addEventListener('beforecopy', allow);
    el.addEventListener('beforepaste', allow);
    el.addEventListener('copy', onCopy);
    el.addEventListener('paste', onPaste);
    return () => {
      el.removeEventListener('beforecopy', allow);
      el.removeEventListener('beforepaste', allow);
      el.removeEventListener('copy', onCopy);
      el.removeEventListener('paste', onPaste);
    };
  }, []);

  const onKeyDown = (e: RKeyboardEvent) => {
    if (editing || editingRef.current) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (mod && e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')) {
      e.preventDefault();
      deleteSelected();
      return;
    }
    if (e.altKey && e.shiftKey && e.code === 'KeyN') {
      e.preventDefault();
      void newRow();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && rowCount) {
      e.preventDefault();
      void selectAll();
      return;
    }
    if (!active) {
      const add = (e.target as HTMLElement).closest<HTMLElement>('.edb-tnew[data-new],[data-new-in]');
      if (add && !readOnly && !mod && !e.ctrlKey && !e.altKey && e.key.length === 1 && e.key !== ' ' && !e.nativeEvent.isComposing) {
        e.preventDefault();
        const group = add.dataset.newIn;
        void newRow(group === undefined ? {} : { group, values: newInGroup(group) }, e.key);
        return;
      }
      if (e.key.startsWith('Arrow') && rowCount) {
        e.preventDefault();
        // From "+ New" (Enter on the last row goes there), up is back to the last row.
        const fromNew = (e.target as HTMLElement).closest('.edb-tnew');
        moveActive(fromNew ? rowCount - 1 : 0, 0);
        gridRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    const { c } = active;
    // A row that left the view (filtered out, deleted) has no place: the arrows carry on from where it was.
    const gone = activeIndex < 0;
    const r = gone ? active.index : activeIndex;
    const arrow = e.key.startsWith('Arrow');
    if (mod && e.shiftKey && arrow) {
      e.preventDefault();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') moveColumn(c, e.key === 'ArrowLeft' ? -1 : 1);
      else if (activeRow && canDrag) moveRowBy(activeRow.id, r, e.key === 'ArrowUp' ? -1 : 1);
      else if (activeRow && !readOnly) notify.info(grouped ? 'Rows in groups keep the order of the group' : 'Stop sorting to put rows in your own order', { id: 'edb-order' });
      return;
    }
    if (e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      const p = propAt(c);
      const el = p && gridRef.current?.querySelector<HTMLElement>(`[role=columnheader][data-prop-id="${CSS.escape(p.id)}"]`);
      if (p && el) setMenu({ prop: p, el });
      return;
    }
    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      const box = cellEl(r, c)?.getBoundingClientRect();
      if (!box) return;
      e.preventDefault();
      cellEl(r, c)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 12, clientY: box.bottom - 6 }));
      return;
    }
    if (marked && mod && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === 'd' || e.key.toLowerCase() === 'r')) {
      e.preventDefault();
      onBlock(e.key.toLowerCase() === 'd' ? 'down' : 'right');
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (!readOnly && (selected.size || activeRow)) void controller.duplicateRows(selected.size ? [...selected] : [activeRow!.id]);
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (e.shiftKey) return block ? growBlock(1, 0) : extendTo(r + 1);
        anchor.current = null;
        return moveActive(gone ? r : r + 1, c);
      case 'ArrowUp':
        e.preventDefault();
        if (e.shiftKey) return block ? growBlock(-1, 0) : extendTo(r - 1);
        anchor.current = null;
        return moveActive(r - 1, c);
      case 'ArrowLeft':
        e.preventDefault();
        if (e.shiftKey && !gone) return growBlock(0, -1);
        return moveActive(r, c - 1);
      case 'ArrowRight':
        e.preventDefault();
        if (e.shiftKey && !gone) return growBlock(0, 1);
        return moveActive(r, c + 1);
      case 'Tab':
        e.preventDefault();
        // Past the last or the first column: on to the next row, or back to the one before.
        if (!e.shiftKey && c + 1 >= allCols.length && r + 1 < rowCount) return moveActive(r + 1, 0);
        if (e.shiftKey && c === 0 && r > 0) return moveActive(r - 1, allCols.length - 1);
        return moveActive(r, c + (e.shiftKey ? -1 : 1));
      case 'Escape':
        e.preventDefault();
        if (block) setBlock(null);
        else if (selected.size) setSelected(new Set());
        else setActive(null);
        return;
    }
    // Everything below acts on the cursor's own row, or on nothing.
    if (!activeRow) return;
    const p = propAt(c);
    switch (e.key) {
      case 'Enter':
        e.preventDefault();
        if (mod && c === 0) return openRow(activeRow.id, 'page');
        return beginEdit(r, c);
      case ' ':
        e.preventDefault();
        if (e.shiftKey) return onSelect({ id: activeRow.id, group: active.group }, r, !selected.has(activeRow.id), false);
        return openRow(activeRow.id, 'peek');
      case 'Backspace':
      case 'Delete':
        if (marked) {
          e.preventDefault();
          return onBlock('clear');
        }
        if (!p || readOnly || isReadOnlyType(p.type) || p.type === 'title') return;
        e.preventDefault();
        if (onSelection) return void controller.updateMany([...selected], p.id, null, `Clear ${p.name}`);
        if (editMovesRow(view, p.id)) controller.hold(activeRow.id);
        void controller.updateCells(activeRow.id, { [p.id]: null }, { label: `Clear ${p.name}` });
        return;
      default:
        if (e.key.length === 1 && !mod && !e.altKey && !e.ctrlKey && p) {
          // The first letter goes into the editor with the editor: typed into a picker that is still opening, it was lost.
          const typed = ['title', 'text', 'number', 'money', 'url', 'email', 'phone', 'ticker', 'select', 'status', 'multi_select'].includes(p.type);
          if (typed) e.preventDefault();
          beginEdit(r, c, typed ? e.key : undefined);
        }
    }
  };

  // ── column drag-reorder
  const startColDrag = useCallback((e: RPointerEvent, col: Col, el: HTMLElement) => {
    if (readOnly) return;
    const x0 = e.clientX;
    const rect = el.getBoundingClientRect();
    let started = false;
    colDragRef.current = null;
    const move = (ev: PointerEvent) => {
      if (!started && Math.abs(ev.clientX - x0) < 5) return;
      started = true;
      const sc = scrollRef.current;
      const base = (sc?.getBoundingClientRect().left ?? 0) - (sc?.scrollLeft ?? 0);
      const x = ev.clientX - base;
      // find insertion index among cols
      let target = cols.length;
      for (let i = 0; i < cols.length; i++) if (x < cols[i].left + cols[i].width / 2) {
        target = i;
        break;
      }
      colDragRef.current = { id: col.prop.id, x: ev.clientX - (x0 - rect.left), offset: rect.top, target };
      setColDrag(colDragRef.current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = colDragRef.current;
      colDragRef.current = null;
      setColDrag(null);
      if (!d) return;
      swallowDragClick(); // the click that ends the drag, if one comes (never the person's next one)
      const ids = cols.map((c) => c.prop.id);
      const from = ids.indexOf(d.id);
      const next = ids.filter((x) => x !== d.id);
      const at = d.target > from ? d.target - 1 : d.target;
      next.splice(at, 0, d.id);
      if (next.join() !== ids.join()) patchView({ visibleProps: [titleProp.id, ...next] });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [readOnly, cols, patchView, titleProp.id]);

  // ── row drag-reorder (manual order only)
  const canDrag = !readOnly && !grouped && view.sorts.length === 0 && !snap.groups;
  const totalRef = useRef(snap.total);
  totalRef.current = snap.total;
  const startRowDrag = useCallback((e: RPointerEvent, row: RowDTO, index: number) => {
    e.preventDefault();
    const body = gridRef.current?.querySelector<HTMLElement>('.edb-tbody');
    if (!body) return;
    // The drag's state lives in this closure; React state only draws it. The move runs once, from the pointer-up
    // handler (K5: a state updater may run twice, so it must not move the row).
    let drag = { id: row.id, from: index, to: index };
    const move = (ev: PointerEvent) => {
      const y = ev.clientY - body.getBoundingClientRect().top;
      const to = Math.max(0, Math.min(totalRef.current, Math.round(y / rowH)));
      if (to === drag.to) return;
      drag = { ...drag, to };
      setRowDrag(drag);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setRowDrag(null);
      const d = drag;
      if (d.to !== d.from && d.to !== d.from + 1) void controller.moveRow(d.id, d.to > d.from ? d.to - 1 : d.to);
    };
    setRowDrag(drag);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [controller, rowH]);

  // ── the same moves from the keyboard: ⌘⇧ and an arrow
  const moveRowBy = (id: Id, from: number, by: -1 | 1) => {
    const to = from + by;
    if (to < 0 || to >= snap.total) return;
    void controller.moveRow(id, to);
    setActive((a) => (a ? { ...a, index: to } : a));
    virtualizer.scrollToIndex(to, { align: 'auto' });
  };
  const moveColumn = (c: number, by: -1 | 1) => {
    const ids = cols.map((x) => x.prop.id);
    const i = c - 1;
    if (readOnly || i < 0 || i + by < 0 || i + by >= ids.length) return;
    ids.splice(i + by, 0, ...ids.splice(i, 1));
    patchView({ visibleProps: [titleProp.id, ...ids] });
    setActive((a) => (a ? { ...a, c: c + by } : a));
    requestAnimationFrame(() => revealCol(c + by));
  };

  // ── the header's "Select all": every row of the view, in memory or not
  const allSel = useMemo(() => {
    if (!selected.size) return false;
    if (!grouped) return selected.size >= snap.total;
    const open = (snap.groups ?? []).filter((g) => !view.collapsedGroups.includes(g.key) && !view.collapsedGroups.includes(`h:${g.key}`));
    return refs.length > 0 && open.every((g) => g.ids.length >= g.count) && refs.every((r) => selected.has(r.id));
  }, [selected, grouped, snap.total, snap.groups, refs, view.collapsedGroups]);
  const someSel = selected.size > 0 && !allSel;
  const selectAll = useCallback(async () => {
    const now = controller.getSnapshot();
    const shut = new Set(view.collapsedGroups);
    const open = now.groups?.filter((g) => !shut.has(g.key) && !shut.has(`h:${g.key}`));
    const loaded = open ? [...new Set(open.flatMap((g) => g.ids))] : controller.orderedIds();
    if (open ? open.every((g) => g.ids.length >= g.count) : loaded.length >= now.total) return setSelected(new Set(loaded));
    setSelecting(true);
    try {
      setSelected(new Set(await controller.allIds(open?.map((g) => g.key))));
    } catch (e) {
      notify.fromError(e, "Couldn’t select every row");
    } finally {
      setSelecting(false);
    }
  }, [controller, view.collapsedGroups]);
  // A selection belongs to the rows on screen: another filter or search must not leave hidden rows picked, with Delete
  // one key away.
  const filterKey = JSON.stringify(view.filter ?? null) + '|' + ctx.search;
  useEffect(() => {
    anchor.current = null;
    setSelected((x) => (x.size ? new Set() : x));
    setBlock(null);
  }, [view.id, filterKey]);

  const rowProps = (row: RowDTO | undefined, index: number, top: number | null, measure?: (el: HTMLElement | null) => void, group?: string): RowProps => ({
    row,
    group,
    index,
    cols,
    title,
    range,
    padLeft,
    padRight,
    active: active && activeIndex === index ? active.c : -1,
    activeId,
    top,
    height: rowH,
    wrapRows: wrapAny,
    selected: !!row && selected.has(row.id),
    block: blockOnRow(marked, index),
    pinned: !!row && snap.pinned.has(row.id),
    wrap: view.wrap,
    readOnly,
    canDrag,
    measure,
    onCell,
    onSelect,
    onOpen,
    onToggle,
    onDragHandle: canDrag ? startRowDrag : undefined,
    dropLine: rowDrag && rowDrag.to === index && rowDrag.from !== index && rowDrag.from + 1 !== index ? 'above' : rowDrag && rowDrag.to === index + 1 && index === snap.total - 1 && rowDrag.from !== index ? 'below' : null,
  });

  const editingRow = editing ? snap.rows.get(editing.id) : undefined;
  const editingProp = editing ? propsById.get(editing.prop) : undefined;

  // The header and footer only change with the columns, the selection and the view, not with the rows: scrolling
  // re-renders this component every frame, and their cells (a menu each) were rebuilt every time (r5-perf-scroll).
  const header = useMemo(() => (
    <div className={cn('edb-thead', scrolled.top && 'is-scrolled')} role="row" style={{ width: totalW + 120 }}>
      <div className="edb-gutter is-head">
        <span className="edb-rowcheck is-head" data-visible={selected.size ? '' : undefined}>
          <MiniCheck checked={allSel} indeterminate={someSel} disabled={selecting} onChange={(on) => (on && !someSel ? void selectAll() : setSelected(new Set()))} label="Select all rows" />
        </span>
      </div>
      <HeaderCell col={title} index={0} sticky onOpen={(el) => setMenu({ prop: title.prop, el })} onResize={(w) => setWidths((x) => ({ ...x, [title.prop.id]: w }))} onResizeEnd={(w) => patchView({ propWidths: { ...view.propWidths, [title.prop.id]: w } })} sort={view.sorts.find((s) => s.prop === title.prop.id)?.dir} />
      <div className="edb-pad" style={{ width: padLeft }} />
      {cols.slice(range[0], range[1]).map((c, i) => (
        <HeaderCell
          key={c.prop.id}
          col={c}
          index={range[0] + i + 1}
          dragging={colDrag?.id === c.prop.id}
          onOpen={(el) => setMenu({ prop: c.prop, el })}
          onResize={(w) => setWidths((x) => ({ ...x, [c.prop.id]: w }))}
          onResizeEnd={(w) => patchView({ propWidths: { ...view.propWidths, [c.prop.id]: w } })}
          onDragStart={(e, el) => startColDrag(e, c, el)}
          sort={view.sorts.find((s) => s.prop === c.prop.id)?.dir}
        />
      ))}
      <div className="edb-pad" style={{ width: padRight }} />
      {!readOnly ? (
        <button type="button" className="edb-th edb-th-add" data-words={cols.length < 2 ? '' : undefined} onClick={(e) => setAdding(e.currentTarget)} aria-label="Add a column" title="Something to note about each row: a price, a date, a person">
          <Plus size={14} aria-hidden />
          {cols.length < 2 ? 'Add a column' : null}
        </button>
      ) : null}
      <div className="edb-th-fill" />
      {colDrag ? (
        <span className="edb-col-drop" style={{ left: colDrag.target < cols.length ? cols[colDrag.target].left : (cols[cols.length - 1]?.left ?? 0) + (cols[cols.length - 1]?.width ?? 0) }} aria-hidden />
      ) : null}
    </div>
  ), [scrolled.top, totalW, selected.size, allSel, someSel, selecting, selectAll, title, cols, range, padLeft, padRight, view.sorts, view.propWidths, patchView, colDrag, startColDrag, readOnly]);

  // Two or more rows selected: the foot is about them, as in a spreadsheet.
  const [far, setFar] = useState<{ of: ReadonlySet<Id>; rows: RowDTO[] } | null>(null);
  const markedKey = marked ? `${marked.r0}:${marked.r1}:${marked.c0}:${marked.c1}` : '';
  /** The ids of a marked block's rows, for its sums: one memo entry per block, not per drawn frame. */
  const markedIds = useMemo(() => {
    if (!marked) return null;
    const out = new Set<Id>();
    for (let i = marked.r0; i <= marked.r1 && out.size <= TOTALS_MAX; i++) {
      const ref = refAt(i);
      if (ref) out.add(ref.id);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markedKey, refAt, snap.total]);
  const summed = markedIds ?? selected;
  const picking = !!markedIds || (selected.size > 1 && !allSel);
  const near = useMemo(() => (picking && summed.size <= TOTALS_MAX ? [...summed].flatMap((id) => snap.rows.get(id) ?? []) : []), [picking, summed, snap.rows]);
  const missing = picking && summed.size <= TOTALS_MAX && near.length < summed.size;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    const t = setTimeout(() => void controller.rowsOf(summed).then((rows) => live && setFar({ of: summed, rows })).catch(() => undefined), 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [missing, summed, controller, snap.aggs]);
  const pickedRows = !picking || summed.size > TOTALS_MAX ? null : !missing ? near : far?.of === summed ? far.rows : null;
  // A block speaks about its own columns only.
  const totalled = useMemo(() => (marked ? visible.slice(Math.max(0, marked.c0 - 1), marked.c1) : visible), [visible, markedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = useMemo(() => (pickedRows ? selectionTotals(pickedRows, totalled, view.footerAggs) : null), [pickedRows, totalled, view.footerAggs]);
  const pickedWords = marked ? `${formatNumber(cellsIn(marked))} cells` : `${formatNumber(selected.size)} selected`;

  const footer = useMemo(() => {
    const footerFor = (c: Col, sticky?: boolean) => (
      <FooterCell
        key={c.prop.id}
        col={c}
        sticky={sticky}
        fn={view.footerAggs[c.prop.id]}
        value={picking && sticky ? pickedWords : snap.aggs[c.prop.id]}
        picked={!picking ? undefined : sticky ? 'count' : (totals?.[c.prop.id] ?? null)}
        onChange={(fn) => {
          const next = { ...view.footerAggs };
          if (fn) next[c.prop.id] = fn;
          else delete next[c.prop.id];
          patchView({ footerAggs: next });
        }}
      />
    );
    return (
      <div className="edb-tfoot" style={{ width: totalW + 120 }}>
        <div className="edb-gutter" />
        {footerFor(title, true)}
        <div className="edb-pad" style={{ width: padLeft }} />
        {cols.slice(range[0], range[1]).map((c) => footerFor(c))}
        <div className="edb-pad" style={{ width: padRight }} />
        <div className="edb-th-fill" />
      </div>
    );
  }, [totalW, title, cols, range, padLeft, padRight, view.footerAggs, snap.aggs, patchView, picking, pickedWords, totals]);

  const narrowed = !!view.filter || controller.hasSearch();
  // Groups without a match say nothing: the one line below does.
  const empty = snap.ready && snap.total === 0 && (!grouped || narrowed);
  // A database without rows has one way to add the first, in the middle: no "+ New" line, no footer to count nothing.
  const blank = empty && !narrowed;
  return (
    <div className={cn('edb-table-wrap', inline && 'is-inline', empty && 'is-empty')}>
      <RowContextMenu selected={selected} current={() => (activeRow && active ? { id: activeRow.id, group: active.group } : null)} onDelete={deleteRows} block={marked && !readOnly ? { has: (id, c) => !!markedIds?.has(id) && c >= marked.c0 && c <= marked.c1, down: marked.r1 > marked.r0, right: marked.c1 > marked.c0, run: onBlock, copy: () => void Promise.resolve(copy()).then((t) => (t === null ? undefined : navigator.clipboard.writeText(t))).catch((e: unknown) => notify.fromError(e, "Couldn’t copy")) } : undefined}>
      <div
        ref={scrollRef}
        className={cn('edb-table-scroll', scrolled.left && 'is-scrolled-x')}
        onFocus={onScrollerFocus}
        onBlur={letGo}
        onScroll={onScroll}
      >
        <div
          ref={gridRef}
          className="edb-table"
          role="grid"
          aria-rowcount={rowCount + 1}
          aria-colcount={allCols.length}
          aria-label={`${dbTitle || 'Database'}, ${view.name}`}
          aria-multiselectable
          aria-activedescendant={activeIndex >= 0 && active && (grouped || shown.some((it) => it.index === activeIndex)) && (active.c === 0 || (active.c > range[0] && active.c <= range[1])) ? activeId : undefined}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPointerDown={dragCells}
          // A link or a picture in a cell is not dragged away: moving over cells marks them.
          onDragStart={(e) => e.preventDefault()}
          // Shift+click marks cells; the browser's own answer would be to mark the text between them.
          onMouseDown={(e) => e.shiftKey && (e.target as HTMLElement).closest('.edb-td[data-col]') && e.preventDefault()}
          style={{ minWidth: `max(100%, ${totalW + 120}px)` }}
        >
          {header}
          {grouped && empty ? null : grouped ? (
            <GroupedBody snap={snap} refs={refs} rowProps={rowProps} onNew={(group, values) => void newRow({ group, values })} totalW={totalW} />
          ) : (
            <div className="edb-tbody" style={{ height: virtualizer.getTotalSize(), width: totalW + 120 }}>
              {shown.map((it) => (
                <Row key={rowKey(it)} {...rowProps(controller.rowAt(it.index), it.index, it.start, wrapAny ? virtualizer.measureElement : undefined)} />
              ))}
            </div>
          )}
          {!grouped && !readOnly && !blank ? (
            <button type="button" className="edb-tnew" data-new="" onClick={() => void newRow()} style={{ width: totalW - GUTTER }}>
              <span className="edb-tnew-label">
                <Plus size={14} aria-hidden /> New
              </span>
            </button>
          ) : null}
          {blank ? null : footer}
        </div>
      </div>
      </RowContextMenu>
      {empty ? <EmptyRows filtered={narrowed} onAdd={() => void newRow()} /> : null}
      {colDrag ? (
        <div className="edb-col-ghost" style={{ left: colDrag.x, top: colDrag.offset, width: cols.find((c) => c.prop.id === colDrag.id)?.width }} aria-hidden>
          {propsById.get(colDrag.id)?.name}
        </div>
      ) : null}
      {editing && editingRow && editingProp ? (
        <CellEditorPopover key={`${editing.id}:${editing.prop}`} anchor={editing.rect} overlay={editorKind(editingProp) === 'overlay'} width={editingProp.type === 'title' || editingProp.type === 'text' ? Math.max(editing.rect.width, 260) : undefined}
          // Escape keeps the keyboard in the table (arrows, Enter, Space); a click elsewhere keeps its own focus.
          onOutside={(why) => closeEditor(editing, why)}
        >
          <CellEditor
            databaseId={schema.database.id}
            prop={editingProp}
            row={editingRow}
            cell={editingRow.values[editingProp.id]}
            initialText={editing.initial}
            onCommit={(v) => {
              if (editing.run) named.current = v?.t === 'text' && !!plainText(v.v).trim();
              commit(editing, v);
            }}
            onClose={(reason) => closeEditor(editing, reason)}
          />
        </CellEditorPopover>
      ) : null}
      {menu ? <PropertyMenu schema={schema} view={view} prop={menu.prop} anchor={menu.el} open onOpenChange={(o) => !o && setMenu(null)} patchView={patchView} openFilter={ctx.openFilter} readOnly={readOnly} /> : null}
      {adding ? (
        <AddPropertyMenu
          schema={schema}
          view={view}
          patchView={patchView}
          anchor={adding}
          open
          onOpenChange={(o) => !o && setAdding(null)}
          // A new column opens its menu with the name selected, so it gets a real name rather than "Text" (DB-29).
          onCreated={(p) =>
            setTimeout(() => {
              const el = gridRef.current?.querySelector<HTMLElement>(`[role=columnheader][data-prop-id="${p.id}"]`);
              if (el) setMenu({ prop: p, el });
            }, 120)
          }
        />
      ) : null}
      <AnimatePresence>
        {selected.size ? (
          <m.div className="edb-bulk" initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1, transition: spring.ui }} exit={{ opacity: 0, y: 8, transition: transitions.menuOut }} role="toolbar" aria-label="Selected rows">
            <span className="edb-bulk-count tabular-nums">{formatNumber(selected.size)} selected</span>
            <span className="edb-bulk-sep" />
            <Menu>
              <MenuTrigger asChild>
                <Button size="sm" variant="ghost">
                  Edit property
                </Button>
              </MenuTrigger>
              {/* The editor opens as the menu closes: focus going back to "Edit property" would count as leaving it and close it at once. */}
              <MenuContent width={220} side="top" noReturnFocus>
                {schema.properties
                  .filter((p) => !isReadOnlyType(p.type) && p.type !== 'title' && p.type !== 'secret')
                  .map((p) => (
                    <MenuItem
                      key={p.id}
                      icon={<TypeIcon type={p.type} size={16} />}
                      onSelect={() => {
                        const bar = document.querySelector('.edb-bulk');
                        // After the menu has let go of the focus (it holds it while open), so the editor's field keeps it.
                        if (bar) setTimeout(() => setBulkEdit({ prop: p, rect: bar.getBoundingClientRect() }), 0);
                      }}
                    >
                      {p.name}
                    </MenuItem>
                  ))}
              </MenuContent>
            </Menu>
            <Button size="sm" variant="ghost" icon={Copy} onClick={() => void controller.duplicateRows([...selected])}>
              Duplicate
            </Button>
            <Tooltip content="Delete" shortcut="mod+shift+backspace">
              <Button size="sm" variant="destructive-ghost" icon={Trash2} onClick={deleteSelected}>
                Delete
              </Button>
            </Tooltip>
            <IconButton size="sm" icon={X} label="Clear selection" onClick={() => setSelected(new Set())} />
          </m.div>
        ) : null}
      </AnimatePresence>
      {bulkEdit ? (
        <CellEditorPopover anchor={new DOMRect(bulkEdit.rect.left, bulkEdit.rect.top - 4, 1, 1)} side="top" label={`Set “${bulkEdit.prop.name}” for ${formatNumber(selected.size)} ${selected.size === 1 ? 'row' : 'rows'}`} overlay={false} onOutside={() => setBulkEdit(null)}>
          <CellEditor
            databaseId={schema.database.id}
            prop={bulkEdit.prop}
            row={null}
            cell={undefined}
            onCommit={(v) => {
              markUserEdit();
              void controller.updateMany([...selected], bulkEdit.prop.id, v, `Edit ${bulkEdit.prop.name}`);
            }}
            onClose={() => setBulkEdit(null)}
          />
        </CellEditorPopover>
      ) : null}
      <AlertDialog
        open={!!confirmDelete}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={`Delete ${formatNumber(confirmDelete?.length ?? 0)} rows?`}
        description="You can take this back with Undo."
        tone="danger"
        confirmLabel="Delete rows"
        onConfirm={() => confirmDelete && remove(confirmDelete)}
      />
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── grouped body

function GroupedBody({ snap, refs, rowProps, onNew, totalW }: { snap: ControllerSnapshot; refs: RowRef[]; rowProps: (row: RowDTO | undefined, index: number, top: number | null, measure: undefined, group: string) => RowProps; onNew: (group: string, values?: Record<Id, CellValue>) => void; totalW: number }) {
  const { view, patchView, controller, propsById, readOnly } = useDbView();
  const collapsed = new Set(view.collapsedGroups);
  const gp = view.groupBy ? propsById.get(view.groupBy.prop) : undefined;
  // group collapse: sections below glide (C2 layout morph); re-opened rows appear at once
  const glide = (snap.groups ?? []).reduce((n, g) => n + g.ids.length, 0) <= 300;
  const starts = groupStarts(refs);
  return (
    <div className="edb-groups">
      {(snap.groups ?? []).filter((g) => !collapsed.has('h:' + g.key)).map((g) => {
        const isCollapsed = collapsed.has(g.key);
        const groupValue = gp ? groupCellValue(gp, g.key) : undefined;
        return (
          <m.section key={g.key} className="edb-group-sec" layout={glide ? 'position' : false} transition={spring.morph}>
            <div className="edb-group-head" style={{ width: Math.min(totalW, 99999) }}>
              <button
                type="button"
                className="edb-group-toggle"
                aria-expanded={!isCollapsed}
                onClick={() => patchView({ collapsedGroups: isCollapsed ? view.collapsedGroups.filter((k) => k !== g.key) : [...view.collapsedGroups, g.key] })}
              >
                <Caret open={!isCollapsed} />
                <GroupLabel prop={gp} group={g} />
                <span className="edb-group-count tabular-nums">
                  <RollingNumber value={g.count} countUp={false} />
                </span>
              </button>
              <span className="edb-group-aggs">
                {Object.entries(g.aggs).filter(([pid]) => view.footerAggs[pid] !== 'count').map(([pid, v]) => {
                  const p = propsById.get(pid);
                  const fn = view.footerAggs[pid];
                  // The same figure as the footer and the cells ("$30.35", not "30.35"; ed-db#5).
                  return (
                    <span key={pid} className="edb-group-agg">
                      <span className="text-tertiary">{p?.name}</span>{' '}
                      <span className="tabular-nums" data-sensitive={p?.type === 'money' ? '' : undefined}>
                        {p && fn ? displayAgg(fn, v, p) : v}
                      </span>
                    </span>
                  );
                })}
              </span>
              {!readOnly && groupValue !== undefined ? (
                <IconButton size="xs" icon={Plus} label={`New in ${g.label}`} data-new-in={g.key} onClick={() => onNew(g.key, groupValue && gp ? { [gp.id]: groupValue } : undefined)} />
              ) : null}
            </div>
            {/* brief §4: the group folds in 160ms (height + opacity); the caret turns in 120ms */}
            <Collapse open={!isCollapsed}>
              {!isCollapsed ? (
                <div className="edb-group-rows">
                  {g.ids.map((id, i) => (
                    <Row key={id + ':' + g.key} {...rowProps(snap.rows.get(id), (starts.get(g.key) ?? 0) + i, null, undefined, g.key)} />
                  ))}
                  {g.ids.length < g.count ? (
                    <button type="button" className="edb-tnew" onClick={() => void controller.loadGroup(g.key)}>
                      Load {Math.min(50, g.count - g.ids.length)} more
                    </button>
                  ) : null}
                </div>
              ) : null}
            </Collapse>
          </m.section>
        );
      })}
    </div>
  );
}
