import { useRef, type KeyboardEvent } from "react";
import "./charts.css";
import { vars } from "./vars";
import { resolveColor } from "./theme";

export interface DayCell {
  /** ISO date, or any stable key. */
  key: string;
  /** The day's letter ("M"). */
  letter: string;
  /** The day in words ("Monday, November 23"). */
  name: string;
  /** done: full colour · part: half · missed: empty · off: not expected that day · future: not yet. */
  state: "done" | "part" | "missed" | "off" | "future";
  today?: boolean;
}

export interface DayCellsProps {
  days: readonly DayCell[];
  /** What the week is about ("Meditate"). */
  label: string;
  /** Tick or untick a day. Leave it out for a read-only week. */
  onToggle?: (key: string) => void;
  /** The habit's colour: a stored name ("green") or any CSS colour. */
  color?: string;
  /** md 24px (desktop rows), lg 40px keys with a 44px target (touch). */
  size?: "md" | "lg";
  className?: string;
}

const WORDS: Record<DayCell["state"], string> = { done: "done", part: "partly done", missed: "not done", off: "day off", future: "not yet" };

/**
 * A week of days to tick (docs/design/LOOK.md §1): a day still open stands proud, a day done goes down and takes the habit's
 * colour, today has a ring. One tab stop; the arrow keys move along the days, Space or Enter ticks one.
 */
export function DayCells({ days, label, onToggle, color, size = "md", className }: DayCellsProps) {
  const root = useRef<HTMLDivElement>(null);
  const last = (() => {
    const t = days.findIndex((d) => d.today);
    return t >= 0 ? t : days.length - 1;
  })();
  const move = (e: KeyboardEvent) => {
    const all = [...(root.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
    if (i < 0 || to < 0 || to >= all.length) return;
    e.preventDefault();
    e.stopPropagation();
    all[to].focus();
  };
  const style = vars({ "--c": resolveColor(color) });
  if (!onToggle)
    return (
      <div className={`ch-days${className ? ` ${className}` : ""}`} data-size={size} style={style} role="img" aria-label={`${label}: ${days.map((d) => `${d.name} ${WORDS[d.state]}`).join(", ")}`}>
        {days.map((d) => (
          <span key={d.key} className="ch-day" data-state={d.state} data-today={d.today ? "" : undefined}>
            {d.letter}
          </span>
        ))}
      </div>
    );
  return (
    <div ref={root} className={`ch-days${className ? ` ${className}` : ""}`} data-size={size} style={style} role="group" aria-label={label} onKeyDown={move}>
      {days.map((d, i) => (
        <button
          key={d.key}
          type="button"
          className="ch-day"
          data-state={d.state}
          data-today={d.today ? "" : undefined}
          disabled={d.state === "future"}
          tabIndex={i === last ? 0 : -1}
          aria-pressed={d.state === "part" ? "mixed" : d.state === "done"}
          aria-label={`${d.name}${d.today ? ", today" : ""}${d.state === "off" ? ", day off" : ""}`}
          onClick={() => onToggle(d.key)}
        >
          {d.letter}
        </button>
      ))}
    </div>
  );
}
