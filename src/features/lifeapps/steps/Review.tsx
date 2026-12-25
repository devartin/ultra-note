/**
 * The summary of a setup (§6.5): every answer on a line that opens its question; then, folded, the questions that were not
 * asked with what they are set to, and what gets made; then sample data. Changing a setup shows what will change instead.
 */
import { ChevronRight, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { LifeAppManifest, Step } from "@/backend/types";
import { Caret, Collapse } from "@/ui/Disclosure";
import { formatCurrency } from "@/lib/format";
import { Switch } from "@/ui/Switch";
import { describeRRule } from "../engine/recurrence";
import { SAMPLE_APPS } from "../identity";
import { humanize, humanValue } from "./fields";
import { ritualNames } from "./Recurrence";
import { formatTime, isOff } from "./RecurrencePicker";
import { choiceKey, isObj, orderFields } from "./types";

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];

/** A time that never wraps inside itself ("5:30 PM" keeps its AM/PM): non-breaking spaces. */
const keep = (t: string) => t.replace(/\s/g, "\u00a0");
/** A range that never wraps around its dash ("9 AM–5:30 PM" is one unit; the line may still break at " · "). */
const range = (a: string, b: string) => `${keep(a)}\u2060–\u2060${keep(b)}`;

/** Working hours ({ days, start, end }) in words: "Weekdays · 9 AM–5:30 PM". */
function hoursText(v: Record<string, unknown>): string | null {
  if (typeof v.start !== "string" || typeof v.end !== "string") return null;
  const days = Array.isArray(v.days) ? v.days.map(String) : typeof v.days === "string" ? [v.days] : [];
  const when =
    days.length === 5 && WEEKDAYS.every((d) => days.includes(d))
      ? "Weekdays"
      : days.length === 1 && (days[0] === "weekdays" || days[0] === "everyday")
        ? humanValue(days[0])
        : days.length === 7
          ? "Every day"
          : days.map((d) => humanValue(d)).join(", ");
  return `${when ? `${when} · ` : ""}${range(formatTime(v.start), formatTime(v.end))}`;
}

/**
 * `names`: what the app calls each ritual of a recurrence step ("Weekly check-in"), so the recap lists every ritual by
 * name, one per line, in the step's order.
 */
