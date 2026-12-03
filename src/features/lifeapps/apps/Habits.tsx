/**
 * Habits hub (§16.7): Check-in · Habits · Stats. It lands on Check-in: each habit due today is a round check on the
 * left (the same check as Tasks), its name and cue; click the check to check in, right-click (or "Amount", for
 * quantity habits) to log an amount. Habits shows 12×12 heatmaps and streaks; Stats the trends.
 *
 * Fast at any log size (1.0): everything shown comes from Rust's `habits_view` — today's check-ins, the streaks (the
 * one implementation that also writes the habit's streak columns), the 30-day rates and a 144-day heatmap per habit —
 * so the screen never pages the habit log. Check-ins stay ordinary row writes on the log database; counts roll after
 * them (markUserEdit). Options are matched by manifest key (`yes_no`, `x_per_week`, `done`), the option id on both
 * backends.
 */
import { BarChart3, Grid3x3, ListChecks } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";
import { api } from "@/backend";
import type { CellValue, HabitLogStatus, HabitView, HabitsView, Id, LifeAppInstance } from "@/backend/types";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { Kbd } from "@/ui/Kbd";
import { NumberField } from "@/ui/NumberField";
import { RollingNumber, markUserEdit } from "@/ui/motion/RollingNumber";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/Popover";
import { Segmented } from "@/ui/Segmented";
import { Skeleton } from "@/ui/Skeleton";
import { tooltipDelay } from "@/ui/motion/tokens";
import { AppHeader } from "../AppHeader";
import { MissingData } from "../MissingData";
import { QuickField } from "../QuickField";
import { optionFor, write } from "../cells";
import { useAppDatabases, type AppDb } from "../data";
import { identity } from "../identity";
import { InsightsFeed } from "../Insights";
import { useHabitsView, useToday } from "../views";
import { Streak } from "./habitParts";

/** The Stats tab and its charts load on first use: the Check-in tab opens without the chart code. */
const StatsTab = lazy(() => import("./HabitsStats"));

type Tab = "checkin" | "habits" | "stats";

/** Days in each habit's heatmap (12 weeks of 12 days, as the grid draws them). */
const HEAT_DAYS = 144;
const TIMES = ["morning", "afternoon", "evening", "anytime"] as const;
const TIME_LABEL: Record<(typeof TIMES)[number], string> = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", anytime: "Anytime" };
/** Heat codes (habits_view) → tooltip word and fill level. 6: a day before the habit started (drawn blank). */
const HEAT: Record<number, { word: string; level?: number }> = { 0: { word: "Not scheduled" }, 1: { word: "Missed" }, 2: { word: "Skipped", level: 1 }, 3: { word: "Frozen", level: 1 }, 4: { word: "Partly done", level: 3 }, 5: { word: "Done", level: 4 }, 6: { word: "Before you started" } };

const dayBefore = (today: string, n: number) => {
  const d = new Date(`${today}T12:00:00`);
  d.setDate(d.getDate() - n);
  return d;
};
const isDone = (h: HabitView) => !!h.today && (h.today.status === "done" || h.today.status === "partial");
const wantsValue = (h: HabitView) => h.type !== "yes_no" && h.type !== "avoid";
const scheduleLabel = (h: HabitView) => (h.schedule === "x_per_week" ? `${h.perWeek}× a week` : h.schedule === "weekdays" ? "Weekdays" : h.schedule === "every_n_days" ? `Every ${h.everyN ?? 2} days` : "Every day");

// ───────────────────────────────────────────────────────────────────────────── pieces

/** The round check on the left of a habit (the same check as a task): click to check in, again to undo. */
function HabitCheck({ h, onToggle }: { h: HabitView; onToggle: (h: HabitView) => void }) {
  const done = isDone(h);
  return (
    <button type="button" className="lo-check" aria-pressed={done} aria-label={done ? `${h.name}: done. Undo` : `Check in ${h.name}`} onClick={() => onToggle(h)}>
      <svg viewBox="0 0 16 16" aria-hidden>
        <path className="lo-check-tick" pathLength={1} d="M4.6 8.3 7 10.7l4.5-5" />
      </svg>
    </button>
  );
}

