/** Days as small squares in the habit's colour: this week in a row, the last thirty days in its sheet. */
import type { DayMark } from './data';
import type { ContentColor } from '../kit';
import './habits.css';

export function Marks({ marks, color, label, today }: { marks: readonly DayMark[]; color: ContentColor; label: string; /** Which one is today. */ today?: number }) {
  return (
    <span className="ph-hab-marks" data-color={color} role="img" aria-label={label}>
      {marks.map((m, i) => (
        <i key={i} data-m={m} data-today={i === today ? '' : undefined} />
      ))}
    </span>
  );
}
