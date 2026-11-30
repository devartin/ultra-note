/**
 * jurisdiction (§16.4): country and tax year. The country picks the tax pack: the United States gets the federal
 * estimator, every other country the Generic organizer (the options and their descriptions come from the manifest).
 */
import { Select } from "@/ui/Select";
import { Segmented } from "@/ui/Segmented";
import { isObj, type StepProps } from "./types";

export function Jurisdiction({ step, value, onChange }: StepProps) {
  const v = { ...(isObj(step.default) ? step.default : {}), ...(isObj(value) ? value : {}) };
  const now = new Date();
  // Current year, or the previous one before April 16 (§16.4).
  const defaultYear = now.getMonth() < 3 || (now.getMonth() === 3 && now.getDate() < 16) ? now.getFullYear() - 1 : now.getFullYear();
  const year = Number(v.year ?? defaultYear);
  const options = step.options ?? [];
  const country = String(v.country ?? options[0]?.value ?? "US");
  const opt = options.find((o) => o.value === country);
  return (
    <div className="flex flex-col gap-4">
      <Select label="Country" value={country} onValueChange={(c) => onChange({ ...v, country: c })} options={options.map((o) => ({ value: o.value, label: o.label }))} searchable={options.length > 8} />
      {opt?.description ? <p className="la-hint -mt-2">{opt.description}</p> : null}
      <div className="flex flex-col gap-1.5">
        <span className="text-body-sm font-medium text-secondary">Tax year</span>
        <Segmented value={String(year)} onValueChange={(y) => onChange({ ...v, year: Number(y) })} options={[{ value: String(defaultYear), label: String(defaultYear) }, { value: String(defaultYear - 1), label: String(defaultYear - 1) }]} block aria-label="Tax year" />
      </div>
    </div>
  );
}