interface Tip {
  i: number;
  x: number;
  y: number;
}

/** Above the hovered cell (positioned by the pointer, so a computed style, not a class). */
const tipStyle = (t: Tip) => ({ left: t.x, top: t.y });

/**
 * The last 144 days as a 12 × 12 grid of plain cells. One tooltip serves the whole grid (the cell under the
 * pointer, after the usual tooltip delay, then instantly while the pointer stays on the grid), so a screen of habits
 * costs a few hundred spans, not a tooltip per day.
 */
function Heatmap({ h, today }: { h: HabitView; today: string }) {
  const last = h.heat.length - 1;
  const [tip, setTip] = useState<Tip | null>(null);
  const hover = useRef<Tip | null>(null);
  const timer = useRef<number | null>(null);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const over = (e: PointerEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    if (!el) return;
    const next = { i: Number(el.dataset.i), x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop };
    hover.current = next;
    if (tip) setTip(next);
    else if (timer.current === null)
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setTip(hover.current);
      }, tooltipDelay.open);
  };
  const leave = () => {
    clear();
    hover.current = null;
    setTip(null);
  };
  const label = (i: number) => {
    const code = h.heat[i] ?? 0;
    const word = i === last && code === 1 ? "Not checked in yet" : HEAT[code]?.word ?? "Missed";
    return `${dayBefore(today, last - i).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${word}`;
  };
  return (
    <div className="hb-heat" role="img" aria-label={`${h.name}: last ${h.heat.length} days`} onPointerOver={over} onPointerLeave={leave}>
      {h.heat.map((code, i) => (
        <span key={i} data-i={i} className={cn("hb-cell", i === last && "is-today", code === 0 && "is-off", code === 6 && "is-before")} data-level={HEAT[code]?.level} />
      ))}
      {tip ? (
        <span className="emp-tip hb-tip" aria-hidden style={tipStyle(tip)}>
          {label(tip.i)}
        </span>
      ) : null}
    </div>
  );
}

/** Selects a focused field's text once it has settled (the field rewrites its text on focus), so typing replaces it. */
const selectOnFocus = (e: FocusEvent<HTMLInputElement>) => {
  const el = e.currentTarget;
  window.requestAnimationFrame(() => {
    if (document.activeElement === el) el.select();
  });
};

function CheckRow({ h, onToggle, onValue }: { h: HabitView; onToggle: (h: HabitView) => void; onValue: (h: HabitView, v: number) => void }) {
  const done = isDone(h);
  const [valueOpen, setValueOpen] = useState(false);
  // The field starts with today's amount (selected, so typing replaces it), or empty with the target as its
  // placeholder: what you type is the amount, never appended to a pre-filled number. Save on an empty field logs
  // the target.
  const [val, setVal] = useState<number | null>(null);
  const openValue = () => {
    setVal(h.today?.value ?? null);
    setValueOpen(true);
  };
  const amount = wantsValue(h);
  const sub = done && h.today?.value ? `${h.today.value.toLocaleString()} ${h.unit}`.trim() : h.target && amount ? `${h.target.toLocaleString()} ${h.unit}`.trim() : h.cue;
  return (
    <Popover open={valueOpen} onOpenChange={(o) => (o ? openValue() : setValueOpen(false))}>
      <PopoverAnchor asChild>
        <div
          className="hb-check"
          data-done={done ? "" : undefined}
          onContextMenu={(e) => {
            if (!amount) return;
            e.preventDefault();
            openValue();
          }}
        >
          <HabitCheck h={h} onToggle={onToggle} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="hb-check-name truncate text-body text-primary">{h.name}</span>
            {sub ? <span className="truncate text-caption text-tertiary">{sub}</span> : null}
          </span>
          {/* An amount is the point of a quantity habit; count and duration habits log one with a right-click. */}
          {h.type === "quantity" ? (
            <Button size="xs" variant="ghost" onClick={openValue} aria-label={`Log an amount for ${h.name}`}>
              Amount
            </Button>
          ) : null}
        </div>
      </PopoverAnchor>
      <PopoverContent side="bottom" align="end" form className="w-[240px]">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const v = val ?? h.target;
            if (v !== null) onValue(h, v);
            setValueOpen(false);
          }}
        >
          <NumberField label="How much today?" value={val} onChange={setVal} placeholder={h.target !== null ? h.target.toLocaleString() : undefined} suffix={h.unit || undefined} min={0} steppers autoFocus onFocus={selectOnFocus} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setValueOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit">
              Save
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// ───────────────────────────────────────────────────────────────────────────── page

