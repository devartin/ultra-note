/**
 * Tasks hub (app id `life-os`, §16.6; called "Tasks" since 1.0): Tasks · Lists · Review. It lands on Tasks with focus
 * in the quick-add field; the day itself (due and overdue tasks, agenda, habits) lives on Home.
 *
 * Fast at any size (1.0): the header counts, the Lists summaries and the Review figures come from Rust
 * (`lifeos_today`, `lifeos_lists`); the task list pages its rows through the windowed `db_query` (filter and sort in
 * Rust) into a virtualised list, so a list of thousands of tasks renders a screenful of rows.
 *
 * Motion (brief §4): completing a task draws the tick and the strike-through (160 ms), then the row fades and lifts
 * 4 px (160 ms) and the rows below glide up; rows this client adds (quick add, undo) fade in 160 ms + 4 px. Rows that
 * arrive from a refresh or the first load never animate. Under reduced motion the tick is instant and the row goes at
 * once. Counts roll only after the user's own tick or add (markUserEdit).
 *
 * Options are matched by manifest key (`done`, `next`, `p1`), the option id on both backends, so renamed statuses
 * keep working.
 */
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowRight, Check, FolderKanban, Inbox, RotateCcw, Star, Target } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { api } from "@/backend";
import type { CellValue, DbQueryOverride, Id, LifeAppInstance, LifeOsList, LifeOsToday, RowDTO } from "@/backend/types";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { parseNatural } from "@/lib/nlp";
import { clockText } from "@/features/calendar/clock";
import { regionDayFirst } from "@/features/search/dayOrder";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { EmptyState } from "@/ui/EmptyState";
import { Kbd } from "@/ui/Kbd";
import { Progress } from "@/ui/Progress";
import { RollingNumber, markUserEdit } from "@/ui/motion/RollingNumber";
import { REGISTER } from "@/ui/motion/register";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { Segmented } from "@/ui/Segmented";
import { Skeleton } from "@/ui/Skeleton";
import { Tag } from "@/ui/Tag";
import { PageIcon } from "@/features/shell/PageIcon";
import { AppHeader } from "../AppHeader";
import { MissingData } from "../MissingData";
import { QuickField } from "../QuickField";
import { dayOf, keyOf, localDay, optIs, optionFor, read, write } from "../cells";
import { useAppDatabases, type AppDb } from "../data";
import { appVars, identity } from "../identity";
import { fileInList, listCompletion, readFrom } from "../quickAdd";
import { useTaskWindow, type TaskWindow } from "../taskWindow";
import { setTaskStatus, useLifeOsLists, useLifeOsToday, useToday } from "../views";

/** The Review tab and its chart load on first use: the task list opens without the chart code. */
const ReviewTab = lazy(() => import("./LifeOSReview"));

type Tab = "tasks" | "lists" | "review";

/** Task row height (px): fixed, so the virtualiser never measures. */
const ROW_H = 40;
/** Tick + strike-through, then the exit (register: taskComplete). */
const TICK_MS = REGISTER.taskComplete.in;
const EXIT_MS = REGISTER.taskComplete.out;
/** A row this client added keeps its entrance this long (register: rowInsert). */
const FRESH_MS = REGISTER.rowInsert.in + 340;

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
};

/** "Today", "Tomorrow", "2 days ago" … for a due date, on its day in the Settings time zone (as Rust counts it). */
function dueLabel(due: { start: string; time?: boolean } | null | undefined, today: string): { text: string; cls?: string } | null {
  const d = dayOf(due);
  if (!d) return null;
  if (d < today) {
    const n = Math.round((new Date(`${today}T12:00:00`).getTime() - new Date(`${d}T12:00:00`).getTime()) / 86_400_000);
    return { text: n === 1 ? "Yesterday" : `${n} days ago`, cls: "lo-due-over" };
  }
  if (d === today) return { text: "Today", cls: "lo-due-today" };
  if (d === addDays(today, 1)) return { text: "Tomorrow" };
  return { text: new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) };
}

/** Priority / quadrant option keys shown as a dot (colour by key in CSS). */
const PRIO_KEYS = ["p1", "p2", "p3", "p4", "do", "do_now", "schedule", "delegate", "drop"];

