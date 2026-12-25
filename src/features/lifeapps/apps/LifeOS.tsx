/**
 * Tasks hub (app id `life-os`, §16.6; called "Tasks" since 1.0): To do · Lists · Review. It lands on Today (due,
 * planned and late tasks, the same ones as Home) with the caret in the quick-add field. At rest: one sentence, the
 * field, the lists as words, and the tasks; everything else is in the row's menu, the "…" and the palette.
 *
 * Where you are is in the address: `tasks:<list>` (tasks:waiting), `lists`, `list:<id>` for one list's tasks, `review`.
 * The rules (what each list shows, how days are said and moved) are in tasks.ts; the rows, completing and the row menu
 * in TaskRows.tsx; the field in TaskQuickAdd.tsx; lists in TaskLists.tsx.
 *
 * Fast at any size (1.0): the header counts, the Lists summaries and the Review figures come from Rust
 * (`lifeos_today`, `lifeos_lists`); the task list pages its rows through the windowed `db_query`. Counts roll only
 * after the user's own tick or add (markUserEdit). Options are matched by manifest key (`done`, `next`, `p1`), the
 * option id on both backends, so renamed statuses keep working.
 */
import { CalendarCheck2, ChevronDown, Keyboard, Plus, Target } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Id, LifeAppInstance, LifeOsList, LifeOsToday, RowDTO } from "@/backend/types";
import { registerLatePreload } from "@/app/boot";
import { runCommand } from "@/app/commands";
import { entry, Waiting } from "@/app/entry";
import { navigate } from "@/app/router";
import { Button } from "@/ui/Button";
import { Caret, Collapse } from "@/ui/Disclosure";
import { MadeMenu } from "@/ui/lists/MadeMenu";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { notify } from "@/stores/toasts";
import { AppHeader } from "../AppHeader";
import { dayOf, read } from "../cells";
import { useAppDatabases, useMetrics, type AppDb } from "../data";
import { appVars, identity } from "../identity";
import { MissingData } from "../MissingData";
import { moveLate, moveLateToToday } from "../moveTasks";
import { addDays, byWhen, isLane, nextMonday, LANES, laneLabel, laneQuery, LATE_FOLD, todayParts, type LaneKey } from "../tasks";
import { tasksRequest } from "../request";
import { useLifeOsLists, useLifeOsToday, useToday } from "../views";
import { Lanes } from "./Lanes";
import { useReviewVisit } from "./reviewVisit";
import { listsSentence, reviewSentence, tasksSentence, type Sentence } from "./sentences";
import { ListsTab, ListView } from "./TaskLists";
import { TaskQuickAdd } from "./TaskQuickAdd";
import { TaskRows, type Added } from "./TaskRows";
import { WhenDialog } from "./WhenDialog";

/** The Review tab is a chunk of its own, loaded while idle: no `lazy()`, which would hold its place for ~300 ms (app/entry.tsx). */
const Review = entry(() => import("./LifeOSReview"));
registerLatePreload(Review.load);

type Tab = "tasks" | "lists" | "review";

/** The tab, task list and list an address names. "projects" is the pre-1.0 name of Lists (older links and notes). */
export function readTab(tab: string | undefined): { tab: Tab; lane: LaneKey; listId?: Id } {
  const at = tab?.indexOf(":") ?? -1;
  const [name, rest] = tab && at >= 0 ? [tab.slice(0, at), tab.slice(at + 1)] : [tab, undefined];
  if (name === "list" && rest) return { tab: "lists", lane: "today", listId: rest };
  if (name === "lists" || name === "projects") return { tab: "lists", lane: "today" };
  if (name === "review") return { tab: "review", lane: "today" };
  return { tab: "tasks", lane: isLane(rest) ? rest : "today" };
}

const laneTab = (lane: LaneKey) => (lane === "today" ? "tasks" : `tasks:${lane}`);

// ───────────────────────────────────────────────────────────────────────────── page

