/**
 * What Today reads besides Home's own hooks (`features/home`): which parts are switched off, Money's one figure, and the
 * colour of each event. Home's settings and today's ticks live in the workspace (kv `ui.home`), so the Mac and the iPhone
 * agree on them. Nothing here brings Home's screen, its menus or the charts with it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { firstReadKey, takeFirstRead } from '@/app/firstReads';
import { api } from '@/backend';
import type { CalendarEvent, FinanceGlance, FinanceOverview, Id } from '@/backend/types';
import { eventsDbOf, tintOf, type CalPrefs } from '@/features/calendar/prefs';
import { isNewWorkspace } from '@/features/home/checklist';
import { marksOf, saveMarks, withMark, type DoneMarks } from '@/features/home/doneMarks';
import { HOME_NS, readFirstRun, type FirstRunReads } from '@/features/home/prime';
import { useDbEvents, useInstanceDbIds } from '@/features/lifeapps/data';
import { dayWords } from '../tasks/dayWords';
import { requestIdle } from '@/lib/idle';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';

/** The parts of Today that can be put away. The list and the day strip are Today itself. */
export const PARTS = ['habits', 'money', 'recent'] as const;
export type Part = (typeof PARTS)[number];
export const PART_NAME: Record<Part, string> = { habits: 'Habits', money: 'Money', recent: 'Recent' };

export interface TodayPrefs {
  /** Home's blocks that are put away, by their names on the Mac. */
  hidden: ReadonlySet<string>;
  marks: unknown;
  /** Made by first run, as opposed to brought from a Mac. */
  isNew: boolean;
}

/** One copy for Today and its "Show on Today" sheet. Locking reloads the page, so it never outlives a workspace. */
const usePrefs = create<{ prefs: TodayPrefs | null }>(() => ({ prefs: null }));
let asked: Id | undefined | null = null;

function loadPrefs(ws: Id | undefined): void {
  if (asked === ws) return;
  asked = ws;
  usePrefs.setState({ prefs: null });
  const put = (p: TodayPrefs) => asked === ws && usePrefs.setState({ prefs: p });
  (takeFirstRead<FirstRunReads>(firstReadKey.firstRun()) ?? readFirstRun()).then(
    ({ home, onboarding }) => put({ hidden: new Set(Array.isArray(home.hidden) ? home.hidden.filter((x): x is string => typeof x === 'string') : []), marks: home.done ?? null, isNew: isNewWorkspace(onboarding) }),
    () => put({ hidden: new Set(), marks: null, isNew: false }),
  );
}

function showPart(part: Part, shown: boolean): void {
  const { prefs } = usePrefs.getState();
  if (!prefs) return;
  const hidden = new Set(prefs.hidden);
  if (shown) hidden.delete(part);
  else hidden.add(part);
  usePrefs.setState({ prefs: { ...prefs, hidden } });
  void api.kv.set({ ns: HOME_NS, key: 'hidden', value: [...hidden] }).catch(() => undefined);
}

export function useTodayPrefs(): [TodayPrefs | null, typeof showPart] {
  const ws = useWorkspace((s) => s.workspace?.id);
  useEffect(() => loadPrefs(ws), [ws]);
  return [usePrefs((s) => s.prefs), showPart];
}

/** Today's ticks (`features/home/doneMarks`): what was stored when Today opened, then what is ticked here. */
export function useMarks(today: string, stored: unknown): [DoneMarks, (key: string, title: string, done: boolean) => void] {
  const [own, setOwn] = useState<{ day: string; marks: DoneMarks } | null>(null);
  const marks = useMemo(() => (own?.day === today ? own.marks : marksOf(stored, today)), [own, stored, today]);
  const last = useRef(marks);
  last.current = marks;
  const mark = useCallback(
    (key: string, title: string, done: boolean) => {
      const next = withMark(last.current, key, done ? { at: Date.now(), title } : null);
      last.current = next;
      setOwn({ day: today, marks: next });
      saveMarks(today, next);
    },
    [today],
  );
  return [marks, mark];
}

