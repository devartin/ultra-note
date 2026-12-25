/**
 * Home answers one question: what now? (docs/design/LOOK.md §4 to §6 for how it looks, ALMANAC.md §0 for what is on it.) At
 * rest it shows four quiet things and leaves everything else one step away:
 *
 *   the day in one small line, and one headline worked out from it (status.ts)
 *   [encrypted, key not saved] the recovery-key reminder
 *   one capture field: Task, Note or Expense, the choice follows what you type (CaptureField.tsx)
 *   the day strip (ui/day) over one list, Today: events and tasks together, seven rows, then "6 more"
 *   at the side: habits, a row each with its week; Money as one figure with its bar. A block is there only when its app is
 *   [new workspace] First steps: one invitation at a time (GettingStarted.tsx)
 *   Recent, closed, at the foot
 *
 * Each block hides from its own menu and comes back from Home's "…" menu, at the right end of the top bar. j/k (or
 * ↓/↑) move through the rows from the moment Home opens, x ticks the focused to-do, Enter or Space opens it, n goes to the
 * field. Home's first render never pulls in the editor or the charts.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { CalendarEvent, HabitView } from "@/backend/types";
import { zonedDay, toDate } from "@/lib/dates";
import { entry, Waiting } from "@/app/entry";
import { useSettings } from "@/stores/settings";
import { useVault } from "@/stores/vault";
import { useBarMenu } from "@/features/shell/barSlot";
import { MONEY_APPS } from "@/features/shell/moneyScreens";
import { useWorkspace } from "@/stores/workspace";
import { DayStrip } from "@/ui/day";
import { useStableNow } from "@/features/lifeapps/data";
import { BlockMenu, HOME_BLOCKS, HomeMore, type HomeBlock } from "./blocks";
import { CaptureField } from "./CaptureField";
import { DateHead } from "./DateHead";
import { isHoliday, useDayClock, useHabitRow, useMoneyGlance, useTodayEvents, useTomorrowFirst } from "./data";
import { habitDone, marksOf, saveMarks, withMark, type DoneMarks } from "./doneMarks";
import { useFirstRun, useGettingStartedShown, useSetupLandingOnHome, type FirstRunState, type HomePatch } from "./firstRun";
import { dayAfter, EVENING_HOUR } from "./hours";
import { Recent } from "./Recent";
import { AppsInvite, HabitsBlock, MoneyBlock } from "./SideBlocks";
import { statusFor } from "./status";
import { openEvent, TodayList } from "./TodayList";
import { useLastLoaded, useTodayItems } from "./todayItems";
import "./home.css";

// ───────────────────────────────────────────────────────────────────────────── arriving whole

/** Marks a part that is still loading, so `emp:route-ready` waits for it (routeReady.ts) and nothing is shown until
 * its data is real. */
const Loading = () => <span data-route-busy="" hidden />;

/** Chained loads (a section's data, then its rows) leave short gaps; the body waits this long without one. */
const SETTLE_QUIET_MS = 40;
/** A section that never finishes loading does not keep the rest of Home hidden for longer than this. */
const SETTLE_MAX_MS = 1200;
/**
 * A first run cut short and resumed after the unlock builds its apps while Home opens. Home holds its body for them up
 * to this long (counted from when it opened), so the list and the habits are in when it appears rather than pushing
 * everything down a moment later (fix1 e2e-a#6). Only that path waits this long; a build that takes longer still
 * lands, it just arrives after Home settled.
 */
const SETTLE_LANDING_MAX_MS = 4000;

/**
 * Home's body appears whole (1.0 brief §4, skeleton → content without jumps): it stays transparent until no
 * section is loading, then fades in (120 ms, CSS; instant under reduced motion). The date above it paints at once.
 */
