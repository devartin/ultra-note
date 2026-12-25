/**
 * A `row` route: the row is loaded once and shown as what it is. A task (its database has the `task.status` role), a
 * transaction (`txn.amount`), an event (the Calendar's own events database) or any other record.
 */
import { lazy, useEffect, useState } from 'react';
import { api, errorMessage, hasCode } from '@/backend';
import type { DbRowGetResult, Id } from '@/backend/types';
import { Empty } from '../kit/Empty';
import { Screen, ScreenSkeleton } from '../kit/Screen';
import { usePhoneNav } from './store';

/** What `TaskDetail`, `TxnDetail` and `EventDetail` take, in a sheet and as a screen. */
export interface RowDetailProps {
  rowId: Id;
  /** Already loaded: shown at once. */
  initial?: DbRowGetResult;
  variant: 'sheet' | 'screen';
  onClose(): void;
}

const TaskDetail = lazy(() => import('../tasks/TaskDetail'));
const TxnDetail = lazy(() => import('../money/TxnDetail'));
const EventDetail = lazy(() => import('../calendar/EventDetail'));
const RecordScreen = lazy(() => import('../records/RecordScreen'));

type Kind = 'task' | 'txn' | 'event' | 'record';

async function kindOf(databaseId: Id): Promise<Kind> {
  const [schema, prefs] = await Promise.all([api.db.getSchema({ id: databaseId }), api.kv.get({ ns: 'ui.calendar', key: 'prefs' }).catch(() => null)]);
  if (schema.database.roles['task.status']) return 'task';
  if (schema.database.roles['txn.amount']) return 'txn';
  if ((prefs as { eventsDb?: Id } | null)?.eventsDb === databaseId) return 'event';
  return 'record';
}

type State = { t: 'loading' } | { t: 'ready'; row: DbRowGetResult; kind: Kind } | { t: 'gone' } | { t: 'failed'; message: string };

export default function RowDispatch({ rowId }: { rowId: Id }) {
  const [state, setState] = useState<State>({ t: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const row = await api.db.rowGet({ id: rowId });
        const kind = await kindOf(row.databaseId);
        if (live) setState({ t: 'ready', row, kind });
      } catch (e) {
        if (live) setState(hasCode(e, 'NOT_FOUND') ? { t: 'gone' } : { t: 'failed', message: errorMessage(e) });
      }
    })();
    return () => {
      live = false;
    };
  }, [rowId, attempt]);

  if (state.t === 'loading') return <ScreenSkeleton title="" />;
  if (state.t === 'gone')
    return (
      <Screen title="">
        <Empty title="This isn’t here any more" body="It may have been deleted. Look in Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }, { replace: true }) }} />
      </Screen>
    );
  if (state.t === 'failed')
    return (
      <Screen title="">
        <Empty title="This didn’t open" body={state.message} action={{ label: 'Try again', onPress: () => setAttempt((n) => n + 1) }} />
      </Screen>
    );
  const props: RowDetailProps = { rowId, initial: state.row, variant: 'screen', onClose: () => usePhoneNav.getState().pop() };
  switch (state.kind) {
    case 'task':
      return <TaskDetail {...props} />;
    case 'txn':
      return <TxnDetail {...props} />;
    case 'event':
      return <EventDetail {...props} />;
    default:
      return <RecordScreen rowId={rowId} initial={state.row} />;
  }
}
