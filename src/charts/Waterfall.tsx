import { useMemo, useRef } from "react";
import { axisWidth, fitLabel, tickFormatter, valueFormatter, X_AXIS_HEIGHT, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { barPath, crisp, deviceRatio } from "./geometry";
import { gridPaths, TOP, valueScale, type PlotBox } from "./lineDrawing";
import { Grid, ScrubLayer, ScrubTip, Surface, useScrub, vars, XTicks, YTicks } from "./Plot";
import { useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface WaterfallStep {
  label: string;
  /** Delta for steps; ignored for totals (computed). */
  value: number;
  /** Render a total bar from zero to the running sum. */
  total?: boolean;
}

export interface WaterfallProps {
  steps: WaterfallStep[];
  height?: number;
  format?: ValueFormat;
  currency?: string;
  /** Up is bad (expense bridges). */
  invert?: boolean;
  summaryLabel?: string;
  loading?: boolean;
  className?: string;
}

interface Row {
  label: string;
  /** Where the step starts and ends, in values. */
  start: number;
  end: number;
  delta: number;
  total: boolean;
}

/** Waterfall / bridge chart: floating steps in the gain and loss colours (each is a change), totals in quiet ink, hairlines between. */
export function Waterfall({ steps, height = 240, format = "money", currency, invert, summaryLabel = "Waterfall", loading, className }: WaterfallProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const rows: Row[] = useMemo(() => {
    let run = 0;
    return steps.map((s) => {
      if (s.total) return { label: s.label, start: 0, end: run, delta: run, total: true };
      const start = run;
      run += s.value;
      return { label: s.label, start, end: run, delta: s.value, total: false };
    });
  }, [steps]);
  const summary = `${summaryLabel}: ${rows.map((r) => `${r.label} ${r.total ? "" : r.delta >= 0 ? "+" : "−"}${fmt(Math.abs(r.delta))}`).join(", ")}.`;
  const good = (r: Row) => r.delta >= 0 !== !!invert;

  const cache = useRef<{ key: unknown[]; out: ReturnType<typeof build> } | null>(null);
  const build = (width: number, ratio: number) => {
    const { domain, ticks } = valueScale([Float64Array.from(rows.flatMap((r) => [r.start, r.end]))], { includeZero: true, count: height < 140 ? 3 : 4 });
    const labels = ticks.map(tickFormatter(format, currency, t.privacy));
    const box: PlotBox = { x0: axisWidth(labels, t.fontFamily), x1: width, y0: TOP, y1: Math.max(TOP + 1, height - X_AXIS_HEIGHT) };
    const band = (box.x1 - box.x0) / Math.max(1, rows.length);
    const ky = (box.y1 - box.y0) / (domain[1] - domain[0] || 1);
    const y = (v: number) => box.y1 - (v - domain[0]) * ky;
    const w = Math.max(2, Math.min(36, band * 0.64));
    const left = (i: number) => box.x0 + i * band + (band - w) / 2;
    return {
      box,
      band,
      ...gridPaths(ticks.map((v) => ({ v, at: y(v) })), box, ratio),
      // A step floats, so both its ends are soft; a total stands on the line.
      bars: rows.map((r, i) => barPath([{ x: left(i), y: Math.min(y(r.start), y(r.end)), w, h: Math.abs(y(r.end) - y(r.start)), up: 3, down: r.start === 0 ? 0 : 3 }], ratio)),
      links: rows.slice(1).map((_, i) => `M${left(i) + w} ${crisp(y(rows[i].end), 1, ratio)}H${left(i + 1)}`).join(""),
      yTicks: ticks.map((v, i) => ({ at: y(v), label: labels[i] })),
      xTicks: rows.map((r, i) => ({ at: box.x0 + (i + 0.5) * band, label: fitLabel(r.label, band - 6, t.fontFamily) })),
    };
  };
  const drawn = (width: number) => {
    const ratio = deviceRatio();
    const key = [rows, width, height, t.fontFamily, t.privacy, format, currency, ratio];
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
      empty={steps.length === 0}
      className={className}
      table={() => ({ columns: ["Step", "Change", "Running total"], rows: rows.map((r) => [r.label, r.total ? "—" : fmt(r.delta), fmt(r.end)]), sensitiveCols: [1, 2] })}
    >
      {(size) => {
        const d = drawn(size.width);
        return (
          <div className="ch-plot recharts-wrapper">
            <Surface width={size.width} height={size.height}>
              <Grid grid={d.grid} base={d.base} />
              <XTicks ticks={d.xTicks} height={size.height} anchor="middle" />
              <YTicks ticks={d.yTicks} side="left" box={d.box} width={size.width} />
              <path className="ch-link emp-fade-enter" d={d.links} />
              {rows.map((r, i) => (
                <path key={i} className="recharts-bar-rectangle emp-grow" style={vars({ "--i": i })} d={d.bars[i]} fill={r.total ? "var(--ch-quiet)" : good(r) ? t.gain : t.loss} />
              ))}
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={d.box}
              count={rows.length}
              start={0}
              find={(px) => Math.floor(px / d.band)}
              label={summaryLabel}
              say={(i) => (t.privacy ? `${rows[i].label}: values hidden` : `${rows[i].label}: ${rows[i].total ? "total" : `${rows[i].delta >= 0 ? "up" : "down"} ${fmt(Math.abs(rows[i].delta))}, running total`} ${fmt(rows[i].end)}`)}
            />
            <ScrubTip scrub={scrub} box={d.box} width={size.width} at={(i) => d.box.x0 + (i + 0.5) * d.band}>
              {(i) => (
                <ChartTooltip
                  privacy={t.privacy}
                  title={rows[i].label}
                  rows={[
                    ...(rows[i].total ? [] : [{ key: "d", label: "Change", value: (rows[i].delta >= 0 ? "+" : "") + fmt(rows[i].delta), color: good(rows[i]) ? t.gain : t.loss }]),
                    { key: "e", label: rows[i].total ? "Total" : "Running total", value: fmt(rows[i].end) },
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
