/** text · toggle · number steps (§16.1 Step kinds). */
import { Switch } from "@/ui/Switch";
import { NumberField } from "@/ui/NumberField";
import { Textarea } from "@/ui/Textarea";
import { humanize } from "./fields";
import { isObj, orderFields, type StepProps } from "./types";

/** Labels of object-valued toggle fields (every one of them does something; see WizardSheet.tsx). */
const TOGGLE_LABEL: Record<string, [string, string]> = {
  hideAmounts: ["Hide amounts on launch", "Numbers show as ••••• until you reveal them. The same switch as in Settings, Privacy & security."],
};

export function TextStep({ step, value, onChange }: StepProps) {
  return <Textarea value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.currentTarget.value)} placeholder="Write a line or two…" minRows={2} maxRows={5} maxLength={500} aria-label={step.title} />;
}

export function ToggleStep({ step, value, onChange }: StepProps) {
  if (isObj(step.default) || isObj(value)) {
    const obj = { ...(isObj(step.default) ? step.default : {}), ...(isObj(value) ? value : {}) };
    return (
      <div className="la-toggles panel" data-flat="">
        {orderFields(Object.keys(obj)).map((k) => (
          <Switch key={k} labelFirst checked={!!obj[k]} onCheckedChange={(v) => onChange({ ...obj, [k]: v })} label={TOGGLE_LABEL[k]?.[0] ?? humanize(k)} description={TOGGLE_LABEL[k]?.[1]} />
        ))}
      </div>
    );
  }
  const on = typeof value === "boolean" ? value : !!step.default;
  return (
    <div className="la-toggles panel" data-flat="">
      <Switch labelFirst checked={on} onCheckedChange={onChange} label={on ? "Yes" : "No"} description={step.help} />
    </div>
  );
}

export function NumberStep({ step, value, onChange }: StepProps) {
  // A step whose answer is several numbers (Taxes' reminders, { first: 14, second: 3 } in tax-organizer.json): one
  // field each, each keeping the others.
  if (isObj(step.default) || isObj(value)) {
    const obj: Record<string, unknown> = { ...(isObj(step.default) ? step.default : {}), ...(isObj(value) ? value : {}) };
    const keys = orderFields(Object.keys(obj)).filter((k) => typeof obj[k] === "number" || obj[k] === null);
    return (
      <div className="grid max-w-[460px] grid-cols-2 gap-3">
        {keys.map((k) => {
          const fallback = isObj(step.default) && typeof step.default[k] === "number" ? (step.default[k] as number) : 0;
          return (
            <NumberField
              key={k}
              size="md"
              label={humanize(k)}
              value={typeof obj[k] === "number" ? (obj[k] as number) : fallback}
              onChange={(v) => onChange({ ...obj, [k]: v ?? fallback })}
              min={step.min}
              max={step.max}
              step={step.step}
              suffix={k === "first" || k === "second" ? "days before" : undefined}
            />
          );
        })}
      </div>
    );
  }
  return (
    <NumberField
      size="lg"
      value={typeof value === "number" ? value : typeof step.default === "number" ? step.default : null}
      onChange={(v) => onChange(v ?? step.default ?? 0)}
      min={step.min}
      max={step.max}
      step={step.step}
      aria-label={step.title}
      className="max-w-[200px]"
    />
  );
}