function useSettled(ref: RefObject<HTMLElement | null>, landing: boolean): boolean {
  const [settled, setSettled] = useState(false);
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (settled || !el) return;
    if (!openedAt.current) openedAt.current = performance.now();
    let quiet = 0;
    const idle = () => !el.querySelector("[data-route-busy]");
    const arm = () => {
      window.clearTimeout(quiet);
      if (idle()) quiet = window.setTimeout(() => idle() && setSettled(true), SETTLE_QUIET_MS);
    };
    const mo = new MutationObserver(arm);
    mo.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-route-busy"] });
    arm();
    const left = (landing ? SETTLE_LANDING_MAX_MS : SETTLE_MAX_MS) - (performance.now() - openedAt.current);
    const cap = window.setTimeout(() => setSettled(true), Math.max(0, left));
    return () => {
      mo.disconnect();
      window.clearTimeout(quiet);
      window.clearTimeout(cap);
    };
  }, [ref, settled, landing]);
  return settled;
}

/** Reminders that have come, until they are done or snoozed. */
const DueReminders = entry(() => import("@/features/calendar/DueReminders"));

// ───────────────────────────────────────────────────────────────────────────── a new workspace

// What only a new workspace (or one whose recovery key was never saved) sees comes with its own code.
const GettingStartedBlock = entry<{ state: FirstRunState; set: (patch: HomePatch) => void }>(() => import("./GettingStarted").then((m) => ({ default: m.GettingStartedBlock })));
const RecoveryReminder = entry<Record<string, never>>(() => import("./GettingStarted").then((m) => ({ default: m.RecoveryReminder })));

/** Once wanted it stays, so its own way out (a fade, a dialog closing) can play. */
function useOnceWanted(wanted: boolean): boolean {
  const [once, setOnce] = useState(wanted);
  if (wanted && !once) setOnce(true);
  return once || wanted;
}

// ───────────────────────────────────────────────────────────────────────────── keys

/**
 * j/k and ↓/↑ move through Home's rows; x ticks the focused to-do. The listener is on the window so the keys work
 * (and n, which goes to the field) work
 * the moment Home opens, whether focus sits in the content region (Shell puts it there on every route change), on the
 * page, or still on the sidebar's Home row after a click.
 */
function useListKeys(pageRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const page = pageRef.current;
      if (!page || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t || t.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox'], [role='radiogroup']")) return;
      const inPage = page.contains(t);
      const vertical = e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp";
      // From outside the page: j/k from the content region or the sidebar's main rows; the arrows only when nothing in
      // particular has focus (so they never steal a widget's own arrow keys).
      const idle = t === document.body || t.classList.contains("emp-content");
      const jk = e.key === "j" || e.key === "k";
      if (!inPage && !(idle && (vertical || e.key === "n")) && !((jk || e.key === "n") && t.closest(".emp-sb-primary"))) return;
      const items = [...page.querySelectorAll<HTMLElement>("[data-home-item]")];
      if (vertical) {
        const i = inPage ? items.indexOf(t.closest<HTMLElement>("[data-home-item]") ?? t) : -1;
        const dir = e.key === "j" || e.key === "ArrowDown" ? 1 : -1;
        const next = items[i < 0 ? (dir > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + dir))];
        if (next) {
          e.preventDefault();
          next.focus();
          next.scrollIntoView({ block: "nearest" });
        }
      } else if (e.key === "n" && (inPage || idle || t.closest(".emp-sb-primary"))) {
        const field = page.querySelector<HTMLInputElement>(".hm-capture-input");
        if (field) {
          e.preventDefault();
          field.focus();
          field.scrollIntoView({ block: "nearest" });
        }
      } else if (e.key === "x" && inPage && t.hasAttribute("data-toggle")) {
        e.preventDefault();
        t.closest("li")?.querySelector<HTMLButtonElement>("[role=checkbox]")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pageRef]);
}

// ───────────────────────────────────────────────────────────────────────────── page

const NO_HABITS: HabitView[] = [];
const NO_EVENTS: CalendarEvent[] = [];

const span = (e: CalendarEvent) => ({ id: e.id, title: e.title || "Untitled event", start: Date.parse(e.start), end: Date.parse(e.end), color: e.color });

