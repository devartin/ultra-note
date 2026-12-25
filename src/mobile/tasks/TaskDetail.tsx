/**
 * One task (calm plan §3), in a sheet over any screen or, from a link or a reminder, as a screen. At rest: the circle and
 * the title, Due, Status and Notes. What is empty is offered in one line, "Add: List, Priority, Repeat, Reminder".
 * Everything saves as it is changed, so there is no Save and nothing to discard.
 */
import { Ellipsis } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useState, type ReactNode } from 'react';
import type { CellValue, Id, RowDTO } from '@/backend/types';
import type { RemindTarget } from '@/features/calendar/reminders';
import { dayOf, keyOf, optionFor, read, write } from '@/features/lifeapps/cells';
import type { AppDb } from '@/features/lifeapps/data';
import { describeRRule } from '@/features/lifeapps/engine/recurrence';
import { dayCells, laneLabel, noDayCells, STATUS_KEYS, statusCell, type StatusKey } from '@/features/lifeapps/tasks';
import { useLifeOsLists, useToday } from '@/features/lifeapps/views';
import { useWorkspace } from '@/stores/workspace';
import ReminderField from '../calendar/ReminderField';
import { askReminder, useReminder } from '../calendar/remind';
import { AddFields, actionSheet, Check, Empty, Growing, haptic, MoreButton, PhoneSheet, RowsLoading, Screen, Section, SelectField, type MenuAction } from '../kit';
import type { RowDetailProps } from '../nav/RowDispatch';
import { usePhoneNav } from '../nav/store';
import { useDraft } from '../records/useDraft';
import { deleteTask, doneCells, isDone, slotOf, starTask, tickTask, whenOf, type Cells } from './actions';
import { DayChoices } from './DayChoices';
import { dayWords } from './dayWords';
import { readNotes } from './notes';
import { useTask, type TaskData } from './useTask';
import './tasks.css';

const RecordScreen = lazy(() => import('../records/RecordScreen'));

/** Tasks to be shown with every detail, as the record they are. */
const inFull = new Set<Id>();
export function openInFull(rowId: Id): void {
  inFull.add(rowId);
  usePhoneNav.getState().open({ t: 'row', id: rowId });
}

export default function TaskDetail({ rowId, initial, variant, onClose }: RowDetailProps) {
  // Read here and forgotten when the screen goes: React may build a component twice, and the second one must know it too.
  const [full, setFull] = useState(() => variant === 'screen' && inFull.has(rowId));
  useEffect(() => () => void (variant === 'screen' && inFull.delete(rowId)), [rowId, variant]);
  const task = useTask(rowId, initial);
  const { state } = task;
  // A task is there in a few milliseconds, so the sheet comes up at its real height; a slow one comes up loading.
  const waited = useWaited(200);
  if (full)
    return (
      <Suspense fallback={<Screen title="Task" busy />}>
        <RecordScreen rowId={rowId} initial={initial} />
      </Suspense>
    );
  const details = () => {
    if (variant === 'screen') return setFull(true);
    onClose();
    openInFull(rowId);
  };
  const star = state.t === 'ready' ? read.bool(state.row, state.db.p('task.top3')) : false;
  const more: MenuAction[] =
    state.t === 'ready'
      ? [
          ...(state.db.p('task.top3') ? [{ label: star ? 'Take the star off' : 'Star for today', onPress: () => void starTask(state.row, state.db, !star) }] : []),
          { label: 'All details', onPress: details },
          { label: 'Delete', destructive: true, onPress: () => void deleteTask(rowId).then((ok) => ok && onClose()) },
        ]
      : [];
  const body =
    state.t === 'ready' ? (
      <Fields task={task} row={state.row} db={state.db} onFull={details} more={variant === 'sheet' ? more : NO_MORE} />
    ) : state.t === 'gone' ? (
      <Empty title="This task was deleted" body="Look in Trash to bring it back." action={{ label: 'Open Trash', onPress: () => { onClose(); usePhoneNav.getState().open({ t: 'trash' }); } }} />
    ) : state.t === 'failed' ? (
      <Empty title="This task didn’t open" body={state.message} action={{ label: 'Try again', onPress: task.retry }} />
    ) : (
      <RowsLoading count={4} />
    );

  if (variant === 'screen')
    return (
      <Screen title="Task" busy={state.t === 'loading'} actions={more.length ? [{ icon: Ellipsis, label: 'More for this task', onPress: () => actionSheet({ actions: more }) }] : undefined}>
        {body}
      </Screen>
    );
  return (
    <PhoneSheet open={state.t !== 'loading' || waited} onClose={onClose} title={state.t === 'ready' ? undefined : 'Task'} label="Task">
      {body}
    </PhoneSheet>
  );
}

