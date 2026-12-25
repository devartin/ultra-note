/**
 * Today: what now? (calm plan §3, LOOK.md). The date, one sentence worked out from the day, the day strip, then one list of
 * events and tasks in time order; under it the habits as keys and Money as one figure. The rules are Home's
 * (`features/home`): the same list, the same sentence, the same ticks. How many rows show at rest depends on the iPhone
 * (rowCap.ts), so the habits are always in the first screenful.
 */
import { BookOpen, CalendarArrowUp, CalendarDays, Check as CheckIcon, CheckCheck, ChevronDown, Ellipsis, LayoutGrid, ListChecks, NotebookPen, Search, Sunrise, Trash2 } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CalendarEvent, HabitView } from '@/backend/types';
import { openTodayNote } from '@/app/commands';
import { clockText } from '@/features/calendar/clock';
import { isHoliday, useDayClock, useTodayEvents, useTomorrowFirst } from '@/features/home/data';
import { dayAfter, EVENING_HOUR } from '@/features/home/hours';
import { statusFor, timeWord } from '@/features/home/status';
import { inOrder, moreLabel, type ListItem } from '@/features/home/today';
import type { TaskItem } from '@/features/home/TodayList';
import { useLastLoaded, useTodayItems } from '@/features/home/todayItems';
import { useStableNow } from '@/features/lifeapps/data';
import { isDone } from '@/features/lifeapps/habits';
import { dayText, toDate, zonedDay } from '@/lib/dates';
import { usePrivacy } from '@/stores/privacy';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { DayStrip, type DaySpan } from '@/ui/day';
import { HELD_ORDER_TIMINGS } from '@/ui/motion/heldOrder';
import { useHeldOrder } from '@/ui/motion/useHeldOrder';
import { actionSheet, Check, Icon, Mark, MoreRow, openCapture, openSheet, Row, RowsLoading, Screen, Section, useTypeScale } from '../kit';
import { openEvent } from '../calendar/openEvent';
import { markOf } from '../calendar/model';
import { useHabits, useHabitsApp } from '../habits/data';
import { useScreen } from '../nav/screenContext';
import { usePhoneNav } from '../nav/store';
import { newDocument } from '../browse/create';
import { later, offer } from '../tasks/offer';
import { BudgetRow } from './BudgetRow';
import { useGlance, useLater, useMarks, useTint, useTodayPrefs, type Later } from './data';
import { openParts } from './parts';
import { rowCap, rowsAtRest } from './rowCap';
import { AddHabitRow, TodayHabits } from './TodayHabits';
import { useNotice } from './TodayNotice';
import { TodayRecent } from './TodayRecent';
import './today.css';

const TaskDetail = lazy(() => import('../tasks/TaskDetail'));
/** With the money arithmetic and formats: it follows the list, which does not wait for it. */
const TodayMoney = lazy(() => import('./TodayMoney'));

interface EventItem extends ListItem {
  kind: 'event';
  /** One event, or all of the day's all-day ones behind one row. */
  events: CalendarEvent[];
}
type Item = EventItem | TaskItem;
const keyOf = (i: Item) => i.key;

const span = (e: CalendarEvent) => ({ title: e.title || 'Untitled event', start: Date.parse(e.start), end: Date.parse(e.end) });
/** The apps that have something to say here. */
const APPS = new Set(['life-os', 'habits', 'money-hq']);
const NO_HABITS: HabitView[] = [];
/** A workspace with nothing in it yet: the first steps of its apps stand under this. */
const FIRST = { lead: 'Nothing planned yet.', then: 'Start with one thing below.' };
const NONE: ReadonlySet<string> = new Set();
/** What was opened stays open until the app is started again. */
const opened = { list: false, allDay: false };

