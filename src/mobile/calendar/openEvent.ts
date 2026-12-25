/**
 * Open anything the calendar shows, from any screen (Calendar, Today, Search):
 *
 *   openEvent(e)                      e: CalendarEvent, from `calendar_events`
 *   openEventOn(day, eventId)         when only its day and id are known (a search hit)
 *   newEvent(day?)                    the New event sheet; call it straight from the press, it brings the keyboard up
 *
 * Your own events open to edit, a task opens as a task, a row of another database as its record. Google and imported
 * events are not rows: they open read-only from the event itself.
 */
import { createElement, lazy, Suspense, type ComponentType } from 'react';
import { api } from '@/backend';
import type { CalendarEvent, Id } from '@/backend/types';
import { kindOf } from '@/features/calendar/prefs';
import { shiftDay } from '@/features/calendar/when';
import { notify } from '@/stores/toasts';
import { openSheet } from '../kit/overlays';
import { primeKeyboard } from '../kit/keyboard';
import type { RowDetailProps } from '../nav/RowDispatch';
import { usePhoneNav } from '../nav/store';
import { chosenDay } from './day';

const loadEvent = () => import('./EventDetail');
const EventDetail = lazy(loadEvent);
const NewEvent = lazy(() => loadEvent().then((m) => ({ default: m.NewEvent })));
const EventInfo = lazy(() => loadEvent().then((m) => ({ default: m.EventInfo })));
const TaskDetail = lazy(() => import('../tasks/TaskDetail'));

/** Fetch the sheets' code ahead of the first press. */
export const preloadEvent = (): void => void loadEvent().catch(() => undefined);

function sheet<P extends object>(C: ComponentType<P>, props: (close: () => void) => P): void {
  openSheet((close) => createElement(Suspense, { fallback: null }, createElement(C, props(close))));
}

export async function openEvent(e: CalendarEvent): Promise<void> {
  if (e.link?.t !== 'row') return sheet(EventInfo, (onClose) => ({ event: e, onClose }));
  const rowId = e.link.id;
  let own: Id | undefined;
  if (e.color !== 'blue' && e.color !== 'yellow') {
    const d = await import('./data');
    own = await d.readPrefs().then(d.ownEventsDb, () => undefined);
  }
  const kind = kindOf(e, own);
  if (kind === 'own') return sheet(EventDetail, (onClose) => ({ rowId, event: e, variant: 'sheet' as const, onClose }));
  if (kind === 'task') return sheet<RowDetailProps>(TaskDetail, (onClose) => ({ rowId, variant: 'sheet', onClose }));
  usePhoneNav.getState().open({ t: 'row', id: rowId });
}

/** `within`: how many days after `day` it may be. */
export async function openEventOn(day: string, eventId: string, within = 0): Promise<void> {
  try {
    const e = (await api.calendar.events({ from: day, to: shiftDay(day, within) })).find((x) => x.id === eventId);
    if (e) await openEvent(e);
    else notify.info('This event isn’t on your calendar any more');
  } catch (err) {
    notify.fromError(err, 'Couldn’t open the event');
  }
}

export function newEvent(day: string | null = chosenDay()): void {
  primeKeyboard();
  sheet(NewEvent, (onClose) => ({ day: day ?? undefined, onClose }));
}
