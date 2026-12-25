/**
 * Calendar (calm plan §3): what does this day hold? One week of days with a mark under the busy ones, then the chosen day
 * as a list. The month opens under its name, or by pulling the days down, and folds back when the list is scrolled.
 */
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarEvent } from '@/backend/types';
import { onCalendarFocus, takeCalendarFocus, takeCalendarIntent } from '@/features/calendar/focus';
import { dayOf, daysIn, longDay, shiftDay } from '@/features/calendar/when';
import { dayText, getWeekStart } from '@/lib/dates';
import { useSettings } from '@/stores/settings';
import { Empty, Row, RowsLoading, Screen, Section } from '../kit';
import { useScreen } from '../nav/screenContext';
import { dayLabel } from '../tasks/dayWords';
import { useCalendarData, useClock } from './data';
import { setChosenDay } from './day';
import { Days, useGlideWith, type DayColor } from './Days';
import { EventRow, Mark } from './EventRow';
import { currentOf, dayRows, isDayTask, isPlan, markOf, nextPlan, page, windowOf } from './model';
import { newEvent, openEvent, openEventOn, preloadEvent } from './openEvent';
import './ph-calendar.css';

/** Colours under a day. */
const MARKS = 3;
const NONE: CalendarEvent[] = [];

export default function CalendarScreen() {
  const { active, root } = useScreen();
  const [day, setDay] = useState(() => dayOf(new Date()));
  const [open, setOpen] = useState(false);
  const { events, eventsDb, tint, error, retry } = useCalendarData(day, active);
  const { now, today } = useClock(active, events ?? NONE);
  const setting = useSettings((s) => s.vault?.weekStart);
  const weekStart = useMemo(() => getWeekStart(), [setting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Capture and New event start on the day being looked at.
  useEffect(() => {
    setChosenDay(day);
    return () => setChosenDay(null);
  }, [day]);
  useEffect(() => void preloadEvent(), []);

  // "Show it on the calendar", and what Search asks for by name.
  useEffect(() => {
    if (!active) return;
    const take = () => {
      const f = takeCalendarFocus();
      if (f) {
        setDay(f.day);
        if (f.eventId) void openEventOn(f.day, f.eventId);
      }
      const i = takeCalendarIntent();
      if (i?.kind === 'new') {
        if (i.day) setDay(i.day);
        newEvent(i.day);
      } else if (i?.kind === 'today') setDay(dayOf(new Date()));
      else if (i?.kind === 'goto') setOpen(true);
    };
    take();
    return onCalendarFocus(take);
  }, [active]);

  const colors = useMemo(() => {
    const out = new Map<string, DayColor[]>();
    const { from, to } = windowOf(day);
    for (const e of events ?? NONE) {
      if (!isPlan(e, eventsDb)) continue;
      const c = markOf(tint(e));
      for (const d of daysIn(e, from, to)) {
        const list = out.get(d) ?? [];
        if (!list.length) out.set(d, list);
        if (list.length < MARKS && !list.includes(c)) list.push(c);
      }
    }
    for (const e of events ?? NONE) if (isDayTask(e, eventsDb)) for (const d of daysIn(e, from, to)) if (!out.has(d)) out.set(d, ['quiet']);
    return out;
  }, [events, eventsDb, tint, day]);

  const choose = useCallback((d: string) => {
    setDay(d);
    scroller.current?.scrollTo({ top: 0 });
  }, []);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !open) return;
    const fold = () => el.scrollTop > 12 && setOpen(false);
    el.addEventListener('scroll', fold, { passive: true });
    return () => el.removeEventListener('scroll', fold);
  }, [open]);
  const list = useGlideWith(open);

  const month = dayText(day, { month: 'long' });
  return (
    <Screen
      title={`${month} ${day.slice(0, 4)}`}
      large
      scrollRef={scroller}
      actions={[{ label: 'New event', onPress: () => newEvent(day) }]}
      busy={!events && !error}
      hero={
        <div className="ph-cal-head">
          <button type="button" className="ph-cal-month" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {month} <span>{day.slice(0, 4)}</span>
            <ChevronDown size={18} strokeWidth={2} aria-hidden />
          </button>
          {open ? (
            <>
              <button type="button" className="ph-icon" aria-label="Month before" onClick={() => setDay(page(day, -1, 'month', today))}>
                <ChevronLeft size={22} strokeWidth={1.75} aria-hidden />
              </button>
              <button type="button" className="ph-icon" aria-label="Month after" onClick={() => setDay(page(day, 1, 'month', today))}>
                <ChevronRight size={22} strokeWidth={1.75} aria-hidden />
              </button>
            </>
          ) : null}
        </div>
      }
    >
      <Days day={day} today={today} weekStart={weekStart} open={open} colors={colors} onDay={choose} onOpen={setOpen} />
      <div ref={list} className="ph-cal-list" data-root={root ? '' : undefined}>
        {events ? (
          <Agenda key={day} day={day} today={today} now={now} events={events} eventsDb={eventsDb} tint={tint} onDay={choose} />
        ) : error ? (
          <Empty title="The calendar didn’t open" body={error} action={{ label: 'Try again', onPress: retry }} />
        ) : (
          <RowsLoading count={4} />
        )}
      </div>
    </Screen>
  );
}