export default function TodayScreen() {
  const { active } = useScreen();
  const base = useStableNow(30_000);
  const today = zonedDay(base);
  const [prefs] = useTodayPrefs();
  const [marks, mark] = useMarks(today, prefs?.marks);
  const events = useTodayEvents(today);
  const tint = useTint(events);
  const tasks = useTodayItems(today, mark);
  const habitsApp = useHabitsApp();
  const app = useHabits(habitsApp, 0);
  // Undefined without Habits (or without its tables: the app itself offers to bring them back), null while loading.
  const view = app.view;
  const habits = useLastLoaded(
    useMemo(() => {
      if (!habitsApp) return undefined;
      if (!view) return null;
      return view.habitsDatabaseId && view.logDatabaseId ? { instanceId: habitsApp, due: view.habits.filter((h) => h.due), total: view.habits.length } : undefined;
    }, [habitsApp, view]),
  );
  const { toggle } = app;
  const tickHabit = useCallback(
    (h: HabitView) => {
      mark(h.id, h.name, !isDone(h.today));
      toggle(h, today, h.today);
    },
    [mark, toggle, today],
  );
  const showMoney = !!prefs && !prefs.hidden.has('money');
  const glance = useGlance(today, showMoney);
  const after = useLater(tasks?.app, today, !!tasks && !tasks.items.length);
  // Asked with the first screen only: when the last task is ticked the rest stands where it is.
  const settled = useRef(false);
  if (after !== null) settled.current = true;
  const ready = !!events && !!tasks && habits !== null && !!prefs && settled.current;
  const own = useTree((s) => (prefs?.isNew ? ownPages(s.byId.values()) : 99));
  const wrote = useTree((s) => !!prefs?.isNew && hasNote(s.byId.values()));
  const notice = useNotice({ active: active && ready, fresh: !!prefs?.isNew && own < 3 });

  // ── the day: what is listed, drawn and said
  const holiday = useMemo(() => events?.find(isHoliday)?.title ?? null, [events]);
  const ids = tasks?.ids;
  const listed = useMemo(() => (events ?? []).filter((e) => !isHoliday(e) && !(e.source === 'db' && e.link?.t === 'row' && ids?.has(e.link.id))), [events, ids]);
  const timed = useMemo(() => listed.filter((e) => !e.allDay), [listed]);
  const strip = useMemo((): DaySpan[] => timed.map((e) => ({ id: e.id, ...span(e), color: tint(e) })), [timed, tint]);
  const due = habits?.due ?? NO_HABITS;
  const open = tasks?.items.filter((t) => !t.checked) ?? [];
  const late = open.filter((t) => t.late).length;
  const habitsLeft = due.filter((h) => !isDone(h.today)).length;
  const finished = Object.keys(marks).length + due.filter((h) => isDone(h.today) && !(h.id in marks)).length;
  // "All done" is about what was on the list, and not while a habit still waits.
  const tasksDone = habitsLeft === 0 && Object.keys(marks).some((id) => !due.some((h) => h.id === id));
  const dayOver = ready && base.getHours() >= EVENING_HOUR && !strip.some((s) => s.end > base.getTime());
  const next = useTomorrowFirst(today, dayOver && active);
  const from = toDate(today).getTime();
  const to = toDate(dayAfter(today)).getTime();
  const sentence = (now: number) => statusFor({ now, from, to, events: strip, due: open.length - late + (tasks?.beyond ?? 0), late, habitsLeft, finished, tomorrow: next && span(next), fresh: false });
  const now = useDayClock(base, (t) => (ready && active ? sentence(t).changesAt : null));
  const said = sentence(now);
  // Money has something to say, a page was written, a task waits for another day: that is a beginning.
  const spent = !!glance && (glance.g.left !== undefined || Number(glance.g.spent ?? 0) > 0 || glance.g.toReview > 0);
  const begun = own > 0 || wrote || spent || !!after?.open;
  const nothing = ready && !!prefs.isNew && !strip.length && !tasks.items.length && !finished && !(habits?.total ?? 0) && !begun;
  const noApps = useWorkspace((s) => !s.lifeapps.some((a) => !a.detached && APPS.has(a.appId)));
  const { lead, then } = nothing ? FIRST : said;

  // An event of the strip opens itself; anywhere else on it opens the day.
  const hit = useRef(false);
  const openSpan = useCallback(
    (id: string) => {
      hit.current = true;
      const e = timed.find((x) => x.id === id);
      if (e) void openEvent(e);
    },
    [timed],
  );

  // ── the list
  const items = useMemo((): Item[] => {
    const allDay = listed.filter((e) => e.allDay);
    // What is happening now is `added`: in sight however few rows there are.
    const rows: EventItem[] = timed.filter((e) => Date.parse(e.end) > now).map((e) => ({ key: `event:${e.id}`, kind: 'event', at: Date.parse(e.start), added: Date.parse(e.start) <= now, events: [e] }));
    const list = inOrder<Item>([...rows, ...(tasks?.items ?? [])]);
    if (!allDay.length) return list;
    // The day's backdrop comes after what has a time and what is late, before what is only due.
    const at = list.findIndex((i) => i.checked || (i.at === null && !i.late));
    list.splice(at < 0 ? list.length : at, 0, { key: 'event:all-day', kind: 'event', at: null, events: allDay });
    return list;
  }, [listed, timed, tasks, now]);
  const showHabits = !!habits && !!prefs && !prefs.hidden.has('habits');
  const cap = useCap({ habits: showHabits, money: showMoney && !!glance, notice: !!notice });

  const more = () =>
    actionSheet({
      actions: [
        { label: 'Today’s note', onPress: () => void openTodayNote().catch((e) => notify.fromError(e, 'Couldn’t open today’s note')) },
        { label: 'Calendar', onPress: () => usePhoneNav.getState().open({ t: 'calendar' }) },
        { label: usePrivacy.getState().hidden ? 'Show numbers' : 'Hide numbers', onPress: () => usePrivacy.getState().toggleHidden() },
        { label: 'Show on Today', onPress: openParts },
        { label: 'Settings', onPress: () => usePhoneNav.getState().open({ t: 'settings', section: '' }) },
      ],
    });
  const search = () => usePhoneNav.getState().open({ t: 'search' });

  return (
    <Screen
      title="Today"
      lead={
        <>
          <b>{dayText(today, holiday ? { weekday: 'long', month: 'short', day: 'numeric' } : { weekday: 'long', month: 'long', day: 'numeric' })}</b>
          {holiday ? `, ${holiday}` : ''}
        </>
      }
      hero={
        <p className="ph-today-say" data-ready={ready ? '' : undefined}>
          {ready ? (
            <>
              {lead} {then ? <span>{then}</span> : null}
            </>
          ) : (
            '\u00a0'
          )}
        </p>
      }
      actions={[
        { icon: Search, label: 'Search', onPress: search },
        { icon: Ellipsis, label: 'More', onPress: more },
      ]}
      onPullSearch={search}
      busy={!ready}
    >
      {ready ? (
        <>
          <div
            className="ph-today-strip"
            onClick={(e) => {
              const well = (e.target as Element).closest('.day-well');
              if (well && !hit.current) usePhoneNav.getState().open({ t: 'calendar' });
              hit.current = false;
            }}
          >
            <DayStrip size="phone" day={today} now={now} events={strip} onOpen={openSpan} />
          </div>
          {notice}
          {nothing ? (
            <Section>
              <Row leading={<Icon icon={tasks.app ? ListChecks : NotebookPen} />} title={tasks.app ? 'Add your first task' : 'Write a note'} chevron onPress={() => openCapture(tasks.app ? 'todo' : 'note')} />
              {habits ? <AddHabitRow /> : null}
              {tasks.app ? <Row leading={<Icon icon={NotebookPen} />} title="Write your first note" chevron onPress={() => void newDocument()} /> : null}
              {glance && glance.g.left === undefined ? <BudgetRow instanceId={glance.instanceId} /> : null}
              {noApps ? <Row leading={<Icon icon={LayoutGrid} />} title="Add Tasks, Habits or Money" chevron onPress={() => usePhoneNav.getState().open({ t: 'lifeapps' })} /> : null}
              <TourRow />
            </Section>
          ) : (
            <>
              <TodayList items={items} beyond={tasks.beyond} hasTasks={!!tasks.app} cap={cap} now={now} today={today} tint={tint} done={tasksDone} later={after?.next ?? null} />
              {showHabits ? <TodayHabits {...habits} toggle={tickHabit} /> : null}
              {showMoney && glance ? (
                <Suspense fallback={null}>
                  <TodayMoney glance={glance} today={today} />
                </Suspense>
              ) : null}
              {prefs.hidden.has('recent') ? null : <TodayRecent />}
            </>
          )}
        </>
      ) : (
        <RowsLoading count={5} />
      )}
    </Screen>
  );
}

