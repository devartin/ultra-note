/**
 * Calendar view (§8.3, §5.11 month): pick the date property, multi-day bars spanning weeks (lane packing),
 * "+N more" overflow, "+" on a day creates a row dated that day, weekends toggle, Today, and drag a chip to
 * reschedule (duration and time of day are preserved). Rows come from `db_query_range` for the visible weeks.
 */
import { addDays, addMonths, differenceInCalendarDays, endOfMonth, format as dfmt, isSameMonth, isToday, startOfDay, startOfMonth, startOfWeek } from 'date-fns';
import { AnimatePresence, m } from 'motion/react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, listen } from '@/backend';
import type { CellValue, DateValue, Id, Property, RowDTO } from '@/backend/types';
import { hue } from '@/charts/hue';
import { cn } from '@/lib/cn';
import { getWeekStart } from '@/lib/dates';
import { formatInteger } from '@/lib/format';
import { notify } from '@/stores/toasts';
import { undoable } from '@/stores/undo';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { Popover, PopoverAnchor, PopoverContent } from '@/ui/Popover';
import { useDbView } from '../context';
import { cellFor, matchesSearch, searchTerms } from '../engine/filter';
import { defaultConfig, isDateLike } from '../engine/schema';
import { reloadSchema } from '../store';
import { cellDateRange, isoDayOf, optionById, plainText } from '../engine/values';
import { RowContextMenu } from './RowMenu';
import { swallowDragClick } from '@/lib/swallowClick';

const LANE_H = 22;
/** Lines in a day before "2 more" (D8). */
const MAX_LANES = 3;
/** Rows the list of one day shows. */
const MAX_DAY_LIST = 100;

interface Ev {
  row: RowDTO;
  start: Date;
  end: Date;
  title: string;
  color?: string;
}

interface Seg {
  ev: Ev;
  col: number;
  span: number;
  lane: number;
  contL: boolean;
  contR: boolean;
}

function shiftDate(v: DateValue, days: number): DateValue {
  const mv = (s: string) => {
    if (!v.time) {
      const [y, mo, d] = s.split('-').map(Number);
      return isoDayOf(new Date(y, mo - 1, d + days).getTime());
    }
    const t = new Date(s);
    t.setDate(t.getDate() + days);
    return t.toISOString();
  };
  return { ...v, start: mv(v.start), ...(v.end ? { end: mv(v.end) } : {}) };
}

