import type { ReactNode } from "react";
import "./charts.css";
import { vars } from "./vars";
import { resolveColor } from "./theme";

export interface NowRow {
  id: string;
  label: ReactNode;
  /** The category's colour: a stored name ("green") or any CSS colour. Left out: quiet ink. */
  color?: string;
  /** In front of the name instead of the colour mark (the category's icon). */
  icon?: ReactNode;
  /** Used so far. */
  value: number;
  /** What the bar is measured against (a budget). Ignored when `scale` is "shared". */
  max?: number;
  /** The words at the end of the row: "$219 left". Put the figure in `<b>` to set it in ink. */
  note?: ReactNode;
  /** Amber bar. Default: from 93% of `max`. */
  near?: boolean;
  /** Coral bar and words. Default: value > max. */
  over?: boolean;
  /** Paid or finished: the bar is full, in its own colour at the strength of the earlier months. */
  done?: boolean;
  /** The row in words for assistive tech, when label and note are not plain text ("Groceries, $219 left of $680"). */
  title?: string;
}

export interface NowRowsProps {
  rows: readonly NowRow[];
  /** How far through the period today is, 0 to 1: a small tick on every bar. Leave it out for a list without one. */
  now?: number;
  /** What the tick means: "Today, 87% through November". */
  nowLabel?: string;
  /** "own": each bar against its own `max` (budgets). "shared": all bars on one scale (spending). */
  scale?: "own" | "shared";
  onSelect?: (id: string) => void;
  /** The list in words ("November budget"). */
  label: string;
  className?: string;
}

/** From here a budget is nearly used up. */
const NEAR = 0.93;

/**
 * Categories as rows (docs/design/LOOK.md §6): a colour mark, the name, a 6px bar in a slot in the category's own colour, and one
 * short phrase. Beside a `MonthStack` it is the chart's key. HTML, not SVG: it wraps, truncates, prints and takes focus.
 */
export function NowRows({ rows, now, nowLabel, scale = "own", onSelect, label, className }: NowRowsProps) {
  const top = scale === "shared" ? Math.max(1e-9, ...rows.map((r) => r.value)) : 0;
  const line = now === undefined ? undefined : Math.min(1, Math.max(0, now));
  return (
    <ul className={`ch-rows${className ? ` ${className}` : ""}`} aria-label={label} style={line === undefined ? undefined : vars({ "--now-at": `${(line * 100).toFixed(2)}%` })}>
      {rows.map((r) => {
        const own = scale === "own";
        const max = own ? (r.max ?? 0) : top;
        const over = r.over ?? (own && r.max !== undefined && r.value > r.max + 0.004);
        const near = !over && !r.done && (r.near ?? (own && max > 0 && r.value / max >= NEAR));
        const k = max > 0 ? Math.min(1, Math.max(0, r.value / max)) : over ? 1 : 0;
        const color = resolveColor(r.color);
        const inner = (
          <>
            {r.icon ? <span className="ch-rows-icon">{r.icon}</span> : <span className="ch-rows-dot" />}
            <span className="ch-rows-name">{r.label}</span>
            <span className="ch-rows-track" aria-hidden="true" title={line === undefined ? undefined : nowLabel}>
              {k > 0 ? <span className="ch-rows-bar" style={vars({ "--k": `${(k * 100).toFixed(2)}%` })} /> : null}
              {line !== undefined ? <span className="ch-rows-tick" /> : null}
            </span>
            <span className="ch-rows-note">{r.note}</span>
          </>
        );
        return (
          <li key={r.id} data-state={over ? "over" : r.done ? "done" : near ? "near" : undefined} style={vars({ "--c": color })}>
            {onSelect ? (
              <button type="button" className="ch-rows-row" aria-label={r.title} onClick={() => onSelect(r.id)}>
                {inner}
              </button>
            ) : (
              <div className="ch-rows-row">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
