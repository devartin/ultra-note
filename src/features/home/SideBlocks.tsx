/**
 * Home's quiet side column: habits, a row each with its week in the habit's own colour, and Money as one figure with its bar
 * and, only when something needs you, one line. Each block is there only when its app is.
 */
import { ChevronRight, CircleCheck, CirclePlus, FileUp, Repeat, Wallet } from "lucide-react";
import { memo, useMemo, type ReactNode } from "react";
import type { HabitView } from "@/backend/types";
import { navigate } from "@/app/router";
import { WeekMarks } from "@/charts/WeekMarks";
import { cn } from "@/lib/cn";
import { dayText, toDate } from "@/lib/dates";
import { Amount } from "@/ui/Amount";
import { habitHue } from "@/ui/habitHue";
import { MenuItem } from "@/ui/Menu";
import { Section } from "@/ui/Section";
import { BlockMenu } from "./blocks";
import type { HabitRow, MoneyGlance } from "./data";
import { habitDone } from "./doneMarks";

// ───────────────────────────────────────────────────────────────────────────── habits

/** Rows shown; with more habits than this the last line says how many and opens the app. */
const ROWS = 6;

const amount = (h: HabitView) => (h.target !== null && h.type !== "yes_no" && h.type !== "avoid" ? `${h.target.toLocaleString()} ${h.unit}`.trim() : "");

/** The days of `HabitView.heat` as marks: done, partly, missed, or not expected (off, skipped, frozen, before it began). */
const MARK: Readonly<Record<number, number | null>> = { 1: 0, 4: 0.5, 5: 1 };

const HabitLine = memo(function HabitLine({ h, toggle }: { h: HabitView; toggle: (h: HabitView) => void }) {
  const done = habitDone(h);
  // The last day is today, as it stands on this screen (a tick shows at once, before the store has answered).
  const days = useMemo(() => [...h.heat.slice(-7, -1).map((c) => MARK[c] ?? null), done ? 1 : h.today?.status === "partial" ? 0.5 : 0], [h.heat, h.today?.status, done]);
  const hue = habitHue(h);
  return (
    <li>
      <button type="button" data-home-item="" className="hm-row hm-habit" aria-pressed={done} aria-label={h.name} title={amount(h) || undefined} style={{ ["--c" as string]: `var(--c-${hue})` }} onClick={() => toggle(h)}>
        <span className="emp-check hm-tick" data-shape="round" data-state={done ? "checked" : "unchecked"} aria-hidden>
          <span className="emp-check-cap" />
          <span className="emp-check-ind">
            <svg viewBox="0 0 12 12" fill="none">
              <path className="emp-check-tick" pathLength={1} d="M2.5 6.4 4.9 8.7 9.6 3.6" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </span>
        <span className="hm-row-title">{h.name}</span>
        {h.heat.length ? <WeekMarks days={days} color={hue} label={h.name} /> : null}
      </button>
    </li>
  );
});

export const HabitsBlock = memo(function HabitsBlock({ row, onHide }: { row: HabitRow; onHide: () => void }) {
  const { due, instanceId, toggle } = row;
  const open = (tab?: string) => navigate({ t: "app", instanceId, tab });
  // Too many to show: the ones still open come first, so nothing left to do is behind the last line.
  const shown = due.length > ROWS ? [...due].sort((a, b) => Number(habitDone(a)) - Number(habitDone(b))).slice(0, ROWS - 1) : due;
  const over = due.length - shown.length;
  const left = due.filter((h) => !habitDone(h)).length;
  return (
    <Section
      className="hm-section hm-habits"
      title="Habits"
      aria-label="Habits"
      data-reveal=""
      action={
        <>
          <BlockMenu block="habits" onHide={onHide}>
            <MenuItem icon={Repeat} onSelect={() => open("checkin")}>
              Open Habits
            </MenuItem>
          </BlockMenu>
          {due.length ? <span className="hm-aside tabular">{left ? `${left} left today` : "All done today"}</span> : null}
        </>
      }
    >
      {due.length ? (
        <ul className="hm-list" aria-label="Today’s habits">
          {shown.map((h) => (
            <HabitLine key={h.id} h={h} toggle={toggle} />
          ))}
          {over > 0 ? (
            <li className="hm-list-foot">
              <button type="button" data-home-item="" className="hm-quiet-link tabular" onClick={() => open("checkin")}>
                {over} more in Habits
              </button>
            </li>
          ) : null}
        </ul>
      ) : row.total ? (
        <p className="hm-line">None due today</p>
      ) : (
        <GoRow onClick={() => open("checkin")}>Add your first habit</GoRow>
      )}
    </Section>
  );
});

/** One line that goes somewhere: words and a chevron. */
function GoRow({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" data-home-item="" className="hm-row hm-go" onClick={onClick}>
      <span className="hm-row-title">{children}</span>
      <ChevronRight aria-hidden />
    </button>
  );
}

// ───────────────────────────────────────────────────────────────────────────── money

/** How much of the budget is gone, and where the month is (a small line on the bar). */
function MonthBar({ spent, left, gone }: { spent: number; left: number; gone: number }) {
  const budget = spent + left;
  const part = budget > 0 ? Math.min(1, Math.max(0, spent / budget)) : 1;
  return (
    <div className="hm-slot" data-over={left < 0 ? "" : undefined} aria-hidden style={{ ["--part" as string]: `${part * 100}%`, ["--gone" as string]: `${Math.min(1, gone) * 100}%` }}>
      <b />
      {left >= 0 ? <i /> : null}
    </div>
  );
}