/** The task lists (status option keys) in order, with their labels. */
const LISTS = [
  { key: "inbox", label: "Inbox" },
  { key: "next", label: "Next" },
  { key: "scheduled", label: "Scheduled" },
  { key: "waiting", label: "Waiting" },
  { key: "someday", label: "Someday" },
  { key: "done", label: "Done" },
] as const;
type ListKey = (typeof LISTS)[number]["key"];

const statusCell = (p: { type: string }, id: Id | null): CellValue => (p.type === "select" ? write.select(id) : write.status(id));

// ───────────────────────────────────────────────────────────────────────────── task row

interface RowProps {
  row: RowDTO;
  db: AppDb;
  today: string;
  listName?: string | null;
  leaving: boolean;
  fresh: boolean;
  onToggle: (row: RowDTO) => void;
}

function TaskRow({ row, db, today, listName, leaving, fresh, onToggle }: RowProps) {
  const status = read.opt(row, db.p("task.status"));
  const done = optIs(status, "done");
  const prio = read.opt(row, db.p("task.priority"));
  const prioKey = keyOf(prio, PRIO_KEYS);
  const due = read.date(row, db.p("task.due"));
  const sched = read.date(row, db.p("task.scheduled"));
  const dl = dueLabel(due, today);
  // The due time follows its day, kept apart and with minutes ("Tomorrow · 3:00 PM", as the quick-add chip and
  // Calendar's reminders read), unless the row shows its time block already.
  const dueTime = due?.time && due.start && !sched?.time ? ` · ${clockText(due.start)}` : "";
  const title = read.text(row, db.p("task.title")) || "Untitled";
  const repeat = row.values[db.p("task.recurrence")?.id ?? ""];
  const top3 = read.bool(row, db.p("task.top3"));
  const p = prioKey === "p1" || prioKey === "do" || prioKey === "do_now" ? "1" : prioKey === "p2" ? "2" : undefined;
  return (
    <div className="lo-task" data-done={done ? "" : undefined} data-leaving={leaving ? "" : undefined} data-fresh={fresh ? "" : undefined}>
      <button type="button" className="lo-check" data-p={p} aria-label={done ? `Mark “${title}” not done` : `Complete “${title}”`} aria-pressed={done} onClick={() => onToggle(row)}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path className="lo-check-tick" pathLength={1} d="M4.6 8.3 7 10.7l4.5-5" />
        </svg>
      </button>
      <button type="button" className="lo-task-title" onClick={() => useUi.getState().openPeek({ t: "row", id: row.id })}>
        <span className="lo-task-text">{title}</span>
      </button>
      <span className="lo-meta">
        {top3 ? <Star size={11} aria-label="Top 3" /> : null}
        {repeat ? <RotateCcw size={11} aria-label="Repeats" /> : null}
        {listName ? <span className="max-w-[140px] truncate">{listName}</span> : null}
        {sched?.time && sched.start ? <span className="tabular">{clockText(sched.start)}</span> : null}
        {dl ? (
          <span className={cn("tabular", !done && dl.cls)}>
            {dl.text}
            {dueTime}
          </span>
        ) : null}
        {prio ? <span className="lo-pri" data-k={prioKey ?? undefined} title={prio.name} /> : null}
      </span>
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

/** The virtualised list of one task list, in the main pane's scroll (only a screenful of rows is in the DOM). */
function TaskList({ win, db, today, listNames, leaving, fresh, glide, reveal, onRevealed, onToggle }: { win: TaskWindow; db: AppDb; today: string; listNames: Map<Id, string>; leaving: ReadonlySet<Id>; fresh: Map<Id, number>; glide: boolean; reveal: Id | null; onRevealed: () => void; onToggle: (row: RowDTO) => void }) {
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
  const total = win.total ?? 0;
  const v = useVirtualizer({
    count: total,
    getScrollElement: () => scrollEl,
    estimateSize: () => ROW_H,
    overscan: 10,
    scrollMargin: margin,
    getItemKey: (i) => win.rowAt(i)?.id ?? `i${i}`,
  });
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
    <div ref={listRef} className="lo-vlist" data-glide={glide ? "" : undefined} style={boxStyle(v.getTotalSize())} role="list" aria-label="Tasks">
      {items.map((it) => {
        const row = win.rowAt(it.index);
        return (
          <div key={it.key} className="lo-vrow" role="listitem" style={rowStyle(it.start - margin)}>
            {row ? (
              <TaskRow row={row} db={db} today={today} listName={listNames.get(read.rel(row, projectProp)[0] ?? "")} leaving={leaving.has(row.id)} fresh={(fresh.get(row.id) ?? 0) > now} onToggle={onToggle} />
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

// ───────────────────────────────────────────────────────────────────────────── quick add

/** "Thu, Dec 3 · 3:00 PM": the day and the time kept apart, minutes always shown (as Home and Calendar's reminders). */
function chipWhen(d: Date, timed: boolean): string {
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return timed ? `${day} · ${clockText(d)}` : day;
}

function QuickAdd({ db, lists, today, autoFocus, inputRef, onAdded }: { db: AppDb | undefined; lists: LifeOsList[] | null; today: string; autoFocus?: boolean; inputRef: RefObject<HTMLInputElement | null>; onAdded: (list: ListKey, id: Id) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // Enter pressed before the tasks database has loaded: the task is added as soon as it has.
  const [queued, setQueued] = useState(false);
  // Tasks lands with focus here, and the field takes typing at once: it never waits for the database (keys typed
  // into a focused field that ignores them would be lost without a sign).
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus, inputRef]);
  // "#Plan the move" puts the task in the list with that name; the rest is read for its title, day and priority.
  const named = useMemo(() => (lists?.length && text.includes("#") ? fileInList(text, lists) : null), [text, lists]);
  // A "#name" still being typed that starts a list's name ("#plan th") files the task in that list too (the preview
  // shows it); Tab writes the name out so more can be typed after it.
  const completion = useMemo(() => (lists?.length && !named && text.includes("#") ? listCompletion(text, lists) : null), [text, lists, named]);
  const list = named?.list ?? completion?.list ?? null;
  const body = named ? named.rest : completion ? text.slice(0, completion.from) : text;
  // Typed dates read in the date format setting's day/month order ("3/12" is 3 December day-first), as capture does.
  const parsed = useMemo(() => (body.trim() ? parseNatural(body, readFrom(body, today), { dayFirst: regionDayFirst() }) : null), [body, today]);
  const complete = () => {
    if (!completion) return false;
    setText(`${text.slice(0, completion.from)}#${completion.list.name.trim()} `);
    return true;
  };
  const submit = async () => {
    if (!parsed || !parsed.title.trim() || busy) return;
    if (!db) {
      setQueued(true);
      return;
    }
    setBusy(true);
    try {
      const values: Record<Id, CellValue> = {};
      const title = db.p("task.title");
      if (title) values[title.id] = write.text(parsed.title.trim());
      const status = db.p("task.status");
      // A task with a day is scheduled (the hint promises it); without one it waits in the Inbox.
      const key: ListKey = parsed.start ? "scheduled" : "inbox";
      const st = optionFor(status, key);
      if (status && st) values[status.id] = statusCell(status, st);
      const due = db.p("task.due");
      if (due && parsed.start) values[due.id] = parsed.hasTime ? write.date(parsed.start.toISOString(), parsed.end?.toISOString(), true) : write.date(localDay(parsed.start));
      const prio = db.p("task.priority");
      const pKey = parsed.priority === "high" ? "p1" : parsed.priority === "med" ? "p2" : parsed.priority === "low" ? "p4" : null;
      const pid = pKey ? optionFor(prio, pKey) : null;
      if (prio && pid) values[prio.id] = write.select(pid);
      const project = db.p("task.project");
      if (project && list) values[project.id] = write.rel([list.id]);
      // Source is a text column on desktop and a select in older browser-preview data.
      const src = db.p("task.source");
      if (src?.type === "text") values[src.id] = write.text("Quick add");
      else {
        const sid = optionFor(src, "quick_add");
        if (src && sid) values[src.id] = write.select(sid);
      }
      const est = db.p("task.estimate");
      if (est && parsed.durationMinutes) values[est.id] = write.num(parsed.durationMinutes);
      markUserEdit();
      const row = await api.db.rowCreate({ databaseId: db.id, values });
      setText("");
      // The new task stays in view: the list switches to the one it landed in, and the row fading in at the top is the
      // confirmation (VIS-13: no toast for a row you can see).
      onAdded(key, row.id);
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
  const meta: string[] = [];
  if (parsed?.start) meta.push(chipWhen(parsed.start, parsed.hasTime));
  if (parsed?.priority) meta.push(parsed.priority === "high" ? "High priority" : parsed.priority === "med" ? "Medium priority" : "Low priority");
  if (list) meta.push(list.name);
  if (parsed?.durationMinutes) meta.push(`${parsed.durationMinutes} min`);
  const tab = completion ? (
    <span className="lo-field-hint">
      <Kbd keys="tab" size="xs" /> #{completion.list.name.trim()}
    </span>
  ) : null;
  const help: ReactNode = parsed?.title.trim() ? (
    <>
      <span className="lo-field-what">{parsed.title.trim()}</span>
      {meta.map((m) => (
        <span key={m} className="lo-field-chip">
          {m}
        </span>
      ))}
      <span className="lo-field-chip">{parsed.start ? "Scheduled" : "Inbox"}</span>
      {tab}
    </>
  ) : tab ? (
    tab
  ) : (
    <span className="lo-field-hint">
      Press <Kbd keys="enter" size="xs" /> to add it to your Inbox. Add a day (“tomorrow 3pm”) to schedule it{lists?.length ? `, or #${lists[0].name.trim() || "list"} to file it` : ""}.
    </span>
  );
  return <QuickField id="lo-quickadd" inputRef={inputRef} value={text} onChange={setText} onSubmit={() => void submit()} onTab={complete} busy={busy || queued} placeholder="Add a task, e.g. call the bank tomorrow 3pm" label="Add a task" help={help} ready={!!parsed?.title.trim()} />;
}

// ───────────────────────────────────────────────────────────────────────────── page

export default function LifeOS({ instance, tab: tabProp }: { instance: LifeAppInstance; tab?: string }) {
  // "projects" is the pre-1.0 name of the Lists tab (older links and insights).
  const tab = (tabProp === "projects" ? "lists" : ["tasks", "lists", "review"].includes(tabProp ?? "") ? tabProp : "tasks") as Tab;
  const { byRole, dbs } = useAppDatabases(instance.id);
  const tasksDb = byRole("task.status");
  const projectsDb = byRole("project.status");
  const dailyDb = byRole("daily.weekly_review");
  const today = useToday();
  // While a completed row plays its exit (or a completion is being taken back), refreshes of the list and of the
  // counts wait, so neither flickers between the two writes.
  const holdUntil = useRef(0);
  const hold = useCallback(() => holdUntil.current, []);
  const { view, setView, refresh: refreshCounts } = useLifeOsToday(instance.id, today, hold);
  const { lists } = useLifeOsLists(instance.id);

  const setTab = (t: Tab) => navigate({ t: "app", instanceId: instance.id, tab: t });
  // Truth: the counts appear once they have loaded; never "0 open" while they load (the line is kept empty, `null`, so the
  // quick add below never moves). They roll after your own edits.
  const subtitle = view ? (
    <span>
      <RollingNumber value={view.open} /> open
      {view.dueToday ? (
        <>
          {" · "}
          <RollingNumber value={view.dueToday} /> due today
        </>
      ) : null}
      {view.overdue ? (
        <>
          {" · "}
          <RollingNumber value={view.overdue} /> overdue
        </>
      ) : null}
      {view.inbox ? (
        <>
          {" · "}
          <RollingNumber value={view.inbox} /> in Inbox
        </>
      ) : null}
    </span>
  ) : null;

  /**
   * Optimistic header counts after a tick (the refresh that follows brings the same numbers). `list` is the list the
   * task leaves (done) or goes back to (reopened). Due days are read in the Settings time zone, as Rust reads them.
   */
  const countTick = useCallback(
    (row: RowDTO, done: boolean, db: AppDb, list: string | null) => {
      const due = dayOf(read.date(row, db.p("task.due")));
      const d = done ? -1 : 1;
      setView((v): LifeOsToday => ({
        ...v,
        open: Math.max(0, v.open + d),
        dueToday: Math.max(0, v.dueToday + (due === today ? d : 0)),
        overdue: Math.max(0, v.overdue + (due && due < today ? d : 0)),
        inbox: Math.max(0, v.inbox + (list === "inbox" ? d : 0)),
      }));
    },
    [setView, today],
  );

  return (
    <div className="la-hub" style={appVars("life-os")}>
      <AppHeader<Tab>
        instance={instance}
        title={identity("life-os").name}
        subtitle={subtitle}
        tabs={[
          { value: "tasks", label: "Tasks", icon: Inbox },
          { value: "lists", label: "Lists", icon: FolderKanban },
          { value: "review", label: "Review", icon: RotateCcw },
        ]}
        tab={tab}
        onTab={setTab}
      />
      <div className="la-hub-body">
        {dbs && !tasksDb ? (
          <MissingData instance={instance} icon={Target} title="Your task list is missing" body="It was deleted or moved to the Trash. Bring it back restores it from the Trash with all its tasks, or makes a new, empty one." />
        ) : tab === "tasks" ? (
          <TasksTab db={tasksDb} today={today} lists={lists} counts={view?.byStatus ?? null} onTick={countTick} holdUntil={holdUntil} onSettled={refreshCounts} />
        ) : tab === "lists" ? (
          <ListsTab db={projectsDb} lists={lists} today={today} />
        ) : (
          <Suspense
            fallback={
              <div data-route-busy="">
                <Skeleton height={240} radius={12} />
              </div>
            }
          >
            <ReviewTab instance={instance} view={view} dailyDb={dailyDb} today={today} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── tabs

/** A completion this screen made: the task as it was, so it can be put back where it came from. */
interface Completion {
  row: RowDTO;
  beforeId: Id | null;
  list: string | null;
  /** Taken back (a second click or Undo): no "Task completed" toast any more. */
  undone?: boolean;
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

const LIST_KEYS = LISTS.map((l) => l.key);

function TasksTab({
  db,
  today,
  lists,
  counts,
  onTick,
  holdUntil,
  onSettled,
}: {
  db: AppDb | undefined;
  today: string;
  lists: LifeOsList[] | null;
  counts: Record<string, number> | null;
  onTick: (row: RowDTO, done: boolean, db: AppDb, list: string | null) => void;
  holdUntil: RefObject<number>;
  onSettled: () => void;
}) {
  const [list, setList] = useState<ListKey>("inbox");
  const label = LISTS.find((l) => l.key === list)?.label ?? "Inbox";
  const reduced = useReducedMotionPref();
  const inputRef = useRef<HTMLInputElement>(null);
  const status = db?.p("task.status");
  const due = db?.p("task.due");
  const optionId = optionFor(status, list);
  // The Inbox shows the newest first (what you just captured is at the top); the other lists go by due date, then
  // newest first.
  const override = useMemo<DbQueryOverride | null>(
    () =>
      status && optionId
        ? {
            filter: { prop: status.id, op: "eq", value: optionId },
            sorts: list === "inbox" || !due ? [{ prop: "$created", dir: "desc" }] : [{ prop: due.id, dir: "asc" }, { prop: "$created", dir: "desc" }],
          }
        : null,
    [status, optionId, due, list],
  );
  // While a completed row plays its exit, refreshes wait (the row stays until it has faded).
  const hold = useCallback(() => holdUntil.current, [holdUntil]);
  const win = useTaskWindow(db?.id, override, hold);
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
  const listNames = useMemo(() => new Map((lists ?? []).map((l) => [l.id, l.name] as const)), [lists]);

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
    const list = done ? "next" : keyOf(read.opt(row, status), LIST_KEYS);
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
      const toast = notify.undo(repeats ? "Next one is scheduled" : "Task completed", () => reopen(completion), { description: repeats ? "This task repeats." : title });
      const p = pending.current.get(row.id);
      if (p) p.toast = toast;
    }
  };

  const total = win.total;
  const empty = total === 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={list} onValueChange={setList} options={LISTS.map((l) => ({ value: l.key, label: l.label }))} aria-label="Show" />
        <span className="flex-1" />
        {db ? (
          <Button size="sm" variant="ghost" onClick={() => navigate({ t: "db", id: db.id })}>
            Open database
          </Button>
        ) : null}
      </div>
      <QuickAdd
        db={db}
        lists={lists}
        today={today}
        autoFocus
        inputRef={inputRef}
        onAdded={(l, id) => {
          markFresh(id);
          setList(l);
          setReveal(id);
        }}
      />
      <Card pad="md">
        {!db || total === null ? (
          <div data-route-busy="">
            <Skeleton height={ROW_H * 3} radius={10} />
          </div>
        ) : empty ? (
          <EmptyState
            icon={list === "inbox" ? Inbox : Check}
            title={list === "inbox" ? "Nothing in your inbox" : `Nothing in ${label}`}
            body={list === "inbox" ? "Type above to add a task." : counts?.inbox ? "Move tasks here from the Inbox." : "Type above to add a task."}
            actions={
              list === "inbox" || !counts?.inbox ? (
                <Button size="sm" variant="secondary" onClick={() => inputRef.current?.focus()}>
                  Add a task
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setList("inbox")}>
                  Show Inbox
                </Button>
              )
            }
          />
        ) : (
          <TaskList win={win} db={db} today={today} listNames={listNames} leaving={leaving} fresh={fresh.current} glide={glide} reveal={reveal} onRevealed={revealed} onToggle={(r) => void toggle(r)} />
        )}
      </Card>
    </div>
  );
}

function NewList({ db }: { db: AppDb }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const title = name.trim();
    const nameProp = db.p("project.name");
    if (!title || !nameProp || busy) return;
    setBusy(true);
    try {
      const values: Record<Id, CellValue> = { [nameProp.id]: write.text(title) };
      const st = db.p("project.status");
      const active = optionFor(st, "active");
      if (st && active) values[st.id] = statusCell(st, active);
      await api.db.rowCreate({ databaseId: db.id, values });
      setName("");
      notify.success(`${title} added`);
    } catch (e) {
      notify.fromError(e, "Couldn’t add the list");
    } finally {
      setBusy(false);
    }
  };
  return (
    <QuickField
      id="lo-newlist"
      value={name}
      onChange={setName}
      onSubmit={() => void add()}
      busy={busy}
      placeholder="New list, e.g. Plan the move"
      label="New list"
      ready={!!name.trim()}
      help={
        name.trim() ? (
          <span className="lo-field-what">{name.trim()}</span>
        ) : (
          <span className="lo-field-hint">
            Press <Kbd keys="enter" size="xs" /> to add the list. File a task in it with #name.
          </span>
        )
      }
    />
  );
}

function ListsTab({ db, lists, today }: { db: AppDb | undefined; lists: LifeOsList[] | null; today: string }) {
  if (!lists || !db)
    return (
      <div data-route-busy="">
        <Skeleton height={240} radius={12} />
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-body-sm text-secondary">A list groups tasks toward an outcome. Give each one a next task.</p>
        <Button size="sm" variant="ghost" onClick={() => navigate({ t: "db", id: db.id })}>
          Open database
        </Button>
      </div>
      <NewList db={db} />
      {!lists.length ? (
        <EmptyState icon={FolderKanban} title="No lists yet" body="Add one above, then file tasks in it." />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
          {lists.map((p) => {
            const days = p.deadline ? Math.round((new Date(`${p.deadline}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86_400_000) : null;
            const pct = p.total ? p.done / p.total : 0;
            return (
              <button key={p.id} type="button" className="lo-project panel" onClick={() => useUi.getState().openPeek({ t: "row", id: p.id })}>
                <div className="flex items-center gap-2">
                  <PageIcon icon={p.icon} kind="doc" size={18} />
                  <span className="min-w-0 flex-1 truncate text-body font-semibold text-primary">{p.name || "Untitled"}</span>
                  {p.status ? <Tag color={(p.status.color as never) ?? "gray"}>{p.status.name}</Tag> : null}
                </div>
                <p className="line-clamp-2 min-h-[36px] text-body-sm text-secondary">{p.outcome || "No outcome written yet."}</p>
                <div className="flex items-center gap-2">
                  <Progress value={pct} size={4} color="var(--app)" className="flex-1" aria-label="Progress" />
                  <span className="text-caption tabular text-tertiary">
                    {p.done}/{p.total}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-caption text-tertiary">
                  {p.areaName ? <span>{p.areaName}</span> : null}
                  <span className="flex-1" />
                  {days !== null ? <span className={cn("tabular", days < 7 && "text-warning-text font-semibold")}>{days >= 0 ? `${days} days left` : `${-days} days late`}</span> : null}
                </div>
                <div className="lo-project-next flex items-center gap-1.5 pt-2.5 text-caption">
                  <ArrowRight size={12} className={p.next ? "text-accent-text" : "text-warning-text"} aria-hidden />
                  <span className={cn("truncate", p.next ? "text-primary" : "text-warning-text")}>{p.next ? p.next.title : "No next task"}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