interface AgendaProps {
  day: string;
  today: string;
  now: number;
  events: CalendarEvent[];
  eventsDb?: string;
  tint(e: CalendarEvent): string;
  onDay(day: string): void;
}

function Agenda({ day, today, now, events, eventsDb, tint, onDay }: AgendaProps) {
  const [all, setAll] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const rows = useMemo(() => dayRows(events, day, { eventsDb, now, today }), [events, day, eventsDb, now, today]);
  const current = currentOf(rows.timed, now)?.id;
  const row = (e: CalendarEvent) => <EventRow key={e.id} event={e} color={tint(e)} day={day} now={now} current={e.id === current} />;
  const count = rows.named.length + rows.folded.length + rows.earlier.length + rows.timed.length;
  const next = count ? null : nextPlan(events, day, eventsDb);
  const title = day === today ? 'Today' : day === shiftDay(today, 1) ? 'Tomorrow' : day === shiftDay(today, -1) ? 'Yesterday' : longDay(day);
  const folded = rows.named.length ? `${rows.folded.length} more all day` : `${rows.folded.length} all-day things`;
  return (
    <Section title={title} note={rows.holiday ?? undefined} action={day === today ? undefined : { label: 'Back to today', onPress: () => onDay(today) }}>
      {rows.named.map(row)}
      {all ? rows.folded.map(row) : null}
      {(rows.folded.length && !all) || (rows.earlier.length && !earlier) ? (
        <div className="ph-cal-folds">
          {rows.folded.length && !all ? (
            <button type="button" onClick={() => setAll(true)}>
              {folded}
            </button>
          ) : null}
          {rows.earlier.length && !earlier ? (
            <button type="button" onClick={() => setEarlier(true)}>
              {rows.earlier.length} earlier
            </button>
          ) : null}
        </div>
      ) : null}
      {earlier ? rows.earlier.map(row) : null}
      {rows.timed.map(row)}
      {count ? null : (
        <div className="ph-cal-empty">
          <p>Nothing planned</p>
          <button type="button" onClick={() => newEvent(day)}>
            Add an event
          </button>
        </div>
      )}
      {next ? (
        <>
          <h3 className="ph-cal-next">Next</h3>
          <Row
            leading={<Mark color={tint(next.e)} />}
            title={next.e.title || 'Untitled event'}
            detail={dayLabel(next.day, today)}
            onPress={() => {
              onDay(next.day);
              void openEvent(next.e);
            }}
          />
        </>
      ) : null}
    </Section>
  );
}