export const MoneyBlock = memo(function MoneyBlock({ glance: g, today, first = false, onHide }: { glance: MoneyGlance | null; today: string; /** The first Home: one step, not two. */ first?: boolean; onHide: () => void }) {
  // Not part of Home's settle (3c perf M2): while the glance loads, the block keeps its place with an empty line.
  const go = (tab?: string) => g && navigate({ t: "app", instanceId: g.instanceId, tab });
  // Whole units in a sentence (summaries drop cents); <Amount> is masked under Hide numbers.
  const whole = (n: number) => <Amount value={{ amount: String(Math.round(Math.abs(n))), currency: g?.currency ?? "" }} noCents />;
  // An alert names one exact amount: $12.50 over budget is not "$13" (fix1 walk-plain#9); whole amounts stay whole.
  const exact = (n: number) => {
    const cents = Math.round(Math.abs(n) * 100);
    return <Amount value={{ amount: (cents / 100).toFixed(2), currency: g?.currency ?? "" }} noCents={cents % 100 === 0} />;
  };
  // The block's figure: under ten, its cents count ($4.50 is not $5), as in Money.
  const hero = (n: number) => <span className="hm-figure">{Math.abs(n) < 10 ? exact(n) : whole(n)}</span>;
  let figure: ReactNode = null;
  let line: ReactNode = null;
  if (g) {
    const { left, alert } = g;
    if (left !== null)
      figure = (
        <button type="button" data-home-item="" className="hm-money" onClick={() => go("budget")}>
          <span className="hm-money-say">
            {hero(left)} <span>{left < 0 ? "over budget" : g.daysLeft > 0 ? "left to spend" : "left for today"}</span>
          </span>
          {g.spent !== null ? <MonthBar spent={g.spent} left={left} gone={g.gone} /> : null}
          {left >= 0 && g.daysLeft > 0 ? (
            <span className="hm-money-pace">
              {whole(Math.floor(left / g.daysLeft))} a day until {dayText(g.until, { month: "long", day: "numeric" })}
            </span>
          ) : null}
        </button>
      );
    // Nothing to have left of yet, or to be over: what went out, as Money's Overview says it.
    else if (g.spent !== null && g.spent > 0)
      figure = (
        <button type="button" data-home-item="" className="hm-money" onClick={() => go()}>
          <span className="hm-money-say">
            {hero(g.spent)} <span>spent so far</span>
          </span>
        </button>
      );
    // One line, for the thing that can't wait longest: a bill with a date, then rows to look at, then a full budget.
    if (alert && alert.tab !== "budget") {
      const day = alert.tab.slice(5);
      line = (
        <GoRow onClick={() => go("plan")}>
          {alert.text} {exact(alert.amount)} due {day === today ? "today" : dayText(day, { weekday: "long" })}
        </GoRow>
      );
    } else if (g.toReview > 0)
      line = (
        <GoRow onClick={() => go("transactions")}>
          <span className="tabular">{g.toReview}</span> {g.toReview === 1 ? "transaction" : "transactions"} {g.reviewLabel}
        </GoRow>
      );
    else if (alert)
      line = (
        <GoRow onClick={() => go("budget")}>
          {alert.text} is {exact(alert.amount)} over budget
        </GoRow>
      );
    // Money with nothing to sum yet: its two first steps, each opening the tab that does it.
    if (left === null && figure && !line) line = <GoRow onClick={() => go("budget")}>Set a budget for {g.month}</GoRow>;
    else if (!figure && !line)
      line = first ? (
        <GoRow onClick={() => go("accounts")}>How much is in your account?</GoRow>
      ) : (
        <>
          <GoRow onClick={() => go("budget")}>Set a budget for {g.month}</GoRow>
          <GoRow onClick={() => go("accounts")}>Import a bank file</GoRow>
        </>
      );
  }
  const imported = g?.importedDaysAgo ?? null;
  return (
    <Section
      className="hm-section hm-money-block"
      title="Money"
      aria-label="Money"
      data-reveal=""
      action={
        <>
          <BlockMenu block="money" onHide={onHide}>
            <MenuItem icon={Wallet} onSelect={() => go()}>
              Open Money
            </MenuItem>
            {g && g.toReview > 0 ? (
              <MenuItem icon={CircleCheck} onSelect={() => go("transactions")}>
                Review transactions
              </MenuItem>
            ) : null}
            <MenuItem icon={FileUp} trailing={imported === null ? undefined : imported === 0 ? "last today" : imported === 1 ? "last yesterday" : `last ${imported} days ago`} onSelect={() => go("accounts")}>
              Import a bank file
            </MenuItem>
          </BlockMenu>
          <span className="hm-aside">{dayText(toDate(today), { month: "long" })}</span>
        </>
      }
    >
      {g ? figure : <div className="hm-money" aria-hidden>{"\u00a0"}</div>}
      {line ? <div className={cn("hm-money-more", !figure && "is-first")}>{line}</div> : null}
    </Section>
  );
});

// ───────────────────────────────────────────────────────────────────────────── no apps yet

/** Without Tasks, Habits or Money the column would be empty: one quiet way to fill it. */
export function AppsInvite() {
  return (
    <Section className="hm-section" title="Apps" aria-label="Apps">
      <p className="hm-line">Tasks, Habits and Money show their day here once you add them.</p>
      <button type="button" data-home-item="" className="hm-quiet-link hm-invite-link" onClick={() => navigate({ t: "lifeapps" })}>
        <CirclePlus size={14} aria-hidden /> Add an app
      </button>
    </Section>
  );
}