/** Pages at the top that the person made: not the tour, not an app's, not the notes of a day. */
const GIVEN = new Set(['Getting Started', 'Journal']);
function ownPages(pages: Iterable<{ kind: string; title: string; parentId?: string | null; appInstanceId?: string | null; deletedAt?: unknown; flags: { template?: boolean } }>): number {
  let n = 0;
  for (const p of pages) if (!p.parentId && !p.deletedAt && !p.appInstanceId && !p.flags.template && p.kind !== 'app' && !GIVEN.has(p.title)) n++;
  return n;
}

/** Something was written into the note of a day: the Journal has pages. */
function hasNote(pages: Iterable<{ id: string; title: string; parentId?: string | null; deletedAt?: unknown }>): boolean {
  const parents = new Set<string>();
  const journals = new Set<string>();
  for (const p of pages) {
    if (p.deletedAt) continue;
    if (p.parentId) parents.add(p.parentId);
    else if (p.title === 'Journal') journals.add(p.id);
  }
  return [...journals].some((id) => parents.has(id));
}

/** Rows at rest: from the height of the scroller, read when the screen is laid out and when the iPhone turns. */
function useCap(o: { habits: boolean; money: boolean; notice: boolean }): number {
  const scale = useTypeScale();
  const [height, setHeight] = useState(700);
  useLayoutEffect(() => {
    const read = () => {
      const el = document.querySelector<HTMLElement>('.ph-tab[data-active] .ph-screen');
      // Behind the keyboard the screen is short for a moment: that is not its height.
      if (el && !document.documentElement.hasAttribute('data-kb')) setHeight(el.clientHeight - parseFloat(getComputedStyle(el).paddingTop) - parseFloat(getComputedStyle(el).paddingBottom));
    };
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return rowCap({ height, scale, ...o });
}

interface ListProps {
  items: readonly Item[];
  beyond: number;
  hasTasks: boolean;
  cap: number;
  now: number;
  today: string;
  tint(e: CalendarEvent): string;
  /** Something of the list was finished, and nothing else waits today. */
  done: boolean;
  later: Later | null;
}

const TodayList = memo(function TodayList({ items, beyond, hasTasks, cap, now, today, tint, done, later: next }: ListProps) {
  const [open, setOpen] = useState(opened.list);
  const [allDay, setAllDay] = useState(opened.allDay);
  // A ticked row keeps its place while its tick draws, leaves, and only then do the others move up (ui/motion/heldOrder.ts).
  const order = useHeldOrder(items, keyOf);
  const all = order.items ?? [];
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NONE);
  const rest = rowsAtRest(all, ticked, cap);
  const rows = open ? all : rest.rows;
  // Of the events that are on, the one raised row is the one the sentence counts down: it ends first.
  const on = rows.flatMap((i) => (i.kind === 'event' && i.added ? i.events : []));
  const current = on.reduce<CalendarEvent | null>((a, b) => (a && Date.parse(a.end) <= Date.parse(b.end) ? a : b), null)?.id;
  const label = open ? null : moreWords(moreLabel(rest, beyond), all.find((i) => !rest.rows.includes(i) && i.at !== null && i.at > now)?.at ?? null, now);
  const touch = useRef(order.touch);
  touch.current = order.touch;
  const tick = useCallback((t: TaskItem, v: boolean) => {
    touch.current(t.key);
    setTicked((s) => new Set(s).add(t.key));
    // Once it has left, what comes next takes its place at rest; "2 done" and the toast still have it.
    window.setTimeout(() => setTicked((s) => new Set([...s].filter((k) => k !== t.key))), HELD_ORDER_TIMINGS.holdMs + HELD_ORDER_TIMINGS.leaveMs);
    t.toggle(v);
    if (v) offer('Done');
  }, []);

  if (!all.length)
    return (
      <Section>
        {done && hasTasks ? (
          <p className="ph-today-done">
            <CheckCheck size={20} strokeWidth={1.75} aria-hidden />
            All done for today
          </p>
        ) : (
          <div className="ph-today-empty">
            <p>Nothing due today</p>
            <button type="button" onClick={() => openCapture('todo')}>
              {hasTasks ? 'Add a task' : 'Add a to-do'}
            </button>
          </div>
        )}
        {next ? <Row leading={<Icon icon={CalendarDays} />} title={next.title} detail={next.when} onPress={() => openTask(next.id)} /> : null}
      </Section>
    );
  const more = () => {
    if (beyond && rest.rows.length === all.length) return usePhoneNav.getState().select('tasks');
    opened.list = true;
    setOpen(true);
  };
  return (
    <section className="ph-section" data-plain="">
      <ul className="ph-rows" ref={order.listRef} aria-label="Today">
        {rows.map((item) => (
          <li key={item.key} data-key={item.key}>
            {item.kind === 'task' ? (
              <TaskRow t={item} today={today} onTick={tick} />
            ) : item.events.length > 1 && !allDay ? (
              <Row
                leading={<Mark color={markOf(tint(item.events[0]))} />}
                title={`${item.events.length} all-day events`}
                trailing={<ChevronDown size={18} strokeWidth={1.75} aria-hidden />}
                onPress={() => {
                  opened.allDay = true;
                  setAllDay(true);
                }}
              />
            ) : (
              item.events.map((e) => <EventRow key={e.id} e={e} color={tint(e)} now={now} current={e.id === current} />)
            )}
          </li>
        ))}
      </ul>
      {label ? <MoreRow onPress={more}>{label}</MoreRow> : null}
      {open && beyond ? <MoreRow onPress={() => usePhoneNav.getState().select('tasks')}>{beyond} more in Tasks</MoreRow> : null}
    </section>
  );
});

/** "10 more, next at 4:00": what is under the fold, and when it matters. */
const moreWords = (label: string | null, at: number | null, now: number): string | null => (label && at !== null && label.endsWith('more') ? `${label}, next at ${timeWord(at, now)}` : label);

const openTask = (id: string) =>
  openSheet((close) => (
    <Suspense fallback={null}>
      <TaskDetail rowId={id} variant="sheet" onClose={close} />
    </Suspense>
  ));

function EventRow({ e, color, now, current }: { e: CalendarEvent; color: string; now: number; current: boolean }) {
  const end = Date.parse(e.end);
  const live = !e.allDay && Date.parse(e.start) <= now && end > now;
  return (
    <Row
      leading={<Mark color={markOf(color)} />}
      title={e.title || 'Untitled event'}
      detail={e.allDay ? 'All day' : live ? `until ${timeWord(end, now)}` : clockText(e.start)}
      current={current}
      onPress={() => void openEvent(e)}
    />
  );
}

const TaskRow = memo(function TaskRow({ t, today, onTick }: { t: TaskItem; today: string; onTick(t: TaskItem, v: boolean): void }) {
  const note = t.key.startsWith('note:');
  const press = () => (note ? t.open() : openTask(t.key));
  return (
    <Row
      leading={<Check checked={!!t.checked} onChange={(v) => onTick(t, v)} label={t.title} />}
      title={t.title}
      detail={t.when || t.note || undefined}
      detailTone={t.late && !t.checked ? 'now' : undefined}
      struck={t.checked}
      onPress={press}
      leadingSwipe={t.checked ? undefined : { label: 'Done', icon: CheckIcon, onAction: () => onTick(t, true) }}
      trailingSwipe={
        note || t.checked
          ? undefined
          : [
              { label: 'Tomorrow', icon: Sunrise, onAction: () => later.tomorrow(t.key, today) },
              { label: 'Delete', icon: Trash2, tone: 'danger', onAction: () => later.remove(t.key) },
            ]
      }
      menu={note || t.checked ? undefined : [{ label: 'Next week', icon: CalendarArrowUp, onPress: () => later.nextWeek(t.key, today) }]}
    />
  );
});

/** The Getting Started page, while it is there. */
function TourRow() {
  const id = useTree((s) => [...s.byId.values()].find((p) => p.title === 'Getting Started' && !p.parentId && !p.deletedAt)?.id);
  return id ? <Row leading={<Icon icon={BookOpen} />} title="See how it works" chevron onPress={() => usePhoneNav.getState().open({ t: 'page', id })} /> : null;
}
