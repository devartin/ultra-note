import { cn } from "@/lib/cn";
import { monthProgress } from "@/lib/dates";

export interface ProgressProps {
  /** 0..1 */
  value?: number;
  size?: 2 | 4 | 8;
  indeterminate?: boolean;
  color?: string;
  className?: string;
  "aria-label"?: string;
}

/** Linear progress (LOOK.md §5): a 6px groove, radius 3 (`size={2}`: a 3px line). `color` is the thing's own colour. */
export function Progress({ value = 0, size = 4, indeterminate, color, className, ...aria }: ProgressProps) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div
      className={cn("emp-progress", className)}
      data-size={size === 4 ? undefined : size}
      data-indeterminate={indeterminate ? "" : undefined}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(v * 100)}
      aria-label={aria["aria-label"]}
      style={color ? { ["--progress-color" as string]: color } : undefined}
    >
      <div className="emp-progress-fill" style={indeterminate ? undefined : { transform: `scaleX(${v})` }} />
    </div>
  );
}

export interface BudgetProgressProps {
  spent: number;
  budget: number;
  /** Fraction of the period elapsed; default = day-of-month ÷ days-in-month. Pass null to hide. */
  pace?: number | null;
  size?: 4 | 8;
  /** Fraction of the budget at which the fill turns amber (near the limit). `null`: only going over changes the colour. */
  warnAt?: number | null;
  /** The category's own colour (`var(--c-teal)`, `var(--cat-2)`); the accent without one. */
  color?: string;
  className?: string;
  "aria-label"?: string;
}

/**
 * Budget bar (LOOK.md §6): the category's colour, amber near the limit, coral once it is over. The pace marker is a short
 * ink line at the elapsed-period fraction.
 */
export function BudgetProgress({ spent, budget, pace, size = 8, warnAt = null, color: own, className, ...aria }: BudgetProgressProps) {
  const ratio = budget > 0 ? spent / budget : spent > 0 ? 2 : 0;
  const color = ratio > 1 ? "var(--late)" : warnAt !== null && ratio >= warnAt ? "var(--warning)" : (own ?? "var(--accent-solid)");
  const first = Math.min(1, ratio);
  const p = pace === undefined ? monthProgress() : pace;
  return (
    <div
      className={cn("emp-budget", className)}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={Math.max(budget, 0)}
      aria-valuenow={spent}
      aria-label={aria["aria-label"] ?? `${Math.round(ratio * 100)}% of budget used`}
    >
      <div className="emp-progress" data-size={size === 4 ? undefined : 8} style={{ ["--progress-color" as string]: color }}>
        <div className="emp-progress-fill" style={{ transform: `scaleX(${first})` }} />
      </div>
      {p !== null ? <span className="emp-progress-pace" style={{ left: `${Math.max(0, Math.min(1, p)) * 100}%` }} aria-hidden /> : null}
    </div>
  );
}

/** Wizard stepper: 3px segments with a 4px gap. */
export function Stepper({ total, current, labels, className }: { total: number; current: number; /** A word under each step. */ labels?: readonly string[]; className?: string }) {
  return (
    <div className={cn("emp-stepper", className)} role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={current + 1} aria-label={`Step ${Math.min(current + 1, total)} of ${total}${labels ? `, ${labels[Math.min(current, total - 1)]}` : ""}`} data-named={labels ? "" : undefined}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-done={i < current ? "" : undefined} data-current={i === current ? "" : undefined} data-label={labels?.[i]} />
      ))}
    </div>
  );
}