export function summarize(step: Step, value: unknown, currency: string, names?: ReadonlyMap<string, string>): string {
  // A connect step left alone means "not now", which is what happens.
  if ((value === null || value === undefined || value === "") && step.kind === "connect") return "Not now";
  if (value === null || value === undefined || value === "") return "—";
  const label = (v: string) => step.options?.find((o) => o.value === v)?.label ?? humanValue(v);
  if (isObj(value)) {
    const hours = hoursText(value);
    if (hours) return hours;
  }
  switch (step.kind) {
    case "choice_cards":
    case "connect": {
      // A connect step ({ connect: true|false, … }): whether it was asked for, in words.
      if (step.kind === "connect" && isObj(value) && typeof value.connect === "boolean") return value.connect ? "Yes" : "Not now";
      const key = choiceKey(step);
      const v = key && isObj(value) ? value[key] : value;
      if (typeof v === "string") return label(v);
      // A choice step with no single choice (Investments' risk questions): each answer in words, in the step's order.
      if (isObj(v))
        return (
          orderFields(Object.keys(v))
            .map((k) => v[k])
            .filter((x): x is string => typeof x === "string" && x.trim() !== "")
            .map((x) => humanValue(x))
            .join(" · ") || "—"
        );
      return "—";
    }
    case "multi_chips":
      return Array.isArray(value) && value.length ? value.map((v) => label(String(v))).join(", ") : "None";
    case "money": {
      if (typeof value === "number") return formatCurrency(value, currency, { maximumFractionDigits: 0 });
      if (isObj(value) && typeof value.months === "number") return `${value.months} months${typeof value.current === "number" && value.current ? ` · ${formatCurrency(value.current, currency, { maximumFractionDigits: 0 })} saved` : ""}`;
      // A contribution ({ amount, rrule }): "$500 · Monthly on the 1st".
      if (isObj(value) && typeof value.amount === "number" && typeof value.rrule === "string")
        return `${formatCurrency(value.amount, currency, { maximumFractionDigits: 0 })} · ${describeRRule(value.rrule)}`;
      if (!isObj(value)) return "—";
      const n = Object.values(value).filter((x) => typeof x === "number" && x > 0).length;
      return n ? `${n} ${n === 1 ? "amount" : "amounts"}` : "None yet";
    }
    case "percent":
      // Whole percents (50 is 50%), the same as the field that asks for them.
      return typeof value === "number" ? `${value}%` : "—";
    case "list_builder": {
      const items = Array.isArray(value) ? value : isObj(value) && Array.isArray(value.items) ? value.items : [];
      const names = items.map((x) => (typeof x === "string" ? label(x) : isObj(x) ? String(x.name ?? x.ticker ?? "") : "")).filter(Boolean);
      return names.length ? (names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ")) : "None yet";
    }
    case "recurrence": {
      if (!isObj(value)) return "—";
      const rituals = Object.entries(value).filter((e): e is [string, { rrule: string; time?: string }] => isObj(e[1]) && typeof e[1].rrule === "string");
      if (!rituals.length) return "Custom";
      // The time as the Clock setting shows it, the same as on the step itself ("8:30 AM" or "08:30").
      const when = (r: { rrule: string; time?: string }) => isOff(r) ? "Off" : `${describeRRule(r.rrule)}${r.time ? ` · ${keep(formatTime(r.time))}` : ""}`;
      if (rituals.length === 1) return when(rituals[0][1]);
      const order = [...(names?.keys() ?? [])];
      const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
      return [...rituals]
        .sort((a, b) => rank(a[0]) - rank(b[0]))
        .map(([k, r]) => `${names?.get(k) ?? humanize(k)}: ${when(r)}`)
        .join("\n");
    }
    case "file_import":
      return isObj(value) ? label(String(value.source ?? "blank")) : "—";
    case "jurisdiction":
      return isObj(value) ? `${value.country ? label(String(value.country)) : ""}${value.year ? ` · ${value.year}` : ""}` : "—";
    case "toggle":
      if (typeof value === "boolean") return value ? "On" : "Off";
      return isObj(value) ? Object.entries(value).filter(([, v]) => v === true).map(([k]) => (k === "hideAmounts" ? "Hide amounts on launch" : humanValue(k))).join(", ") || "Off" : "—";
    case "text":
      return typeof value === "string" ? value : "—";
    case "number":
      // Several numbers ({ first: 14, second: 3 }): "First reminder 14 days before · Final reminder 3 days before".
      if (isObj(value))
        return (
          Object.entries(value)
            .filter((e): e is [string, number] => typeof e[1] === "number")
            .map(([k, n]) => `${humanize(k)} ${n} ${n === 1 ? "day" : "days"} before`)
            .join(" · ") || "—"
        );
      return typeof value === "number" ? String(value) : "—";
    default:
      return typeof value === "string" || typeof value === "number" ? String(value) : "—";
  }
}

/** What each question is about, in a word or two (its own title is a question, which reads badly above an answer). */
const SHORT: Record<string, string> = {
  "life-os.areas": "Areas", "life-os.rituals": "Reminders",
  "habits.pick": "Habits", "habits.identity": "Your reason", "habits.grace": "Streaks", "habits.review": "Weekly reflection",
  "money-hq.currency": "Currency", "money-hq.household": "Shared with", "money-hq.income": "Income", "money-hq.method": "Method", "money-hq.bills": "Bills", "money-hq.accounts": "Accounts",
  "money-hq.debt": "Paying down debt", "money-hq.emergency": "Emergency fund", "money-hq.goals": "Goals", "money-hq.data": "Transactions", "money-hq.privacy": "Privacy", "money-hq.rituals": "Reminders",
  "portfolio.experience": "Experience", "portfolio.accounts": "Accounts", "portfolio.depth": "History", "portfolio.basis": "Cost basis", "portfolio.risk": "Risk", "portfolio.targets": "Target mix",
  "portfolio.rebalance": "Rebalancing", "portfolio.contrib": "Contributions", "portfolio.market": "Prices", "portfolio.watchlist": "Watchlist", "portfolio.benchmark": "Compare with",
  "tax-organizer.jurisdiction": "Where and when", "tax-organizer.household": "Filing status", "tax-organizer.income": "Income", "tax-organizer.events": "This year", "tax-organizer.deductions": "Deductions",
  "tax-organizer.payments": "Paid so far", "tax-organizer.preparer": "Prepared by", "tax-organizer.reminders": "Reminders",
  "spreadsheet-studio.intent": "First spreadsheet", "spreadsheet-studio.structure": "Sheets",
};

/** Reminders as a number ("4 reminders"): their days and times are on the question itself. */
function inShort(step: Step, value: unknown, currency: string, names?: ReadonlyMap<string, string>): string {
  if (step.kind === "recurrence" && isObj(value)) {
    const on = Object.entries(value).filter(([k, v]) => (names?.has(k) ?? true) && isObj(v) && typeof v.rrule === "string" && !isOff(v)).length;
    const all = Object.values(value).filter((v) => isObj(v) && typeof v.rrule === "string").length;
    if (all) return on ? `${on} ${on === 1 ? "reminder" : "reminders"}` : "None";
  }
  return summarize(step, value, currency, names);
}

export interface ReviewProps {
  manifest: LifeAppManifest;
  tuneup?: boolean;
  /** Something to know before applying. */
  note?: string | null;
  steps: Step[];
  /** Questions that were not asked: each has a default, and can be answered from here. */
  extra: Step[];
  answers: Record<string, unknown>;
  currency: string;
  sample: boolean;
  onSample: (v: boolean) => void;
  onJump: (stepId: string) => void;
  /** How many things get made, and the list of them. */
  made: number | null;
  preview: ReactNode;
  warnings: string[];
  /** Changing a setup: what will change, and how many lines that is. */
  changes: ReactNode;
  changed: number;
}

function Fold({ title, count, children, start = false }: { title: string; count?: number | null; children: ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <section>
      <button type="button" className="lo-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Caret open={open} /> {title} {count ? <span className="lo-lane-n tabular">{count}</span> : null}
      </button>
      <Collapse open={open}>{open ? children : null}</Collapse>
    </section>
  );
}

export function Review({ manifest, tuneup, note, steps, extra, answers, currency, sample, onSample, onJump, made, preview, warnings, changes, changed }: ReviewProps) {
  const row = (s: Step) => (
    <li key={s.id}>
      <button type="button" className="la-answer" onClick={() => onJump(s.id)} aria-label={`Change: ${s.title}`}>
        <span className="la-answer-q">{SHORT[`${manifest.id}.${s.id}`] ?? s.title}</span>
        <span className="la-answer-a">{inShort(s, answers[s.id], currency, s.kind === "recurrence" ? ritualNames(manifest, s.id) : undefined)}</span>
        <ChevronRight size={14} aria-hidden />
      </button>
    </li>
  );
  return (
    <div className="flex flex-col gap-4">
      <ul className="la-answers">{steps.filter((s) => s.kind !== "review").map(row)}</ul>
      {note ? <p className="text-body-sm text-warning-text">{note}</p> : null}
      {extra.length ? (
        <Fold title={extra.length === 1 ? "1 more choice" : `${extra.length} more choices`}>
          <ul className="la-answers">{extra.map(row)}</ul>
        </Fold>
      ) : null}
      {tuneup ? (
        changed ? (
          <section>
            <h3 className="la-changes-head">
              What will change <span className="lo-lane-n tabular">{changed}</span>
            </h3>
            {changes}
          </section>
        ) : null
      ) : preview ? (
        <Fold title="What gets made" count={made}>
          <div className="la-made">{preview}</div>
        </Fold>
      ) : null}
      {/* Only apps that have sample rows offer them (Spreadsheet Studio has none), and only when the app is made: a
          tune-up adds none (the app menu does). */}
      {SAMPLE_APPS.has(manifest.id) && !tuneup ? <Switch checked={sample} onCheckedChange={onSample} label="Start with sample data" description="Example rows to look around with. You can remove them in one click." /> : null}
      {warnings.length && !tuneup ? (
        <ul className="flex flex-col gap-1.5">
          {warnings.map((w) => (
            <li key={w} className="flex items-start gap-2 text-caption text-secondary">
              <TriangleAlert size={13} className="mt-px flex-none text-warning-text" aria-hidden />
              {w}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
