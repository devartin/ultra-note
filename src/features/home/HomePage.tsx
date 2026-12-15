/**
 * Home = the day (PROGRAMME-v3 K4; Flow r2 §2.3; 1.0 brief §2.6). One 720px column in a fixed order, no containers:
 *
 *   the date (H1, no greeting) · all-day items · Today's note
 *   [encrypted, key not saved] the recovery-key reminder
 *   one capture field (plain text is a task; t / n / −12.50 prefixes keep working, capture.ts)
 *   Agenda       today's events, with a now line
 *   To do        starred, overdue and due-today tasks, then unchecked to-dos of today's note; the habits line.
 *                With Tasks and nothing due, one quiet "Nothing due today" line
 *   Money        Money's one-line glance plus at most one alert (only with the Money app)
 *   [new workspace] Getting started: one compact block after the day (VIS-08) with the Start here shortcuts, the
 *                apps building in the background, and a short self-ticking checklist; it can be hidden
 *   Recent       six pages
 *
 * Other empty sections are omitted. Not customisable by design. j/k (or ↓/↑) move through the rows from the moment Home
 * opens, x ticks the focused to-do, Enter or Space opens it. Home's first render never pulls in the editor.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { CalendarEvent, Id } from "@/backend/types";
import { openTodayNote } from "@/app/commands";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { formatLongDay, formatRelative, formatTime, zonedDay } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { Amount } from "@/ui/Amount";
import { Checkbox } from "@/ui/Checkbox";
import { useHeldOrder } from "@/ui/motion/useHeldOrder";
import { PageIcon } from "@/features/shell/PageIcon";
import { useStableNow } from "@/features/lifeapps/data";
import { useTodayTasks } from "@/features/lifeapps/views";
import { CaptureField } from "./CaptureField";
import { GettingStartedBlock, RecoveryReminder, useFirstRun, useSetupLandingOnHome } from "./firstRun";
import { useAgendaNow, useHabitsToday, useMoneyGlance, useNoteTodos, useRecentPages, useTodayEvents, useTodayNoteMeta } from "./data";
import "./home.css";

// ───────────────────────────────────────────────────────────────────────────── pieces

function Section({ title, link, children, label }: { title: string; link?: { label: string; go: () => void }; children: ReactNode; label?: string }) {
  return (
    <section className="hm-section" aria-label={label ?? title}>
      <div className="hm-section-head">
        <h2 className="hm-section-title">{title}</h2>
        {link ? (
          <button type="button" className="hm-quiet-link" onClick={link.go}>
            {link.label}
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Marks a section that is still loading, so `emp:route-ready` waits for it (routeReady.ts) and nothing is shown
 * until its data is real. */
const Loading = () => <span data-route-busy="" hidden />;

/**
 * `value` once it has loaded (`null` means loading), else what it last loaded to: a part of Home that reloads (an app
 * finishing its setup after Home opened, the day turning) keeps showing what it showed instead of blinking out and
 * back in (fix1 e2e-a#6). `null` only before the first load. Values must be stable between renders (memoised).
 */
function useLastLoaded<T>(value: T | null): T | null {
  const [last, setLast] = useState<T | null>(value);
  if (value !== null && value !== last) setLast(value);
  return value === null ? last : value;
}

/** Chained loads (a section's data, then its rows) leave short gaps; the body waits this long without one. */
const SETTLE_QUIET_MS = 40;
/** A section that never finishes loading does not keep the rest of Home hidden for longer than this. */
const SETTLE_MAX_MS = 1200;
/**
 * A first run cut short and resumed after the unlock builds its apps while Home opens. Home holds its body for them up
 * to this long (counted from when it opened), so To do and the habits line are in when it appears rather than pushing
 * everything down a moment later (fix1 e2e-a#6). Only that path waits this long; a build that takes longer still
 * lands, it just arrives after Home settled.
 */
const SETTLE_LANDING_MAX_MS = 4000;