function useWaited(ms: number): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setOver(true), ms);
    return () => window.clearTimeout(t);
  }, [ms]);
  return over;
}

type Extra = 'list' | 'priority' | 'repeat' | 'notes';

const NO_MORE: MenuAction[] = [];

function Fields({ task, row, db, onFull, more }: { task: TaskData; row: RowDTO; db: AppDb; onFull(): void; more: MenuAction[] }) {
  const today = useToday();
  const [open, setOpen] = useState<ReadonlySet<Extra>>(() => new Set());
  const add = (x: Extra) => () => setOpen((s) => new Set(s).add(x));
  const done = isDone(row, db);
  const title = read.text(row, db.p('task.title'));
  const name = useDraft(title, (text) => task.change({ [db.schema.database.primaryPropId]: write.text(text.trim() || title) }, 'Rename task'));

  const when = whenOf(row, db);
  const target: RemindTarget = { kind: 'row', id: row.id, title: title || 'Task', allDay: !when?.time, start: when?.start };
  const reminder = useReminder(row.id);

  const project = db.p('task.project');
  const listId = read.rel(row, project)[0] ?? '';
  const priority = db.p('task.priority');
  const prio = read.opt(row, priority);
  const recurrence = db.p('task.recurrence');
  const rule = ruleOf(row.values[recurrence?.id ?? '']);

  const show = (x: Extra, filled: boolean) => filled || open.has(x);
  const offers = [
    ...(project && !show('list', !!listId) ? [{ label: 'List', onAdd: add('list') }] : []),
    ...(priority && !show('priority', !!prio) ? [{ label: 'Priority', onAdd: add('priority') }] : []),
    ...(recurrence && !show('repeat', !!rule) ? [{ label: 'Repeat', onAdd: add('repeat') }] : []),
    ...(reminder === null ? [{ label: 'Reminder', onAdd: () => void askReminder(target) }] : []),
  ];
  return (
    <>
      <div className="ph-tasks-title" data-done={done ? '' : undefined}>
        <Check checked={done} onChange={(v) => void tickTask(row, db, v).catch(() => undefined)} label={title || 'Task'} />
        <Growing label="Title" value={name.text} onChange={name.set} onBlur={name.commit} enterDone />
        {more.length ? <MoreButton label="More for this task" actions={more} /> : null}
      </div>
      <Section>
        <Due row={row} db={db} today={today} done={done} onChange={task.change} />
        <Status row={row} db={db} onChange={task.change} />
        {project && show('list', !!listId) ? <ListField project={project.id} value={listId} onChange={task.change} /> : null}
        {priority && show('priority', !!prio) ? (
          <SelectField
            label="Priority"
            value={prio?.id ?? ''}
            onChange={(id: string) => task.change({ [priority.id]: id === NONE ? null : write.select(id) }, 'Set priority')}
            placeholder="Choose"
            options={[...(((priority.config.options as { id: Id; name: string }[] | undefined) ?? []).map((o) => ({ value: o.id, label: PRIORITY_NAME[o.name] ?? o.name }))), { value: NONE, label: 'No priority' }]}
          />
        ) : null}
        {recurrence && show('repeat', !!rule) ? <Repeat rule={rule} day={dayOf(when) ?? today} onChange={(v) => task.change({ [recurrence.id]: v }, 'Set repeat')} /> : null}
        <ReminderField target={target} />
      </Section>
      <Notes task={task} onFull={onFull} />
      <AddFields items={offers} />
    </>
  );
}

/** The names the Tasks app gives its priorities say days, and Due stands two rows above. One a person renamed keeps its name. */
const PRIORITY_NAME: Record<string, string> = { '1 · Today': 'High', '2 · This week': 'Medium', '3 · Soon': 'Normal', '4 · Whenever': 'Low' };

const NONE = '-';

/** A row of the sheet whose value is a key: what it opens stands under it. */
function ValueRow({ label, value, tone, open, onPress, children }: { label: string; value: string; tone?: 'late' | 'quiet'; open: boolean; onPress(): void; children?: ReactNode }) {
  const id = useId();
  return (
    <>
      <div className="ph-field">
        <label htmlFor={id}>{label}</label>
        <div className="ph-field-control">
          <button id={id} type="button" className="ph-input" data-tone={tone} aria-expanded={open} onClick={onPress}>
            {value}
          </button>
        </div>
      </div>
      {open ? children : null}
    </>
  );
}

