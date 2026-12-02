import type { LifeAppManifest, Step } from "@/backend/types";

export interface Recommendation {
  value: unknown;
  why: string;
  source: string;
}

export interface StepProps {
  step: Step;
  value: unknown;
  onChange: (v: unknown) => void;
  answers: Record<string, unknown>;
  manifest: LifeAppManifest;
  recommendation?: Recommendation;
  currency: string;
}

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Fields that name the chosen option of an object-valued step, tried in this order when more than one field of the
 * default holds an option value.
 */
const CHOICE_FIELDS = ["mode", "preset", "filingStatus", "strategy", "kind", "code", "provider", "source", "method", "style"];

/**
 * The field of an object-valued choice step that holds the chosen option: the field whose default is one of the step's
 * options (`{ preset: "three_fund", age: 40 }` → `preset`). Never the order of the keys: the desktop app serves
 * manifests with their keys sorted (`{ age, custom, preset }`), the browser preview in file order, and stored answers
 * come back sorted too. Null for steps without options (a questionnaire such as Investments' risk profile).
 */
export function choiceKey(step: Step): string | null {
  if (!isObj(step.default)) return null;
  const d = step.default;
  const values = new Set((step.options ?? []).map((o) => o.value));
  if (!values.size) return null;
  const hits = Object.keys(d).filter((k) => typeof d[k] === "string" && values.has(d[k] as string));
  if (hits.length === 1) return hits[0];
  const known = CHOICE_FIELDS.find((k) => (hits.length ? hits.includes(k) : k in d));
  return known ?? [...hits].sort()[0] ?? null;
}

export function choiceOf(step: Step, value: unknown): string | null {
  const key = choiceKey(step);
  if (key) return isObj(value) && value[key] !== undefined && value[key] !== null ? String(value[key]) : null;
  return typeof value === "string" ? value : null;
}

export function withChoice(step: Step, value: unknown, choice: string): unknown {
  const key = choiceKey(step);
  if (!key) return choice;
  const base = isObj(value) ? value : isObj(step.default) ? step.default : {};
  return { ...base, [key]: choice };
}

/** Recommended option value for a step (unwrapping object recommendations). */
export function recommendedChoice(step: Step, rec: Recommendation | undefined): string | null {
  if (!rec) return null;
  const key = choiceKey(step);
  if (key && isObj(rec.value)) return rec.value[key] !== undefined ? String(rec.value[key]) : null;
  return typeof rec.value === "string" ? rec.value : typeof rec.value === "number" ? String(rec.value) : null;
}

/**
 * The order fields of an answer object or list item are shown in. Fixed here rather than taken from the object, whose
 * keys arrive sorted from the desktop app and in file order in the browser preview; unknown fields follow, A–Z.
 */
const FIELD_ORDER = [
  "name", "ticker", "label", "title",
  "amount", "balance", "target", "type", "class", "frequency", "schedule", "nextPayDate",
  "apr", "minPayment", "limit", "broker", "taxTreatment", "alertAbove", "alertBelow", "alertPct", "autopay", "account", "onBudget",
  "unit", "twoMinute", "cue", "timeOfDay", "perWeek", "reminder",
  "dependents", "splitPct", "seniorOrBlind",
  "extra", "months", "current", "starter",
  "monthStartDay", "numberFormat",
  "days", "start", "end", "focus", "maxFocusBlocks",
  "horizon", "drop", "income", "goal",
  "calendar", "bandAbs", "bandRel", "minTrade", "cashFlowFirst", "avoidTaxableSells", "age", "custom",
  "withholdingYtd", "withholdingRemaining", "estimatesPaid", "priorTax", "priorAgi", "expectEstimated",
  "first", "second",
  "daily", "shutdown", "weekly", "monthly", "billDays",
];

export function orderFields(keys: Iterable<string>): string[] {
  const rank = (k: string) => {
    const i = FIELD_ORDER.indexOf(k);
    return i < 0 ? FIELD_ORDER.length : i;
  };
  return [...new Set(keys)].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** The field a list item is named by: its name (or ticker), else its first text field, else its first choice. */
export function nameKeyOf(schema: Record<string, string>): string {
  const keys = orderFields(Object.keys(schema));
  return keys.find((k) => k === "name" || k === "ticker" || k === "label" || k === "title") ?? keys.find((k) => schema[k] === "text") ?? keys.find((k) => schema[k].startsWith("enum")) ?? keys[0] ?? "name";
}
