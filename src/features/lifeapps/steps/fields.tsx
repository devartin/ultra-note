/**
 * Shared wizard field renderer: one control per `itemSchema` type string — text, number, money, percent, bool, date,
 * time, enum(a,b,…), multi (week days) and recurrence — plus the labels/humanising the steps use.
 *
 * A `percent` field holds a whole percentage (24 for a 24% APR, 50 for an even split, 48 for a 48% target), the unit
 * the manifests, the Money app and the desktop recommenders use. A `recurrence` field of a list item holds the bare
 * rule string the manifests read (`"rrule": "${item.schedule}"`).
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { DatePicker } from "@/ui/DatePicker";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { NumberField } from "@/ui/NumberField";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { RecurrencePicker } from "./RecurrencePicker";

const LABELS: Record<string, string> = {
  apr: "APR",
  minPayment: "Min payment",
  nextPayDate: "Next pay date",
  onBudget: "On budget",
  twoMinute: "Two-minute version",
  timeOfDay: "Time of day",
  taxTreatment: "Tax treatment",
  alertAbove: "Alert above",
  alertBelow: "Alert below",
  dueDay: "Due day",
  autopay: "Autopay",
  perWeek: "Per week",
  monthStartDay: "Month starts on day",
  numberFormat: "Number format",
  billDays: "Remind days before bills",
  // Taxes' deadline reminders ({ first: 14, second: 3 }).
  first: "First reminder",
  second: "Final reminder",
  splitPct: "Your share",
  withheldYtd: "Withheld so far",
  withholdingYtd: "Withheld so far",
  priorTax: "Last year’s total tax",
  priorAgi: "Last year’s adjusted gross income",
  expectEstimated: "I expect to make estimated payments",
  seniorOrBlind: "Age 65+ or blind",
  filingStatus: "Filing status",
  horizon: "When you need the money",
  drop: "If it fell 30% in a year",
  income: "Your income",
  goal: "Main goal",
  alertPct: "Alert on a move of",
  bandAbs: "Band (percentage points)",
  bandRel: "Band (% of target)",
  minTrade: "Smallest trade",
  cashFlowFirst: "New money to underweight classes first",
  avoidTaxableSells: "Avoid selling in taxable accounts",
  days: "Working days",
  focus: "Focus hours",
  withholdingRemaining: "Withholding still to come",
  estimatesPaid: "Estimated payments made",
  priorYearTax: "Last year’s total tax",
  over65: "Age 65+ or blind",
  maxFocusBlocks: "Max focus blocks",
  focusStart: "Peak focus from",
  focusEnd: "Peak focus until",
};

const VALUE_LABELS: Record<string, string> = {
  credit_card: "Credit card",
  student_loan: "Student loan",
  auto_loan: "Auto loan",
  personal_loan: "Personal loan",
  other_asset: "Other asset",
  other_liability: "Other liability",
  roth_ira: "Roth IRA",
  ira: "IRA",
  "401k": "401(k)",
  "403b": "403(b)",
  hsa: "HSA",
  "529": "529 plan",
  yes_no: "Yes / no",
  x_per_week: "X per week",
  every_n_days: "Every N days",
  semimonthly: "Twice a month",
  biweekly: "Every 2 weeks",
  deferred: "Tax-deferred",
  free: "Tax-free",
  lt3: "Within 3 years",
  "3to10": "In 3 to 10 years",
  gt10: "In more than 10 years",
  sell: "I would sell",
  hold: "I would hold",
  buy: "I would buy more",
  unstable: "Not steady",
  stable: "Steady",
  quarterly: "Every quarter",
  semiannual: "Twice a year",
  annual: "Once a year",
  us_equity: "US stocks",
  intl_developed: "International stocks",
  emerging: "Emerging markets",
  bonds: "Bonds",
  inflation_linked: "Inflation-protected bonds",
  reit: "Real estate (REITs)",
  cash: "Cash",
  crypto: "Crypto",
  other: "Other",
};

const WEEK: [string, string, string][] = [["mon", "M", "Monday"], ["tue", "T", "Tuesday"], ["wed", "W", "Wednesday"], ["thu", "T", "Thursday"], ["fri", "F", "Friday"], ["sat", "S", "Saturday"], ["sun", "S", "Sunday"]];

export function humanize(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const s = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function humanValue(v: string): string {
  return VALUE_LABELS[v] ?? humanize(v);
}

export function enumValues(type: string): string[] | null {
  const m = /^enum\((.*)\)$/.exec(type.trim());
  return m ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : null;
}

export interface FieldProps {
  name: string;
  type: string;
  value: unknown;
  onChange: (v: unknown) => void;
  currency?: string;
  label?: ReactNode | false;
  size?: "sm" | "md";
  min?: number;
  max?: number;
  className?: string;
}

/** A labelled control for one schema field. */
export function FieldInput({ name, type, value, onChange, currency = "USD", label, size = "sm", min, max, className }: FieldProps) {
  const lbl = label === false ? undefined : (label ?? humanize(name));
  const values = enumValues(type);
  if (values) {
    return (
      <Select
        className={className}
        size={size}
        label={lbl}
        value={typeof value === "string" ? value : null}
        onValueChange={onChange}
        options={values.map((v) => ({ value: v, label: humanValue(v) }))}
        aria-label={typeof lbl === "string" ? lbl : name}
      />
    );
  }
  switch (type) {
    case "money":
      return (
        <MoneyField
          className={className}
          size={size}
          label={lbl}
          currency={currency}
          value={value === null || value === undefined || value === "" ? null : String(value)}
          onChange={(v) => onChange(v === null ? null : Number(v))}
        />
      );
    case "percent":
      return <NumberField className={className} size={size} label={lbl} value={typeof value === "number" ? value : null} onChange={onChange} suffix="%" min={0} max={100} step={0.25} />;
    case "number":
      return <NumberField className={className} size={size} label={lbl} value={typeof value === "number" ? value : null} onChange={onChange} min={min} max={max} />;
    case "bool":
      return (
        <div className={cn("flex h-full items-end pb-1.5", className)}>
          <Switch size="sm" checked={!!value} onCheckedChange={onChange} label={lbl} />
        </div>
      );
    case "date":
      return <DatePicker className={className} size={size} label={lbl} value={typeof value === "string" ? value : null} onChange={onChange} />;
    case "time":
      return (
        <Input
          className={className}
          size={size}
          label={lbl}
          type="time"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
    case "recurrence":
      return (
        <div className={className}>
          <RecurrencePicker bare label={lbl} value={value} onChange={onChange} />
        </div>
      );
    case "multi": {
      // Week days ({ days: ["mon", …] }): one chip per day.
      const on = new Set(Array.isArray(value) ? value.map(String) : []);
      return (
        <div className={cn("flex flex-col gap-1.5", className)}>
          {lbl ? <span className="text-body-sm font-medium text-secondary">{lbl}</span> : null}
          <div className="flex gap-1" role="group" aria-label={typeof lbl === "string" ? lbl : name}>
            {WEEK.map(([code, short, full]) => (
              <button key={code} type="button" className="la-daychip slab" aria-pressed={on.has(code)} aria-label={full} onClick={() => onChange(WEEK.map(([c]) => c).filter((c) => (c === code ? !on.has(c) : on.has(c))))}>
                {short}
              </button>
            ))}
          </div>
        </div>
      );
    }
    default:
      return (
        <Input
          className={className}
          size={size}
          label={lbl}
          value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
          onChange={(e) => onChange(e.currentTarget.value)}
          maxLength={200}
        />
      );
  }
}
