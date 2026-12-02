/** recurrence (§16): ritual schedules — each recurrence field gets a rule editor; other fields render by schema type. */
import type { LifeAppManifest } from "@/backend/types";
import { FieldInput, humanize } from "./fields";
import { RecurrencePicker, type RecurrenceAnswer } from "./RecurrencePicker";
import { isObj, type StepProps } from "./types";

/** Names for ritual keys no template names (the browser preview's simplified manifests). */
const LABEL: Record<string, string> = {
  daily: "Daily planning",
  shutdown: "Shutdown",
  weekly: "Weekly review",
  monthly: "Monthly review",
};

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
  const keys = Object.keys(obj);
  const names = ritualNames(manifest, step.id);
  const order = [...names.keys()];
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length + keys.indexOf(k));
  const rec = keys.filter((k) => (schema[k] ?? (isObj(obj[k]) ? "recurrence" : "")) === "recurrence").sort((a, b) => rank(a) - rank(b));
  const rest = keys.filter((k) => !rec.includes(k));
  return (
    <div className="flex flex-col gap-3">
      {rec.map((k) => (
        <div key={k} className="la-card-row panel" data-flat="">
          <RecurrencePicker label={names.get(k) ?? LABEL[k] ?? humanize(k)} value={obj[k] as RecurrenceAnswer} onChange={(v) => onChange({ ...obj, [k]: v })} />
        </div>
      ))}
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
