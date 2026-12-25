import { useMemo, useState, type ReactNode } from "react";
import { formatPercent } from "@/lib/format";
import { assignCategorical } from "@/lib/hash";
import { summarizeParts } from "./a11y";
import { MASK, valueFormatter, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { Surface, vars } from "./Plot";
import { resolveColor, seriesColor, useChartTheme } from "./theme";

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color?: string;
}

export interface DonutProps {
  data: DonutSlice[];
  size?: number;
  format?: ValueFormat;
  currency?: string;
  /** Centre caption under the total. */
  centerLabel?: ReactNode;
  /** Legend beside the ring. */
  legend?: boolean | "right" | "bottom";
  summaryLabel?: string;
  loading?: boolean;
  className?: string;
  onSliceClick?: (s: DonutSlice) => void;
}

/** Collapse to top 7 + "Other" beyond 8 categories (§3.5). */
export function topSlices(data: DonutSlice[]): DonutSlice[] {
  const sorted = [...data].filter((d) => d.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= 8) return sorted;
  const top = sorted.slice(0, 7);
  const rest = sorted.slice(7).reduce((s, d) => s + d.value, 0);
  return [...top, { id: "__other", label: "Other", value: rest }];
}

/** One wedge of a ring, clockwise from twelve o'clock; `a` and `b` are shares of the whole (0 to 1). */
export function wedgePath(c: number, inner: number, outer: number, a: number, b: number): string {
  const full = b - a >= 0.9999;
  const end = full ? a + 0.4999 : b;
  const p = (r: number, s: number) => {
    const t = s * 2 * Math.PI - Math.PI / 2;
    return `${(c + r * Math.cos(t)).toFixed(2)} ${(c + r * Math.sin(t)).toFixed(2)}`;
  };
  const half = (from: number, to: number) => {
    const big = to - from > 0.5 ? 1 : 0;
    return `M${p(outer, from)}A${outer} ${outer} 0 ${big} 1 ${p(outer, to)}L${p(inner, to)}A${inner} ${inner} 0 ${big} 0 ${p(inner, from)}z`;
  };
  return full ? half(a, end) + half(end, b) : half(a, b);
}

/**
 * Donut, only where a person picked it for their own data (a database, a document, a spreadsheet): flat wedges in the content
 * colours a hair apart, the total in the middle, and a list that says every share in words. The app's own screens compare with
 * bars instead.
 */
export function Donut({ data, size = 200, format = "money", currency, centerLabel = "Total", legend = "right", summaryLabel = "Breakdown", loading, className, onSliceClick }: DonutProps) {
  const t = useChartTheme();
  const [active, setActive] = useState<number | null>(null);
  const fmt = valueFormatter(format, currency);
  const slices = useMemo(() => topSlices(data), [data]);
  const colors = useMemo(() => assignCategorical(slices.filter((s) => s.id !== "__other").map((s) => s.id)), [slices]);
  const colorOf = (s: DonutSlice) => resolveColor(s.color) ?? (s.id === "__other" ? t.other : seriesColor(t, colors.get(s.id) ?? 0));
  const total = slices.reduce((s, d) => s + d.value, 0);
  const wedges = useMemo(() => {
    let run = 0;
    const outer = size / 2 - 1;
    return slices.map((s) => {
      const a = run;
      run += total ? s.value / total : 0;
      return wedgePath(size / 2, Math.round(outer * 0.72), outer, a, run);
    });
  }, [slices, size, total]);
  const shown = active !== null ? slices[active] : null;
  const share = (v: number) => (total ? formatPercent(v / total) : "0%");

  const ring = (
    <div className="ch-ring" style={vars({ "--size": `${size}px` })} onPointerLeave={() => setActive(null)}>
      <Surface width={size} height={size}>
        {slices.map((s, i) => (
          <path
            key={s.id}
            className="recharts-pie-sector ch-wedge"
            data-dim={active !== null && active !== i ? "" : undefined}
            data-pick={onSliceClick ? "" : undefined}
            d={wedges[i]}
            fill={colorOf(s)}
            onPointerEnter={() => setActive(i)}
            onClick={onSliceClick ? () => onSliceClick(s) : undefined}
          />
        ))}
      </Surface>
      <div className="ch-ring-mid">
        <span className="ch-ring-label">{shown ? shown.label : centerLabel}</span>
        <span className="ch-ring-total">{t.privacy ? MASK : fmt(shown ? shown.value : total)}</span>
        {shown ? <span className="ch-ring-label">{share(shown.value)}</span> : null}
      </div>
    </div>
  );

  const list = legend ? (
    <ul className="ch-key">
      {slices.map((s, i) => {
        const row = (
          <>
            <span className="ch-key-dot" style={vars({ "--c": colorOf(s) })} />
            <span className="ch-key-name">{s.label}</span>
            <span className="ch-key-value" data-sensitive="" data-align="end">
              {fmt(s.value)}
            </span>
            <span className="ch-key-share">{total ? Math.round((s.value / total) * 100) : 0}%</span>
          </>
        );
        return (
          <li key={s.id} data-dim={active !== null && active !== i ? "" : undefined} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}>
            {onSliceClick ? (
              <button type="button" className="ch-key-row" onClick={() => onSliceClick(s)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
                {row}
              </button>
            ) : (
              <div className="ch-key-row">{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  ) : null;

  return (
    <ChartFrame
      height={legend === "bottom" ? size + slices.length * 28 + 12 : size}
      summary={summarizeParts(summaryLabel, slices.map((s) => ({ name: s.label, value: s.value })), fmt)}
      loading={loading}
      empty={slices.length === 0 ? "No spending yet this month" : false}
      className={className}
      table={() => ({ columns: ["Category", "Amount", "Share"], rows: slices.map((s) => [s.label, fmt(s.value), share(s.value)]), sensitiveCols: [1] })}
    >
      {() => (
        <div className="ch-donut" data-legend={legend === "bottom" ? "bottom" : undefined}>
          {ring}
          {list}
        </div>
      )}
    </ChartFrame>
  );
}
