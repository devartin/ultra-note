/** The first open task after today. A module of its own, asked for by Today only when its list is empty. */
import { api } from '@/backend';
import type { Id } from '@/backend/types';
import { dayOf, optionFor, read } from '@/features/lifeapps/cells';
import { dbOf, whenOf } from './actions';
import { soonestFirst } from './lists';

export interface NextTask {
  id: Id;
  title: string;
  /** "YYYY-MM-DD". */
  day: string;
  /** ISO, or null for all day. */
  at: string | null;
}

/** Enough to find the soonest of tasks that are due and tasks that are only planned. */
const LOOK = 20;

export async function nextTask(instanceId: Id, today: string): Promise<{ next: NextTask | null; open: number }> {
  const view = await api.lifeos.today({ instanceId, today });
  if (!view.tasksDatabaseId || !view.open) return { next: null, open: view.open };
  const db = dbOf(await api.db.getSchema({ id: view.tasksDatabaseId }));
  const status = db.p('task.status');
  const done = optionFor(status, 'done');
  const by = [db.p('task.due'), db.p('task.scheduled')].filter((p) => !!p);
  const answers = await Promise.all(
    by.map((p) =>
      api.db.query({
        databaseId: db.id,
        override: { filter: { and: [...(status && done ? [{ prop: status.id, op: 'neq' as const, value: done }] : []), { prop: p.id, op: 'after' as const, value: today }] }, sorts: [{ prop: p.id, dir: 'asc' }] },
        window: { offset: 0, limit: LOOK },
        reqId: 0,
      }),
    ),
  );
  const rows = [...new Map(answers.flatMap((a) => ('notModified' in a ? [] : a.rows)).map((r) => [r.id, r] as const)).values()];
  for (const i of soonestFirst(rows, db)) {
    const when = whenOf(rows[i], db);
    const day = dayOf(when);
    if (when && day && day > today) return { next: { id: rows[i].id, title: read.text(rows[i], db.p('task.title')) || 'Untitled task', day, at: when.time ? when.start : null }, open: view.open };
  }
  return { next: null, open: view.open };
}