function Due({ row, db, today, done, onChange }: { row: RowDTO; db: AppDb; today: string; done: boolean; onChange(cells: Cells, label: string): void }) {
  const [open, setOpen] = useState(false);
  const when = whenOf(row, db);
  const day = dayOf(when) ?? null;
  const at = when?.time ? new Date(when.start) : null;
  const time = at ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : null;
  const setTime = (t: string | null) => {
    const prop = slotOf(row, db);
    if (!prop || !day) return;
    onChange({ [prop.id]: t ? write.date(new Date(`${day}T${t}:00`).toISOString(), undefined, true) : write.date(day) }, 'Set time');
  };
  return (
    <ValueRow label="Due" value={day ? dayWords(day, when?.time ? when.start : null, today) : 'No date'} tone={!day ? 'quiet' : !done && day < today ? 'late' : undefined} open={open} onPress={() => setOpen((v) => !v)}>
      <DayChoices
        day={day}
        today={today}
        onDay={(d) => {
          onChange(d ? dayCells(row, db, d) : noDayCells(row, db), 'Move task');
          if (!d) setOpen(false);
        }}
        time={time}
        onTime={setTime}
      />
    </ValueRow>
  );
}

function Status({ row, db, onChange }: { row: RowDTO; db: AppDb; onChange(cells: Cells, label: string): void }) {
  const status = db.p('task.status');
  if (!status) return null;
  const at = (keyOf(read.opt(row, status), STATUS_KEYS) ?? 'inbox') as StatusKey;
  // Scheduled is what a day makes of it, not something to choose without one.
  const keys = STATUS_KEYS.filter((k) => k !== 'scheduled' || at === 'scheduled' || !!whenOf(row, db));
  const set = (k: StatusKey) => {
    const id = optionFor(status, k);
    if (!id) return;
    haptic('tick');
    if (k === 'done' || at === 'done') onChange({ ...doneCells(row, db, k === 'done'), [status.id]: statusCell(status, id) }, 'Change status');
    else onChange({ [status.id]: statusCell(status, id) }, 'Change status');
  };
  return <SelectField label="Status" value={at} onChange={set} options={keys.map((k) => ({ value: k, label: laneLabel(k) }))} />;
}

function ListField({ project, value, onChange }: { project: Id; value: Id | ''; onChange(cells: Cells, label: string): void }) {
  const instanceId = useWorkspace((s) => s.lifeapps.find((a) => a.appId === 'life-os' && !a.detached)?.id);
  const { lists } = useLifeOsLists(instanceId);
  const options = (lists ?? []).map((l) => ({ value: l.id as string, label: l.name || 'Untitled' }));
  if (value && !options.some((o) => o.value === value)) options.unshift({ value, label: lists ? 'A list in Trash' : ' ' });
  return <SelectField label="List" value={value} onChange={(id: string) => onChange({ [project]: id === NONE ? null : write.rel([id]) }, 'Move to a list')} placeholder={options.length ? 'Choose' : 'No lists yet'} options={[...options, { value: NONE, label: 'No list' }]} />;
}

const ruleOf = (c: CellValue | undefined): string => (c?.t === 'recurrence' && c.v ? c.v.rrule : '');
const RULES = ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY', 'FREQ=YEARLY'];

function Repeat({ rule, day, onChange }: { rule: string; day: string; onChange(v: CellValue | null): void }) {
  const rules = !rule || RULES.includes(rule) ? RULES : [rule, ...RULES];
  return (
    <SelectField
      label="Repeat"
      value={rule}
      onChange={(r: string) => onChange(r === NONE ? null : { t: 'recurrence', v: { rrule: r, dtstart: day, mode: 'schedule' } })}
      placeholder="Choose"
      options={[...rules.map((r) => ({ value: r, label: describeRRule(r) })), { value: NONE, label: 'Never' }]}
    />
  );
}

function Notes({ task, onFull }: { task: TaskData; onFull(): void }) {
  const { state } = task;
  const read = readNotes(state.t === 'ready' ? state.doc : null);
  const draft = useDraft(read.text, task.saveNotes);
  if (!read.plain)
    return (
      <button type="button" className="ph-tasks-notes" onClick={onFull} aria-label="Open the notes">
        <span>{read.text}</span>
      </button>
    );
  return (
    <div className="ph-tasks-notes">
      <Growing label="Notes" placeholder="Notes" value={draft.text} onChange={draft.set} onBlur={draft.commit} />
    </div>
  );
}
