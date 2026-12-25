import { useMemo, useRef, type ReactNode } from "react";
import { axisWidth, tickFormatter, valueFormatter, X_AXIS_HEIGHT, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { crisp, deviceRatio, linePath, track } from "./geometry";
import { gridPaths, labelTicks, TOP, valueScale, type PlotBox } from "./lineDrawing";
import { Crosshair, Grid, ScrubLayer, ScrubTip, Surface, useScrub, XTicks, YTicks } from "./Plot";
import { useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface FanPoint {
  x: string | number;
  /** Historical actual (solid line). */
  actual?: number;
  p10?: number;
  p25?: number;
  p50?: number;
  p75?: number;
  p90?: number;
}

export interface FanChartProps {
  data: FanPoint[];
  height?: number;
  format?: ValueFormat;
  currency?: string;
  xFormat?: (v: unknown) => string;
  /** Goal / target line. */
  target?: { value: number; label: string };
  summaryLabel?: string;
  /** The bands fade in after the median when the chart first scrolls into view. Off under reduced motion. */
  reveal?: boolean;
  loading?: boolean;
  header?: ReactNode;
  className?: string;
}

type Key = "actual" | "p10" | "p25" | "p50" | "p75" | "p90";
const KEYS: readonly Key[] = ["actual", "p10", "p25", "p50", "p75", "p90"];

/**
 * Projection (docs/design/LOOK.md §6): what happened is the accent line; what may happen is two flat bands of the same colour,
 * the wide range paler than the likely one, around a dashed median. A quiet line between the two is today.
 */
export function FanChart({ data, height = 260, format = "money", currency, xFormat = (v) => String(v), target, summaryLabel = "Projection", reveal, loading, header, className }: FanChartProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const live = useRef(xFormat);
  live.current = xFormat;
  const cols = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, Float64Array.from(data, (d) => d[k] ?? NaN)])) as Record<Key, Float64Array>, [data]);
  const lastActual = useMemo(() => data.reduce((m, d, i) => (d.actual !== undefined ? i : m), -1), [data]);
  const projected = useMemo(() => data.some((d) => d.p50 !== undefined), [data]);
  const lastProj = data[data.length - 1];
  const summary = `${summaryLabel}: from ${lastActual >= 0 ? fmt(data[lastActual].actual ?? 0) : "—"} today to a median of ${fmt(lastProj?.p50 ?? 0)} (range ${fmt(lastProj?.p10 ?? 0)} to ${fmt(lastProj?.p90 ?? 0)}) by ${xFormat(lastProj?.x)}.`;
  const goal = target?.value;

  const cache = useRef<{ key: unknown[]; out: ReturnType<typeof build> } | null>(null);
  const build = (width: number, ratio: number) => {
    const { domain, ticks } = valueScale(KEYS.map((k) => cols[k]), { count: height < 140 ? 3 : 4, extra: goal === undefined ? undefined : [goal] });
    const tf = tickFormatter(format, currency, t.privacy);
    const labels = ticks.map(tf);
    const box: PlotBox = { x0: 0, x1: Math.max(1, width - axisWidth(labels, t.fontFamily)), y0: TOP, y1: Math.max(TOP + 1, height - X_AXIS_HEIGHT) };
    const step = data.length > 1 ? (box.x1 - box.x0) / (data.length - 1) : 0;
    const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
    const y = (v: number) => box.y1 - (v - domain[0]) * ky;
    const xs = Float64Array.from(data, (_, i) => box.x0 + i * step);
    const line = (k: Key) => track(xs, cols[k].map(y), "monotoneX");
    // One shape: along the upper edge, then back along the lower one.
    const band = (hi: Key, lo: Key) => {
      const ok: number[] = [];
      for (let i = 0; i < data.length; i++) if (cols[hi][i] === cols[hi][i] && cols[lo][i] === cols[lo][i]) ok.push(i);
      if (ok.length < 2) return "";
      const edge = (k: Key, order: readonly number[]) => linePath(track(Float64Array.from(order, (i) => xs[i]), Float64Array.from(order, (i) => y(cols[k][i])), "linear"));
      return `${edge(hi, ok)}${edge(lo, [...ok].reverse()).replace("M", "L")}z`;
    };
    return {
      box,
      step,
      y,
      ...gridPaths(ticks.map((v) => ({ v, at: y(v) })), box, ratio),
      yTicks: ticks.map((v, i) => ({ at: y(v), label: labels[i] })),
      xTicks: labelTicks(data.length, (i) => live.current(data[i].x), (i) => box.x0 + i * step, width, t.fontFamily),
      outer: projected ? band("p90", "p10") : "",
      inner: projected ? band("p75", "p25") : "",
      median: linePath(line("p50")),
      actual: linePath(line("actual")),
      goalY: goal === undefined ? null : crisp(y(goal), 1, ratio),
    };
  };
  const drawn = (width: number) => {
    const ratio = deviceRatio();
    const key = [data, width, height, t.fontFamily, t.privacy, format, currency, goal, ratio];
    if (cache.current && cache.current.key.every((k, i) => k === key[i])) return cache.current.out;
    const out = build(width, ratio);
    cache.current = { key, out };
    return out;
  };
  const rowsAt = (d: FanPoint) => [
    ...(d.actual !== undefined ? [{ key: "a", label: "Actual", value: fmt(d.actual), color: t.accent }] : []),
    ...(d.p50 !== undefined ? [{ key: "m", label: "Median", value: fmt(d.p50), color: t.accent, dashed: true }] : []),
    ...(d.p90 !== undefined ? [{ key: "h", label: "Optimistic (p90)", value: fmt(d.p90), muted: true }] : []),
    ...(d.p10 !== undefined ? [{ key: "l", label: "Cautious (p10)", value: fmt(d.p10), muted: true }] : []),
  ];

  return (
    <ChartFrame
      height={height}
      summary={summary}
      loading={loading}
      empty={data.length < 2}
      header={header}
      className={className ? `${className}${reveal ? " emp-fan-reveal" : ""}` : reveal ? "emp-fan-reveal" : undefined}
      title={summaryLabel}
      table={() => ({ columns: ["Period", "Actual", "P10", "Median", "P90"], rows: data.map((d) => [xFormat(d.x), d.actual !== undefined ? fmt(d.actual) : "—", d.p10 !== undefined ? fmt(d.p10) : "—", d.p50 !== undefined ? fmt(d.p50) : "—", d.p90 !== undefined ? fmt(d.p90) : "—"]), sensitiveCols: [1, 2, 3, 4] })}
    >
      {(size) => {
        const d = drawn(size.width);
        const at = (i: number) => d.box.x0 + i * d.step;
        const today = lastActual >= 0 && projected ? Math.floor(at(lastActual)) : null;
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              <Grid grid={d.grid} base={d.base} />
              <XTicks ticks={d.xTicks} height={size.height} />
              <YTicks ticks={d.yTicks} side="right" box={d.box} width={size.width} />
              <g className="recharts-area emp-fan-band emp-fan-outer">
                <path className="recharts-area-area ch-fan-outer" d={d.outer} />
              </g>
              <g className="recharts-area emp-fan-band emp-fan-inner">
                <path className="recharts-area-area ch-fan-inner" d={d.inner} />
              </g>
              {d.goalY !== null && target ? (
                <>
                  <path className="ch-limit" d={`M${d.box.x0} ${d.goalY}H${d.box.x1}`} />
                  <text className="ch-tick ch-halo" data-tone="secondary" x={d.box.x0} y={d.goalY - 6}>
                    {target.label}
                  </text>
                </>
              ) : null}
              {today !== null ? <path className="ch-today" d={`M${today + 0.5} ${d.box.y0 - 4}V${d.box.y1}`} /> : null}
              <path className="ch-line recharts-line" d={d.median} data-dashed="" stroke={t.accent} />
              <path className="ch-line recharts-line" d={d.actual} stroke={t.accent} />
              {today !== null ? (
                <text className="ch-tick ch-halo" data-tone="strong" x={today + (today > d.box.x1 - 40 ? -6 : 6)} y={d.box.y0 + 5} textAnchor={today > d.box.x1 - 40 ? "end" : "start"}>
                  Today
                </text>
              ) : null}
              <Crosshair scrub={scrub} box={d.box} at={at} dots={(i) => [{ y: d.y(data[i].actual ?? data[i].p50 ?? NaN), color: t.accent }]} />
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={d.box}
              count={data.length}
              start={Math.max(0, lastActual)}
              find={(px) => (d.step ? Math.round(px / d.step) : 0)}
              label={summaryLabel}
              say={(i) => (t.privacy ? `${xFormat(data[i].x)}: values hidden` : `${xFormat(data[i].x)}: ${rowsAt(data[i]).map((r) => `${r.label} ${r.value}`).join(", ")}`)}
            />
            <ScrubTip scrub={scrub} box={d.box} width={size.width} at={at}>
              {(i) => <ChartTooltip privacy={t.privacy} title={xFormat(data[i].x)} rows={rowsAt(data[i])} />}
            </ScrubTip>
          </div>
        );
      }}
    </ChartFrame>
  );
}
