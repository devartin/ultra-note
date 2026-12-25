import { describe, expect, it } from 'vitest';
import type { DbSchema, Layout } from '@/backend/types';
import { starterProperties, starterView } from './databaseStarters';

const schemaFor = (layout: Layout) =>
  ({ properties: [{ id: 'title', type: 'title' }, ...starterProperties(layout).map((p, i) => ({ id: `p${i}`, ...p }))] }) as unknown as DbSchema;

describe('a database made from the "/" menu', () => {
  it('a board starts with a status to group by, with its three columns', () => {
    const [status] = starterProperties('board');
    expect(status).toMatchObject({ name: 'Status', type: 'status' });
    expect((status.config.options as { name: string }[]).map((o) => o.name)).toEqual(['Not started', 'In progress', 'Done']);
    expect(starterView('board', schemaFor('board'))).toEqual({ groupBy: { prop: 'p0' } });
  });
  it('a calendar starts with the date it shows', () => {
    expect(starterView('calendar', schemaFor('calendar'))).toEqual({ calendar: { dateProp: 'p0', showWeekends: true } });
  });
  it('the other layouts need no settings', () => {
    for (const l of ['table', 'list', 'gallery', 'chart'] as const) expect(starterView(l, schemaFor(l))).toEqual({});
  });
});
