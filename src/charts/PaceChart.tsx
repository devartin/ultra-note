import { useMemo, useRef } from "react";
import { axisWidth, labelWidth, tickFormatter, valueFormatter, X_AXIS_HEIGHT, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { areaPath, crisp, deviceRatio, linePath, track } from "./geometry";
import { gridPaths, valueScale, type PlotBox, type Tick } from "./lineDrawing";
import { Crosshair, Grid, ScrubLayer, ScrubTip, Surface, useScrub, useScrubIndex, XTicks, YTicks, type Scrub } from "./Plot";
import { useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface PaceChartProps {
  /** What was spent on each day so far, day 1 first; the last entry is today (or the last day of a finished period). */
  spent: readonly number[];
  /** The budget for the whole period. */
  budget: number;
  /** Days in the period (30 for November). */
  days: number;
  /** What this person has usually spent by the end of each day (running total, one entry a day). Without it: an even pace. */
  usual?: readonly number[];
  /** The period is over: no words at the end of the line. */
  finished?: boolean;
  height?: number;
  format?: ValueFormat;
  currency?: string;
  /** A day in words for the axis, the tooltip and assistive tech ("Nov 26"). Default: the day's number. */
  dayLabel?: (day: number) => string;
  /** The comparison line's words. Default: "Usual" with `usual`, else "Even pace". */
  paceLabel?: string;
  /** What is measured, for assistive tech ("November budget"). */
  summaryLabel?: string;
  onScrub?: (day: number | null) => void;
  loading?: boolean;
  empty?: boolean | string;
  className?: string;
}

/** The even pace at the end of `day`, and how far the running total is from it. */
export function paceAt(spent: readonly number[], budget: number, days: number, day: number): { total: number; pace: number; gap: number } {
  let total = 0;
  for (let i = 0; i < Math.min(day, spent.length); i++) total += spent[i] || 0;
  const pace = days > 0 ? (budget * Math.min(day, days)) / days : budget;
  return { total, pace, gap: total - pace };
}

/** Below this width the names at the right leave the plot too little room: the comparison is named in the tooltip only. */
const NAMES_FROM = 420;

/** The words beside the end dot, away while another day is being read. */
function Spent({ scrub, x, y, anchor, words, color }: { scrub: Scrub; x: number; y: number; anchor: "start" | "end"; words: string; color: string }) {
  return useScrubIndex(scrub) === null ? (
    <g className="emp-end-dot">
      <circle className="ch-dot" cx={x} cy={y} r={5} fill={color} />
      <text className="ch-tick ch-halo" data-tone="strong" data-sensitive="" x={x + (anchor === "end" ? 5 : 4)} y={y + 24} textAnchor={anchor}>
        {words}
      </text>
    </g>
  ) : null;
}

/**
 * Am I on track this month? The accent line is what has been spent so far, the quiet one is what is usual by that day (or the
 * budget spread evenly), and the dashed line is the budget itself. Every line is named where it ends.
 */
export function PaceChart({ spent, budget, days, usual, finished, height = 220, format = "money", currency, dayLabel = String, paceLabel, summaryLabel = "Spending", onScrub, loading, empty, className }: PaceChartProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const whole = (v: number) => fmt(Math.abs(v) >= 1 ? Math.round(v) : v).replace(/\.00$/, "");
  const other = paceLabel ?? (usual ? "Usual" : "Even pace");
  const run = useMemo(() => {
    const out = new Float64Array(Math.min(days, spent.length));
    let sum = 0;
    for (let i = 0; i < out.length; i++) out[i] = sum += spent[i] || 0;
    return out;
  }, [spent, days]);
  const n = run.length;
  const paceOf = (day: number) => (usual ? (usual[Math.min(usual.length, day) - 1] ?? 0) : (budget * day) / Math.max(1, days));
  const total = n ? run[n - 1] : 0;
  const gap = total - (n ? paceOf(n) : 0);
  const words = Math.abs(gap) < 0.5 ? "right on it" : `${whole(Math.abs(gap))} ${gap > 0 ? "more" : "less"}`;
  const summary = `${summaryLabel}: ${fmt(total)} of ${fmt(budget)} by ${finished ? "the end" : `day ${n}`} of ${days}. ${other} by now: ${fmt(n ? paceOf(n) : 0)}, so ${words}.`;

  const cache = useRef<{ key: unknown[]; out: ReturnType<typeof build> } | null>(null);
  const build = (width: number, ratio: number) => {
    const pace = Float64Array.from({ length: days }, (_, i) => paceOf(i + 1));
    const { domain, ticks } = valueScale([run, pace], { includeZero: true, extra: [budget * 1.04], count: height < 170 ? 3 : 4 });
    const tick = tickFormatter(format, currency, t.privacy);
    const labels = ticks.map(tick);
    const budgetWords = t.privacy ? "Budget" : `Budget ${whole(budget)}`;
    const named = width >= NAMES_FROM;
    const right = named ? Math.ceil(Math.max(labelWidth(budgetWords, t.fontFamily), labelWidth(other, t.fontFamily))) + 14 : 7;
    const box: PlotBox = { x0: axisWidth(labels, t.fontFamily), x1: Math.max(1, width - right), y0: 8, y1: Math.max(16, height - X_AXIS_HEIGHT) };
    const step = days > 1 ? (box.x1 - box.x0) / (days - 1) : 0;
    const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
    const y = (v: number) => box.y1 - (v - domain[0]) * ky;
    const xs = Float64Array.from({ length: days }, (_, i) => box.x0 + i * step);
    const line = track(xs.slice(0, n), run.map(y));
    const at = ticks.map((v, i) => ({ v, at: y(v), label: labels[i] }));
    // Days a week apart, the first and the last at the edges.
    const every = Math.max(1, Math.ceil((labelWidth(dayLabel(days), t.fontFamily) + 24) / (step * 7 || 1))) * 7;
    const marks: Tick[] = [];
    for (let day = 1; day <= days; day += every) if (day === 1 || (days - day) * step > labelWidth(dayLabel(days), t.fontFamily) * 1.5 + 12) marks.push({ at: xs[day - 1], label: dayLabel(day) });
    const yB = y(budget);
    let yP = y(pace[days - 1] ?? 0);
    // The two names keep a line of text between them.
    if (Math.abs(yP - yB) < 16) yP = yP >= yB ? yB + 16 : yB - 16;
    const endX = n ? xs[n - 1] : box.x0;
    const spentWords = `${t.privacy ? "•••" : whole(total)} spent`;
    return {
      box,
      step,
      y,
      ...gridPaths(at, box, ratio),
      yTicks: at,
      days: marks,
      line: n ? linePath(line) : "",
      fill: n > 1 ? areaPath(line, Math.round(y(0) * ratio) / ratio) : "",
      pace: linePath(track(xs, pace.map(y))),
      budget: `M${box.x0} ${crisp(yB, 1, ratio)}H${box.x1}`,
      names: named ? [{ at: yB, label: budgetWords }, { at: yP, label: other }] : [],
      end: { x: endX, y: y(total), words: spentWords, anchor: (endX + labelWidth(spentWords, t.fontFamily) + 8 > width - (named ? right : 0) ? "end" : "start") as "start" | "end" },
    };
  };
  const drawn = (width: number) => {
    const ratio = deviceRatio();
    const key = [run, budget, days, usual, other, width, height, t.fontFamily, t.privacy, format, currency, ratio];
    if (cache.current && cache.current.key.every((k, i) => k === key[i])) return cache.current.out;
    const out = build(width, ratio);
    cache.current = { key, out };
    return out;
  };

  return (
    <ChartFrame
      height={height}
      summary={summary}
      title={summaryLabel}
      loading={loading}
      empty={empty ?? (n === 0 || !(budget > 0) ? "Set a budget to see your pace" : false)}
      className={className}
      table={() => ({ columns: ["Day", "Spent", "So far", other], rows: Array.from(run, (v, i) => [dayLabel(i + 1), fmt(spent[i] || 0), fmt(v), fmt(paceOf(i + 1))]), sensitiveCols: [1, 2, 3] })}
    >
      {(size) => {
        const d = drawn(size.width);
        const at = (i: number) => d.box.x0 + i * d.step;
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              <Grid grid={d.grid} base={d.base} />
              <YTicks ticks={d.yTicks} side="left" box={d.box} width={size.width} />
              <XTicks ticks={d.days} height={size.height} />
              <text className="ch-tick" x={d.box.x1} y={size.height - 5} textAnchor="end">
                {dayLabel(days)}
              </text>
              <path className="ch-limit" d={d.budget} />
              <path className="ch-fill emp-reveal" d={d.fill} fill={t.accent} />
              <path className="ch-line emp-reveal" data-compare="" d={d.pace} stroke={t.compare} />
              <path className="ch-line emp-reveal" d={d.line} stroke={t.accent} />
              {d.names.map((w) => (
                <text key={w.label} className="ch-tick" data-sensitive="" x={d.box.x1 + 12} y={w.at + 4}>
                  {w.label}
                </text>
              ))}
              {n ? <Spent scrub={scrub} x={d.end.x} y={d.end.y} anchor={d.end.anchor} words={d.end.words} color={t.accent} /> : null}
              <Crosshair scrub={scrub} box={d.box} at={at} dots={(i) => [{ y: d.y(run[i]), color: t.accent }]} />
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={d.box}
              count={n}
              find={(px) => (d.step ? Math.round(px / d.step) : 0)}
              label={summaryLabel}
              onIndex={onScrub ? (i) => onScrub(i === null ? null : i + 1) : undefined}
              say={(i) => {
                if (t.privacy) return `${dayLabel(i + 1)}: values hidden`;
                const p = paceOf(i + 1);
                return `${dayLabel(i + 1)}: ${fmt(run[i])} so far, ${fmt(Math.abs(run[i] - p))} ${run[i] > p ? "more" : "less"} than ${other.toLowerCase()}`;
              }}
            />
            <ScrubTip scrub={scrub} box={d.box} width={size.width} at={at}>
              {(i) => (
                <ChartTooltip
                  privacy={t.privacy}
                  title={dayLabel(i + 1)}
                  rows={[
                    { key: "s", label: "Spent", value: fmt(run[i]) },
                    { key: "p", label: other, value: fmt(paceOf(i + 1)), muted: true },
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
