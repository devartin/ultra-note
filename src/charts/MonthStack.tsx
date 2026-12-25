import { memo, useMemo, useRef, type ReactNode } from "react";
import { summarizeParts } from "./a11y";
import { axisWidth, labelWidth, MASK, tickFormatter, valueFormatter, X_AXIS_HEIGHT, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { barPath, deviceRatio } from "./geometry";
import { gridPaths, TOP, valueScale, type PlotBox, type Tick } from "./lineDrawing";
import { Grid, ScrubLayer, ScrubTip, Surface, useScrub, useScrubIndex, vars, XTicks, YTicks, type Scrub } from "./Plot";
import { resolveColor, seriesColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface StackPart {
  key: string;
  label: string;
  /** A stored colour name ("green") or any CSS colour: the same one the category has in its list. */
  color?: string;
}

export interface StackMonth {
  key: string;
  /** Under the column: "Nov". */
  label: string;
  /** In the tooltip: "November 2026". */
  title?: string;
  /** Amount per part. */
  values: Readonly<Record<string, number>>;
}

export interface MonthStackProps {
  /** Oldest first. */
  months: readonly StackMonth[];
  /** The parts, the lowest in the column first (the biggest or the steadiest: rent). */
  parts: readonly StackPart[];
  /** The month in full colour (default: the last). */
  current?: number;
  /** What is left to spend in the current month: an empty outline on top of it. */
  left?: number;
  leftLabel?: string;
  height?: number;
  format?: ValueFormat;
  currency?: string;
  summaryLabel?: string;
  /** Click, tap or Enter on a month. */
  onSelect?: (key: string) => void;
  /** The month being read, or null: to show its numbers in the list beside the chart. */
  onScrub?: (index: number | null) => void;
  loading?: boolean;
  empty?: boolean | string;
  header?: ReactNode;
  className?: string;
}

/** Widest column, share of the band it takes, and the gap between two parts. */
const WIDEST = 36;
const SHARE = 0.7;
const GAP = 2;

interface Column {
  parts: { s: number; d: string }[];
}

/** One month. Full colour for the current one and the one being read, 36% for the rest. */
const Month = memo(function Month({ column, colors, on, i }: { column: Column; colors: readonly string[]; on: boolean; i: number }) {
  return (
    <g className="ch-month emp-grow recharts-bar-rectangle" data-on={on ? "" : undefined} style={vars({ "--i": i })}>
      {column.parts.map((p) => (
        <path key={p.s} d={p.d} style={vars({ "--c": colors[p.s] })} />
      ))}
    </g>
  );
});

function Months({ scrub, columns, colors, current }: { scrub: Scrub; columns: readonly Column[]; colors: readonly string[]; current: number }) {
  const i = useScrubIndex(scrub);
  return (
    <>
      {columns.map((c, k) => (
        <Month key={k} i={k} column={c} colors={colors} on={k === current || k === i} />
      ))}
    </>
  );
}

/**
 * Spending by month (docs/design/LOOK.md §6): a column a month, a segment a category in the category's own colour. Earlier
 * months rest at 36%, this one is in full, and the empty outline above it is what is left. The list beside it is its key.
 */
export function MonthStack({ months, parts, current = months.length - 1, left = 0, leftLabel = "Left", height = 252, format = "money", currency, summaryLabel = "Spending by month", onSelect, onScrub, loading, empty, header, className }: MonthStackProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const sig = parts.map((p) => `${p.key}\u0000${p.color ?? ""}`).join("\u0001");
  const colors = useMemo(() => parts.map((p, i) => resolveColor(p.color) ?? seriesColor(t, i)), [sig, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = useMemo(() => months.map((m) => parts.reduce((a, p) => a + Math.max(0, m.values[p.key] || 0), 0)), [months, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const room = Math.max(0, left);

  const cache = useRef<{ key: unknown[]; out: ReturnType<typeof build> } | null>(null);
  const build = (width: number, ratio: number) => {
    const tops = Float64Array.from(totals, (v, i) => v + (i === current ? room : 0));
    const { domain, ticks } = valueScale([tops], { includeZero: true, count: height < 170 ? 3 : 4 });
    const labels = ticks.map(tickFormatter(format, currency, t.privacy));
    const box: PlotBox = { x0: axisWidth(labels, t.fontFamily), x1: width, y0: TOP, y1: Math.max(TOP + 1, height - X_AXIS_HEIGHT) };
    // The first column starts at the plot's left edge and the last ends at its right one, like the text around the chart.
    const n = Math.max(1, months.length);
    const span = box.x1 - box.x0;
    const w = Math.min(WIDEST, Math.max(3, (span / n) * SHARE));
    const step = n > 1 ? (span - w) / (n - 1) : 0;
    const x = (i: number) => box.x0 + (n > 1 ? i * step : (span - w) / 2);
    const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
    const y = (v: number) => box.y1 - (v - domain[0]) * ky;
    const columns = months.map((m, i): Column => {
      const drawn = parts.map((p, s) => ({ s, v: Math.max(0, m.values[p.key] || 0) })).filter((p) => p.v * ky >= 0.75);
      let run = 0;
      return {
        parts: drawn.map(({ s, v }, k) => {
          const y1 = y(run);
          run += v;
          const y0 = y(run);
          const last = k === drawn.length - 1;
          const gap = last ? 0 : Math.min(GAP, (y1 - y0) / 2);
          return { s, d: barPath([{ x: x(i), y: y0 + gap, w, h: Math.max(1, y1 - y0 - gap), up: last && !(i === current && room) ? 3 : 1.5, down: 1.5 }], ratio) };
        }),
      };
    });
    // The outline is drawn on the inside of its box, so it is exactly as wide as the column under it.
    let outline = "";
    if (room * ky >= 6 && months[current]) {
      const y1 = y(totals[current]) - GAP;
      const y0 = y(totals[current] + room);
      const o = 0.5;
      outline = barPath([{ x: x(current) + o, y: y0 + o, w: w - 2 * o, h: Math.max(2, y1 - y0 - 2 * o), up: 2.5, down: 1.5 }], Math.max(2, ratio));
    }
    // Every nth name when they have no room, counted from the current month, which is always named.
    const widest = months.reduce((m, d) => Math.max(m, labelWidth(d.label, t.fontFamily)), 0);
    const every = Math.max(1, Math.ceil((widest + 7) / (step || widest + 7)));
    const xTicks: Tick[] = months.map((m, i) => ({ at: x(i) + w / 2, label: m.label, mark: i })).filter((_, i) => (current - i) % every === 0);
    const at = ticks.map((v, i) => ({ v, at: y(v), label: labels[i] }));
    return { box, step, w, x, columns, outline, yTicks: at, xTicks, ...gridPaths(at, box, ratio) };
  };
  const drawn = (width: number) => {
    const ratio = deviceRatio();
    const key = [months, sig, current, room, width, height, t.fontFamily, t.privacy, format, currency, ratio];
    if (cache.current && cache.current.key.every((k, i) => k === key[i])) return cache.current.out;
    const out = build(width, ratio);
    cache.current = { key, out };
    return out;
  };
  const of = (i: number, p: StackPart) => Math.max(0, months[i]?.values[p.key] || 0);
  const name = (i: number) => months[i]?.title ?? months[i]?.label ?? "";
  const summary = useMemo(
    () => `${summarizeParts(summaryLabel, months.map((m, i) => ({ name: m.title ?? m.label, value: totals[i] })), fmt)}${room ? ` ${fmt(room)} left in ${name(current)}.` : ""}`,
    [months, totals, summaryLabel, room, current], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <ChartFrame
      height={height}
      summary={summary}
      title={summaryLabel}
      loading={loading}
      empty={empty ?? (months.length === 0 || totals.every((v) => v === 0) ? "Nothing spent yet" : false)}
      header={header}
      className={className}
      table={() => ({ columns: ["Month", ...parts.map((p) => p.label), "Total"], rows: months.map((_, i) => [name(i), ...parts.map((p) => fmt(of(i, p))), fmt(totals[i])]), sensitiveCols: [...parts.map((_, i) => i + 1), parts.length + 1] })}
    >
      {(size) => {
        const d = drawn(size.width);
        const mid = (i: number) => d.x(i) + d.w / 2;
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              <Grid grid={d.grid} base={d.base} />
              <YTicks ticks={d.yTicks} side="left" box={d.box} width={size.width} />
              <XTicks ticks={d.xTicks} height={size.height} anchor="middle" strong={current} />
              <Months scrub={scrub} columns={d.columns} colors={colors} current={current} />
              {d.outline ? <path className="ch-left emp-fade-enter" d={d.outline} /> : null}
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={d.box}
              count={months.length}
              start={Math.max(0, current)}
              find={(px) => (d.step ? Math.round((px - d.w / 2) / d.step) : 0)}
              label={summaryLabel}
              onIndex={onScrub}
              onPick={onSelect ? (i) => onSelect(months[i].key) : undefined}
              say={(i) => (t.privacy ? `${name(i)}: values hidden` : `${name(i)}: ${fmt(totals[i])}${i === current && room ? `, ${fmt(room)} left` : ""}. ${parts.filter((p) => of(i, p) > 0).map((p) => `${p.label} ${fmt(of(i, p))}`).join(", ")}`)}
            />
            <ScrubTip scrub={scrub} box={d.box} width={size.width} at={mid}>
              {(i) => (
                <ChartTooltip
                  privacy={t.privacy}
                  title={name(i)}
                  total={t.privacy ? MASK : fmt(totals[i])}
                  rows={[
                    ...parts.map((p, s) => ({ key: p.key, label: p.label, value: fmt(of(i, p)), color: colors[s] })).filter((_, s) => of(i, parts[s]) > 0).reverse(),
                    ...(i === current && room ? [{ key: "\u0000left", label: leftLabel, value: fmt(room), muted: true }] : []),
                  ]}
                />
              )}
            </ScrubTip>
          </div>
        );
      }}
    </ChartFrame>
  );
}
