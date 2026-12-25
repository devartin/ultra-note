/**
 * Compact rule editor: Daily · Weekdays · Weekly (day chips) · Monthly (on a day, or the first Saturday), plus a time.
 *
 * Two answer shapes: ritual answers are `{ rrule, time }`; a list item's schedule (a bill's "How often") is the bare
 * rule string, which is what the manifests read (`"rrule": "${item.schedule}"`), and has no time of its own (bill
 * reminders go out at 09:00). Any other value (a fresh item's empty field, an older answer) reads as the default rule,
 * so the editor always opens. A ritual can be off: its rule is empty, and no reminder is made (first run leaves them so).
 */
import type { ReactNode } from "react";
import { formatTime as formatClockTime } from "@/lib/dates";
import { NumberField } from "@/ui/NumberField";
import { Segmented } from "@/ui/Segmented";
import { describeRRule } from "../engine/recurrence";

export interface RecurrenceAnswer {
  rrule: string;
  time?: string;
}

const DAYS: [string, string, string][] = [["MO", "M", "Monday"], ["TU", "T", "Tuesday"], ["WE", "W", "Wednesday"], ["TH", "T", "Thursday"], ["FR", "F", "Friday"], ["SA", "S", "Saturday"], ["SU", "S", "Sunday"]];
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR"];
const DEFAULT_RITUAL: RecurrenceAnswer = { rrule: "FREQ=WEEKLY;BYDAY=FR", time: "09:00" };
/** A bill's schedule when none was picked: monthly, on the 1st. */
export const DEFAULT_SCHEDULE = "FREQ=MONTHLY;BYMONTHDAY=1";

type Freq = "off" | "daily" | "weekdays" | "weekly" | "monthly";

/** A ritual that is switched off: a rule that was given and is empty. */
export const isOff = (value: unknown): boolean => !!value && typeof value === "object" && typeof (value as RecurrenceAnswer).rrule === "string" && !(value as RecurrenceAnswer).rrule.trim();

/** The rule of an answer in either shape, or null when it has none. */
export function ruleOf(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (value && typeof value === "object" && typeof (value as RecurrenceAnswer).rrule === "string") return (value as RecurrenceAnswer).rrule.trim() || null;
  return null;
}

function parse(rrule: string): { freq: Freq; days: string[]; monthly: string } {
  const parts: Record<string, string> = {};
  for (const p of rrule.replace(/^RRULE:/i, "").split(";")) {
    const [k, v] = p.split("=");
    if (k && v) parts[k.toUpperCase()] = v.toUpperCase();
  }
  const days = (parts.BYDAY ?? "").split(",").filter(Boolean);
  if (parts.FREQ === "MONTHLY") return { freq: "monthly", days: [], monthly: parts.BYDAY ? parts.BYDAY : `D${(parts.BYMONTHDAY ?? "1").split(",")[0]}` };
  if (parts.FREQ === "DAILY" && (!days.length || days.length === 7)) return { freq: "daily", days: [], monthly: "D1" };
  if (days.length === 5 && WEEKDAYS.every((d) => days.includes(d))) return { freq: "weekdays", days, monthly: "D1" };
  return { freq: "weekly", days: days.length ? days : ["FR"], monthly: "D1" };
}

function build(freq: Freq, days: string[], monthly: string): string {
  switch (freq) {
    case "off":
      return "";
    case "daily":
      return "FREQ=DAILY";
    case "weekdays":
      return "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR";
    case "weekly":
      return `FREQ=WEEKLY;BYDAY=${(days.length ? days : ["FR"]).join(",")}`;
    default:
      return monthly.startsWith("D") ? `FREQ=MONTHLY;BYMONTHDAY=${monthly.slice(1)}` : `FREQ=MONTHLY;BYDAY=${monthly}`;
  }
}

type Props =
  | { bare?: false; value: unknown; onChange: (v: RecurrenceAnswer) => void; label?: ReactNode }
  | { bare: true; value: unknown; onChange: (v: string) => void; label?: ReactNode };

export function RecurrencePicker(props: Props) {
  const { value, label } = props;
  const rule = ruleOf(value) ?? (props.bare ? DEFAULT_SCHEDULE : DEFAULT_RITUAL.rrule);
  const off = !props.bare && isOff(value);
  const time = props.bare ? undefined : value && typeof value === "object" && typeof (value as RecurrenceAnswer).time === "string" ? (value as RecurrenceAnswer).time : ruleOf(value) ? undefined : DEFAULT_RITUAL.time;
  const p = off ? { freq: "off" as Freq, days: [], monthly: "D1" } : parse(rule);
  const set = (patch: Partial<{ freq: Freq; days: string[]; monthly: string; time: string }>) => {
    const next = build(patch.freq ?? p.freq, patch.days ?? p.days, patch.monthly ?? p.monthly);
    if (props.bare) props.onChange(next);
    else props.onChange({ rrule: next, time: patch.time ?? time ?? "09:00" });
  };
  const monthDay = p.monthly.startsWith("D") ? Number(p.monthly.slice(1)) || 1 : null;
  return (
    <div className="la-rec">
      {label ? (
        <div className="la-rec-head">
          <span className="la-rec-label">{label}</span>
          <span className="la-rec-desc">
            {off ? "Off" : describeRRule(rule)}
            {time && !off ? ` · ${formatTime(time)}` : ""}
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Freq>
          size="sm"
          value={p.freq}
          onValueChange={(f) => set({ freq: f, days: f === "weekly" && !p.days.length ? ["FR"] : p.days })}
          options={[...(props.bare ? [] : [{ value: "off" as const, label: "Off" }]), { value: "daily", label: "Daily" }, { value: "weekdays", label: "Weekdays" }, { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }]}
          aria-label="How often"
        />
        {props.bare || off ? null : <input type="time" className="la-time" value={time ?? ""} onChange={(e) => set({ time: e.currentTarget.value })} aria-label="Time" />}
      </div>
      {p.freq === "weekly" ? (
        <div className="mt-2 flex gap-1" role="group" aria-label="Days of the week">
          {DAYS.map(([code, short, full]) => {
            const on = p.days.includes(code);
            return (
              <button
                key={code}
                type="button"
                className="la-daychip slab"
                aria-pressed={on}
                aria-label={full}
                onClick={() => set({ days: on ? p.days.filter((d) => d !== code) : [...p.days, code] })}
              >
                {short}
              </button>
            );
          })}
        </div>
      ) : null}
      {p.freq === "monthly" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Segmented
            size="sm"
            value={monthDay !== null ? "day" : "first"}
            onValueChange={(x) => set({ monthly: x === "day" ? "D1" : "1SA" })}
            options={[{ value: "day", label: "On a day" }, { value: "first", label: "First Saturday" }]}
            aria-label="Which day of the month"
          />
          {monthDay !== null ? (
            // Days 1–28 fall in every month, so the reminder never skips a short month.
            <NumberField size="sm" value={monthDay} min={1} max={28} onChange={(n) => (n !== null && n >= 1 && n <= 28 ? set({ monthly: `D${Math.round(n)}` }) : undefined)} prefix="Day" aria-label="Day of the month" wrapperClassName="w-[104px]" />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A step's "HH:mm" time the way the Clock setting shows times everywhere ("8:30 AM", or "08:30" on a 24-hour clock). */
export function formatTime(t: string): string {
  const [h, mm] = t.split(":").map(Number);
  if (!Number.isFinite(h)) return t;
  return formatClockTime(new Date(2026, 0, 1, h, mm || 0));
}
