/**
 * One habit opened in place, on Today and on All habits: its last 20 weeks (or this week while it is new), where any day
 * can be put right, beside four quiet facts and the rule of its streak; then what you can do with it.
 */
import type { HabitView } from "@/backend/types";
import { Button } from "@/ui/Button";
import { habitHue } from "@/ui/habitHue";
import { ageInDays, graceText, isDone, scheduleLabel, streakWords, TIME_LABEL, wantsAmount, type Grace } from "../habits";
import type { DayLog } from "../useCheckins";
import { Heatmap, WeekDots, YOUNG_DAYS } from "./HabitHeat";

export interface HabitDetailProps {
  h: HabitView;
  grace: Grace;
  today: string;
  onDay: (day: string, next: DayLog | null) => void;
  onAmount: (day: string) => void;
  onEdit: () => void;
  onPause: () => void;
  /** Where the row itself has no circle. */
  onToggle?: () => void;
}

export function HabitDetail({ h, grace, today, onDay, onAmount, onEdit, onPause, onToggle }: HabitDetailProps) {
  // A habit that has just begun shows its week: 143 empty days, "0%" and "best 0" would only say it is new.
  const young = ageInDays(h) < YOUNG_DAYS;
  const heat = { h, today, grace, onDay: (_: HabitView, day: string, next: DayLog | null) => onDay(day, next), onAmount: (_: HabitView, day: string) => onAmount(day) };
  const when = `${scheduleLabel(h)}${h.time === "anytime" ? "" : `, in the ${TIME_LABEL[h.time].toLowerCase()}`}`;
  const facts: [string, string][] = [
    ...(young ? [] : ([["Last 30 days", `${Math.round(h.rate30 * 100)}%`], ["Streak", streakWords(h.streak, h.schedule)], ["Best streak", streakWords(h.best, h.schedule)]] as [string, string][])),
    ...(h.target && wantsAmount(h) ? ([["Target", `${h.target.toLocaleString()} ${h.unit}`.trim()]] as [string, string][]) : []),
    ["When", when],
    ...(h.cue ? ([["Cue", h.cue]] as [string, string][]) : []),
  ];
  return (
    <div className="hb-detail" style={{ ["--habit" as string]: `var(--c-${habitHue(h)})` }}>
      {young ? <WeekDots {...heat} /> : <Heatmap {...heat} />}
      <div className="hb-facts">
        <dl>
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="tabular">{v}</dd>
            </div>
          ))}
        </dl>
        <p>{graceText(grace, h.schedule === "x_per_week")}</p>
        <div className="hb-acts">
          {onToggle ? (
            <Button size="sm" variant="secondary" onClick={onToggle}>
              {isDone(h.today) ? "Undo today" : "Check in today"}
            </Button>
          ) : null}
          <Button size="sm" variant={onToggle ? "ghost" : "secondary"} onClick={onEdit}>
            Edit…
          </Button>
          <Button size="sm" variant="ghost" onClick={onPause}>
            Pause
          </Button>
        </div>
      </div>
    </div>
  );
}