/**
 * Home's body appears whole (1.0 brief §4, skeleton → content without jumps): it stays transparent until no
 * section is loading, then fades in (120 ms, CSS; instant under reduced motion). Without this, Start here and
 * Getting started (which wait on the workspace's first-run state) popped in above the capture field after the
 * first paint and pushed everything down. The date above it paints at once.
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

/** Times always carry minutes ("4:00 PM", not "4 PM") so the time column lines up. */
const clock = (v: Date | string) => {
  const s = formatTime(v);
  return /^\d{1,2} \S+$/.test(s) ? s.replace(" ", ":00 ") : s;
};

// ───────────────────────────────────────────────────────────────────────────── agenda

function NowLine({ now }: { now: Date }) {
  return (
    <li className="hm-now">
      <span className="sr-only">Now, {clock(now)}</span>
    </li>
  );
}

function Agenda({ events, now: shown, taskIds }: { events: CalendarEvent[]; now: Date; taskIds: ReadonlySet<Id> }) {
  // Moves when an event starts or ends while Home sits idle (the page's own "now" waits for input).
  const now = useAgendaNow(shown, events);
  const t = now.getTime();
  // Tasks that To do lists (time blocks included) are not listed twice; other Life OS rows stay on the agenda.
  const timed = events.filter((e) => !e.allDay && !(e.source === "db" && e.link?.t === "row" && taskIds.has(e.link.id)));
  const nowIndex = timed.findIndex((e) => Date.parse(e.end) > t);
  const rows: ReactNode[] = [];
  timed.forEach((e, i) => {
    const start = Date.parse(e.start);
    const end = Date.parse(e.end);
    const live = start <= t && end > t;
    if (i === nowIndex && !live) rows.push(<NowLine key="now" now={now} />);
    rows.push(
      <li key={e.id}>
        <button
          type="button"
          data-home-item=""
          className={cn("hm-row hm-event", end <= t && "is-past")}
          onClick={() => (e.link ? useUi.getState().openPeek(e.link) : navigate({ t: "calendar" }))}
        >
          <span className="hm-time tabular">{clock(e.start)}</span>
          <span className="hm-row-title">{e.title}</span>
          <span className="hm-row-meta">{live ? `until ${clock(e.end)}` : e.location ?? ""}</span>
        </button>
      </li>,
    );
  });
  if (nowIndex < 0 && timed.length) rows.push(<NowLine key="now" now={now} />);
  if (!timed.length) return null;
  return (
    <Section title="Agenda" link={{ label: "Calendar", go: () => navigate({ t: "calendar" }) }}>
      <ul className="hm-list">{rows}</ul>
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── to do

interface TodoItem {
  key: string;
  title: string;
  meta: string;
  late: boolean;
  checked: boolean;
  toggle: (checked: boolean) => void;
  open: () => void;
}

/**
 * Home's tasks from Tasks' read model (`lifeos_today`, computed in Rust: starred, overdue and due-today tasks, at most
 * 20), so Home never pages every task row (3c perf). `more` counts the due tasks beyond those 20.
 */
function useLifeOsTodos(today: string): { items: TodoItem[] | null; instanceId: Id | undefined; ids: ReadonlySet<Id>; more: number; reloading: boolean } {
  const live = useLifeOsTodosNow(today);
  // Tasks set up after Home opened (first-run setup) loads its first answer: Home keeps the last one meanwhile.
  const shown = useLastLoaded(live.items === null ? null : live);
  return shown ? { ...shown, reloading: live.items === null } : { ...live, reloading: false };
}

function useLifeOsTodosNow(today: string): { items: TodoItem[] | null; instanceId: Id | undefined; ids: ReadonlySet<Id>; more: number } {
  const { instanceId, tasks, total, toggle } = useTodayTasks(today);
  const items = useMemo(
    () =>
      tasks?.map(
        (t): TodoItem => ({
          key: t.id,
          title: t.title || "Untitled task",
          meta: t.late ? (t.daysLate === 1 ? "Yesterday" : `${t.daysLate} days late`) : t.at ? clock(t.at) : "",
          late: t.late && !t.checked,
          checked: t.checked,
          toggle: (v) => toggle(t, v),
          open: () => useUi.getState().openPeek({ t: "row", id: t.id }),
        }),
      ) ?? null,
    [tasks, toggle],
  );
  // Only the tasks To do lists leave the agenda; any other Life OS time block stays there.
  const ids = useMemo(() => new Set((tasks ?? []).map((t) => t.id)), [tasks]);
  const listed = (tasks ?? []).filter((t) => !t.checked).length;
  const more = Math.max(0, total - listed);
  return useMemo(() => ({ items, instanceId, ids, more }), [items, instanceId, ids, more]);
}

/** To do shows this many rows at first; the rest open in place. */
const TODO_FIRST = 5;
const todoKey = (t: TodoItem) => t.key;

function Todo({ today, noteId, lifeos }: { today: string; noteId: Id | null; lifeos: ReturnType<typeof useLifeOsTodos> }) {
  const { items: tasks, instanceId } = lifeos;
  const note = useTodayNoteMeta(today);
  const { todos, setChecked } = useNoteTodos(note);
  const kept = useRef(new Set<string>());
  const habitsNow = useHabitsToday(today);
  // Habits set up after Home opened loads its first answer: the section keeps its rows meanwhile (no blink).
  const habits = useLastLoaded(habitsNow);
  const reloading = lifeos.reloading || (habitsNow === null && habits !== null);
  const [all_, setAll] = useState(false);
  const noteItems: TodoItem[] = (todos ?? [])
    .filter((t) => !t.checked || kept.current.has(t.blockId))
    .map((t) => ({
      key: `note:${t.blockId}`,
      title: t.text,
      meta: "Today’s note",
      late: false,
      checked: t.checked,
      toggle: (v) => {
        kept.current.add(t.blockId);
        void setChecked(t.blockId, v).catch((e) => notify.fromError(e, "Couldn’t update the to-do"));
      },
      open: () => noteId && navigate({ t: "page", id: noteId, blockId: t.blockId }),
    }));
  // A ticked row keeps its place while its tick and strike draw, leaves with a 160 ms fade + 4 px, and only then does
  // the list re-sort, the rows that move gliding (brief §4, motion/heldOrder.ts; MOT-06).
  const order = useHeldOrder(tasks && todos ? [...tasks, ...noteItems] : null, todoKey);
  if (tasks === null || todos === null || habits === null || order.items === null) return <Loading />;
  const all = order.items;
  const habitLine = habits ?? null;
  // With Tasks set up the section stays, so the day says plainly that nothing is due (VIS-07).
  if (!all.length && !habitLine && !instanceId) return reloading ? <Loading /> : null;
  // A long list would push Money below the fold: the first rows show, the rest open in place.
  const over = all.length - TODO_FIRST;
  const hidden = all_ || over <= 1 ? 0 : over;
  const shown = hidden ? all.slice(0, TODO_FIRST) : all;
  return (
    <Section title="To do" link={instanceId ? { label: "Tasks", go: () => navigate({ t: "app", instanceId }) } : undefined}>
      <ul className="hm-list" ref={order.listRef}>
        {!all.length ? (
          <li className="hm-row hm-empty-line" data-home-empty="">
            Nothing due today
          </li>
        ) : null}
        {shown.map((t) => (
          <li key={t.key} data-key={t.key} className={cn("hm-row hm-todo", t.checked && "is-done")}>
            <Checkbox
              shape="round"
              checked={t.checked}
              onCheckedChange={(v) => {
                order.touch(t.key);
                t.toggle(v);
              }}
              aria-label={t.checked ? `Mark “${t.title}” not done` : `Complete “${t.title}”`}
            />
            <button type="button" data-home-item="" data-toggle="" className="hm-row-title hm-todo-title" onClick={t.open} aria-keyshortcuts="x">
              {t.title}
            </button>
            <span className={cn("hm-row-meta tabular", t.late && "is-late")}>{t.meta}</span>
          </li>
        ))}
        {hidden ? (
          <li className="hm-row">
            <button type="button" data-home-item="" className="hm-quiet-link" onClick={() => setAll(true)}>
              {hidden + lifeos.more} more
            </button>
          </li>
        ) : lifeos.more && instanceId ? (
          <li className="hm-row">
            <button type="button" data-home-item="" className="hm-quiet-link" onClick={() => navigate({ t: "app", instanceId })}>
              See {lifeos.more} more
            </button>
          </li>
        ) : null}
        {habitLine ? (
          <li className="hm-row hm-habits">
            <span className="hm-row-title">
              Habits <span className="hm-dot">·</span> <span className="tabular">{habitLine.done} of {habitLine.total}</span> done
            </span>
            <button type="button" data-home-item="" className="hm-quiet-link" onClick={() => navigate({ t: "app", instanceId: habitLine.instanceId, tab: "checkin" })}>
              Check in
            </button>
          </li>
        ) : null}
      </ul>
      {reloading ? <Loading /> : null}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── money

function MoneyLine({ today }: { today: string }) {
  const g = useMoneyGlance(today);
  // Not part of Home's settle (3c perf M2): while the glance loads, the section keeps its place with an empty line.
  if (g === null)
    return (
      <Section title="Money">
        <p className="hm-money invisible" aria-hidden>
          &nbsp;
        </p>
      </Section>
    );
  if (!g) return null;
  // Whole units in a sentence (DESIGN §6.2: summaries drop cents); <Amount> is tabular and masked under Hide numbers.
  const money = (n: number, className?: string) => <Amount value={{ amount: String(Math.round(Math.abs(n))), currency: g.currency }} noCents className={className} />;
  // An alert names one exact amount: $12.50 over budget is not "$13" (fix1 walk-plain#9); whole amounts stay whole.
  const exact = (n: number) => {
    const cents = Math.round(Math.abs(n) * 100);
    return <Amount value={{ amount: (cents / 100).toFixed(2), currency: g.currency }} noCents={cents % 100 === 0} />;
  };
  const parts: ReactNode[] = [];
  if (g.left !== null)
    parts.push(
      <button key="left" type="button" data-home-item="" className="hm-money-part" onClick={() => navigate({ t: "app", instanceId: g.instanceId, tab: "budget" })}>
        {money(g.left, cn("hm-num", g.left < 0 && "is-over"))} {g.left < 0 ? "over" : "left"} in {g.month}
      </button>,
    );
  if (g.toReview > 0)
    parts.push(
      <button key="review" type="button" data-home-item="" className="hm-money-part" onClick={() => navigate({ t: "app", instanceId: g.instanceId, tab: "transactions" })}>
        <span className="hm-num tabular">{g.toReview}</span> {g.reviewLabel}
      </button>,
    );
  if (g.importedDaysAgo !== null)
    parts.push(
      <button key="import" type="button" data-home-item="" className="hm-money-part" onClick={() => navigate({ t: "app", instanceId: g.instanceId, tab: "accounts" })}>
        last import {g.importedDaysAgo === 0 ? "today" : g.importedDaysAgo === 1 ? "yesterday" : `${g.importedDaysAgo} days ago`}
      </button>,
    );
  // Money with nothing to sum yet (no budget, no imports, nothing to review) still has its line on Home (brief §2.6):
  // the two first steps, each opening the tab that does it.
  if (!parts.length)
    parts.push(
      <button key="budget" type="button" data-home-item="" className="hm-money-part" onClick={() => navigate({ t: "app", instanceId: g.instanceId, tab: "budget" })}>
        Set a budget for {g.month}
      </button>,
      <button key="import" type="button" data-home-item="" className="hm-money-part" onClick={() => navigate({ t: "app", instanceId: g.instanceId, tab: "accounts" })}>
        import a bank file
      </button>,
    );
  const alert = g.alert;
  return (
    <Section title="Money" link={{ label: "Money", go: () => navigate({ t: "app", instanceId: g.instanceId }) }}>
      <p className="hm-money">
        {parts.map((p, i) => (
          <span key={i}>
            {i > 0 ? <span className="hm-dot"> · </span> : null}
            {p}
          </span>
        ))}
      </p>
      {alert ? (
        <p className="hm-money-alert">
          {alert.tab === "budget" ? (
            <>
              {alert.text} {exact(alert.amount)} over budget
            </>
          ) : (
            <>
              {alert.text} {exact(alert.amount)} due{" "}
              {alert.tab.slice(5) === today ? "today" : new Date(`${alert.tab.slice(5)}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" })}
            </>
          )}
        </p>
      ) : null}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── recent

function Recent() {
  const pages = useRecentPages(6);
  if (!pages.length) return null;
  return (
    <Section title="Recent">
      <ul className="hm-list">
        {pages.map(({ meta: p, at }) => (
          <li key={p.id}>
            <button type="button" data-home-item="" className="hm-row" onClick={(e) => (e.shiftKey ? useUi.getState().openPeek({ t: "page", id: p.id }) : navigate({ t: "page", id: p.id }))}>
              <PageIcon page={p} size={16} className="hm-row-icon" />
              <span className="hm-row-title">{p.title || "Untitled"}</span>
              {/* When it was last used (opened or edited, whichever is later): the list's order. */}
              <span className="hm-row-meta">{formatRelative(Math.min(at, Date.now()))}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── page

/**
 * j/k and ↓/↑ move through Home's rows; x ticks the focused to-do. The listener is on the window so the keys work
 * the moment Home opens, whether focus sits in the content region (Shell puts it there on every route change), on the
 * page, or still on the sidebar's Home row after a click.
 */
function useListKeys(pageRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const page = pageRef.current;
      if (!page || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t || t.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']")) return;
      const inPage = page.contains(t);
      const vertical = e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp";
      // From outside the page: j/k from the content region or the sidebar's main rows; the arrows only when nothing in
      // particular has focus (so they never steal a widget's own arrow keys).
      const idle = t === document.body || t.classList.contains("emp-content");
      const jk = e.key === "j" || e.key === "k";
      if (!inPage && !(idle && vertical) && !(jk && t.closest(".emp-sb-primary"))) return;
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
      } else if (e.key === "x" && inPage && t.hasAttribute("data-toggle")) {
        e.preventDefault();
        t.closest("li")?.querySelector<HTMLButtonElement>("[role=checkbox]")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pageRef]);
}

export default function HomePage() {
  const now = useStableNow(30_000);
  // "Today" in the time zone chosen in Settings, as Rust's (daily note, task due dates, database filters).
  const today = zonedDay(now);
  const events = useTodayEvents(today);
  const lifeos = useLifeOsTodos(today);
  const note = useTodayNoteMeta(today);
  const [first, setFirst] = useFirstRun();
  const allDay = (events ?? []).filter((e) => e.allDay);
  const date = formatLongDay(today);
  const pageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const landing = useSetupLandingOnHome();
  const settled = useSettled(bodyRef, landing);
  useListKeys(pageRef);

  return (
    <div className="hm-page" ref={pageRef}>
      <header className="hm-head">
        <h1 className="hm-date">{date}</h1>
        <p className="hm-sub">
          {allDay.map((e) => (
            <span key={e.id}>
              {e.title}
              <span className="hm-dot"> · </span>
            </span>
          ))}
          <button type="button" className="hm-quiet-link is-underlined" onClick={() => void openTodayNote().catch((e) => notify.fromError(e, "Couldn’t open today’s note"))}>
            Today’s note
          </button>
        </p>
      </header>
      {/* The day first (VIS-08): capture, agenda, to do and money, then one compact Getting started block. */}
      <div ref={bodyRef} className="hm-body" data-settled={settled ? "" : undefined}>
        <RecoveryReminder />
        <CaptureField />
        {events && lifeos.items !== null ? <Agenda events={events} now={now} taskIds={lifeos.ids} /> : <Loading />}
        <Todo today={today} noteId={note?.id ?? null} lifeos={lifeos} />
        <MoneyLine today={today} />
        {first ? <GettingStartedBlock state={first} set={setFirst} /> : <Loading />}
        {/* First-run setup about to add To do, the habits line or Money: Home settles with them, not before. */}
        {landing ? <Loading /> : null}
        <Recent />
      </div>
    </div>
  );
}
