import type { ReactNode } from "react";
import { MASK } from "./axis";
import { vars } from "./vars";

export interface ChartTooltipRow {
  key: string;
  label: ReactNode;
  value: string;
  color?: string;
  /** What the others are compared with: a short line instead of a square. */
  dashed?: boolean;
  muted?: boolean;
}

/** Chart tooltip: the point's name, then one line a series; values are masked under Hide numbers. */
export function ChartTooltip({ title, total, rows, footer, privacy }: { title?: ReactNode; /** At the right of the title. */ total?: string; rows: ChartTooltipRow[]; footer?: ReactNode; privacy?: boolean }) {
  return (
    <div className="emp-chart-tooltip ch-tooltip">
      {title || total ? (
        <div className="emp-chart-tooltip-title ch-tooltip-title">
          <span>{title}</span>
          {total ? <span>{total}</span> : null}
        </div>
      ) : null}
      {rows.map((r) => (
        <div key={r.key} className="emp-chart-tooltip-row ch-tooltip-row" data-muted={r.muted ? "" : undefined}>
          <span className="ch-tooltip-key">
            {r.color ? <span className="ch-swatch" data-dashed={r.dashed ? "" : undefined} style={vars({ "--c": r.color })} /> : null}
            {r.label}
          </span>
          <span>{privacy ? MASK : r.value}</span>
        </div>
      ))}
      {footer ? <div className="ch-tip-foot">{footer}</div> : null}
    </div>
  );
}
