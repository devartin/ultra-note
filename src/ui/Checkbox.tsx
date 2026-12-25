import * as RC from "@radix-ui/react-checkbox";
import { useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { markUserEdit } from "./motion/RollingNumber";

export interface CheckboxProps {
  checked?: boolean | "indeterminate";
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: ReactNode;
  description?: ReactNode;
  error?: boolean;
  id?: string;
  name?: string;
  className?: string;
  /**
   * Task completion (editor to-dos, Today, habits): the tick of the motion register (C1, 150ms) plus a
   * 160ms strike-through across the label, which fades to tertiary. No rays, no burst (brief §4; register strikeThrough).
   */
  celebrate?: boolean;
  /** "round": the one task check (VIS-05), an 18px circle for completing tasks and habits. Squares are for settings and tables. */
  shape?: "round";
  "aria-label"?: string;
  /** -1 in a list driven from the keyboard (useRowKeys): Space ticks the row, the box is no Tab stop of its own. */
  tabIndex?: number;
}

/**
 * Checkbox (LOOK.md §6): a 16px well (`shape="round"`: an 18px circle, for tasks and habits); ticked, it fills with the
 * accent (100ms) and draws its mark (C1, 150ms; register checkboxTick). 24×24 hit area. Dense grids use the same skin and
 * motion without Radix (databases/properties/CellView.tsx MiniCheck).
 */
export function Checkbox({ checked, defaultChecked, onCheckedChange, disabled, label, description, error, id, name, className, celebrate, shape, tabIndex, ...aria }: CheckboxProps) {
  const auto = useId();
  const cid = id ?? `cb${auto}`;
  const ref = useRef<HTMLButtonElement>(null);
  const isOn = checked === true || (checked === undefined && !!defaultChecked);
  const box = (
    <span className="emp-check-hit">
      <RC.Root
        ref={ref}
        id={cid}
        name={name}
        className={cn("emp-check", !label && className)}
        checked={checked}
        defaultChecked={defaultChecked}
        onCheckedChange={(v) => {
          // A tick the person made: counts and totals that follow from it roll (brief §4, RollingNumber).
          markUserEdit();
          onCheckedChange?.(v === true);
        }}
        disabled={disabled}
        data-error={error ? "" : undefined}
        data-shape={shape}
        tabIndex={tabIndex}
        aria-label={aria["aria-label"]}
      >
        <span className="emp-check-cap" aria-hidden />
        <RC.Indicator forceMount className="emp-check-ind">
          <svg viewBox="0 0 12 12" fill="none" aria-hidden>
            {checked === "indeterminate" ? (
              <path className="emp-check-dash" pathLength={1} d="M3.2 6h5.6" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
            ) : (
              <path className="emp-check-tick" pathLength={1} d="M2.5 6.4 4.9 8.7 9.6 3.6" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
            )}
          </svg>
        </RC.Indicator>
      </RC.Root>
    </span>
  );
  if (!label) return box;
  return (
    <div
      className={cn("emp-check-row items-start", className)}
      data-disabled={disabled ? "" : undefined}
      data-celebrate={celebrate ? "" : undefined}
      data-checked={celebrate && isOn ? "" : undefined}
    >
      <span style={{ paddingTop: 2 }}>{box}</span>
      <label htmlFor={cid} className="flex flex-col gap-0.5" style={{ paddingLeft: 4 }}>
        <span className="emp-check-label">{label}</span>
        {description ? <span className="text-body-sm text-tertiary">{description}</span> : null}
      </label>
    </div>
  );
}
