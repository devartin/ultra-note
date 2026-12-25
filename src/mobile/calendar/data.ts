/**
 * The Calendar's data on the phone: the events around the chosen day, what the person set on the Calendar (hidden
 * calendars, colours, their own Events database) and the clock. Rules and storage are the desktop's
 * (features/calendar); what is loaded stays while the next answer comes, so nothing blinks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, listen } from '@/backend';
import type { CalendarEvent, Id } from '@/backend/types';
import { databaseTints, eventsDbOf, kindOf, sourceKey, tintOf, withEventsDb, type CalPrefs, type Tints } from '@/features/calendar/prefs';
import { inWorkspace, useDatedDatabases } from '@/features/calendar/sources';
import { dayOf, shiftDay } from '@/features/calendar/when';
import { feedsCalendar, nextAgendaChange } from '@/features/home/data';
import { keepCalendarTables, useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { windowOf } from './model';

const PREFS = { ns: 'ui.calendar', key: 'prefs' } as const;

export const readPrefs = async (): Promise<CalPrefs> => {
  const prefs = ((await api.kv.get(PREFS)) as CalPrefs | null) ?? {};
  // The table your events are in is not one of your documents (Browse asks stores/tree.ts).
  keepCalendarTables(prefs);
  return prefs;
};
/** Changes the stored record as it is now; what the desktop keeps in it stays. */
export async function changePrefs(change: (p: CalPrefs) => CalPrefs): Promise<CalPrefs> {
  const next = change(await readPrefs());
  await api.kv.set({ ...PREFS, value: next });
  return next;
}

/** The open workspace's own Events database, if there is one yet. */
export const ownEventsDb = (prefs: CalPrefs): Id | undefined => eventsDbOf(prefs, useWorkspace.getState().workspace?.id, (id) => useTree.getState().byId.has(id));

/** Remembers a new Events database, and shows it if it was switched off: what was just added is in sight. */
export const keepEventsDb = (workspaceId: Id, id: Id): Promise<CalPrefs> =>
  changePrefs((p) => {
    const next = eventsDbOf(p, workspaceId, (x) => x === id) === id ? p : withEventsDb(p, workspaceId, id);
    return next.hidden?.includes(`db:${id}`) ? { ...next, hidden: next.hidden.filter((k) => k !== `db:${id}`) } : next;
  });

interface Loaded {
  workspaceId?: Id;
  from: string;
  to: string;
  list: CalendarEvent[];
  prefs: CalPrefs;
}
/** The last answer, for coming back: the screen is there at once and catches up. */
let last: Loaded | null = null;

export interface CalendarData {
  /** Events of the calendars that are switched on; null until the chosen day is loaded. */
  events: CalendarEvent[] | null;
  eventsDb?: Id;
  tint: (e: CalendarEvent) => string;
  error: string | null;
  retry: () => void;
}

/** Changes that come in a burst (an import) are one read. */
const SETTLE_MS = 200;

export function useCalendarData(day: string, active: boolean): CalendarData {
  const ws = useWorkspace((s) => s.workspace?.id);
  const byId = useTree((s) => s.byId);
  const treeLoaded = useTree((s) => s.workspaceId !== null);
  const [got, setGot] = useState<Loaded | null>(() => (last && last.workspaceId === ws ? last : null));
  const [error, setError] = useState<string | null>(null);
  const { from, to } = useMemo(() => windowOf(day), [day]);
  const seq = useRef(0);
  /** Something changed while another screen was in front. */
  const stale = useRef(true);
  const front = useRef(active);
  front.current = active;

  const load = useCallback(async () => {
    const n = ++seq.current;
    stale.current = false;
    try {
      const [list, prefs] = await Promise.all([api.calendar.events({ from: shiftDay(from, -1), to: shiftDay(to, 1) }), readPrefs().catch((): CalPrefs => ({}))]);
      if (n !== seq.current) return;
      last = { workspaceId: ws, from, to, list, prefs };
      setGot(last);
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(errorMessage(e));
    }
  }, [from, to, ws]);

  // A swipe through several months asks once, when it has stopped.
  const known = useRef(false);
  useEffect(() => {
    if (!known.current || !got) {
      known.current = true;
      void load();
      return;
    }
    const t = window.setTimeout(() => void load(), SETTLE_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  useEffect(() => {
    if (active && stale.current) void load();
  }, [active, load]);
  useEffect(() => {
    let t = 0;
    const bump = () => {
      stale.current = true;
      if (!front.current) return;
      window.clearTimeout(t);
      t = window.setTimeout(() => void load(), SETTLE_MS);
    };
    const offs = [listen('db:changed', (e) => !e.dependent && feedsCalendar(e.databaseId) && bump()), listen('sync:status', (e) => e.state !== 'syncing' && bump())];
    return () => {
      for (const off of offs) off();
      window.clearTimeout(t);
    };
  }, [load]);

  const prefs = got?.prefs;
  const eventsDb = useMemo(() => (prefs ? eventsDbOf(prefs, ws, (id) => byId.has(id)) : undefined), [prefs, ws, byId]);
  const events = useMemo(() => {
    if (!got) return null;
    const hidden = new Set(got.prefs.hidden ?? []);
    return inWorkspace(got.list, byId, treeLoaded).filter((e) => !hidden.has(sourceKey(e)));
  }, [got, byId, treeLoaded]);

  // Only a database of the person's own needs the others to know its colour.
  const databases = useDatedDatabases(byId, !!events?.some((e) => kindOf(e, eventsDb) === 'database'));
  const tints = useMemo<Tints>(() => ({ colors: prefs?.colors, databases: databaseTints(databases.filter((d) => d.kind === 'database' && d.id !== eventsDb).map((d) => d.id)) }), [prefs?.colors, databases, eventsDb]);
  const tint = useCallback((e: CalendarEvent) => tintOf(e, tints, eventsDb), [tints, eventsDb]);

  const covered = !!got && got.from <= day && day <= got.to;
  return { events: covered ? events : null, eventsDb, tint, error: covered ? null : error, retry: () => void load() };
}

/**
 * The time, moving only when the list reads differently: at the next start or end of an event, and at midnight. No
 * timer while another screen or app is in front.
 */
export function useClock(active: boolean, events: readonly CalendarEvent[]): { now: number; today: string } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let t = 0;
    const tick = () => {
      window.clearTimeout(t);
      if (document.visibilityState === 'hidden') return;
      const at = Date.now();
      setNow(at);
      const midnight = new Date(at).setHours(24, 0, 1, 0);
      const next = Math.min(nextAgendaChange(events, at) ?? Infinity, midnight);
      t = window.setTimeout(tick, Math.max(1000, next - at + 50));
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active, events]);
  return { now, today: dayOf(new Date(now)) };
}