/** Today's ticks (doneMarks.ts): what was stored when Home opened, then what is ticked here. */
function useMarks(today: string, stored: unknown): [DoneMarks, (key: string, title: string, done: boolean) => void] {
  const [own, setOwn] = useState<{ day: string; marks: DoneMarks } | null>(null);
  const marks = useMemo(() => (own?.day === today ? own.marks : marksOf(stored, today)), [own, stored, today]);
  const last = useRef(marks);
  last.current = marks;
  const mark = useCallback(
    (key: string, title: string, done: boolean) => {
      const next = withMark(last.current, key, done ? { at: Date.now(), title } : null);
      last.current = next;
      setOwn({ day: today, marks: next });
      saveMarks(today, next);
    },
    [today],
  );
  return [marks, mark];
}

export default function HomePage() {
  const base = useStableNow(30_000);
  // "Today" in the time zone chosen in Settings, as Rust's (daily note, task due dates, database filters).
  const today = zonedDay(base);
  const [first, set] = useFirstRun();
  const [marks, mark] = useMarks(today, first?.marks);
  const events = useTodayEvents(today);
  const tasks = useTodayItems(today, mark);
  // Habits set up after Home opened loads its first answer: Home keeps what it shows meanwhile (no blink).
  const habits = useLastLoaded(
    useHabitRow(
      today,
      useCallback((h: HabitView, done: boolean) => mark(h.id, h.name, done), [mark]),
    ),
  );
  const glance = useMoneyGlance(today);
  const ready = !!events && !!tasks && habits !== null && !!first;

  // ── the day: the list's events, the band's blocks, the sentence
  const holiday = useMemo(() => events?.find(isHoliday)?.title ?? null, [events]);
  const taskIds = tasks?.ids;
  // Tasks the list has (time blocks included) are not listed twice.
  const listed = useMemo(() => (events ?? []).filter((e) => !isHoliday(e) && !(e.source === "db" && e.link?.t === "row" && taskIds?.has(e.link.id))), [events, taskIds]);
  const spans = useMemo(() => listed.filter((e) => !e.allDay).map(span), [listed]);
  const due = habits?.due ?? NO_HABITS;
  // What was just added without a day is not today's: it stands in a list of its own, called what Tasks calls it.
  const rows = tasks?.items;
  const dueTasks = useMemo(() => rows?.filter((t) => !t.added) ?? [], [rows]);
  const inbox = useMemo(() => rows?.filter((t) => t.added) ?? [], [rows]);
  const open = dueTasks.filter((t) => !t.checked);
  const late = open.filter((t) => t.late).length;
  const habitsLeft = due.filter((h) => !habitDone(h)).length;
  const finished = Object.keys(marks).length + due.filter((h) => habitDone(h) && !(h.id in marks)).length;
  const dayOver = ready && base.getHours() >= EVENING_HOUR && !spans.some((s) => s.end > base.getTime());
  const next = useTomorrowFirst(today, dayOver);
  const tomorrow = useMemo(() => next && span(next), [next]);
  const setUp = useGettingStartedShown(first);
  const welcome = useOnceWanted(!!first && (setUp || (first.isNew && first.startHere === "show")));
  const keyUnsaved = useOnceWanted(useVault((v) => !!v.status?.encrypted && v.status.state === "unlocked" && !v.status.recoveryConfirmed));
  const name = useSettings((s) => s.vault?.profileName);
  const from = toDate(today).getTime();
  const to = toDate(dayAfter(today)).getTime();
  const sentence = (now: number) => statusFor({ now, from, to, events: spans, due: open.length - late + (tasks?.beyond ?? 0), late, inbox: inbox.filter((t) => !t.checked).length, habitsLeft, finished, tomorrow, fresh: setUp, name });
  const now = useDayClock(base, (t) => (ready ? sentence(t).changesAt : null));
  const { lead, then } = sentence(now);
  const status = useMemo(() => (ready ? { lead, then } : null), [ready, lead, then]);
  const openSpan = useCallback(
    (id: string) => {
      const e = listed.find((x) => x.id === id);
      if (e) openEvent(e);
    },
    [listed],
  );

  // ── blocks: each comes with its app, and goes when it is put away
  const hidden = first?.hidden;
  const show = useCallback(
    (block: HomeBlock, shown: boolean) => {
      const after = new Set(hidden);
      if (shown) after.delete(block);
      else after.add(block);
      set({ hidden: after });
    },
    [hidden, set],
  );
  const hide = useMemo(() => Object.fromEntries(HOME_BLOCKS.map((b) => [b, () => show(b, false)])) as Record<HomeBlock, () => void>, [show]);
  const has = (b: HomeBlock) => !!hidden && !hidden.has(b);
  // The first Home has the parts the welcome screen showed, each with one line that starts it; only the empty list waits,
  // because First steps stands in its place.
  const showToday = has("today") && !((setUp || inbox.length > 0) && !listed.length && !dueTasks.length);
  const showHabits = !!habits && has("habits");
  const showMoney = glance !== undefined && has("money");
  const noApps = ready && !tasks.app && habits === undefined && glance === undefined && !setUp && has("today");
  const side = showHabits || showMoney || noApps;
  const hasHabits = !!habits;
  const hasMoney = glance !== undefined;
  const numbers = useWorkspace((s) => s.lifeapps.some((a) => !a.detached && MONEY_APPS.has(a.appId)));
  const more = useMemo(
    () =>
      first ? (
        <HomeMore
          blocks={HOME_BLOCKS.filter((b) => (b === "habits" ? hasHabits : b === "money" ? hasMoney : true))}
          hidden={first.hidden}
          onToggle={show}
          numbers={numbers}
          gettingStarted={
            first.isNew && first.checklist !== "done" ? { shown: first.checklist === "show", toggle: (v) => set({ checklist: v ? "show" : "hidden", ...(first.startHere === "retired" ? {} : { startHere: v ? "show" : "hidden" }) }) } : null
          }
        />
      ) : null,
    [first, hasHabits, hasMoney, numbers, show, set],
  );
  const onRecent = useCallback((recentOpen: boolean) => set({ recentOpen }), [set]);

  const pageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const landing = useSetupLandingOnHome();
  const settled = useSettled(bodyRef, landing);
  useListKeys(pageRef);
  const { inBar, inPlace } = useBarMenu(more);

  return (
    <div className="hm-page" ref={pageRef}>
      {inBar}
      {inPlace ? <div className="hm-more">{inPlace}</div> : null}
      <DateHead today={today} holiday={holiday} status={status} />
      <div ref={bodyRef} className="hm-body" data-settled={settled ? "" : undefined}>
        {/* First-run setup about to add its blocks: Home settles with them, not before. */}
        {!ready || landing ? <Loading /> : null}
        {keyUnsaved ? (
          <Waiting.Provider value={<Loading />}>
            <RecoveryReminder.C />
          </Waiting.Provider>
        ) : null}
        <CaptureField quiet={setUp} />
        {ready && has("day") ? (
          <div className="hm-band" data-reveal="">
            <DayStrip day={today} now={now} events={spans} onOpen={openSpan} />
            <BlockMenu block="day" onHide={hide.day} />
          </div>
        ) : null}
        <div className="hm-cols">
          <div className="hm-main">
            {ready ? (
              <Waiting.Provider value={null}>
                <DueReminders.C />
              </Waiting.Provider>
            ) : null}
            {first && welcome ? (
              <Waiting.Provider value={<Loading />}>
                <GettingStartedBlock.C state={first} set={set} />
              </Waiting.Provider>
            ) : null}
            {ready && showToday ? <TodayList events={listed} tasks={dueTasks} now={now} tasksApp={tasks.app} beyond={tasks.beyond} onHide={hide.today} /> : null}
            {ready && has("today") && inbox.length ? <TodayList inbox events={NO_EVENTS} tasks={inbox} now={now} tasksApp={tasks.app} beyond={0} onHide={hide.today} /> : null}
          </div>
          {side ? (
            <div className="hm-side">
              {showHabits ? <HabitsBlock row={habits} onHide={hide.habits} /> : null}
              {showMoney ? <MoneyBlock glance={glance} today={today} first={setUp} onHide={hide.money} /> : null}
              {noApps ? <AppsInvite /> : null}
            </div>
          ) : null}
        </div>
        {has("recent") && !setUp ? <Recent open={!!first?.recentOpen} onOpen={onRecent} onHide={hide.recent} /> : null}
      </div>
    </div>
  );
}
