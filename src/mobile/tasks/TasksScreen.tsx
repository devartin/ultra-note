/**
 * Tasks (calm plan §3): the list you live in. Three places and "More" for the rest and your own lists; it opens on the one
 * used last. A tick strikes the row, waits a moment and lets it go, with Undo.
 */
import { CalendarArrowUp, Check as CheckIcon, Ellipsis, Flag, Sunrise, Trash2 } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Id, RowDTO } from '@/backend/types';
import { read } from '@/features/lifeapps/cells';
import type { AppDb } from '@/features/lifeapps/data';
import { useLifeOsLists, useLifeOsToday, useTasksDb, useToday } from '@/features/lifeapps/views';
import { REGISTER } from '@/ui/motion/register';
import { useReducedMotionPref } from '@/ui/motion/useReducedEffects';
import { actionSheet, Check, Empty, Icon, openCapture, openSheet, Row, RowsLoading, Screen, Segments, VirtualList } from '../kit';
import { useRowWindow } from '../kit/useRowWindow';
import { phoneKv } from '../nav/bridge';
import { usePhoneNav } from '../nav/store';
import { deleteTask, doneCells, isDone, moveToNextWeek, moveToTomorrow, tickTask } from './actions';
import { emptyOf, isListKey, isMore, keyOfTab, moreLists, nameOf, ORDERED, queryOf, rowWhen, soonestFirst, summary, type ListKey } from './lists';
import './tasks.css';

const TaskDetail = lazy(() => import('./TaskDetail'));

/** kv `ui.phone`: the list used last. */
const LAST = 'taskList';
let last: ListKey | null = null;

/** The tick draws and the row is struck; then it goes. */
const LEAVE_MS = REGISTER.taskComplete.in + REGISTER.taskComplete.out;

function useList(tab: string | undefined, dueCount: number | null): [ListKey | null, (k: ListKey) => void] {
  const [key, setKey] = useState<ListKey | null>(() => keyOfTab(tab) ?? last);
  const [asked, setAsked] = useState(key !== null);
  const go = useCallback((k: ListKey) => {
    last = k;
    setKey(k);
    void phoneKv.set(LAST, k).catch(() => undefined);
  }, []);
  // A link to a list opens it, also when this screen is already there.
  const from = useRef(tab);
  useEffect(() => {
    if (from.current === tab) return;
    from.current = tab;
    const k = keyOfTab(tab);
    if (k) setKey(k);
  }, [tab]);
  useEffect(() => {
    if (key !== null) return;
    let live = true;
    phoneKv.get(LAST).then(
      (v) => {
        if (!live) return;
        if (isListKey(v)) {
          last = v;
          setKey(v);
        }
        setAsked(true);
      },
      () => live && setAsked(true),
    );
    return () => {
      live = false;
    };
  }, [key]);
  // The first time: Due, or the Inbox when nothing has a day.
  useEffect(() => {
    if (key === null && asked && dueCount !== null) setKey(dueCount ? 'due' : 'inbox');
  }, [key, asked, dueCount]);
  return [key, go];
}