/** The colour name of an event, as the Calendar draws it. */
export function useTint(events: readonly CalendarEvent[] | null): (e: CalendarEvent) => string {
  const ws = useWorkspace((s) => s.workspace?.id);
  const [prefs, setPrefs] = useState<CalPrefs>({});
  const any = !!events?.length;
  // Asked with the events: a colour chosen in the Calendar is right the next time something on the day changes.
  useEffect(() => {
    if (!any) return;
    let live = true;
    api.kv.get({ ns: 'ui.calendar', key: 'prefs' }).then(
      (v) => live && v && typeof v === 'object' && setPrefs(v as CalPrefs),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [any, events]);
  return useMemo(() => {
    const own = eventsDbOf(prefs, ws, (id) => useTree.getState().byId.has(id));
    return (e) => tintOf(e, { colors: prefs.colors }, own);
  }, [prefs, ws]);
}

export interface Glance {
  instanceId: Id;
  g: FinanceGlance;
}

/** `finance_glance`, the figure Home shows. `undefined` without Money or when it could not be read, `null` while loading. */
export function useGlance(today: string, wanted: boolean): Glance | null | undefined {
  const id = useWorkspace((s) => s.lifeapps.find((a) => a.appId === 'money-hq' && !a.detached)?.id);
  const [state, setState] = useState<{ id: Id; g: FinanceGlance | null } | null>(null);
  const seq = useRef(0);
  const load = useCallback(
    (fresh: boolean) => {
      if (!id || !wanted) return;
      const n = ++seq.current;
      void ((fresh ? undefined : takeFirstRead<FinanceGlance>(firstReadKey.glance(id))) ?? api.finance.glance({ instanceId: id, fresh })).then(
        (g) => {
          if (n !== seq.current) return;
          setState({ id, g });
          if (g.stale) requestIdle(() => load(true), { timeout: 1500 });
        },
        () => n === seq.current && setState((was) => (was?.id === id && was.g ? was : { id, g: null })),
      );
    },
    [id, wanted],
  );
  useEffect(() => load(false), [load, today]);
  useDbEvents(useInstanceDbIds(id ?? null), () => load(true), 300);
  return useMemo(() => {
    if (!id || !wanted) return undefined;
    if (state?.id !== id) return null;
    return state.g ? { instanceId: id, g: state.g } : undefined;
  }, [id, wanted, state]);
}

/** The task that comes after today: said under a day that asks for nothing. */
export interface Later {
  id: Id;
  title: string;
  /** "Tomorrow 3:00 PM", "Fri, Dec 4". */
  when: string;
}

/**
 * The next open task with a day, and whether there is any open task at all. Asked only while today's own list is empty;
 * `null` until it is known.
 */
export function useLater(instanceId: Id | undefined, today: string, wanted: boolean): { next: Later | null; open: number } | null {
  const [state, setState] = useState<{ key: string; v: { next: Later | null; open: number } } | null>(null);
  const seq = useRef(0);
  const key = `${instanceId} ${today}`;
  const load = useCallback(() => {
    if (!instanceId || !wanted) return;
    const n = ++seq.current;
    void import('../tasks/next')
      .then((m) => m.nextTask(instanceId, today))
      .catch(() => ({ next: null, open: 0 }))
      .then((v) => n === seq.current && setState({ key, v: { open: v.open, next: v.next && { id: v.next.id, title: v.next.title, when: dayWords(v.next.day, v.next.at, today) } } }));
  }, [instanceId, today, wanted, key]);
  useEffect(load, [load]);
  useDbEvents(useInstanceDbIds(wanted && instanceId ? instanceId : null), load, 200);
  if (!instanceId || !wanted) return NOTHING_LATER;
  return state?.key === key ? state.v : null;
}
const NOTHING_LATER = { next: null, open: 0 };

/** This month by category, for the bar under the figure: asked once the screen stands still, never waited for. */
export function useMonth(glance: Glance | null | undefined): FinanceOverview | null {
  const [ov, setOv] = useState<{ of: FinanceGlance; v: FinanceOverview } | null>(null);
  const g = glance?.g;
  const id = glance?.instanceId;
  useEffect(() => {
    if (!g || !id || g.left === undefined) return;
    let live = true;
    requestIdle(
      () => {
        if (live) void api.finance.overview({ instanceId: id, month: g.month }).then((v) => live && setOv({ of: g, v }), () => undefined);
      },
      { timeout: 1200 },
    );
    return () => {
      live = false;
    };
  }, [g, id]);
  return ov?.v ?? null;
}
