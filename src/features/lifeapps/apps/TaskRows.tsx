/**
 * A list of tasks (Tasks' lists, one list's tasks): the rows, completing them, and what can be done with one, on
 * right-click, from the "…" on the row, or with Delete on a focused row.
 *
 * Fast at any size: rows are paged through the windowed `db_query` (taskWindow.ts) into a virtualised list, so a list of
 * thousands of tasks renders a screenful of rows. One menu serves the whole list (rows carry `data-row`).
 *
 * Several at once: Shift+click, Shift+arrows, Cmd+click, `x`, or "Select several" in the menu; then the menu, the keys and
 * the bar that appears act on all of them, with one Undo. At rest there are no checkboxes and no bar.
 *
 * Motion (brief §4): completing a task draws the tick and the strike-through (160 ms), then the row fades and lifts
 * 4 px (160 ms) and the rows below glide up; rows this client adds (quick add, undo) fade in 160 ms + 4 px. Rows that
 * arrive from a refresh or the first load never animate. Under reduced motion the tick is instant and the row goes at
 * once.
 */
import { useVirtualizer } from "@tanstack/react-virtual";
import { Bell, BellOff, BellRing, CalendarArrowUp, CalendarCheck2, CalendarDays, CalendarX2, Check, Clock, CornerUpRight, Flag, FolderKanban, Link as LinkIcon, ListChecks, MoreHorizontal, PanelRight, Repeat, Star, Sunrise, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { api } from "@/backend";
import type { CellValue, DbQueryOverride, Id, LifeOsList, Reminder, ReminderRepeat, RowDTO } from "@/backend/types";
import { formatWhen, PickTimeDialog, presetWhen, reminderOf, reminderPresets, removeReminder, saidReminder, setReminder, useReminders, type RemindTarget } from "@/features/calendar/reminders";
import { clockText } from "@/features/calendar/clock";
import { copyRowLink } from "@/features/databases/rowLink";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { undoable, useUndo, type UndoCommand } from "@/stores/undo";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "@/ui/ContextMenu";
import { Button } from "@/ui/Button";
import { IconButton } from "@/ui/IconButton";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import { REGISTER } from "@/ui/motion/register";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { useRowKeys, type RowKeys, type RowProps } from "@/ui/lists/useRowKeys";
import { Skeleton } from "@/ui/Skeleton";
import { dayOf, keyOf, optIs, optionFor, read, write } from "../cells";
import { PRIO_KEYS, prioName } from "../taskWords";
import type { AppDb } from "../data";
import { changeTasks, countTasks, dayInWords, moveTasks } from "../moveTasks";
import { addDays, laneLabel, MOVE_KEYS, nextMonday, planCells, planMinutes, reminderDate, STATUS_KEYS, statusCell, whenLabels, type LaneKey } from "../tasks";
import { useTaskWindow, type TaskWindow } from "../taskWindow";
import { setTaskStatus } from "../views";
import { WhenDialog, type WhenTarget } from "./WhenDialog";

/** Task row height (px): fixed, so the virtualiser never measures. */
export const ROW_H = 40;
/** Tick + strike-through, then the exit (register: taskComplete). */
const TICK_MS = REGISTER.taskComplete.in;
const EXIT_MS = REGISTER.taskComplete.out;
/** A row this client added keeps its entrance this long (register: rowInsert). */
const FRESH_MS = REGISTER.rowInsert.in + 340;

// ───────────────────────────────────────────────────────────────────────────── task row

interface TaskRowProps {
  row: RowDTO;
  db: AppDb;
  today: string;
  listName?: string | null;
  lane?: LaneKey;
  /** The focus props of the title button (one Tab stop for the whole list). */
  keys?: RowProps;
  clicks?: ReturnType<RowKeys["click"]>;
  leaving: boolean;
  fresh: boolean;
  onToggle: (row: RowDTO) => void;
}

/** The "…" of a row: opens the list's menu under itself. */
function openMenu(e: MouseEvent<HTMLButtonElement>) {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
}

function TaskRow({ row, db, today, listName, lane, keys, clicks, leaving, fresh, onToggle }: TaskRowProps) {
  const done = optIs(read.opt(row, db.p("task.status")), "done");
  const prio = read.opt(row, db.p("task.priority"));
  const prioKey = keyOf(prio, PRIO_KEYS);
  const title = read.text(row, db.p("task.title")) || "Untitled";
  const repeat = row.values[db.p("task.recurrence")?.id ?? ""];
  const top3 = read.bool(row, db.p("task.top3"));
  const high = !done && (prioKey === "p1" || prioKey === "do" || prioKey === "do_now");
  const words = `${done ? `Mark “${title}” not done` : `Complete “${title}”`}`;
  // On a list of things you wait for, the person says more than the list.
  const waiting = lane === "waiting" ? read.text(row, db.p("task.waiting")) : "";
  const where = waiting || listName;
  return (
    <div className="lo-task" data-picked={keys && "data-row-selected" in keys ? "" : undefined} data-done={done ? "" : undefined} data-leaving={leaving ? "" : undefined} data-fresh={fresh ? "" : undefined}>
      <button type="button" className="lo-check" tabIndex={-1} aria-label={prio ? `${words}, ${prioName(prio)} priority` : words} title={prio ? `${prioName(prio)} priority` : undefined} aria-pressed={done} onClick={() => onToggle(row)}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path className="lo-check-tick" pathLength={1} d="M4.6 8.3 7 10.7l4.5-5" />
        </svg>
      </button>
      <button type="button" className="lo-task-title" {...keys} {...clicks}>
        {top3 ? <Star size={13} className="lo-star" aria-label="Top 3" /> : null}
        <span className="lo-task-text">{title}</span>
      </button>
      <span className="lo-meta">
        {where ? <span className="lo-where truncate">{where}</span> : null}
        {high && prio ? <Flag size={12} aria-label={`${prioName(prio)} priority`} /> : null}
        {repeat && !(repeat.t === "recurrence" && !repeat.v) ? <Repeat size={12} aria-label="Repeats" /> : null}
        {whenLabels(row, db, today, lane).map((l) => (
          <span key={l.text} className={cn("tabular", !done && l.tone === "late" && "lo-due-over")}>
            {l.text}
          </span>
        ))}
      </span>
      <IconButton size="xs" icon={MoreHorizontal} label={`Options for ${title}`} aria-haspopup="menu" className="lo-more" tabIndex={-1} onClick={openMenu} />
    </div>
  );
}

/** The nearest scrolling ancestor of an element (the main pane), found once it is mounted. */
function useScrollParent(ref: RefObject<HTMLElement | null>): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    let n = ref.current?.parentElement ?? null;
    while (n && n !== document.body) {
      const oy = getComputedStyle(n).overflowY;
      if (oy === "auto" || oy === "scroll") break;
      n = n.parentElement;
    }
    setEl(n && n !== document.body ? n : (document.scrollingElement as HTMLElement | null));
  }, [ref]);
  return el;
}