export default function LifeOS({ instance, tab: tabProp }: { instance: LifeAppInstance; tab?: string }) {
  const { tab, lane, listId } = readTab(tabProp);
  const { byRole, dbs } = useAppDatabases(instance.id);
  const tasksDb = byRole("task.status");
  const projectsDb = byRole("project.status");
  const dailyDb = byRole("daily.date");
  const today = useToday();
  // While a completed row plays its exit (or a completion is being taken back), refreshes of the list and of the
  // counts wait, so neither flickers between the two writes.
  const holdUntil = useRef(0);
  const hold = useCallback(() => holdUntil.current, []);
  const { view, setView, refresh: refreshCounts } = useLifeOsToday(instance.id, today, hold);
  const { lists } = useLifeOsLists(instance.id);

  const go = useCallback((to: string, opts?: { replace?: boolean }) => navigate({ t: "app", instanceId: instance.id, tab: to }, opts), [instance.id]);
  const { metrics } = useMetrics(tab === "review" ? instance.id : null);
  const [naming, setNaming] = useState(false);
  useEffect(() => setNaming(false), [tab, listId]);
  tasksRequest.useRequest(instance.id, () => void window.setTimeout(() => setNaming(true), 0));
  // Truth: the sentence appears once it is known; never "0" while it loads (its line is kept, `null`, so the field
  // below never moves). On Tasks it is a button: it opens Today, and its tooltip has the whole number.
  const say = (x: Sentence | null) =>
    x ? (
      <>
        {x.late ? <span className="lo-late">{x.late}</span> : null}
        {x.late && x.rest ? ", " : ""}
        {x.rest}
      </>
    ) : (
      "\u00a0"
    );
  const sentence: ReactNode =
    tab === "tasks" ? (
      view ? (
        <button type="button" className="lo-count" title={`${view.open.toLocaleString()} open ${view.open === 1 ? "task" : "tasks"} in all`} onClick={() => go("tasks")}>
          {say(tasksSentence(view))}
        </button>
      ) : null
    ) : tab === "review" ? (
      metrics ? say(reviewSentence(metrics.last_review_date?.value ? Number(metrics.days_since_review?.value ?? 0) : null, today)) : null
    ) : listId ? undefined : lists ? (
      (listsSentence(lists) ?? undefined) && say(listsSentence(lists))
    ) : null;

  /**
   * Optimistic header counts after a tick (the refresh that follows brings the same numbers). `list` is the list the
   * task leaves (done) or goes back to (reopened). Days are read in the Settings time zone, as Rust reads them, by the
   * same rule: late when it was due before today, else for today when it is due or planned by today.
   */
  const countTick = useCallback(
    (row: RowDTO, done: boolean, db: AppDb, list: string | null) => {
      const due = dayOf(read.date(row, db.p("task.due")));
      const planned = dayOf(read.date(row, db.p("task.scheduled")));
      const late = !!due && due < today;
      const now = !late && (due === today || (!!planned && planned <= today));
      const d = done ? -1 : 1;
      setView((v): LifeOsToday => ({
        ...v,
        open: Math.max(0, v.open + d),
        dueToday: Math.max(0, v.dueToday + (now ? d : 0)),
        overdue: Math.max(0, v.overdue + (late ? d : 0)),
        todosTotal: Math.max(0, v.todosTotal + (late || now || read.bool(row, db.p("task.top3")) ? d : 0)),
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
        subtitle={sentence}
        tabs={[
          { value: "tasks", label: "To do" },
          { value: "lists", label: "Lists" },
          { value: "review", label: "Review" },
        ]}
        tab={tab}
        onTab={go}
        actions={
          tab === "lists" && !listId ? (
            <Button variant="secondary" icon={Plus} onClick={() => setNaming(true)}>
              New list
            </Button>
          ) : null
        }
        menuItems={
          <>
          {(view?.overdue ?? 0) > 1 ? (
            <MenuItem icon={CalendarCheck2} onSelect={() => void moveLateToToday()}>
              Move all late tasks to today
            </MenuItem>
          ) : null}
          <MadeMenu
            rootPageId={instance.rootPageId}
            first={(tab === "lists" ? projectsDb : tasksDb)?.id}
            guides={
              <MenuItem icon={Keyboard} onSelect={() => void window.setTimeout(() => runCommand("help.typing"), 60)}>
                What you can type
              </MenuItem>
            }
          />
          </>
        }
      />
      <div className="la-hub-body">
        {dbs && !tasksDb ? (
          <MissingData instance={instance} icon={Target} title="Your task list is missing" body="It was deleted or moved to the Trash. Bring it back restores it from the Trash with all its tasks, or makes a new, empty one." />
        ) : tab === "tasks" ? (
          <TasksTab instanceId={instance.id} db={tasksDb} lane={lane} setLane={(l) => go(laneTab(l), { replace: true })} onReview={() => go("review")} today={today} lists={lists} counts={view} onTick={countTick} holdUntil={holdUntil} onSettled={refreshCounts} />
        ) : listId ? (
          <ListView key={listId} instanceId={instance.id} listId={listId} tasksDb={tasksDb} lists={lists} today={today} onTick={countTick} holdUntil={holdUntil} onSettled={refreshCounts} />
        ) : tab === "lists" ? (
          <ListsTab instanceId={instance.id} db={projectsDb} lists={lists} today={today} naming={naming} onNaming={setNaming} />
        ) : (
          <Waiting.Provider value={null}>
            <Review.C instance={instance} view={view} lists={lists} dailyDb={dailyDb} today={today} />
          </Waiting.Provider>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── tasks

interface TasksTabProps {
  instanceId: Id;
  db: AppDb | undefined;
  lane: LaneKey;
  setLane: (l: LaneKey) => void;
  onReview: () => void;
  today: string;
  lists: LifeOsList[] | null;
  counts: LifeOsToday | null;
  onTick: (row: RowDTO, done: boolean, db: AppDb, list: string | null) => void;
  holdUntil: RefObject<number>;
  onSettled: () => void;
}

/** What to do with everything that is late: to today in one step, or another day. */
function LateMove({ db, today }: { db: AppDb; today: string }) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const move = async (day: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      await moveLate(db, day, today);
    } catch (e) {
      notify.fromError(e, "Couldn’t update the tasks");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <span className="lo-late-move">
        <button type="button" className="lo-link" disabled={busy} onClick={() => void move(today)}>
          Move all to today
        </button>
        <Menu>
          <MenuTrigger asChild>
            <IconButton size="xs" icon={ChevronDown} label="Move all late tasks to another day" disabled={busy} />
          </MenuTrigger>
          <MenuContent align="start" width={200}>
            <MenuItem onSelect={() => void move(today)}>Today</MenuItem>
            <MenuItem onSelect={() => void move(addDays(today, 1))}>Tomorrow</MenuItem>
            <MenuItem onSelect={() => void move(nextMonday(today))}>Next week</MenuItem>
            <MenuItem onSelect={() => window.setTimeout(() => setPicking(true), 0)}>Pick a day…</MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => void move(null)}>Remove the day</MenuItem>
          </MenuContent>
        </Menu>
      </span>
      <WhenDialog
        target={picking ? { title: "All late tasks", minutes: 30, many: true } : null}
        today={today}
        onClose={() => setPicking(false)}
        onDay={(day) => {
          setPicking(false);
          void move(day);
        }}
        onPlan={() => undefined}
      />
    </>
  );
}

/** Late is opened by hand, once a session. */
let lateOpen = false;

function TasksTab({ instanceId, db, lane, setLane, onReview, today, lists, counts, onTick, holdUntil, onSettled }: TasksTabProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const enter = useRef<(() => void) | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const [showLate, setShowLate] = useState(lateOpen);
  const visit = useReviewVisit(instanceId, today);
  const folded = lane === "today" && (counts?.overdue ?? 0) >= LATE_FOLD;
  const parts = useMemo(() => (folded ? todayParts(db, today) : null), [folded, db, today]);
  const query = useMemo(() => parts?.rest ?? laneQuery(db, lane, today), [parts, db, lane, today]);
  // Scheduled goes by the day each row shows, the earlier of its plan and its due date.
  const arrange = useMemo(() => (db && lane === "scheduled" ? (rows: readonly RowDTO[]) => byWhen(db, rows) : null), [db, lane]);
  const focusField = useCallback(() => inputRef.current?.focus({ preventScroll: true }), []);
  useScreenKeys({ n: focusField, ...Object.fromEntries(LANES.map((l, i) => [String(i + 1), () => setLane(l.key)])) });

  const text = (label: string, run: () => void) => (
    <button type="button" className="lo-link" onClick={run}>
      {label}
    </button>
  );
  const next = counts?.byStatus.next ?? 0;
  const inbox = counts?.inbox ?? 0;
  const none = (words: string, act?: ReactNode) => (
    <p className="lo-none">
      {words} {act}
    </p>
  );
  const empty =
    lane === "today"
      ? none("Nothing for today.", inbox ? text(`Sort your Inbox (${inbox})`, () => setLane("inbox")) : next ? text(`Pick something from Next (${next})`, () => setLane("next")) : null)
      : lane === "inbox"
        ? none("Your Inbox is empty.")
        : lane === "done"
          ? none("Nothing done yet. Tasks you complete are kept here.")
          : none(`Nothing in ${laneLabel(lane)}. ${LANES.find((l) => l.key === lane)?.about ?? ""}`, inbox ? text("Show Inbox", () => setLane("inbox")) : null);
  // The very first day: nothing to sort and nothing to choose from, only the field.
  const blank = !!counts && !counts.open && !Object.values(counts.byStatus).some(Boolean);
  const rows = { db, today, lists, lane, onTick, holdUntil, onSettled, onTop: focusField };
  return (
    <div className="la-main">
      <TaskQuickAdd db={db} lists={lists} today={today} lane={lane} autoFocus inputRef={inputRef} onAdded={(id) => setAdded({ id })} onShow={setLane} onLeave={() => enter.current?.()} />
      {blank && !added ? (
        <p className="lo-none">Type your first task and press Enter.</p>
      ) : (
        <>
          <Lanes instanceId={instanceId} lane={lane} onLane={setLane} counts={counts} action={visit.length ? text("Back to review", onReview) : null} />
          {parts && db ? (
            <section className="lo-late-fold">
              <button
                type="button"
                className="lo-fold"
                aria-expanded={showLate}
                onClick={() => {
                  lateOpen = !showLate;
                  setShowLate(lateOpen);
                }}
              >
                <Caret open={showLate} /> Late <span className="lo-lane-n tabular">{counts?.overdue}</span>
              </button>
              <LateMove db={db} today={today} />
              <Collapse open={showLate}>
                <TaskRows {...rows} query={parts.late} label="Late" empty={null} />
              </Collapse>
            </section>
          ) : null}
          <TaskRows {...rows} query={query} arrange={arrange} label={laneLabel(lane)} added={added} empty={empty} enter={enter} />
        </>
      )}
    </div>
  );
}
