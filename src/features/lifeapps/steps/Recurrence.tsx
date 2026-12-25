/**
 * recurrence (§16): reminders, one line each: a switch, what it is and when it comes. "Change" opens its rule in place;
 * switched off it keeps its day and time for when it is switched on again. Other fields render by their type.
 */
import { useRef, useState } from "react";
import type { LifeAppManifest } from "@/backend/types";
import { Switch } from "@/ui/Switch";
import { describeRRule } from "../engine/recurrence";
import { FieldInput, humanize } from "./fields";
import { formatTime, isOff, RecurrencePicker, type RecurrenceAnswer } from "./RecurrencePicker";
import { isObj, orderFields, type StepProps } from "./types";

/**
 * The names the app gives its rituals, in the order it lists them: each recurring item (or reminder) whose rule reads
 * `answers.<step>.<key>.rrule` names that key with its own title ("Weekly check-in" in Money, "Weekly review" in
 * Tasks), in manifest order, so the step and the "What gets created" preview say the same thing in the same order.
 */
export function ritualNames(manifest: LifeAppManifest | undefined, stepId: string): Map<string, string> {
  const out = new Map<string, string>();
  const pattern = new RegExp(`answers\\.${stepId.replace(/[^\w]/g, "")}\\.(\\w+)\\.rrule`);
  for (const t of manifest?.templates ?? []) {
    if (t.kind !== "recurring" && t.kind !== "reminder") continue;
    const spec = isObj(t.spec) ? t.spec : {};
    const m = typeof spec.rrule === "string" ? pattern.exec(spec.rrule) : null;
    if (m && !out.has(m[1])) out.set(m[1], typeof spec.title === "string" && spec.title.trim() ? spec.title : humanize(m[1]));
  }
  return out;
}

export function Recurrence({ step, value, onChange, currency, manifest }: StepProps) {
  const obj = { ...(isObj(step.default) ? step.default : {}), ...(isObj(value) ? value : {}) };
  const schema = step.itemSchema ?? {};
  const keys = orderFields(Object.keys(obj));
  const names = ritualNames(manifest, step.id);
  const order = [...names.keys()];
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length + keys.indexOf(k));
  const rec = keys.filter((k) => (schema[k] ?? (isObj(obj[k]) ? "recurrence" : "")) === "recurrence").sort((a, b) => rank(a) - rank(b));
  const rest = keys.filter((k) => !rec.includes(k));
  const [open, setOpen] = useState<string | null>(null);
  // The rule a reminder had before it was switched off here.
  const had = useRef<Record<string, RecurrenceAnswer>>({});
  const first = (k: string): RecurrenceAnswer => {
    const d = isObj(step.default) ? (step.default[k] as RecurrenceAnswer | undefined) : undefined;
    return had.current[k] ?? (d && !isOff(d) ? d : { rrule: "FREQ=WEEKLY;BYDAY=FR", time: d?.time ?? "09:00" });
  };
  const set = (k: string, v: RecurrenceAnswer) => onChange({ ...obj, [k]: v });
  return (
    <div className="flex flex-col gap-3">
      <ul className="la-rems">
        {rec.map((k) => {
          const v = obj[k] as RecurrenceAnswer;
          const off = isOff(v);
          const name = names.get(k) ?? humanize(k);
          return (
            <li key={k}>
              <div className="la-rem">
                <Switch
                  checked={!off}
                  onCheckedChange={(on) => {
                    if (!on) had.current[k] = v;
                    set(k, on ? first(k) : { ...v, rrule: "" });
                  }}
                  aria-label={name}
                />
                <span className="la-rem-name">{name}</span>
                <span className="la-rem-when tabular">{off ? "Off" : `${describeRRule(v.rrule)}${v.time ? ` at ${formatTime(v.time)}` : ""}`}</span>
                {off ? null : (
                  <button type="button" className="lo-link" aria-expanded={open === k} aria-label={`Change ${name}`} onClick={() => setOpen(open === k ? null : k)}>
                    {open === k ? "Close" : "Change"}
                  </button>
                )}
              </div>
              {open === k && !off ? (
                <div className="la-rem-edit">
                  <RecurrencePicker value={v} onChange={(x) => set(k, x)} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {rest.length ? (
        <div className="grid grid-cols-2 gap-3">
          {rest.map((k) => (
            <FieldInput key={k} name={k} type={schema[k] ?? (typeof obj[k] === "number" ? "number" : "text")} value={obj[k]} onChange={(v) => onChange({ ...obj, [k]: v })} currency={currency} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
