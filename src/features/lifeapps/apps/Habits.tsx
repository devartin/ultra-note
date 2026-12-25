/**
 * Habits hub (§16.7): Today · All habits. Today is the list to tick: the round check in the habit's own colour, its name,
 * one quiet fact and the last seven days. All habits is one table: four weeks and the streak of each, then the weeks
 * together. A click on a name opens the habit in place (HabitDetail.tsx); its menu (the "…", or right-click) has the rest.
 * Yesterday can still be checked in, and any earlier day from the habit's record.
 *
 * Fast at any log size (1.0): everything shown comes from Rust's `habits_view` — today's check-ins, the streaks (the
 * one implementation that also writes the habit's streak columns), the 30-day rates and a heatmap of a bounded number
 * of days per habit — so the screen never pages the habit log. Check-ins stay ordinary row writes on the log database
 * (useCheckins.ts); counts roll after them (markUserEdit). Options are matched by manifest key (`yes_no`,
 * `x_per_week`, `done`), the option id on both backends. The rules are in habits.ts.
 */
import { Bell, CirclePause, Grid3x3, Hash, History, ListChecks, MoonStar, MoreHorizontal, Pencil, Play, Plus, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FocusEvent, type MouseEvent, type ReactElement } from "react";
import { api } from "@/backend";
import type { HabitView, Id, LifeAppInstance, RowDTO } from "@/backend/types";
import { registerLatePreload } from "@/app/boot";
import { entry, Waiting } from "@/app/entry";
import { navigate } from "@/app/router";
import { WeekMarks } from "@/charts/WeekMarks";
import { dayText } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { undoable } from "@/stores/undo";
import { Button } from "@/ui/Button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/ui/ContextMenu";
import { Dialog } from "@/ui/Dialog";
import { Caret, Collapse } from "@/ui/Disclosure";
import { habitHue } from "@/ui/habitHue";
import { IconButton } from "@/ui/IconButton";
import { MadeMenu } from "@/ui/lists/MadeMenu";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { MenuItem } from "@/ui/Menu";
import { NumberField } from "@/ui/NumberField";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/Popover";
import { Segmented } from "@/ui/Segmented";
import { Skeleton } from "@/ui/Skeleton";
import { AppHeader } from "../AppHeader";
import { write } from "../cells";
import { useAppDatabases, useDbEvents, useManifest, type AppDb } from "../data";
import {
  checkedIn, couldYesterday, formOf, formOfOption, formOfRow, habitLine, isDone, isRest, marksOf, NEW_HABIT, newHabitCells, scheduleLabel, statusFor, streakDays, streakWords, TIME_LABEL, TIMES, wantsAmount, yesterdayEntry,
  type Grace, type HabitEntry, type HabitForm,
} from "../habits";
import { appVars, identity } from "../identity";
import { InsightsFeed } from "../Insights";
import { MissingData } from "../MissingData";
import { QuickField } from "../QuickField";
import { habitsRequest } from "../request";
import { addDays } from "../tasks";
import { addRow } from "../undoRows";
import { useCheckins } from "../useCheckins";
import { useHabitsView, useToday } from "../views";
import { HabitDetail } from "./HabitDetail";
import { HabitEditor, type Editing } from "./HabitEditor";
import { HEAT_DAYS } from "./HabitHeat";
import { habitsSentence } from "./sentences";

/** The chart of the weeks is a chunk of its own, loaded while idle: the list to tick opens without the chart code. */
const Weeks = entry(() => import("./HabitsStats"));
registerLatePreload(Weeks.load);

type Tab = "checkin" | "habits";
/** Counted habits with a target up to this get a "+1" (glasses, pages); steps and time are typed. */
const PLUS_ONE_MAX = 20;
/** Under this many habits the parts of the day are only an order, not headings. */
const HEADINGS_FROM = 9;

// ───────────────────────────────────────────────────────────────────────────── pieces

/** Everything drawn for a habit is in its own colour: its tick, its marks, its record. */
const colorOf = (h: HabitView): React.CSSProperties => ({ ["--check-on" as string]: `var(--c-${habitHue(h)})`, ["--habit" as string]: `var(--c-${habitHue(h)})` });

