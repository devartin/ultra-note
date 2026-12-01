/** review (§6.5 "Review & create"): every answer in one place with a jump-back link, plus sample data. */
import { PencilLine } from "lucide-react";
import type { LifeAppManifest, Step } from "@/backend/types";
import { formatCurrency } from "@/lib/format";
import { Switch } from "@/ui/Switch";
import { describeRRule } from "../engine/recurrence";
import { SAMPLE_APPS } from "../identity";
import { humanValue } from "./fields";
import { formatTime } from "./RecurrencePicker";
import { choiceKey, isObj } from "./types";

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

export function summarize(step: Step, value: unknown, currency: string): string {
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
      return typeof v === "string" ? label(v) : "—";
    }
    case "multi_chips":
      return Array.isArray(value) && value.length ? value.map((v) => label(String(v))).join(", ") : "None";
    case "money":
      if (typeof value === "number") return formatCurrency(value, currency, { maximumFractionDigits: 0 });
      if (isObj(value) && typeof value.months === "number") return `${value.months} months${typeof value.current === "number" && value.current ? ` · ${formatCurrency(value.current, currency, { maximumFractionDigits: 0 })} saved` : ""}`;
      return isObj(value) ? Object.values(value).filter((x) => typeof x === "number" && x > 0).length + " amounts" : "—";
    case "percent":
      return typeof value === "number" ? `${Math.round(value * 1000) / 10}%` : "—";
    case "list_builder": {
      const items = Array.isArray(value) ? value : isObj(value) && Array.isArray(value.items) ? value.items : [];
      const names = items.map((x) => (typeof x === "string" ? label(x) : isObj(x) ? String(x.name ?? x.ticker ?? "") : "")).filter(Boolean);
      return names.length ? (names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ")) : "None yet";
    }
    case "recurrence": {
      if (!isObj(value)) return "—";
      const first = Object.values(value).find((x) => isObj(x) && typeof x.rrule === "string") as { rrule: string; time?: string } | undefined;
      // The time as the Clock setting shows it, the same as on the step itself ("8:30 AM" or "08:30").
      return first ? `${describeRRule(first.rrule)}${first.time ? ` · ${keep(formatTime(first.time))}` : ""}` : "Custom";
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
    default:
      return typeof value === "string" || typeof value === "number" ? String(value) : "—";
  }
}

export function Review({ manifest, steps, answers, currency, sample, onSample, onJump }: { manifest: LifeAppManifest; steps: Step[]; answers: Record<string, unknown>; currency: string; sample: boolean; onSample: (v: boolean) => void; onJump: (stepId: string) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <dl className="la-review panel" data-flat="">
        {steps
          .filter((s) => s.kind !== "review")
          .map((s) => (
            <div key={s.id} className="la-review-row">
              <dt>{s.title}</dt>
              <dd>
                {/* Wraps rather than cutting off (working hours and ritual times are longer than a word). */}
                <span className="min-w-0 break-words">{summarize(s, answers[s.id], currency)}</span>
                <button type="button" className="la-review-edit" onClick={() => onJump(s.id)} aria-label={`Change “${s.title}”`}>
                  <PencilLine size={13} aria-hidden />
                </button>
              </dd>
            </div>
          ))}
      </dl>
      {/* Only apps that have sample rows offer them (Spreadsheet Studio has none). */}
      {SAMPLE_APPS.has(manifest.id) ? (
        <div className="la-card-row panel" data-flat="">
          <Switch labelFirst checked={sample} onCheckedChange={onSample} label="Include sample data" description={`Explore ${manifest.title} with realistic example rows, clearly tagged. Remove them in one click later.`} />
        </div>
      ) : null}
    </div>
  );
}
