/**
 * Tasks' quick-add field: a title with its day, repeat, priority, length and list read out of the sentence
 * (lib/nlp.ts), and what Enter will do written underneath. What was read as a day can be kept as words instead.
 */
import { CalendarX2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import type { Id, LifeOsList } from "@/backend/types";
import { clockText } from "@/features/calendar/clock";
import { remindTyped } from "@/features/calendar/reminders";
import { readRemind, remindNote } from "@/features/calendar/remindWords";
import { regionDayFirst } from "@/features/search/dayOrder";
import { dayText } from "@/lib/dates";
import { describeRecurrence, parseNatural, type NlpResult } from "@/lib/nlp";
import { notify } from "@/stores/toasts";
import { Kbd } from "@/ui/Kbd";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import type { AppDb } from "../data";
import { QuickField } from "../QuickField";
import { fileInList, listCompletion, readFrom } from "../quickAdd";
import { addRow } from "../undoRows";
import { landsIn, laneLabel, readTags, statusFor, typedTaskCells, typedTitle, type LaneKey, type StatusKey } from "../tasks";

/** "Thu, Dec 3 · 3:00 PM": the day and the time kept apart, minutes always shown (as Home and Calendar's reminders). */
function chipWhen(d: Date, timed: boolean): string {
  const day = dayText(d, { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" as const } : {}) });
  return timed ? `${day} · ${clockText(d)}` : day;
}

const PRIORITY_WORD = { high: "High priority", med: "Medium priority", low: "Low priority" } as const;

export interface TaskQuickAddProps {
  db: AppDb | undefined;
  lists: LifeOsList[] | null;
  today: string;
  /** The task list on screen: a task without a day goes there when it is Next, Waiting or Someday. */
  lane?: LaneKey;
  /** Inside a list: every task typed is filed in it. */
  inList?: LifeOsList;
  /** Where a task typed here is filed, when that list may still have to be made (a project's first task). */
  ensureList?: () => Promise<Id>;
  placeholder?: string;
  autoFocus?: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onAdded: (id: Id) => void;
  /** Goes to a list, for a task that landed in another one than the one on screen. */
  onShow?: (lane: LaneKey) => void;
  /** Down, or Esc in the empty field: to the tasks. */
  onLeave?: () => void;
}

export function TaskQuickAdd({ db, lists, today, lane, inList, ensureList, placeholder, autoFocus, inputRef, onAdded, onShow, onLeave }: TaskQuickAddProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // "Keep as text": the day and repeat read from this sentence are only words; until the field is empty again.
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    if (!text.trim()) setPlain(false);
  }, [text]);
  // Enter pressed before the tasks database has loaded: the task is added as soon as it has.
  const [queued, setQueued] = useState(false);
  // Where the last task went, when that is not the list on screen: said once, until the next key.
  const [went, setWent] = useState<{ to: LaneKey; words: string } | null>(null);
  useEffect(() => setWent(null), [lane]);
  // "#Plan the move" puts the task in the list with that name; the rest is read for its title, day and priority.
  const canFile = !inList && !!lists?.length;
  const named = useMemo(() => (canFile && lists && text.includes("#") ? fileInList(text, lists) : null), [text, lists, canFile]);
  // A "#name" still being typed that starts a list's name ("#plan th") files the task in that list too (the preview
  // shows it); Tab writes the name out so more can be typed after it.
  const completion = useMemo(() => (canFile && lists && !named && text.includes("#") ? listCompletion(text, lists) : null), [text, lists, named, canFile]);
  const list = inList ?? named?.list ?? completion?.list ?? null;
  const words = named ? named.rest : completion ? text.slice(0, completion.from) : text;
  // "Remind me to …" asks for a reminder; the words themselves are no part of the task.
  const asked = plain ? null : readRemind(words, readFrom(words, today));
  const body = asked ?? words;
  // Typed dates read in the date format setting's day/month order ("3/12" is 3 December day-first), as capture does.
  const parsed = useMemo<NlpResult | null>(() => {
    if (!body.trim()) return null;
    if (plain) return { title: body.replace(/\s+/g, " ").trim(), hasTime: false, tags: [], spans: [] };
    return parseNatural(body, readFrom(body, today), { dayFirst: regionDayFirst() });
  }, [body, today, plain]);
  const complete = () => {
    if (!completion) return false;
    setText(`${text.slice(0, completion.from)}#${completion.list.name.trim()} `);
    return true;
  };
  const status: StatusKey = parsed ? statusFor(parsed, lane ?? null) : "inbox";
  const submit = async () => {
    if (!parsed || !typedTitle(db, parsed) || busy) return;
    if (!db) {
      setQueued(true);
      return;
    }
    setBusy(true);
    try {
      markUserEdit();
      const listId = ensureList ? await ensureList() : list?.id;
      const id = await addRow(db.id, typedTaskCells(db, parsed, { lane, listId, today }), "Add task");
      void remindTyped({ kind: "row", id, title: typedTitle(db, parsed) }, { start: parsed.start, hasTime: parsed.hasTime, remind: asked !== null });
      setText("");
      // The list you are in stays. A task that belongs in it fades in there (VIS-13: no toast for a row you can see); one
      // that landed elsewhere is named under the field, with the way to it.
      if (!inList && lane && !landsIn(parsed, lane, today)) setWent({ to: status, words: `Added to ${laneLabel(status)}${when ? `, ${when}` : ""}.` });
      else setWent(null);
      onAdded(id);
    } catch (e) {
      notify.fromError(e, "Couldn’t add the task");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!queued || !db) return;
    setQueued(false);
    void submit();
    // `submit` reads this render's text and database; it only runs when the database arrives with Enter pending.
  }, [queued, db]);
  const when = parsed?.start ? [chipWhen(parsed.start, parsed.hasTime), ...(parsed.recurrence ? [describeRecurrence(parsed.recurrence)] : [])].join(" · ") : null;
  const title = parsed ? typedTitle(db, parsed) : "";
  const meta: string[] = [];
  const reminds = parsed ? remindNote({ start: parsed.start, hasTime: parsed.hasTime, remind: asked !== null }) : null;
  if (reminds) meta.push(reminds);
  if (parsed?.tags.length) {
    const t = readTags(db, parsed.tags);
    meta.push(...t.contexts.map((c) => c.name));
    // A #word that names nothing is never thrown away, and the line says where it went.
    if (t.words.length) meta.push(`${t.words.join(" ")} in the title`);
  }
  if (parsed?.priority) meta.push(PRIORITY_WORD[parsed.priority]);
  // A name still being typed is offered as "Tab #Name" instead, once.
  if (list && !inList && !completion) meta.push(list.name);
  if (parsed?.durationMinutes) meta.push(`${parsed.durationMinutes} min`);
  const tab = completion ? (
    <span className="lo-field-hint">
      <Kbd keys="tab" size="xs" /> #{completion.list.name.trim()}
    </span>
  ) : null;
  const help: ReactNode = parsed && title ? (
    <>
      <span className="lo-field-what">{title}</span>
      {when ? (
        <span className="lo-field-chip">
          {when}{" "}
          <button
            type="button"
            className="lo-field-plain"
            // The field keeps the focus: Enter still adds the task.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              setPlain(true);
              inputRef.current?.focus({ preventScroll: true });
            }}
          >
            <CalendarX2 size={12} aria-hidden /> Keep as text
          </button>
        </span>
      ) : null}
      {meta.map((m) => (
        <span key={m} className="lo-field-chip">
          {m}
        </span>
      ))}
      <span className="lo-field-chip">{lane === "today" && !parsed.start ? "Today" : laneLabel(status)}</span>
      {tab ?? (canFile && !list && !text.includes("#") ? <span className="lo-field-chip">#list files it</span> : null)}
    </>
  ) : tab ? (
    tab
  ) : went ? (
    <>
      <span className="lo-field-hint">{went.words}</span>
      <button type="button" className="lo-link" onClick={() => onShow?.(went.to)}>
        Show
      </button>
    </>
  ) : null;
  return <QuickField id={inList ? "lo-quickadd-list" : "lo-quickadd"} inputRef={inputRef} value={text} onChange={(v) => { setWent(null); setText(v); }} onSubmit={() => void submit()} onTab={complete} onLeave={onLeave} busy={busy || queued} land={autoFocus} placeholder={placeholder ?? (inList ? "Add a task to this list" : "Add a task, like call the bank tomorrow 3pm")} label="Add a task" help={help} ready={!!title} />;
}