/** The round check on the left of a habit (the same check as a task): click to check in, again to undo. */
function HabitCheck({ h, entry, onToggle }: { h: HabitView; entry: HabitEntry; onToggle: (h: HabitView) => void }) {
  const done = isDone(entry);
  const partial = entry?.status === "partial";
  return (
    <button
      type="button"
      className="lo-check"
      tabIndex={-1}
      aria-pressed={partial ? "mixed" : done}
      data-partial={partial ? "" : undefined}
      aria-label={done ? `${h.name}: done. Undo` : partial ? `${h.name}: partly done. Mark as done` : `Check in ${h.name}`}
      onClick={() => onToggle(h)}
    >
      <svg viewBox="0 0 16 16" aria-hidden>
        <path className="lo-check-tick" pathLength={1} d="M4.6 8.3 7 10.7l4.5-5" />
      </svg>
    </button>
  );
}

/** Selects a focused field's text once it has settled (the field rewrites its text on focus), so typing replaces it. */
const selectOnFocus = (e: FocusEvent<HTMLInputElement>) => {
  const el = e.currentTarget;
  window.requestAnimationFrame(() => {
    if (document.activeElement === el) el.select();
  });
};

/**
 * Asks for an amount. It starts with the day's amount (selected, so typing replaces it), or empty with the target as
 * its placeholder: what you type is the amount, never appended to a pre-filled number. Save on an empty field logs the
 * target; 0 takes the check-in back.
 */
function AmountForm({ h, label, start, onSave, onCancel }: { h: HabitView; label: string; start: number | null; onSave: (n: number) => void; onCancel: () => void }) {
  const [val, setVal] = useState<number | null>(start);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const v = val ?? h.target;
        if (v !== null) onSave(v);
        else onCancel();
      }}
    >
      <NumberField label={label} value={val} onChange={setVal} placeholder={h.target !== null ? h.target.toLocaleString() : undefined} suffix={h.unit || undefined} min={0} steppers autoFocus onFocus={selectOnFocus} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" kbd="↵">
          Save
        </Button>
      </div>
    </form>
  );
}

/** The "…" of a habit: opens the same menu as right-click, under itself. */
function openMenu(e: MouseEvent<HTMLButtonElement>) {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
}
const MoreButton = ({ name }: { name: string }) => <IconButton size="xs" icon={MoreHorizontal} label={`Options for ${name}`} aria-haspopup="menu" className="lo-more" tabIndex={-1} onClick={openMenu} />;

interface RowProps {
  h: HabitView;
  entry: HabitEntry;
  day: "today" | "yesterday";
  open: boolean;
  /** The focus props of the name (one Tab stop for the whole list). */
  keys: object;
  asking: boolean;
  onAsk: (h: HabitView | null) => void;
  onToggle: (h: HabitView) => void;
  onValue: (h: HabitView, v: number) => void;
  onOpen: (h: HabitView) => void;
}