/** `v` with habit `id` changed by `fn`, and today's "done" count kept in step. */
function patchHabit(v: HabitsView, id: Id, fn: (h: HabitView) => HabitView): HabitsView {
  let done = v.done;
  const habits = v.habits.map((h) => {
    if (h.id !== id) return h;
    const next = fn(h);
    if (h.due) done += (isDone(next) ? 1 : 0) - (isDone(h) ? 1 : 0);
    return next;
  });
  return { ...v, habits, done: Math.max(0, done) };
}

export default function Habits({ instance, tab: tabProp }: { instance: LifeAppInstance; tab?: string }) {
  // "today" is an older link to this tab.
  const tab = (tabProp === "habits" || tabProp === "stats" ? tabProp : "checkin") as Tab;
  const { byRole, dbs } = useAppDatabases(instance.id);
  const habitsDb = byRole("habit.name");
  const logDb = byRole("log.date");
  const today = useToday();
  const { view, setView, refresh } = useHabitsView(instance.id, today, HEAT_DAYS);
  const loading = !view;
  const habits = view?.habits ?? [];
  const due = habits.filter((h) => h.due);

  /**
   * Habits with a check-in being written: further clicks wait for it. A new check-in's row id is remembered as soon
   * as it is known, because a click can land before the screen has re-rendered with it (a second click must never
   * try to undo a row it has no id for).
   */
  const saving = useRef(new Set<Id>());
  const created = useRef(new Map<Id, Id>());
  const toggle = async (h: HabitView, value?: number) => {
    if (!logDb || saving.current.has(h.id)) return;
    const known = h.today && !h.today.rowId ? created.current.get(h.id) : undefined;
    const existing = known && h.today ? { ...h.today, rowId: known } : h.today;
    if (existing && !existing.rowId) return;
    saving.current.add(h.id);
    const statusProp = logDb.p("log.status");
    // What today looked like before this click: a failed write puts it back (never a check with no row behind it).
    const before = existing ?? null;
    markUserEdit();
    try {
      // A done check-in toggles off; a skipped / missed / frozen one is upgraded to done.
      if (existing && isDone(h) && value === undefined) {
        setView((v) => patchHabit(v, h.id, (x) => ({ ...x, today: null })));
        created.current.delete(h.id);
        await api.db.rowsDelete({ ids: [existing.rowId] });
        return;
      }
      const status: HabitLogStatus = value !== undefined && h.target && value < h.target ? "partial" : "done";
      const sid = optionFor(statusProp, status);
      const values: Record<Id, CellValue> = {};
      const title = logDb.schema.properties.find((p) => p.id === logDb.schema.database.primaryPropId);
      if (title) values[title.id] = write.text(`${h.name} · ${today}`);
      const date = logDb.p("log.date");
      if (date) values[date.id] = write.date(today);
      const habit = logDb.p("log.habit");
      if (habit) values[habit.id] = write.rel([h.id]);
      if (statusProp && sid) values[statusProp.id] = statusProp.type === "status" ? write.status(sid) : write.select(sid);
      const v = logDb.p("log.value");
      if (v && value !== undefined) values[v.id] = write.num(value);
      const entry = (rowId: Id) => ({ rowId, status, value: value ?? existing?.value ?? null });
      if (existing) {
        setView((x) => patchHabit(x, h.id, (y) => ({ ...y, today: entry(existing.rowId) })));
        await api.db.rowsUpdate({ updates: [{ id: existing.rowId, values }] });
      } else {
        setView((x) => patchHabit(x, h.id, (y) => ({ ...y, today: entry("") })));
        const row = await api.db.rowCreate({ databaseId: logDb.id, values });
        created.current.set(h.id, row.id);
        setView((x) => patchHabit(x, h.id, (y) => (y.today && !y.today.rowId ? { ...y, today: { ...y.today, rowId: row.id } } : y)));
      }
    } catch (e) {
      setView((x) => patchHabit(x, h.id, (y) => ({ ...y, today: before })));
      if (before?.rowId) created.current.set(h.id, before.rowId);
      else created.current.delete(h.id);
      notify.fromError(e, "Couldn’t save the check-in");
      refresh();
    } finally {
      saving.current.delete(h.id);
    }
  };

  const setTab = (t: Tab) => navigate({ t: "app", instanceId: instance.id, tab: t });
  // `null` while loading keeps the subtitle's line, so the check-ins below don't shift when it arrives.
  const subtitle = !view ? null : view.due ? (
    <span>
      <RollingNumber value={view.done} /> of {view.due} done today · <RollingNumber value={Math.round(view.week * 100)} />% of this week’s check-ins
    </span>
  ) : (
    "Nothing due today"
  );
  const notes = (
    <EmptyState
      icon={ListChecks}
      title="Nothing to note yet"
      body="Patterns in your check-ins show up here."
      actions={
        <Button size="sm" variant="secondary" onClick={() => setTab("habits")}>
          See your streaks
        </Button>
      }
    />
  );
  return (
    <div className="la-hub">
      <AppHeader<Tab>
        instance={instance}
        title={identity("habits").name}
        subtitle={subtitle}
        tabs={[
          { value: "checkin", label: "Check-in", icon: ListChecks },
          { value: "habits", label: "Habits", icon: Grid3x3 },
          { value: "stats", label: "Stats", icon: BarChart3 },
        ]}
        tab={tab}
        onTab={setTab}
      />
      <div className="la-hub-body">
        {dbs && (!habitsDb || !logDb) ? (
          <MissingData instance={instance} icon={ListChecks} title="Your habits are missing" body="The habit list or its log was deleted or moved to the Trash. Bring it back restores them from the Trash, or makes new, empty ones." />
        ) : tab === "checkin" ? (
          <div className="lo-grid">
            <div className="flex min-w-0 flex-col gap-5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-title text-primary">Check-in</h2>
                <span className="text-caption text-tertiary">Click the circle to check in{due.some(wantsValue) ? " · right-click to log an amount" : ""}</span>
              </div>
              {loading ? (
                <div className="flex flex-col gap-2" data-route-busy="">
                  {Array.from({ length: 5 }, (_, i) => (
                    <Skeleton key={i} height={44} radius={10} />
                  ))}
                </div>
              ) : due.length ? (
                <div className="hb-today">
                  {TIMES.map((slot) => {
                    const list = due.filter((h) => h.time === slot);
                    if (!list.length) return null;
                    return (
                      <div key={slot} className="flex flex-col">
                        <span className="mt-2 mb-1 text-caption text-tertiary">{TIME_LABEL[slot]}</span>
                        {list.map((h) => (
                          <CheckRow key={h.id} h={h} onToggle={(x) => void toggle(x)} onValue={(x, v) => void toggle(x, v)} />
                        ))}
                      </div>
                    );
                  })}
                </div>
              ) : habits.length ? (
                <p className="py-6 text-body-sm text-tertiary">Nothing due today. Weekly habits keep their streaks.</p>
              ) : (
                <div className="flex flex-col gap-3 py-2">
                  <p className="text-body-sm text-secondary">No habits yet. Add one to start checking in.</p>
                  {habitsDb ? <NewHabit db={habitsDb} today={today} /> : null}
                </div>
              )}
            </div>
            <section className="flex min-w-0 flex-col">
              <h2 className="la-section-title">Notes</h2>
              <InsightsFeed instanceId={instance.id} limit={3} emptyState={notes} />
            </section>
          </div>
        ) : tab === "habits" ? (
          loading ? (
            <div data-route-busy="">
              <Skeleton height={300} radius={12} />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {habitsDb ? <NewHabit db={habitsDb} today={today} /> : null}
              <div className="hb-grid">
                {habits.map((h) => (
                  <div key={h.id} className="hb-card panel" data-done={isDone(h) ? "" : undefined}>
                    <div className="flex items-center gap-3">
                      <HabitCheck h={h} onToggle={(x) => void toggle(x)} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-body font-semibold text-primary">{h.name}</div>
                        <div className="text-caption text-tertiary">
                          {scheduleLabel(h)} · {TIME_LABEL[h.time].toLowerCase()}
                        </div>
                      </div>
                      <Streak n={h.streak} weekly={h.schedule === "x_per_week"} />
                    </div>
                    <div className="hb-card-body">
                      <Heatmap h={h} today={today} />
                      <div className="hb-stats">
                        <div className="hb-stat">
                          <b>{Math.round(h.rate30 * 100)}%</b>
                          <span>last 30 days</span>
                        </div>
                        <div className="hb-stat">
                          <b>{h.best}</b>
                          <span>best streak</span>
                        </div>
                        {h.target && wantsValue(h) ? (
                          <div className="hb-stat">
                            <b>{`${h.target.toLocaleString()} ${h.unit}`.trim()}</b>
                            <span>target</span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        ) : view ? (
          <Suspense
            fallback={
              <div data-route-busy="">
                <Skeleton height={300} radius={12} />
              </div>
            }
          >
            <StatsTab view={view} />
          </Suspense>
        ) : (
          <div data-route-busy="">
            <Skeleton height={300} radius={12} />
          </div>
        )}
      </div>
    </div>
  );
}

const NEW_SCHEDULES = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "x_per_week", label: "3× a week" },
] as const;

/** One-line "add a habit": a name and how often (a yes-or-no habit, active from today). */
function NewHabit({ db, today }: { db: AppDb; today: string }) {
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState<(typeof NEW_SCHEDULES)[number]["value"]>("daily");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const title = name.trim();
    const nameProp = db.p("habit.name");
    if (!title || !nameProp || busy) return;
    setBusy(true);
    try {
      const values: Record<Id, CellValue> = { [nameProp.id]: write.text(title) };
      const sel = (role: string, key: string) => {
        const p = db.p(role);
        const id = optionFor(p, key);
        if (p && id) values[p.id] = write.select(id);
      };
      sel("habit.type", "yes_no");
      sel("habit.schedule", schedule);
      sel("habit.time", "anytime");
      const perWeek = db.p("habit.per_week");
      if (perWeek && schedule === "x_per_week") values[perWeek.id] = write.num(3);
      const active = db.p("habit.active");
      if (active) values[active.id] = write.check(true);
      const started = db.p("habit.started");
      if (started) values[started.id] = write.date(today);
      await api.db.rowCreate({ databaseId: db.id, values });
      setName("");
      notify.success(`${title} added`);
    } catch (e) {
      notify.fromError(e, "Couldn’t add the habit");
    } finally {
      setBusy(false);
    }
  };
  const how = NEW_SCHEDULES.find((o) => o.value === schedule)?.label.toLowerCase() ?? "every day";
  return (
    <QuickField
      id="hb-newhabit"
      value={name}
      onChange={setName}
      onSubmit={() => void add()}
      busy={busy}
      placeholder="New habit, e.g. Read 10 pages"
      label="New habit"
      ready={!!name.trim()}
      aside={<Segmented value={schedule} onValueChange={setSchedule} options={NEW_SCHEDULES.map((o) => ({ value: o.value, label: o.label }))} aria-label="How often" />}
      help={
        name.trim() ? (
          <>
            <span className="lo-field-what">{name.trim()}</span>
            <span className="lo-field-chip">{how.charAt(0).toUpperCase() + how.slice(1)}</span>
          </>
        ) : (
          <span className="lo-field-hint">
            Press <Kbd keys="enter" size="xs" /> to add a yes-or-no habit that starts today.
          </span>
        )
      }
    />
  );
}