export function CalendarView() {
  const { schema, view, propsById, openRow, newRow, readOnly, inline, databaseId, patchView, search } = useDbView();
  const dateProp = view.calendar?.dateProp ? propsById.get(view.calendar.dateProp) : undefined;
  const weekends = view.calendar?.showWeekends ?? true;
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [rows, setRows] = useState<RowDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState<{ day: Date; el: HTMLElement } | null>(null);
  const [drag, setDrag] = useState<{ id: Id; fromDay: string; overDay: string | null; x: number; y: number; title: string } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const ws = getWeekStart();
  const titleProp = propsById.get(schema.database.primaryPropId)!;
  const colorProp = useMemo(() => view.visibleProps.map((id) => propsById.get(id)).find((p): p is Property => !!p && (p.type === 'select' || p.type === 'status')), [view.visibleProps, propsById]);

  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: ws });
  // Only the weeks that hold a day of this month: four to six.
  const weekCount = Math.ceil((differenceInCalendarDays(endOfMonth(month), gridStart) + 1) / 7);
  const days = useMemo(() => Array.from({ length: weekCount * 7 }, (_, i) => addDays(gridStart, i)), [gridStart.getTime(), weekCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const dayCols = useMemo(() => days.slice(0, 7).map((d, i) => ({ i, weekend: d.getDay() === 0 || d.getDay() === 6 })).filter((c) => weekends || !c.weekend), [days, weekends]);

  const load = useCallback(async () => {
    if (!dateProp) return;
    try {
      const r = await api.db.queryRange({ databaseId, viewId: view.id, dateProp: dateProp.id, from: isoDayOf(days[0].getTime()), to: isoDayOf(days[days.length - 1].getTime()) });
      setRows(r);
    } catch (e) {
      notify.fromError(e, "Couldn’t load the calendar");
    } finally {
      setLoading(false);
    }
  }, [databaseId, view.id, dateProp, days]);
  useEffect(() => {
    void load();
  }, [load, view.filter]);
  useEffect(() => listen('db:changed', (e) => e.databaseId === databaseId && void load()), [databaseId, load]);

  const terms = useMemo(() => searchTerms(search), [search]);
  const events: Ev[] = useMemo(() => {
    if (!dateProp) return [];
    return rows
      .filter((row) => matchesSearch(row, schema.properties, terms))
      .map((row): Ev | null => {
        const r = cellDateRange(cellFor(row, dateProp.type === 'created_time' ? '$created' : dateProp.type === 'updated_time' ? '$updated' : dateProp.id));
        if (!r) return null;
        const t = row.values[titleProp.id];
        const opt = colorProp ? optionById(colorProp, (row.values[colorProp.id] as { v?: string } | undefined)?.v ?? null) : undefined;
        return { row, start: startOfDay(r.start), end: startOfDay(r.end), title: t?.t === 'text' ? plainText(t.v) : '', color: opt?.color };
      })
      .filter((x): x is Ev => !!x)
      .sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - b.start.getTime() - (a.end.getTime() - a.start.getTime()));
  }, [rows, dateProp, titleProp.id, colorProp, schema.properties, terms]);

  const weeks = useMemo(() => {
    const out: { days: Date[]; segs: Seg[]; overflow: Map<number, number>; height: number }[] = [];
    for (let w = 0; w < days.length / 7; w++) {
      const wd = days.slice(w * 7, w * 7 + 7);
      const ws0 = wd[0];
      const we = wd[6];
      const lanes: number[][] = [];
      const all: Seg[] = [];
      for (const ev of events) {
        if (ev.end < ws0 || ev.start > we) continue;
        const a = Math.max(0, differenceInCalendarDays(ev.start, ws0));
        const b = Math.min(6, differenceInCalendarDays(ev.end, ws0));
        let lane = 0;
        while (lanes[lane]?.some((x) => x >= a && x <= b)) lane++;
        (lanes[lane] ??= []).push(...Array.from({ length: b - a + 1 }, (_, k) => a + k));
        all.push({ ev, col: a, span: b - a + 1, lane, contL: ev.start < ws0, contR: ev.end > we });
      }
      // The line "1 more" would take is the line the one more thing fits on.
      const max = lanes.length <= MAX_LANES + 1 ? MAX_LANES + 1 : MAX_LANES;
      const overflow = new Map<number, number>();
      for (const s of all) if (s.lane >= max) for (let k = s.col; k < s.col + s.span; k++) overflow.set(k, (overflow.get(k) ?? 0) + 1);
      out.push({ days: wd, segs: all.filter((s) => s.lane < max), overflow, height: Math.max(96, 30 + Math.min(lanes.length, MAX_LANES + 1) * LANE_H + 4) });
    }
    return out;
  }, [days, events]);

  // map day index → visible column index (weekends hidden)
  const colOf = (i: number) => dayCols.findIndex((c) => c.i === i);
  const visSpan = (s: Seg) => {
    const cols = Array.from({ length: s.span }, (_, k) => colOf(s.col + k)).filter((x) => x >= 0);
    return cols.length ? { start: cols[0], span: cols[cols.length - 1] - cols[0] + 1 } : null;
  };

  const create = async (day: Date) => {
    if (!dateProp || dateProp.type !== 'date') return;
    await newRow({ [dateProp.id]: { t: 'date', v: { start: isoDayOf(day.getTime()), time: false } } }, { open: true });
    void load();
  };

  // ── drag to reschedule
  const startDrag = (e: React.PointerEvent, ev: Ev, fromDay: Date) => {
    if (readOnly || !dateProp || dateProp.type !== 'date' || e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let started = false;
    const dayAt = (px: number, py: number) => {
      const el = document.elementsFromPoint(px, py).find((n) => (n as HTMLElement).dataset?.day) as HTMLElement | undefined;
      return el?.dataset.day ?? null;
    };
    const move = (pe: PointerEvent) => {
      if (!started && Math.hypot(pe.clientX - x0, pe.clientY - y0) < 5) return;
      started = true;
      setDrag({ id: ev.row.id, fromDay: isoDayOf(fromDay.getTime()), overDay: dayAt(pe.clientX, pe.clientY), x: pe.clientX, y: pe.clientY, title: ev.title || 'Untitled' });
    };
    const up = (pe: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!started) return;
      swallowDragClick();
      const to = dayAt(pe.clientX, pe.clientY);
      setDrag(null);
      if (!to) return;
      const delta = differenceInCalendarDays(new Date(to + 'T00:00:00'), new Date(isoDayOf(fromDay.getTime()) + 'T00:00:00'));
      if (!delta) return;
      const cur = ev.row.values[dateProp.id];
      if (cur?.t !== 'date' || !cur.v) return;
      const next: CellValue = { t: 'date', v: shiftDate(cur.v, delta) };
      const put = (cell: CellValue) => {
        setRows((rs) => rs.map((r) => (r.id === ev.row.id ? { ...r, values: { ...r.values, [dateProp.id]: cell } } : r)));
        return api.db.rowsUpdate({ updates: [{ id: ev.row.id, values: { [dateProp.id]: cell } }] });
      };
      undoable({ label: 'Reschedule', do: () => put(next), undo: () => put(cur) }).catch((err: unknown) => {
        notify.fromError(err, "Couldn’t reschedule");
        void load();
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  if (!dateProp) {
    // Offer the date properties there are, or add one when there is none (never a dead end, as the board does).
    const dateProps = schema.properties.filter((p) => isDateLike(p));
    const addDate = async () => {
      try {
        const taken = new Set(schema.properties.map((p) => p.name.toLowerCase()));
        const name = ['Date', 'Due', 'When'].find((n) => !taken.has(n.toLowerCase())) ?? 'Date 2';
        const p = await api.db.propertyCreate({ databaseId: schema.database.id, name, type: 'date', config: defaultConfig('date') });
        patchView({ calendar: { dateProp: p.id, showWeekends: true } });
        await reloadSchema(schema.database.id);
      } catch (e) {
        notify.fromError(e, "Couldn’t add the date property");
      }
    };
    return (
      <div className="edb-empty-rows">
        <EmptyState
          icon={CalendarDays}
          title="Show rows on a calendar"
          body={dateProps.length ? 'Choose which date places each row.' : 'A calendar places each row on its date. Add a date property to start.'}
          actions={
            readOnly
              ? undefined
              : dateProps.length
                ? dateProps.slice(0, 4).map((p) => (
                    <Button key={p.id} size="sm" variant="secondary" onClick={() => patchView({ calendar: { dateProp: p.id, showWeekends: true } })}>
                      Use {p.name}
                    </Button>
                  ))
                : (
                    <Button size="sm" variant="secondary" icon={Plus} onClick={() => void addDate()}>
                      Add a date property
                    </Button>
                  )
          }
        />
      </div>
    );
  }

  const dayList = more ? events.filter((e) => e.start <= more.day && e.end >= more.day) : [];
  const moreList = dayList.slice(0, MAX_DAY_LIST);

  return (
    <RowContextMenu>
    <div className={cn('edb-cal-wrap', inline && 'is-inline')}>
      <div className="edb-cal-head">
        <h3 className="edb-cal-month">
          <AnimatePresence mode="popLayout" initial={false}>
            <m.span key={month.toISOString()} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
              {dfmt(month, 'MMMM')} <span className="text-tertiary font-normal">{dfmt(month, 'yyyy')}</span>
            </m.span>
          </AnimatePresence>
        </h3>
        <IconButton size="sm" icon={ChevronLeft} label="Previous month" onClick={() => setMonth((x) => addMonths(x, -1))} />
        <IconButton size="sm" icon={ChevronRight} label="Next month" onClick={() => setMonth((x) => addMonths(x, 1))} />
        {isSameMonth(month, new Date()) ? null : (
          <Button size="sm" variant="ghost" onClick={() => setMonth(startOfMonth(new Date()))}>
            Today
          </Button>
        )}
      </div>
      <div className="edb-cal" style={{ ['--cols' as string]: dayCols.length }} ref={gridRef} data-loading={loading ? '' : undefined}>
        <div className="edb-cal-dows">
          {dayCols.map((c) => (
            <span key={c.i} className={cn('edb-cal-dow', c.weekend && 'is-weekend')}>
              {dfmt(days[c.i], 'EEE')}
            </span>
          ))}
        </div>
        {weeks.map((w, wi) => (
          <div key={wi} className="edb-cal-week" style={{ minHeight: w.height }}>
            {dayCols.map((c) => {
              const d = w.days[c.i];
              const key = isoDayOf(d.getTime());
              const over = w.overflow.get(c.i) ?? 0;
              return (
                <div key={c.i} className={cn('edb-cal-day', !isSameMonth(d, month) && 'is-outside', c.weekend && 'is-weekend', isToday(d) && 'is-today', drag?.overDay === key && 'is-drop')} data-day={key} onDoubleClick={() => !readOnly && void create(d)}>
                  <div className="edb-cal-daynum">
                    <span className="edb-cal-date">
                      {/* The 1st names its month beside the number. */}
                      {d.getDate() === 1 ? <span className="edb-cal-mon">{dfmt(d, 'MMM')}</span> : null}
                      <span className={cn(isToday(d) && 'edb-today')}>{d.getDate()}</span>
                    </span>
                    {!readOnly && dateProp.type === 'date' ? (
                      <button type="button" className="edb-cal-add" aria-label={`New on ${dfmt(d, 'MMM d')}`} onClick={() => void create(d)}>
                        <Plus size={12} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  {over ? (
                    <button type="button" className="edb-cal-more" style={{ top: 28 + MAX_LANES * LANE_H }} onClick={(e) => setMore({ day: d, el: e.currentTarget })}>
                      {over} more
                    </button>
                  ) : null}
                </div>
              );
            })}
            <div className="edb-cal-lanes">
              {w.segs.map((s) => {
                const vs = visSpan(s);
                if (!vs) return null;
                return (
                  <m.button
                    key={s.ev.row.id + ':' + wi}
                    type="button"
                    data-row={s.ev.row.id}
                    className={cn('edb-ev', s.span > 1 && 'is-long', s.contL && 'cont-l', s.contR && 'cont-r', drag?.id === s.ev.row.id && 'is-dragging')}
                    style={{
                      left: `calc(${vs.start} * (100% / var(--cols)) + 4px)`,
                      width: `calc(${vs.span} * (100% / var(--cols)) - 8px)`,
                      top: 28 + s.lane * LANE_H,
                      ...(s.ev.color ? { ['--ev' as string]: hue(s.ev.color) } : null),
                    }}
                    onClick={() => openRow(s.ev.row.id)}
                    onPointerDown={(e) => startDrag(e, s.ev, w.days[s.col])}
                    title={s.ev.title}
                  >
                    <span className="truncate">{s.ev.title || 'Untitled'}</span>
                  </m.button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {drag ? (
        <div className="edb-ev edb-ev-ghost" style={{ left: drag.x + 8, top: drag.y - 10 }} aria-hidden>
          {drag.title}
        </div>
      ) : null}
      {more ? (
        <Popover open onOpenChange={(o) => !o && setMore(null)}>
          <PopoverAnchor virtualRef={{ current: more.el }} />
          <PopoverContent className="edb-cal-pop">
            <div className="emp-menu-header !px-1">{dfmt(more.day, 'EEEE, MMM d')}</div>
            {moreList.map((e) => (
              <button key={e.row.id} type="button" data-row={e.row.id} className="emp-menu-item w-full" onClick={() => (setMore(null), openRow(e.row.id))}>
                <span className="edb-ev-dot" style={e.color ? { background: hue(e.color) } : undefined} />
                <span className="emp-menu-label text-left">{e.title || 'Untitled'}</span>
              </button>
            ))}
            {dayList.length > moreList.length ? <div className="edb-picker-empty">{formatInteger(dayList.length - moreList.length)} more on this day</div> : null}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
    </RowContextMenu>
  );
}
