/**
 * Which columns of an events database hold the date, the place and the notes. One rule for the page and the browser
 * preview, the same as Rust (`EventProps::of`, `db_events`): the calendar view's date (else the first date column) and
 * text columns by name, so a column renamed from "Notes" to "Details" is still read and written.
 */
import type { DbSchema, Property } from '@/backend/types';

const LOCATION_NAMES = ['location', 'where', 'place'];
const NOTES_NAMES = ['notes', 'description', 'details'];
/** The days a repeating event leaves out (series.ts). */
export const SKIPPED = 'Skipped days';

export interface EventProps {
  location?: Property;
  notes?: Property;
  /** The rule of a repeating event, and the days it leaves out. */
  repeat?: Property;
  skipped?: Property;
}

export function eventProps(properties: Property[]): EventProps {
  const named = (names: string[]) => properties.find((p) => p.type === 'text' && names.includes(p.name.toLowerCase()));
  return { location: named(LOCATION_NAMES), notes: named(NOTES_NAMES), repeat: properties.find((p) => p.type === 'recurrence'), skipped: named([SKIPPED.toLowerCase()]) };
}

/** The date the Calendar places a row of this database on. */
export function eventDate(schema: Pick<DbSchema, 'properties' | 'views'>): Property | undefined {
  const id = schema.views.find((v) => v.calendar)?.calendar?.dateProp;
  return schema.properties.find((p) => p.id === id && p.type === 'date') ?? schema.properties.find((p) => p.type === 'date');
}

/** The column with a role ("task.due"), by the database's role map first, then by the column's own role. */
export function roleProp(schema: Pick<DbSchema, 'properties' | 'database'>, role: string): Property | undefined {
  const id = schema.database.roles?.[role];
  return (id ? schema.properties.find((p) => p.id === id) : undefined) ?? schema.properties.find((p) => p.role === role);
}