export default function TasksScreen({ instanceId, tab }: { instanceId: Id; tab?: string }) {
  const today = useToday();
  const reduced = useReducedMotionPref();
  const busy = useRef(0);
  const hold = useCallback(() => busy.current, []);
  const { view } = useLifeOsToday(instanceId, today, hold);
  const { lists } = useLifeOsLists(instanceId);
  const db = useTasksDb(view?.tasksDatabaseId);
  const [key, setKey] = useList(tab, view ? view.overdue + view.dueToday + (view.byStatus.scheduled ?? 0) : null);
  const query = useMemo(() => (db && key ? { databaseId: db.id, override: queryOf(db, key, today) ?? undefined } : null), [db, key, today]);
  const w = useRowWindow(query, hold);
  // Every row of Due is read before it is put in order; what is longer than that keeps the order it comes in.
  const all = key === 'due' && w.total !== null && w.total <= ORDERED ? w.total : 0;
  const { ensureRange, rowAt, version } = w;
  useEffect(() => {
    if (all) ensureRange(0, all - 1);
  }, [all, ensureRange]);
  const order = useMemo(() => {
    if (!all || !db) return null;
    const rows = Array.from({ length: all }, (_, i) => rowAt(i));
    return rows.every((r): r is RowDTO => !!r) ? soonestFirst(rows, db) : null;
  }, [all, db, rowAt, version]); // eslint-disable-line react-hooks/exhaustive-deps -- `version` stands for the rows
  const at = useCallback((i: number) => rowAt(order ? (order[i] ?? i) : i), [rowAt, order]);
  const live = useRef({ w, db, today });
  live.current = { w, db, today };

  const more = useCallback(
    () =>
      actionSheet({
        title: 'Lists',
        actions: moreLists(view, lists).map((l) => ({ label: l.label, detail: l.count ? String(l.count) : undefined, on: l.key === key, onPress: () => setKey(l.key) })),
      }),
    [view, lists, key, setKey],
  );
  // "Lists" from Search or a link: the names, at once.
  useEffect(() => {
    if (tab === 'lists' && view && lists) more();
  }, [tab, !!view && !!lists]); // eslint-disable-line react-hooks/exhaustive-deps

  const tick = useCallback(
    (row: RowDTO, done: boolean) => {
      const { w: list, db: d } = live.current;
      if (!d) return;
      const wait = reduced ? 0 : LEAVE_MS;
      busy.current = performance.now() + wait;
      const cells = doneCells(row, d, done);
      const values = { ...row.values };
      for (const [id, v] of Object.entries(cells)) {
        if (v) values[id] = v;
        else delete values[id];
      }
      list.patch(row.id, (r) => ({ ...r, values }));
      tickTask(row, d, done).then(
        () => window.setTimeout(() => live.current.w.drop(row.id), Math.max(0, busy.current - performance.now())),
        () => void live.current.w.refresh(),
      );
    },
    [reduced],
  );
  const render = useCallback((row: RowDTO) => (db ? <TaskRow row={row} db={db} today={today} onTick={tick} /> : null), [db, today, tick]);

  if (view && !view.tasksDatabaseId)
    return (
      <Screen title="Tasks">
        <Empty title="Your tasks are missing" body="The list of tasks was deleted or moved to Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }) }} />
      </Screen>
    );
  const none = key && w.total === 0 ? emptyOf(key) : null;
  return (
    <Screen
      title="Tasks"
      subtitle={summary(view) || undefined}
      actions={[
        {
          icon: Ellipsis,
          label: 'More',
          onPress: () =>
            actionSheet({
              actions: [
                { label: 'New task', onPress: () => openCapture('todo') },
                { label: 'Calendar', onPress: () => usePhoneNav.getState().open({ t: 'calendar' }) },
                ...(view?.tasksDatabaseId ? [{ label: 'Open as records', onPress: () => usePhoneNav.getState().open({ t: 'db', id: view.tasksDatabaseId as Id }) }] : []),
              ],
              note: 'On your Mac: weekly review, tune up',
            }),
        },
      ]}
      onPullSearch={() => usePhoneNav.getState().open({ t: 'search' })}
      busy={!key || w.total === null}
    >
      <Segments
        label="List"
        value={key}
        onChange={setKey}
        options={[
          { value: 'due', label: 'Due' },
          { value: 'inbox', label: 'Inbox', count: view?.inbox },
          { value: 'next', label: 'Next' },
        ]}
        menu={{ label: key && isMore(key) ? nameOf(key, lists) : 'More', on: !!key && isMore(key), onPress: more }}
      />
      {none ? (
        <Empty title={none.title} body={none.body} action={key === 'done' || key?.startsWith('list:') ? undefined : { label: 'New task', onPress: () => openCapture('todo') }} />
      ) : w.total === null || !db ? (
        <RowsLoading count={8} />
      ) : (
        <VirtualList key={key} count={w.total} at={at} keyOf={idOf} rowHeight={50} onRange={all ? NOTHING : w.ensureRange} render={render} />
      )}
    </Screen>
  );
}
const idOf = (r: RowDTO) => r.id;
const NOTHING = () => undefined;

const TaskRow = memo(function TaskRow({ row, db, today, onTick }: { row: RowDTO; db: AppDb; today: string; onTick(row: RowDTO, done: boolean): void }) {
  const title = read.text(row, db.p('task.title')) || 'Untitled task';
  const done = isDone(row, db);
  const when = rowWhen(row, db, today);
  const p = read.opt(row, db.p('task.priority'));
  const first = !done && (p?.id === 'p1' || /^1\b/.test(p?.name ?? ''));
  return (
    <Row
      leading={<Check checked={done} onChange={(v) => onTick(row, v)} label={title} />}
      title={title}
      detail={
        first ? (
          <span className="ph-tasks-first">
            <Icon icon={Flag} size={14} />
            <span className="ph-sr">High priority</span>
            {when?.text}
          </span>
        ) : (
          when?.text
        )
      }
      detailTone={when?.late ? 'now' : undefined}
      struck={done}
      onPress={() =>
        openSheet((close) => (
          <Suspense fallback={null}>
            <TaskDetail rowId={row.id} variant="sheet" onClose={close} />
          </Suspense>
        ))
      }
      leadingSwipe={{ label: done ? 'Not done' : 'Done', icon: CheckIcon, onAction: () => onTick(row, !done) }}
      trailingSwipe={[
        ...(done ? [] : [{ label: 'Tomorrow', icon: Sunrise, onAction: () => void moveToTomorrow(row, db, today) }]),
        { label: 'Delete', icon: Trash2, tone: 'danger' as const, onAction: () => void deleteTask(row.id) },
      ]}
      menu={done ? undefined : [{ label: 'Next week', icon: CalendarArrowUp, onPress: () => void moveToNextWeek(row, db, today) }]}
    />
  );
});