const rowStyle = (y: number) => ({ transform: `translateY(${y}px)` });
const boxStyle = (h: number) => ({ height: h });

interface VirtualProps {
  win: TaskWindow;
  db: AppDb;
  today: string;
  label: string;
  /** Names of the lists, by id; empty inside a list (every row would say the same). */
  listNames: Map<Id, string>;
  leaving: ReadonlySet<Id>;
  fresh: Map<Id, number>;
  glide: boolean;
  reveal: Id | null;
  onRevealed: () => void;
  onToggle: (row: RowDTO) => void;
  lane?: LaneKey;
  keys: (id: Id) => RowProps;
  clicks: (row: RowDTO) => ReturnType<RowKeys["click"]>;
  /** Brings a row that is not drawn into view (the keyboard asks for it). */
  scroller: RefObject<((i: number) => void) | null>;
  max?: number;
}

/** The virtualised rows, in the main pane's scroll (only a screenful of rows is in the DOM). */
function VirtualRows({ win, db, today, label, listNames, leaving, fresh, glide, reveal, onRevealed, onToggle, lane, keys, clicks, scroller, max }: VirtualProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const scrollEl = useScrollParent(listRef);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !scrollEl) return;
    const measure = () => {
      const top = list.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
      setMargin((m) => (Math.abs(m - top) > 0.5 ? top : m));
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (scrollEl.firstElementChild) ro.observe(scrollEl.firstElementChild);
    return () => ro.disconnect();
  }, [scrollEl]);
  const total = Math.min(win.total ?? 0, max ?? Number.POSITIVE_INFINITY);
  const v = useVirtualizer({
    count: total,
    getScrollElement: () => scrollEl,
    estimateSize: () => ROW_H,
    overscan: 10,
    scrollMargin: margin,
    getItemKey: (i) => win.rowAt(i)?.id ?? `i${i}`,
  });
  scroller.current = (i) => v.scrollToIndex(i);
  const items = v.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (total) win.ensureRange(first, last);
  }, [first, last, total, win]);
  // A task just added scrolls into view once its row has loaded (its entrance plays where you can see it).
  useEffect(() => {
    if (!reveal) return;
    const i = win.indexOf(reveal);
    if (i < 0) return;
    if (i < first || i > last) v.scrollToIndex(i, { align: "center" });
    onRevealed();
  }, [reveal, win, v, first, last, onRevealed]);
  const now = performance.now();
  const projectProp = db.p("task.project");
  return (
    <div ref={listRef} className="lo-vlist" data-glide={glide ? "" : undefined} style={boxStyle(v.getTotalSize())} role="list" aria-label={label}>
      {items.map((it) => {
        const row = win.rowAt(it.index);
        return (
          <div key={it.key} className="lo-vrow" role="listitem" data-row={row?.id} style={rowStyle(it.start - margin)}>
            {row ? (
              <TaskRow row={row} db={db} today={today} listName={listNames.get(read.rel(row, projectProp)[0] ?? "")} leaving={leaving.has(row.id)} fresh={(fresh.get(row.id) ?? 0) > now} onToggle={onToggle} lane={lane} keys={keys(row.id)} clicks={clicks(row)} />
            ) : (
              <div className="lo-task is-loading">
                <Skeleton width={180} height={10} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── menu

interface MenuActions {
  day: (rows: RowDTO[], day: string | null) => void;
  pickDay: (rows: RowDTO[]) => void;
  move: (rows: RowDTO[], key: (typeof MOVE_KEYS)[number]) => void;
  list: (rows: RowDTO[], id: Id | null) => void;
  priority: (rows: RowDTO[], id: Id | null) => void;
  top3: (rows: RowDTO[], on: boolean) => void;
  complete: (rows: RowDTO[]) => void;
  remove: (rows: RowDTO[]) => void;
  remind: (row: RowDTO, at: Date, anchored: boolean, existing: Reminder | null) => void;
  pickReminder: (row: RowDTO, existing: Reminder | null) => void;
  several: (row: RowDTO) => void;
}

const NONE = "-";

const remindTarget = (row: RowDTO, db: AppDb): RemindTarget => {
  const v = reminderDate(row, db);
  return { kind: "row", id: row.id, title: read.text(row, db.p("task.title")) || "Untitled", start: v?.start, allDay: v ? !v.time : undefined };
};

/** "Remind me": the same choices as on the Calendar, and the way out of one that is set. */
function RemindSub({ row, db, act }: { row: RowDTO; db: AppDb; act: MenuActions }) {
  const { list } = useReminders();
  const existing = reminderOf(list, row.id);
  const t = remindTarget(row, db);
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={existing ? BellRing : Bell}>{existing ? `Reminds you ${formatWhen(existing.fireAt).replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase())}` : "Remind me"}</ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-[280px]">
        {reminderPresets(t.start, t.allDay).map((p) => (
          <ContextMenuItem key={p.key} icon={Clock} trailing={<span className="tabular text-tertiary">{presetWhen(p, t.start, t.allDay)}</span>} onSelect={() => act.remind(row, p.at, p.anchored, existing)}>
            {p.label}
          </ContextMenuItem>
        ))}
        <ContextMenuItem icon={Bell} onSelect={() => act.pickReminder(row, existing)}>
          Pick a day and time…
        </ContextMenuItem>
        {existing ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem icon={BellOff} onSelect={() => void removeReminder(existing).catch((e) => notify.fromError(e, "Couldn’t remove the reminder"))}>
              No reminder
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** What can be done with one task, or with all that are selected: a day, another list, a priority, or the Trash. */
function TaskMenu({ rows, db, lists, today, act }: { rows: RowDTO[]; db: AppDb; lists: LifeOsList[] | null; today: string; act: MenuActions }) {
  const row = rows[0];
  const many = rows.length > 1;
  /** What a menu's tick says: only when all of them agree. */
  const same = <T,>(of: (r: RowDTO) => T): T | null => (rows.every((r) => of(r) === of(row)) ? of(row) : null);
  const status = db.p("task.status");
  const project = db.p("task.project");
  const prioProp = db.p("task.priority");
  const done = rows.every((r) => optIs(read.opt(r, status), "done"));
  const hasDay = rows.some((r) => !!dayOf(read.date(r, db.p("task.due"))) || !!dayOf(read.date(r, db.p("task.scheduled"))));
  const prios = (prioProp?.config.options as { id: Id; name: string }[] | undefined) ?? [];
  const at = same((r) => keyOf(read.opt(r, status), STATUS_KEYS));
  const top3 = db.p("task.top3");
  const starred = rows.every((r) => read.bool(r, top3));
  return (
    <>
      {many ? <ContextMenuLabel>{countTasks(rows.length)}</ContextMenuLabel> : null}
      {many && !done ? (
        <ContextMenuItem icon={Check} shortcut="space" onSelect={() => act.complete(rows)}>
          Mark done
        </ContextMenuItem>
      ) : null}
      {done ? null : (
        <>
          <ContextMenuItem icon={CalendarCheck2} shortcut="t" onSelect={() => act.day(rows, today)}>
            Today
          </ContextMenuItem>
          <ContextMenuItem icon={Sunrise} shortcut="shift+t" onSelect={() => act.day(rows, addDays(today, 1))}>
            Tomorrow
          </ContextMenuItem>
          <ContextMenuItem icon={CalendarArrowUp} shortcut="w" onSelect={() => act.day(rows, nextMonday(today))}>
            Next week
          </ContextMenuItem>
          <ContextMenuItem icon={CalendarDays} shortcut="d" onSelect={() => act.pickDay(rows)}>
            {many ? "Pick a day…" : "Pick a day and time…"}
          </ContextMenuItem>
          {hasDay ? (
            <ContextMenuItem icon={CalendarX2} onSelect={() => act.day(rows, null)}>
              Remove the day
            </ContextMenuItem>
          ) : null}
          {many ? null : <RemindSub row={row} db={db} act={act} />}
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={CornerUpRight}>Move to</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuRadioGroup value={at ?? NONE} onValueChange={(v) => act.move(rows, v as (typeof MOVE_KEYS)[number])}>
                {MOVE_KEYS.map((k) => (
                  <ContextMenuRadioItem key={k} value={k}>
                    {laneLabel(k)}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {project && lists?.length ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger icon={FolderKanban}>List</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup value={same((r) => read.rel(r, project)[0] ?? NONE) ?? ""} onValueChange={(v) => act.list(rows, v === NONE ? null : v)}>
                  <ContextMenuRadioItem value={NONE}>No list</ContextMenuRadioItem>
                  {lists.map((l) => (
                    <ContextMenuRadioItem key={l.id} value={l.id}>
                      {l.name || "Untitled"}
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}
          {prios.length ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger icon={Flag}>Priority</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup value={same((r) => read.opt(r, prioProp)?.id ?? NONE) ?? ""} onValueChange={(v) => act.priority(rows, v === NONE ? null : v)}>
                  {prios.map((o) => (
                    <ContextMenuRadioItem key={o.id} value={o.id}>
                      {prioName(o)}
                    </ContextMenuRadioItem>
                  ))}
                  <ContextMenuRadioItem value={NONE}>No priority</ContextMenuRadioItem>
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}
          {top3 ? (
            <ContextMenuItem icon={Star} shortcut="s" onSelect={() => act.top3(rows, !starred)}>
              {starred ? "Take out of the top 3" : "Top 3 today"}
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
        </>
      )}
      {many ? null : (
        <>
          <ContextMenuItem icon={PanelRight} shortcut="Enter" onSelect={() => useUi.getState().openPeek({ t: "row", id: row.id })}>
            Open
          </ContextMenuItem>
          <ContextMenuItem icon={ListChecks} shortcut="x" onSelect={() => act.several(row)}>
            Select several
          </ContextMenuItem>
          <ContextMenuItem icon={LinkIcon} onSelect={() => void copyRowLink(row.id)}>
            Copy link
          </ContextMenuItem>
        </>
      )}
      <ContextMenuItem icon={Trash2} destructive shortcut="Delete" onSelect={() => act.remove(rows)}>
        Delete
      </ContextMenuItem>
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── the list

/** A completion this screen made: the task as it was, so it can be put back where it came from. */
interface Completion {
  row: RowDTO;
  beforeId: Id | null;
  list: string | null;
  /** Taken back (a second click or Undo): no "Task completed" toast any more. */
  undone?: boolean;
  /** Its place in the app's undo history, so ⌘Z takes back the tick too. */
  cmd?: UndoCommand;
}

/** A completion whose row is still on screen: its exit timers, its Undo toast and its write. */
interface Pending {
  done: Completion;
  timers: number[];
  toast: string | null;
  write: Promise<unknown>;
  /** When its exit ends (performance.now() time); 0 under reduced motion (no exit). */
  until: number;
}

const NO_ROWS: ReadonlySet<string> = new Set();
/** The place of a row that has not been read yet. */
const UNREAD = /^i\d+$/;

function whenTarget(rows: RowDTO[], db: AppDb): WhenTarget {
  const row = rows[0];
  return {
    title: rows.length > 1 ? countTasks(rows.length) : read.text(row, db.p("task.title")) || "Untitled",
    day: dayOf(read.date(row, db.p("task.scheduled"))) ?? dayOf(read.date(row, db.p("task.due"))),
    minutes: planMinutes(row, db),
    many: rows.length > 1,
  };
}

/** A task this client just added: it fades in and scrolls into view. */
export interface Added {
  id: Id;
}

export interface TaskRowsProps {
  db: AppDb | undefined;
  query: DbQueryOverride | null;
  /** An order the database can't sort by (see `useTaskWindow`). */
  arrange?: ((rows: readonly RowDTO[]) => RowDTO[]) | null;
  label: string;
  today: string;
  lists: LifeOsList[] | null;
  /** Inside a list the rows don't repeat its name. */
  inList?: boolean;
  /** The task list on screen: what goes without saying there is left out of the rows. */
  lane?: LaneKey;
  /** Only the first few (a project shows seven). */
  max?: number;
  /** Up on the first task, or the last one went away: to the field above. */
  onTop?: () => void;
  /** Set to a function that puts the focus on the first task (Down in the field above). */
  enter?: RefObject<(() => void) | null>;
  added?: Added | null;
  empty: ReactNode;
  /** A tick (or its undo) changes the counts at once; the refresh that follows brings the same numbers. */
  onTick: (row: RowDTO, done: boolean, db: AppDb, list: string | null) => void;
  holdUntil: RefObject<number>;
  onSettled: () => void;
}

export function TaskRows({ db, query, arrange, label, today, lists, inList, lane, max, onTop, enter, added, empty, onTick, holdUntil, onSettled }: TaskRowsProps) {
  const reduced = useReducedMotionPref();
  const status = db?.p("task.status");
  // While a completed row plays its exit, refreshes wait (the row stays until it has faded).
  const hold = useCallback(() => holdUntil.current, [holdUntil]);
  const win = useTaskWindow(db?.id, query, hold, arrange);
  const [leaving, setLeaving] = useState<ReadonlySet<Id>>(new Set());
  const [glide, setGlide] = useState(false);
  const fresh = useRef(new Map<Id, number>());
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (ms: number, fn: () => void) => {
    const t = window.setTimeout(fn, ms);
    timers.current.push(t);
    return t;
  };
  const pending = useRef(new Map<Id, Pending>());
  const [reveal, setReveal] = useState<Id | null>(null);
  const revealed = useCallback(() => setReveal(null), []);
  const glideNow = () => {
    setGlide(true);
    later(EXIT_MS + 60, () => setGlide(false));
  };
  const markFresh = (id: Id) => {
    if (!reduced) fresh.current.set(id, performance.now() + FRESH_MS);
    glideNow();
  };
  // The parent says which task was just added (its row arrives with the refresh).
  const seenAdded = useRef<Added | null>(null);
  if (added && added !== seenAdded.current) {
    seenAdded.current = added;
    if (!reduced) fresh.current.set(added.id, performance.now() + FRESH_MS);
  }
  useEffect(() => {
    if (!added) return;
    glideNow();
    setReveal(added.id);
    // Only for a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [added]);
  const listNames = useMemo(() => new Map(inList ? [] : (lists ?? []).map((l) => [l.id, l.name] as const)), [lists, inList]);

  const unleave = (id: Id) =>
    setLeaving((s) => {
      if (!s.has(id)) return s;
      const n = new Set(s);
      n.delete(id);
      return n;
    });

  /** Completions being taken back: refreshes wait for both of their writes. */
  const reopening = useRef(0);
  /**
   * Refreshes of the list and of the counts wait while any completed row is still playing its exit, or a completion
   * is being taken back, so several quick ticks each keep their full tick, strike and exit.
   */
  const rehold = () => {
    let until = reopening.current > 0 ? performance.now() + 5_000 : 0;
    for (const p of pending.current.values()) until = Math.max(until, p.until);
    holdUntil.current = until;
  };
  const exiting = () => [...pending.current.values()].some((p) => p.until > 0);

  /**
   * Takes a completion back (a second click on the struck row, or Undo): its exit stops, its toast goes, and the task
   * returns to the list it came from. A row still on screen un-ticks in place; one that already left fades back in.
   */
  const reopen = async (c: Completion) => {
    if (!db || !status) return;
    c.undone = true;
    // Taken back by a click: ⌘Z has nothing left to undo here (from the toast or ⌘Z the history does this itself).
    if (c.cmd) useUndo.setState((s) => ({ past: s.past.filter((x) => x !== c.cmd) }));
    const id = c.row.id;
    const p = pending.current.get(id);
    pending.current.delete(id);
    if (p) {
      p.timers.forEach((t) => window.clearTimeout(t));
      if (p.toast) notify.dismiss(p.toast);
      // Nothing refreshes until both writes are in (the completion alone would drop the row for a moment).
      reopening.current += 1;
    }
    rehold();
    unleave(id);
    onTick(c.row, false, db, c.list);
    if (win.indexOf(id) >= 0) win.patch(id, (r) => ({ ...r, values: { ...r.values, [status.id]: statusCell(status, c.beforeId) } }));
    else markFresh(id);
    let failed = false;
    try {
      // The completion is written first, so the two writes land in order.
      if (p) await p.write.catch(() => undefined);
      await setTaskStatus(db, id, c.beforeId ?? optionFor(status, "next"), false, today);
    } catch (e) {
      failed = true;
      notify.fromError(e, "Couldn’t update the task");
    } finally {
      if (p) reopening.current -= 1;
      rehold();
      // After the writes (or a failed one: the list and the counts come back as they are saved).
      if (p || failed) {
        if (!exiting()) void win.refresh();
        onSettled();
      }
    }
  };

  const toggle = async (row: RowDTO) => {
    if (!db || !status) return;
    // A second click while the completed row is still on screen is an "oops": put it back where it was.
    const again = pending.current.get(row.id);
    if (again) return reopen(again.done);
    const done = optIs(read.opt(row, status), "done");
    const before = row.values[status.id];
    const beforeId = before && (before.t === "status" || before.t === "select") ? before.v : null;
    const nextId = optionFor(status, done ? "next" : "done");
    if (!nextId) return;
    const title = read.text(row, db.p("task.title")) || "Untitled";
    const repeats = !!row.values[db.p("task.recurrence")?.id ?? ""];
    const list = done ? "next" : keyOf(read.opt(row, status), STATUS_KEYS);
    onTick(row, !done, db, list);
    win.patch(row.id, (r) => ({ ...r, values: { ...r.values, [status.id]: statusCell(status, nextId) } }));
    const write = setTaskStatus(db, row.id, nextId, !done, today);
    const completion: Completion = { row, beforeId, list };
    if (!done) {
      const entry: Pending = { done: completion, timers: [], toast: null, write, until: reduced ? 0 : performance.now() + TICK_MS + 20 + EXIT_MS };
      pending.current.set(row.id, entry);
      const forget = () => {
        if (pending.current.get(row.id) === entry) pending.current.delete(row.id);
      };
      if (!reduced) {
        // Tick and strike (160 ms), then the row fades and lifts 4 px (160 ms) and leaves the list here, without a
        // refetch (the rows below glide up); the list refreshes once the last exit on screen has played.
        rehold();
        entry.timers.push(later(TICK_MS + 20, () => setLeaving((s) => new Set(s).add(row.id))));
        entry.timers.push(
          later(TICK_MS + 20 + EXIT_MS, () => {
            forget();
            rehold();
            glideNow();
            unleave(row.id);
            win.drop(row.id);
            if (!exiting()) void win.refresh();
          }),
        );
      } else {
        // Reduced motion: the row goes with the next refresh; a click until then still takes it back.
        entry.timers.push(later(2_000, forget));
      }
    }
    try {
      await write;
    } catch (e) {
      // Nothing was saved: the row stops leaving, and the list and the counts come back as they are saved.
      const p = pending.current.get(row.id);
      if (p) p.timers.forEach((t) => window.clearTimeout(t));
      pending.current.delete(row.id);
      rehold();
      unleave(row.id);
      notify.fromError(e, "Couldn’t update the task");
      void win.refresh();
      onSettled();
      return;
    }
    if (!done && !completion.undone) {
      const cmd: UndoCommand = {
        label: "Complete task",
        do: async () => {
          completion.undone = false;
          onTick(row, true, db, list);
          await setTaskStatus(db, row.id, nextId, true, today);
        },
        undo: () => reopen(completion),
      };
      completion.cmd = cmd;
      useUndo.getState().push(cmd);
      const toast = notify.undo(repeats ? "Next one is scheduled" : "Task completed", () => useUndo.getState().undoCommand(cmd).then(() => undefined), { description: repeats ? "This task repeats." : title });
      cmd.toastId = toast;
      const p = pending.current.get(row.id);
      if (p) p.toast = toast;
    }
  };

  // ── several at once

  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_ROWS);
  /** "Select several" from the menu: plain clicks pick rows too, until nothing is picked. */
  const [several, setSeveral] = useState(false);
  const letGo = useCallback(() => {
    setSelected((s) => (s.size ? NO_ROWS : s));
    setSeveral(false);
  }, []);
  const queryKey = JSON.stringify(query);
  useEffect(letGo, [queryKey, letGo]);
  // Esc lets go wherever the focus is (a menu that closed leaves it on the page), but never under an open menu or dialog.
  const holding = selected.size > 0;
  useEffect(() => {
    if (!holding) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
      letGo();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [holding, letGo]);
  const pick = (next: ReadonlySet<string>) => {
    if (!next.size) return letGo();
    setSelected(next);
    // Rows further down that are not read yet stand as "i123": read them, so the selection holds the tasks themselves.
    if ([...next].some((id) => UNREAD.test(id)))
      void win
        .all()
        .then((rows) => setSelected(new Set([...next].flatMap((id) => (UNREAD.test(id) ? (rows[Number(id.slice(1))]?.id ?? []) : id)))))
        .catch((e) => notify.fromError(e, "Couldn’t read the tasks"));
  };
  /** The tasks an action is for: all that are selected when this one is among them, else this one. */
  const chosen = async (id: string): Promise<RowDTO[]> => {
    const one = byId(id);
    if (selected.size < 2 || !selected.has(id)) return one ? [one] : [];
    const near = [...selected].flatMap((x) => byId(x) ?? []);
    return near.length === selected.size ? near : (await win.all()).filter((r) => selected.has(r.id));
  };

  // ── the row menu's writes: each can be undone from its toast or with ⌘Z

  const change = (rows: RowDTO[], cells: (row: RowDTO) => Record<Id, CellValue | null>, toast: string) => {
    glideNow();
    letGo();
    void changeTasks(rows, cells, rows.length > 1 ? `${countTasks(rows.length)}: ${toast}` : toast);
  };
  const [picking, setPicking] = useState<RowDTO[] | null>(null);
  const [reminding, setReminding] = useState<{ row: RowDTO; existing: Reminder | null } | null>(null);
  const remind = async (row: RowDTO, at: Date, anchored: boolean, existing: Reminder | null, repeat?: ReminderRepeat | null) => {
    if (!db) return;
    try {
      await setReminder(remindTarget(row, db), at, existing, anchored, repeat);
      saidReminder(at, repeat);
    } catch (e) {
      notify.fromError(e, "Couldn’t set the reminder");
    }
  };
  const act: MenuActions = {
    day: (rows, day) => {
      if (!db) return;
      glideNow();
      letGo();
      void moveTasks(rows, db, day, today);
    },
    pickDay: setPicking,
    move: (rows, key) => {
      const id = optionFor(status, key);
      if (status && id) change(rows, () => ({ [status.id]: statusCell(status, id) }), `Moved to ${laneLabel(key)}`);
    },
    list: (rows, id) => {
      const p = db?.p("task.project");
      if (p) change(rows, () => ({ [p.id]: id ? write.rel([id]) : null }), id ? `Moved to ${lists?.find((l) => l.id === id)?.name || "the list"}` : "Taken out of its list");
    },
    priority: (rows, id) => {
      const p = db?.p("task.priority");
      if (p) change(rows, () => ({ [p.id]: id ? write.select(id) : null }), id ? "Priority set" : "Priority removed");
    },
    top3: (rows, on) => {
      const p = db?.p("task.top3");
      if (p) change(rows, () => ({ [p.id]: write.check(on) }), on ? "In today’s top 3" : "Out of today’s top 3");
    },
    complete: (rows) => {
      const id = optionFor(status, "done");
      const completed = db?.p("task.completed");
      const open = rows.filter((r) => !optIs(read.opt(r, status), "done"));
      if (!status || !id || !open.length) return;
      glideNow();
      letGo();
      void changeTasks(open, () => ({ [status.id]: statusCell(status, id), ...(completed ? { [completed.id]: write.date(today) } : {}) }), `${countTasks(open.length)} done`);
    },
    remove: (rows) => void remove(rows),
    remind: (row, at, anchored, existing) => void remind(row, at, anchored, existing),
    pickReminder: (row, existing) => setReminding({ row, existing }),
    several: (row) => {
      setSeveral(true);
      setSelected(new Set([row.id]));
    },
  };
  const remove = async (gone: RowDTO[]) => {
    if (!db || !gone.length) return;
    const title = read.text(gone[0], db.p("task.title")) || "Untitled";
    const ids = gone.map((r) => r.id);
    const many = ids.length > 1;
    letGo();
    try {
      await undoable(
        {
          label: many ? "Delete tasks" : "Delete task",
          do: async () => {
            glideNow();
            markUserEdit();
            ids.forEach((id) => win.drop(id));
            await api.db.rowsDelete({ ids });
          },
          undo: async () => {
            ids.forEach(markFresh);
            markUserEdit();
            await api.db.rowsRestore({ ids });
          },
        },
        { toast: many ? `${countTasks(ids.length)} deleted` : `“${title.length > 40 ? `${title.slice(0, 39)}…` : title}” deleted` },
      );
    } catch (e) {
      notify.fromError(e, many ? "Couldn’t delete the tasks" : "Couldn’t delete the task");
      void win.refresh();
      onSettled();
    }
  };

  // One Tab stop for the whole list; the task that takes the place of a ticked or deleted one gets the focus.
  const scroller = useRef<((i: number) => void) | null>(null);
  const ids = useMemo(() => Array.from({ length: Math.min(win.total ?? 0, max ?? Number.POSITIVE_INFINITY) }, (_, i) => win.rowAt(i)?.id ?? `i${i}`), [win, max]);
  const byId = (id: string) => win.rowAt(win.indexOf(id));
  const onRow = (fn: (rows: RowDTO[]) => void) => (list: string[]) =>
    void chosen(list[0]).then((rows) => rows.length && fn(rows)).catch((e) => notify.fromError(e, "Couldn’t read the tasks"));
  const rows = useRowKeys({
    ids,
    onOpen: (id) => useUi.getState().openPeek({ t: "row", id }),
    onToggle: (id) => {
      const row = byId(id);
      if (selected.size > 1 && selected.has(id)) onRow(act.complete)([id]);
      else if (row) void toggle(row);
    },
    onDelete: onRow((r) => void remove(r)),
    multi: true,
    selected,
    onSelect: pick,
    keys: {
      t: onRow((r) => act.day(r, today)),
      "shift+t": onRow((r) => act.day(r, addDays(today, 1))),
      w: onRow((r) => act.day(r, nextMonday(today))),
      d: onRow((r) => act.pickDay(r)),
      s: onRow((r) => act.top3(r, !r.every((x) => read.bool(x, db?.p("task.top3"))))),
    },
    scrollTo: (i) => scroller.current?.(i),
    onEmpty: onTop,
    onTop,
  });
  if (enter) enter.current = ids.length ? () => rows.focus() : null;
  const [menuRows, setMenuRows] = useState<RowDTO[]>([]);
  const openRow = (row: RowDTO) => {
    if (!several) return useUi.getState().openPeek({ t: "row", id: row.id });
    const next = new Set(selected);
    if (!next.delete(row.id)) next.add(row.id);
    pick(next);
  };
  const first = [...selected].find((id) => byId(id));
  const many = selected.size > 1 || several;
  const rowUnder = (el: EventTarget | null): RowDTO | null => {
    const id = (el as Element | null)?.closest?.<HTMLElement>("[data-row]")?.dataset.row;
    const i = id ? win.indexOf(id) : -1;
    return i < 0 ? null : (win.rowAt(i) ?? null);
  };

  if (!db || win.total === null)
    return (
      <div data-route-busy="">
        <Skeleton height={ROW_H * 3} radius={10} />
      </div>
    );
  return (
    <>
      {win.total === 0 ? (
        empty
      ) : (
        <ContextMenu>
          <ContextMenuTrigger
            asChild
            onContextMenu={(e) => {
              const row = rowUnder(e.target);
              if (!row) return e.preventDefault(); // not on a task: no menu of ours
              // The rest of a long selection arrives in a moment; the row under the pointer is there at once.
              setMenuRows([row]);
              if (selected.size > 1 && selected.has(row.id)) void chosen(row.id).then(setMenuRows).catch(() => undefined);
            }}
          >
            <div>
              <div {...rows.list}>
                <VirtualRows win={win} db={db} today={today} label={`${label}. Space ticks, Enter opens.`} listNames={listNames} leaving={leaving} fresh={fresh.current} glide={glide} reveal={reveal} onRevealed={revealed} onToggle={(r) => void toggle(r)} lane={lane} keys={rows.row} clicks={(row) => rows.click(row.id, () => openRow(row))} scroller={scroller} max={max} />
              </div>
              {many && first ? (
                <div className="lo-picked" role="toolbar" aria-label="Selected tasks">
                  <div>
                    <span className="lo-picked-n tabular" aria-live="polite">
                      {selected.size.toLocaleString()} selected
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => onRow(act.complete)([first])}>
                      Done
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onRow((r) => act.day(r, today))([first])}>
                      Today
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onRow((r) => act.day(r, addDays(today, 1)))([first])}>
                      Tomorrow
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onRow(act.pickDay)([first])}>
                      Pick a day…
                    </Button>
                    <span data-row={first}>
                      <IconButton size="sm" icon={MoreHorizontal} label="More for the selected tasks" aria-haspopup="menu" onClick={openMenu} />
                    </span>
                    <IconButton size="sm" icon={X} label="Clear the selection (Esc)" onClick={letGo} />
                  </div>
                </div>
              ) : null}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent width={232}>{menuRows.length ? <TaskMenu rows={menuRows} db={db} lists={lists} today={today} act={act} /> : null}</ContextMenuContent>
        </ContextMenu>
      )}
      <WhenDialog
        target={picking ? whenTarget(picking, db) : null}
        today={today}
        onClose={() => setPicking(null)}
        onDay={(day) => {
          if (picking) act.day(picking, day);
          setPicking(null);
        }}
        onPlan={(start, end) => {
          if (picking) change(picking, (r) => planCells(r, db, start, end), `Planned for ${dayInWords(dayOf({ start: start.toISOString(), time: true }) ?? today, today)}, ${clockText(start)}`);
          setPicking(null);
        }}
      />
      {reminding ? (
        <PickTimeDialog
          open
          onOpenChange={(o) => !o && setReminding(null)}
          about={read.text(reminding.row, db.p("task.title")) || "Untitled"}
          initialMs={reminding.existing?.fireAt ?? reminderPresets(reminderDate(reminding.row, db)?.start, !reminderDate(reminding.row, db)?.time)[0]?.at.getTime() ?? Date.now() + 3_600_000}
          initialRepeat={reminding.existing?.repeat}
          onSave={(at, repeat) => remind(reminding.row, at, !!reminderDate(reminding.row, db), reminding.existing, repeat)}
        />
      ) : null}
    </>
  );
}
