import { memo } from "react";
import "./charts.css";
import { vars } from "./vars";
import { resolveColor } from "./theme";

export interface WeekMarksProps {
  /** One entry a day, oldest first, today last: 1 or true done, 0 to 1 partly, 0 or false missed, null not expected. */
  days: readonly (number | boolean | null)[];
  /** The habit's colour: a stored name ("green") or any CSS colour. */
  color?: string;
  /** The last entry is today: full colour when done, a ring while it is still open. Default true. */
  today?: boolean;
  /** Side of a mark, CSS px. */
  size?: number;
  gap?: number;
  /** What the row is about ("Meditate"), for its accessible name: "Meditate: 5 of the last 7 days". */
  label: string;
  className?: string;
}

/** "5 of the last 7 days" (days off are not counted). */
export function daysInWords(days: WeekMarksProps["days"]): string {
  const due = days.filter((d) => d !== null);
  const done = due.filter((d) => Number(d) >= 1).length;
  return `${done} of the last ${due.length} ${due.length === 1 ? "day" : "days"}`;
}

/**
 * A week at a glance (docs/design/LOOK.md §6): seven 9px marks in the habit's colour, 58% for the days behind and full for
 * today. Longer histories work too: weeks stand a little apart, counted back from today.
 */
export const WeekMarks = memo(function WeekMarks({ days, color, today = true, size = 9, gap = 5, label, className }: WeekMarksProps) {
  const n = days.length;
  let x = 0;
  const marks = days.map((d, i) => {
    const v = d === null ? null : Number(d);
    const at = x;
    const ago = n - 1 - i;
    x += size + gap + (ago > 0 && ago % 7 === 0 ? gap : 0);
    return { v, at, now: today && ago === 0 };
  });
  const r = Math.min(3, size / 3);
  return (
    <svg className={`ch-week${className ? ` ${className}` : ""}`} width={Math.max(0, x - gap)} height={size} role="img" aria-label={`${label}: ${daysInWords(days)}`} style={vars({ "--c": resolveColor(color) })}>
      {marks.map(({ v, at, now }, i) =>
        v === null ? (
          <circle key={i} className="ch-week-off" cx={at + size / 2} cy={size / 2} r={1} />
        ) : v >= 1 ? (
          <rect key={i} className="ch-week-done" data-now={now ? "" : undefined} x={at} width={size} height={size} rx={r} />
        ) : now && v <= 0 ? (
          <rect key={i} className="ch-week-open" x={at + 0.75} y={0.75} width={size - 1.5} height={size - 1.5} rx={r - 0.5} />
        ) : (
          <rect key={i} className={v > 0 ? "ch-week-part" : "ch-week-missed"} x={at} width={size} height={size} rx={r} />
        ),
      )}
    </svg>
  );
});
