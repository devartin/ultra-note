/** One event of a day on the phone: its colour, its title and the one time that matters. The whole row opens it. */
import type { CalendarEvent } from '@/backend/types';
import { Mark as Square, Row } from '../kit/List';
import { openEvent } from './openEvent';
import { markOf, rowTime } from './model';
import './ph-calendar.css';

/** The colour of the calendar an event is in (a stored name). Decoration: the row says the rest in words. */
export function Mark({ color }: { color: string }) {
  return <Square color={markOf(color)} />;
}

export function EventRow({ event: e, color, day, now, current }: { event: CalendarEvent; color: string; day: string; now: number; /** The one raised row: of what is on now, what ends first. */ current: boolean }) {
  const title = e.title || 'Untitled event';
  const name = e.location ? (
    <>
      {title} <span className="ph-cal-place">{e.location}</span>
    </>
  ) : (
    title
  );
  return <Row leading={<Mark color={color} />} title={name} label={[title, e.location, rowTime(e, day, now)].filter(Boolean).join(', ')} detail={rowTime(e, day, now)} current={current} onPress={() => void openEvent(e)} />;
}