function CheckRow({ h, entry, day, open, keys, asking, onAsk, onToggle, onValue, onOpen }: RowProps) {
  const done = isDone(entry);
  const counted = wantsAmount(h);
  const sub = habitLine(h, entry);
  const now = checkedIn(entry) ? (entry?.value ?? (done ? (h.target ?? 0) : 0)) : 0;
  const steps = counted && h.type !== "duration" && day === "today" && !done && h.target && h.target <= PLUS_ONE_MAX;
  return (
    <Popover open={asking} onOpenChange={(o) => onAsk(o ? h : null)}>
      <PopoverAnchor asChild>
        <div className="hb-row" data-habit={h.id} data-done={done ? "" : undefined} data-skipped={isRest(entry) ? "" : undefined} style={colorOf(h)}>
          <HabitCheck h={h} entry={entry} onToggle={onToggle} />
          <button type="button" className="hb-name truncate" {...keys} aria-expanded={open} onClick={() => onOpen(h)}>
            {h.name}
          </button>
          {steps ? (
            <button type="button" className="hb-plus tabular" tabIndex={-1} onClick={() => onValue(h, now + 1)} aria-label={`Add 1 ${h.unit} to ${h.name}`.replace(/\s+/g, " ")}>
              +1
            </button>
          ) : null}
          {counted ? (
            <button type="button" className="hb-fact is-amount tabular truncate" tabIndex={-1} title="Log an amount (A)" aria-label={`${sub}. Log an amount for ${h.name}`} onClick={() => onAsk(h)}>
              {sub || "Amount"}
            </button>
          ) : (
            <span className="hb-fact tabular truncate">{sub}</span>
          )}
          <WeekMarks days={marksOf(h)} color={habitHue(h)} label={h.name} className="hb-marks" />
          <MoreButton name={h.name} />
        </div>
      </PopoverAnchor>
      <PopoverContent side="bottom" align="end" form className="w-[240px]">
        <AmountForm
          h={h}
          label={day === "today" ? "How much today?" : "How much yesterday?"}
          start={entry?.value ?? null}
          onCancel={() => onAsk(null)}
          onSave={(v) => {
            onValue(h, v);
            onAsk(null);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

interface HabitActions {
  edit: (h: HabitView) => void;
  remind: (h: HabitView) => void;
  amount: (h: HabitView, day: string) => void;
  skip: (h: HabitView) => void;
  yesterday: (h: HabitView) => void;
  pause: (h: HabitView) => void;
  remove: (id: Id, name: string) => void;
}

/** One menu for every habit drawn inside it (rows and cards carry `data-habit`). */
function HabitMenu({ habits, grace, today, act, children }: { habits: HabitView[]; grace: Grace; today: string; act: HabitActions; children: ReactElement }) {
  const [id, setId] = useState<Id | null>(null);
  const h = habits.find((x) => x.id === id);
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          const el = (e.target as Element).closest<HTMLElement>("[data-habit]");
          if (!el?.dataset.habit) return e.preventDefault(); // not on a habit: no menu of ours
          setId(el.dataset.habit);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent width={220}>
        {h ? (
          <>
            {wantsAmount(h) ? (
              <ContextMenuItem icon={Hash} shortcut="a" onSelect={() => act.amount(h, today)}>
                Amount…
              </ContextMenuItem>
            ) : null}
            {couldYesterday(h) && !isDone(yesterdayEntry(h)) ? (
              <ContextMenuItem icon={History} onSelect={() => act.yesterday(h)}>
                Check in for yesterday
              </ContextMenuItem>
            ) : null}
            {/* Offered only where skipping keeps the streak (the rule chosen in setup). */}
            {isRest(h.today) || (grace === "skip_days" && !checkedIn(h.today)) ? (
              <ContextMenuItem icon={isRest(h.today) ? Undo2 : MoonStar} onSelect={() => act.skip(h)}>
                {isRest(h.today) ? "Undo skip" : "Skip today"}
              </ContextMenuItem>
            ) : null}
            {wantsAmount(h) || (couldYesterday(h) && !isDone(yesterdayEntry(h))) || isRest(h.today) || (grace === "skip_days" && !checkedIn(h.today)) ? <ContextMenuSeparator /> : null}
            <ContextMenuItem icon={Pencil} onSelect={() => act.edit(h)}>
              Edit…
            </ContextMenuItem>
            <ContextMenuItem icon={Bell} onSelect={() => act.remind(h)}>
              Remind me…
            </ContextMenuItem>
            <ContextMenuItem icon={CirclePause} onSelect={() => act.pause(h)}>
              Pause
            </ContextMenuItem>
            <ContextMenuItem icon={Trash2} destructive onSelect={() => act.remove(h.id, h.name)}>
              Delete
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Habits that are paused (`habits_view` has only the active ones), kept fresh by the Habits table's changes. */
function usePaused(db: AppDb | undefined): RowDTO[] {
  const [rows, setRows] = useState<RowDTO[]>([]);
  const load = useCallback(() => {
    const active = db?.p("habit.active");
    if (!db || !active) return;
    api.db
      .query({ databaseId: db.id, override: { filter: { prop: active.id, op: "unchecked" } }, window: { offset: 0, limit: 100 }, reqId: 0 })
      .then((r) => "notModified" in r || setRows(r.rows))
      .catch(() => undefined);
  }, [db]);
  useEffect(load, [load]);
  useDbEvents(db?.id, load);
  return rows;
}

// ───────────────────────────────────────────────────────────────────────────── page

/** Habits opened in place, for the session; and "Show every grid", which is remembered. */
const opened = new Set<Id>();
let everyGrid: boolean | null = null;
const GRIDS = { ns: "ui.lifeapps" as const, key: "habits.everyGrid" };

export default function Habits({ instance, tab: tabProp }: { instance: LifeAppInstance; tab?: string }) {
  // "today" is an older link to Today and "stats" to the weeks; "yesterday" opens the list on yesterday.
  const tab: Tab = tabProp === "habits" || tabProp === "stats" ? "habits" : "checkin";
  const { byRole, dbs } = useAppDatabases(instance.id);
  const habitsDb = byRole("habit.name");
  const logDb = byRole("log.date");
  const today = useToday();
  const yesterday = addDays(today, -1);
  const { view, setView, refresh } = useHabitsView(instance.id, today, HEAT_DAYS);
  const { set: setDay } = useCheckins({ log: logDb, today, setView, refresh });
  const loading = !view;
  const habits = view?.habits ?? [];
  const grace: Grace = view?.grace ?? "never_miss_twice";
  const [editing, setEditing] = useState<Editing | null>(null);
  const [asking, setAsking] = useState<{ h: HabitView; day: string } | null>(null);
  const [adding, setAdding] = useState(false);
  /** "Remind me of a habit", asked by name: of which one? */
  const [asked, setWhich] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<Id>>(() => new Set(opened));
  const [grids, setGrids] = useState(everyGrid ?? false);
  useEffect(() => {
    if (everyGrid !== null) return;
    void api.kv
      .get(GRIDS)
      .catch(() => null)
      .then((v) => {
        everyGrid ??= v === true;
        setGrids(everyGrid);
      });
  }, []);
  const showGrids = (on: boolean) => {
    everyGrid = on;
    setGrids(on);
    void api.kv.set({ ...GRIDS, value: on }).catch(() => undefined);
  };
  const setOne = (id: Id, on: boolean) => {
    if (on) opened.add(id);
    else opened.delete(id);
    setOpen(new Set(opened));
  };
  useScreenKeys({ n: () => setAdding(true) });
  useEffect(() => setAdding(false), [tab]);
  habitsRequest.useRequest(instance.id, (a) => {
    if (a.do === "grids") showGrids(true);
    else window.setTimeout(() => (a.do === "new" ? setAdding(true) : setWhich(true)), 0);
  });

  const go = (t: string) => navigate({ t: "app", instanceId: instance.id, tab: t });
  const which = tabProp === "yesterday" ? "yesterday" : "today";
  const day = which === "today" ? today : yesterday;
  const entryOn = (h: HabitView) => (which === "today" ? h.today : yesterdayEntry(h));

  const toggle = (h: HabitView, on: string, entry: HabitEntry) => {
    // A done check-in is taken back; anything else (nothing yet, partly done, skipped) becomes done. A partly done
    // amount becomes the target: ticking says "I did it".
    if (isDone(entry)) void setDay(h, on, null);
    else void setDay(h, on, { status: "done", ...(checkedIn(entry) && wantsAmount(h) ? { value: h.target } : isRest(entry) ? { value: null } : {}) });
  };
  const logAmount = (h: HabitView, on: string, value: number) => void setDay(h, on, value > 0 ? { status: statusFor(h, value), value } : null);
  const act: HabitActions = {
    edit: (h) => setEditing({ id: h.id, form: formOf(h) }),
    remind: (h) => setEditing({ id: h.id, form: formOf(h), remind: true }),
    amount: (h, on) => setAsking({ h, day: on }),
    skip: (h) => void setDay(h, today, isRest(h.today) ? null : { status: "skipped", value: null }),
    yesterday: (h) => toggle(h, yesterday, yesterdayEntry(h)),
    pause: (h) => void setActive(h.id, h.name, false),
    remove: (id, name) => void remove(id, name),
  };
  const setActive = async (id: Id, name: string, on: boolean) => {
    const p = habitsDb?.p("habit.active");
    if (!p) return;
    const put = async (v: boolean) => {
      markUserEdit();
      await api.db.rowsUpdate({ updates: [{ id, values: { [p.id]: write.check(v) } }] });
    };
    try {
      await undoable({ label: on ? "Resume habit" : "Pause habit", do: () => put(on), undo: () => put(!on) }, { toast: `${name} ${on ? "resumed" : "paused"}` });
    } catch (e) {
      notify.fromError(e, "Couldn’t change the habit");
    }
  };
  const remove = async (id: Id, name: string) => {
    try {
      await undoable(
        {
          label: "Delete habit",
          do: async () => {
            markUserEdit();
            await api.db.rowsDelete({ ids: [id] });
          },
          undo: async () => {
            markUserEdit();
            await api.db.rowsRestore({ ids: [id] });
          },
        },
        { toast: `${name} deleted` },
      );
    } catch (e) {
      notify.fromError(e, "Couldn’t delete the habit");
    }
  };

  const said = view ? habitsSentence(view) : null;
  const field = habitsDb ? <NewHabit db={habitsDb} today={today} onMore={(form) => setEditing({ form })} onClose={habits.length ? () => setAdding(false) : undefined} /> : null;
  const detail = (h: HabitView) => (
    <HabitDetail
      h={h}
      grace={grace}
      today={today}
      onDay={(d, next) => void setDay(h, d, next)}
      onAmount={(d) => act.amount(h, d)}
      onEdit={() => act.edit(h)}
      onPause={() => act.pause(h)}
      onToggle={tab === "habits" ? () => toggle(h, today, h.today) : undefined}
    />
  );
  return (
    <div className="la-hub" style={appVars("habits")}>
      <AppHeader<Tab>
        instance={instance}
        title={identity("habits").name}
        // `null` keeps the line while it loads, so the list below doesn't shift when it arrives.
        subtitle={tab === "habits" ? undefined : view ? (said?.rest ?? undefined) : null}
        tabs={[
          { value: "checkin", label: "Today" },
          { value: "habits", label: "All habits" },
        ]}
        tab={tab}
        onTab={go}
        actions={
          habits.length ? (
            <Button variant="secondary" icon={Plus} onClick={() => setAdding(true)}>
              New habit
            </Button>
          ) : null
        }
        menuItems={
          <>
            {tab === "habits" && habits.length ? (
              <MenuItem icon={Grid3x3} onSelect={() => showGrids(!grids)}>
                {grids ? "Close every grid" : "Show every grid"}
              </MenuItem>
            ) : null}
            <MadeMenu rootPageId={instance.rootPageId} first={habitsDb?.id} />
          </>
        }
      />
      <div className="la-hub-body">
        {dbs && (!habitsDb || !logDb) ? (
          <MissingData instance={instance} icon={ListChecks} title="Your habits are missing" body="The habit list or its log was deleted or moved to the Trash. Bring it back restores them from the Trash, or makes new, empty ones." />
        ) : loading ? (
          <div className="la-main flex flex-col gap-2" data-route-busy="">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} height={40} radius={8} />
            ))}
          </div>
        ) : !habits.length ? (
          <div className="la-main">
            {field}
            {habitsDb ? (
              <>
                <p className="lo-none">Or start with one of these:</p>
                <Suggestions db={habitsDb} today={today} />
                <Paused db={habitsDb} onResume={(id, name) => void setActive(id, name, true)} onEdit={(id, form) => setEditing({ id, form })} onDelete={act.remove} />
              </>
            ) : null}
          </div>
        ) : tab === "checkin" ? (
          <div className="la-main">
            {adding ? field : null}
            <HabitMenu habits={habits} grace={grace} today={today} act={act}>
              <div>
                <CheckList
                  habits={habits}
                  which={which}
                  onWhich={(v) => navigate({ t: "app", instanceId: instance.id, tab: v === "today" ? "checkin" : "yesterday" }, { replace: true })}
                  entryOn={entryOn}
                  open={open}
                  onOpen={setOne}
                  detail={detail}
                  onToggle={(h) => toggle(h, day, entryOn(h))}
                  onValue={(h, v) => logAmount(h, day, v)}
                />
              </div>
            </HabitMenu>
            <div className="hb-worth">
              <InsightsFeed instanceId={instance.id} />
            </div>
          </div>
        ) : (
          <div className="la-main">
            {adding ? field : null}
            <HabitMenu habits={habits} grace={grace} today={today} act={act}>
              <div>
                <AllHabits habits={habits} open={open} every={grids} onOpen={setOne} detail={detail} onToggle={(h) => toggle(h, today, h.today)} onAmount={(h) => act.amount(h, today)} />
              </div>
            </HabitMenu>
            {habitsDb ? <Paused db={habitsDb} onResume={(id, name) => void setActive(id, name, true)} onEdit={(id, form) => setEditing({ id, form })} onDelete={act.remove} /> : null}
            {view.weekly.length >= 2 ? (
              <Waiting.Provider value={<div className="hb-weeks-wait" data-route-busy="" />}>
                <Weeks.C view={view} land={tabProp === "stats"} />
              </Waiting.Provider>
            ) : null}
          </div>
        )}
      </div>
      {habitsDb ? <HabitEditor db={habitsDb} today={today} editing={editing} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
      <Dialog open={asked} onOpenChange={setWhich} size="sm" title="Remind me of" description={habits.length ? undefined : "Add a habit first."}>
        <div className="flex flex-col">
          {habits.map((h) => (
            <Button
              key={h.id}
              variant="ghost"
              className="justify-start"
              onClick={() => {
                setWhich(false);
                act.remind(h);
              }}
            >
              {h.name}
            </Button>
          ))}
        </div>
      </Dialog>
      <Dialog open={!!asking} onOpenChange={(o) => !o && setAsking(null)} size="sm" title={asking?.h.name ?? ""}>
        {asking ? (
          <AmountForm
            h={asking.h}
            label={asking.day === today ? "How much today?" : `How much on ${dayText(`${asking.day}T12:00:00`, { weekday: "long", month: "long", day: "numeric" })}?`}
            start={asking.day === today ? (asking.h.today?.value ?? null) : null}
            onCancel={() => setAsking(null)}
            onSave={(v) => {
              logAmount(asking.h, asking.day, v);
              setAsking(null);
            }}
          />
        ) : null}
      </Dialog>
    </div>
  );
}

interface CheckListProps {
  habits: HabitView[];
  which: "today" | "yesterday";
  onWhich: (v: "today" | "yesterday") => void;
  entryOn: (h: HabitView) => HabitEntry;
  open: ReadonlySet<Id>;
  onOpen: (id: Id, on: boolean) => void;
  detail: (h: HabitView) => ReactElement;
  onToggle: (h: HabitView) => void;
  onValue: (h: HabitView, v: number) => void;
}

/** The letters of the last seven days, above the marks. */
const letters = () =>
  Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - 6 + i);
    return dayText(d, { weekday: "narrow" });
  });

/** The habits of a day in the order of the day; then the weekly ones that have met their target, which ask for nothing. */
function CheckList({ habits, which, onWhich, entryOn, open, onOpen, detail, onToggle, onValue }: CheckListProps) {
  const [asking, setAsking] = useState<Id | null>(null);
  const [showMet, setShowMet] = useState(false);
  const due = useMemo(() => {
    const list = which === "today" ? habits.filter((h) => h.due || isRest(h.today)) : habits.filter(couldYesterday);
    return TIMES.flatMap((slot) => list.filter((h) => h.time === slot));
  }, [habits, which]);
  const met = which === "today" ? habits.filter((h) => !h.due && !isRest(h.today) && h.schedule === "x_per_week") : [];
  const headed = due.length >= HEADINGS_FROM;
  const all = [...due, ...(showMet ? met : [])];
  const find = (id: Id) => all.find((h) => h.id === id);
  const on = (fn: (h: HabitView) => void) => (id: Id) => {
    const h = find(id);
    if (h) fn(h);
  };
  const rows = useRowKeys({
    ids: all.map((h) => h.id),
    onOpen: (id) => onOpen(id, !open.has(id)),
    onToggle: (id) => {
      on(onToggle)(id);
      return "follow";
    },
    onExpand: (id, v) => onOpen(id, v),
    keys: { a: (ids) => on((h) => wantsAmount(h) && setAsking(h.id))(ids[0]) },
  });
  const row = (h: HabitView) => (
    <li key={h.id}>
      <CheckRow h={h} entry={entryOn(h)} day={which} open={open.has(h.id)} keys={rows.row(h.id)} asking={asking === h.id} onAsk={(x) => setAsking(x?.id ?? null)} onToggle={onToggle} onValue={onValue} onOpen={() => onOpen(h.id, !open.has(h.id))} />
      <Collapse open={open.has(h.id)}>{open.has(h.id) ? detail(h) : null}</Collapse>
    </li>
  );
  return (
    <>
      <div className="hb-head">
        <div className="hb-day">
          {which === "yesterday" ? <h2>Yesterday</h2> : null}
          <button type="button" className="lo-link" onClick={() => onWhich(which === "today" ? "yesterday" : "today")}>
            {which === "today" ? "Check in for yesterday" : "Back to today"}
          </button>
        </div>
        <span className="hb-letters" aria-hidden>
          {letters().map((l, i) => (
            <span key={i}>{l}</span>
          ))}
        </span>
      </div>
      <div {...rows.list} role="group" aria-label={`Habits ${which === "today" ? "today" : "yesterday"}. Space ticks, Enter opens.`}>
        {!due.length ? (
          <p className="lo-none">{which === "yesterday" ? "Nothing was due yesterday." : met.length ? "Nothing left for today." : "Nothing due today."}</p>
        ) : headed ? (
          TIMES.map((slot) => {
            const list = due.filter((h) => h.time === slot);
            return list.length ? (
              <section key={slot}>
                <h2 className="hb-time">{TIME_LABEL[slot]}</h2>
                <ul className="hb-list">{list.map(row)}</ul>
              </section>
            ) : null;
          })
        ) : (
          <ul className="hb-list">{due.map(row)}</ul>
        )}
        {met.length ? (
          <section className="lo-away">
            <button type="button" className="lo-fold" aria-expanded={showMet} onClick={() => setShowMet(!showMet)}>
              <Caret open={showMet} /> Done for this week <span className="lo-lane-n tabular">{met.length}</span>
            </button>
            <Collapse open={showMet}>
              <ul className="hb-list">{met.map(row)}</ul>
            </Collapse>
          </section>
        ) : null}
      </div>
    </>
  );
}

type Sort = "own" | "weeks" | "streak";
/** Days in the strip of All habits: four weeks. */
const STRIP = 28;

interface AllHabitsProps {
  habits: HabitView[];
  open: ReadonlySet<Id>;
  /** "Show every grid". */
  every: boolean;
  onOpen: (id: Id, on: boolean) => void;
  detail: (h: HabitView) => ReactElement;
  onToggle: (h: HabitView) => void;
  onAmount: (h: HabitView) => void;
}

/** Every habit on one line: how often, four weeks, the streak. The heads sort; sorted by the weeks, each says its rate. */
function AllHabits({ habits, open, every, onOpen, detail, onToggle, onAmount }: AllHabitsProps) {
  const [sort, setSort] = useState<Sort>("own");
  const list = useMemo(() => (sort === "own" ? habits : [...habits].sort((a, b) => (sort === "weeks" ? b.rate30 - a.rate30 : streakDays(b) - streakDays(a)))), [habits, sort]);
  const isOpen = (id: Id) => every || open.has(id);
  const find = (id: Id) => habits.find((h) => h.id === id);
  const rows = useRowKeys({
    ids: list.map((h) => h.id),
    onOpen: (id) => onOpen(id, !open.has(id)),
    onToggle: (id) => {
      const h = find(id);
      if (h) onToggle(h);
      return "follow";
    },
    onExpand: (id, v) => onOpen(id, v),
    keys: {
      a: (ids) => {
        const h = find(ids[0]);
        if (h && wantsAmount(h)) onAmount(h);
      },
    },
  });
  const head = (key: Sort, label: string, className: string) => (
    <button type="button" className={className} aria-pressed={sort === key} onClick={() => setSort(sort === key ? "own" : key)}>
      {label}
    </button>
  );
  return (
    <>
      <div className="hb-table-head">
        <span className="hb-c-name">Habit</span>
        <span className="hb-c-often" />
        {head("weeks", "Last 4 weeks", "hb-c-weeks")}
        {head("streak", "Streak", "hb-c-streak")}
      </div>
      <ul className="hb-list is-table" {...rows.list} aria-label="All habits. Enter opens one.">
        {list.map((h) => (
          <li key={h.id}>
            <div className="hb-row" data-habit={h.id} style={colorOf(h)}>
              <button type="button" className="hb-name hb-c-name truncate" {...rows.row(h.id)} aria-expanded={isOpen(h.id)} onClick={() => onOpen(h.id, !open.has(h.id))}>
                <span className="hb-hue" aria-hidden />
                <span className="truncate">{h.name}</span>
              </button>
              <span className="hb-fact hb-c-often truncate">{scheduleLabel(h)}</span>
              <span className="hb-c-weeks">
                <WeekMarks days={marksOf(h, STRIP)} color={habitHue(h)} size={6} gap={2} label={h.name} />
                {sort === "weeks" ? <span className="hb-rate tabular">{Math.round(h.rate30 * 100)}%</span> : null}
              </span>
              <span className="hb-c-streak tabular">{streakWords(h.streak, h.schedule)}</span>
              <MoreButton name={h.name} />
            </div>
            <Collapse open={isOpen(h.id)}>{isOpen(h.id) ? detail(h) : null}</Collapse>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Paused habits: out of the way, with their record, until they are resumed. */
function Paused({ db, onResume, onEdit, onDelete }: { db: AppDb; onResume: (id: Id, name: string) => void; onEdit: (id: Id, form: HabitForm) => void; onDelete: (id: Id, name: string) => void }) {
  const rows = usePaused(db);
  const [show, setShow] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="lo-away">
      <button type="button" className="lo-fold" aria-expanded={show} onClick={() => setShow(!show)}>
        <Caret open={show} /> Paused <span className="lo-lane-n tabular">{rows.length}</span>
      </button>
      <Collapse open={show}>
        <ul className="hb-list">
          {rows.map((r) => {
            const form = formOfRow(r, db);
            const name = form.name || "Untitled";
            return (
              <li key={r.id} className="hb-row">
                <button type="button" className="hb-name truncate" onClick={() => onEdit(r.id, form)}>
                  {name}
                </button>
                <span className="hb-fact truncate">{scheduleLabel(form)}</span>
                <Button size="sm" variant="ghost" icon={Play} onClick={() => onResume(r.id, name)}>
                  Resume
                </Button>
                <IconButton size="xs" icon={Trash2} label={`Delete ${name}`} className="lo-more" onClick={() => onDelete(r.id, name)} />
              </li>
            );
          })}
        </ul>
      </Collapse>
    </section>
  );
}

/** A handful of ready-made habits, each with its kind, schedule and target (the setup's own suggestions). */
function Suggestions({ db, today }: { db: AppDb; today: string }) {
  const manifest = useManifest("habits");
  const [busy, setBusy] = useState(false);
  const options = useMemo(() => (manifest?.steps.find((s) => s.id === "pick")?.options ?? []).slice(0, 6), [manifest]);
  const add = async (form: HabitForm) => {
    if (busy) return;
    setBusy(true);
    try {
      markUserEdit();
      await addRow(db.id, newHabitCells(db, form, today), "Add habit");
    } catch (e) {
      notify.fromError(e, "Couldn’t add the habit");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggestions">
      {options.map((o) => (
        <button key={o.value} type="button" className="la-chip la-chip-sm slab" onClick={() => void add(formOfOption(o))}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const NEW_SCHEDULES = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "x_per_week", label: "3 a week" },
] as const;

/** One-line "add a habit": a name and how often (a yes-or-no habit, active from today); the rest behind More options. */
function NewHabit({ db, today, onMore, onClose }: { db: AppDb; today: string; onMore: (form: HabitForm) => void; onClose?: () => void }) {
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState<(typeof NEW_SCHEDULES)[number]["value"]>("daily");
  const [busy, setBusy] = useState(false);
  const form: HabitForm = { ...NEW_HABIT, name: name.trim(), schedule };
  const add = async () => {
    if (!form.name || busy) return;
    setBusy(true);
    try {
      await addRow(db.id, newHabitCells(db, form, today), "Add habit", { toast: `${form.name} added` });
      setName("");
    } catch (e) {
      notify.fromError(e, "Couldn’t add the habit");
    } finally {
      setBusy(false);
    }
  };
  return (
    <QuickField
      id="hb-newhabit"
      value={name}
      onChange={setName}
      onSubmit={() => void add()}
      onLeave={onClose}
      busy={busy}
      land
      placeholder="New habit, like Read 10 pages"
      label="New habit"
      ready={!!form.name}
      aside={<Segmented size="sm" value={schedule} onValueChange={setSchedule} options={NEW_SCHEDULES.map((o) => ({ value: o.value, label: o.label }))} aria-label="How often" />}
      help={
        <button
          type="button"
          className="lo-link"
          onClick={() => {
            onMore(form);
            setName("");
          }}
        >
          More options
        </button>
      }
    />
  );
}
