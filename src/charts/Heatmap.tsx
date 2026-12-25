import { addDays, format as fmtDate, startOfWeek } from "date-fns";
import { useMemo } from "react";
import { getWeekStart, toDate } from "@/lib/dates";
import { valueFormatter, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { roundRect } from "./geometry";
import { ScrubLayer, ScrubTip, Surface, useScrub, useScrubIndex, vars, type Scrub } from "./Plot";
import { resolveColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

const CELL = 12;
const GAP = 3;
const STEP = CELL + GAP;

export interface HeatmapDay {
  date: string;
  value: number;
}

export interface CalendarHeatmapProps {
  days: HeatmapDay[];
  format?: ValueFormat;
  currency?: string;
  /** Diverging (gain/loss) colouring instead of tones of one colour. */
  diverging?: boolean;
  /** The colour of the thing shown (a habit's): a stored name or any CSS colour. Default: the accent. */
  color?: string;
  /** Label for values in tooltips ("Spent", "Completed"). */
  valueLabel?: string;
  summaryLabel?: string;
  loading?: boolean;
  className?: string;
}

/** Level 0..5 from quantiles of the non-zero values. */
function levels(values: number[]): (v: number) => number {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return () => 0;
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))]);
  return (v) => (v <= 0 ? 0 : 1 + q.filter((x) => v > x).length);
}

/** The tone of a cell: "0" nothing, "1".."5" the colour from pale to full, "g1".."g3" gain, "l1".."l3" loss. */
function toneOf(values: number[], diverging: boolean | undefined): (v: number) => string {
  if (!diverging) {
    const level = levels(values);
    return (v) => String(level(v));
  }
  const max = Math.max(1e-9, ...values.map(Math.abs));
  return (v) => {
    const x = Math.abs(v) / max;
    return Math.abs(v) < 1e-9 ? "0" : `${v > 0 ? "g" : "l"}${x > 0.66 ? 3 : x > 0.33 ? 2 : 1}`;
  };
}

const cell = (x: number, y: number, size: number) => roundRect(x, y, size, size, 3);

/** One path per tone, so a year of days is at most seven elements. */
function Tones({ paths }: { paths: ReadonlyMap<string, string> }) {
  return (
    <>
      {[...paths].map(([tone, d]) => (
        <path key={tone} className="ch-cell emp-pop-enter" data-tone={tone} d={d} />
      ))}
    </>
  );
}

function CellOutline({ scrub, at, size }: { scrub: Scrub; at: (i: number) => { x: number; y: number } | null; size: number }) {
  const i = useScrubIndex(scrub);
  const p = i === null ? null : at(i);
  return p ? <rect className="ch-tile-on" x={p.x - 1} y={p.y - 1} width={size + 2} height={size + 2} rx={4} /> : null;
}

/** Calendar heatmap: 12px cells in tones of one colour, or gain and loss. Arrow keys move day by day and week by week. */
export function CalendarHeatmap({ days, format = "money", currency, diverging, color, valueLabel = "Value", summaryLabel = "Daily activity", loading, className }: CalendarHeatmapProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const LEFT = 28;
  const TOP = 18;

  const model = useMemo(() => {
    if (!days.length) return null;
    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
    const map = new Map(sorted.map((d) => [d.date, d.value]));
    const first = startOfWeek(toDate(sorted[0].date), { weekStartsOn: getWeekStart() });
    const last = toDate(sorted[sorted.length - 1].date);
    const cells: { date: Date; value: number | null; x: number; y: number }[] = [];
    const months: { col: number; label: string }[] = [];
    let prevMonth = -1;
    for (let d = first, i = 0; d <= last; d = addDays(d, 1), i++) {
      const col = Math.floor(i / 7);
      const row = i % 7;
      cells.push({ date: d, value: map.get(fmtDate(d, "yyyy-MM-dd")) ?? null, x: LEFT + col * STEP, y: TOP + row * STEP });
      if (row === 0 && d.getMonth() !== prevMonth) {
        const prev = months[months.length - 1];
        if (prev && col - prev.col < 3) months.pop();
        months.push({ col, label: fmtDate(d, "MMM") });
        prevMonth = d.getMonth();
      }
    }
    const tone = toneOf(cells.map((c) => c.value ?? 0), diverging);
    const paths = new Map<string, string>();
    for (const c of cells) if (c.value !== null) paths.set(tone(c.value), (paths.get(tone(c.value)) ?? "") + cell(c.x, c.y, CELL));
    return { cells, cols: Math.ceil(cells.length / 7), months, paths };
  }, [days, diverging]);

  const width = model ? LEFT + model.cols * STEP : 0;
  const height = TOP + 7 * STEP;
  const total = days.reduce((s, d) => s + d.value, 0);
  const at = (i: number) => model?.cells[i] ?? null;
  const say = (v: number | null) => (v === null ? "—" : fmt(v));

  return (
    <ChartFrame height={height + 8} summary={`${summaryLabel}: ${days.length} days, total ${fmt(total)}.`} title={summaryLabel} loading={loading} empty={days.length === 0} className={className} table={() => ({ columns: ["Date", valueLabel], rows: days.map((d) => [d.date, fmt(d.value)]), sensitiveCols: [1] })}>
      {() =>
        model ? (
          <div className="ch-scroll" style={vars({ "--w": `${width}px`, "--c": resolveColor(color) })}>
            <div className="ch-plot ch-fixed">
              <Surface width={width} height={height}>
                {model.months.map((m) => (
                  <text key={`${m.col}-${m.label}`} className="ch-tick" x={LEFT + m.col * STEP} y={12}>
                    {m.label}
                  </text>
                ))}
                {[1, 3, 5].map((r) => (
                  <text key={r} className="ch-tick" x={0} y={TOP + r * STEP + CELL - 2}>
                    {fmtDate(addDays(model.cells[0].date, r), "EEE")}
                  </text>
                ))}
                <Tones paths={model.paths} />
                <CellOutline scrub={scrub} at={at} size={CELL} />
              </Surface>
              <ScrubLayer
                scrub={scrub}
                box={{ x0: LEFT, x1: width, y0: TOP, y1: height }}
                count={model.cells.length}
                down={1}
                across={7}
                find={(px, py) => Math.min(model.cols - 1, Math.floor(px / STEP)) * 7 + Math.min(6, Math.floor(py / STEP))}
                label={summaryLabel}
                say={(i) => `${fmtDate(model.cells[i].date, "EEEE, MMMM d")}: ${t.privacy ? "value hidden" : say(model.cells[i].value)}`}
              />
              <ScrubTip scrub={scrub} box={{ x0: 0, x1: width, y0: 0, y1: height }} width={width} at={(i) => model.cells[i].x + CELL / 2} top={(i) => Math.max(0, model.cells[i].y - 24)}>
                {(i) => <ChartTooltip privacy={t.privacy} title={fmtDate(model.cells[i].date, "EEE, MMM d, yyyy")} rows={[{ key: "v", label: valueLabel, value: say(model.cells[i].value) }]} />}
              </ScrubTip>
            </div>
          </div>
        ) : null
      }
    </ChartFrame>
  );
}

export interface MatrixHeatmapProps {
  rows: string[];
  cols: string[];
  /** values[r][c] */
  values: number[][];
  format?: ValueFormat;
  currency?: string;
  diverging?: boolean;
  summaryLabel?: string;
  className?: string;
}

/** Matrix heatmap (category × month, correlation): the same cells with labelled axes. */
export function MatrixHeatmap({ rows, cols, values, format = "money", currency, diverging, summaryLabel = "Heatmap", className }: MatrixHeatmapProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const C = 22;
  const S = C + GAP;
  const LEFT = 96;
  const TOP = 18;
  const w = LEFT + cols.length * S;
  const h = TOP + rows.length * S;
  const n = cols.length;
  const paths = useMemo(() => {
    const tone = toneOf(values.flat(), diverging);
    const out = new Map<string, string>();
    values.forEach((r, i) => r.forEach((v, j) => out.set(tone(v), (out.get(tone(v)) ?? "") + cell(LEFT + j * S, TOP + i * S, C))));
    return out;
  }, [values, diverging, S]);
  const at = (i: number) => (n ? { x: LEFT + (i % n) * S, y: TOP + Math.floor(i / n) * S } : null);
  const v = (i: number) => values[Math.floor(i / n)]?.[i % n] ?? 0;
  return (
    <ChartFrame height={h} summary={`${summaryLabel}: ${rows.length} rows by ${cols.length} columns.`} title={summaryLabel} empty={!rows.length || !n} className={className} table={() => ({ columns: ["", ...cols], rows: rows.map((r, i) => [r, ...values[i].map((x) => fmt(x))]), sensitiveCols: cols.map((_, i) => i + 1) })}>
      {() => (
        <div className="ch-scroll" style={vars({ "--w": `${w}px` })}>
          <div className="ch-plot ch-fixed">
            <Surface width={w} height={h}>
              {cols.map((c, j) => (
                <text key={c} className="ch-tick" x={LEFT + j * S + C / 2} y={12} textAnchor="middle">
                  {c}
                </text>
              ))}
              {rows.map((r, i) => (
                <text key={r} className="ch-tick" data-tone="secondary" x={LEFT - 8} y={TOP + i * S + C / 2 + 4} textAnchor="end">
                  {r}
                </text>
              ))}
              <Tones paths={paths} />
              <CellOutline scrub={scrub} at={at} size={C} />
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={{ x0: LEFT, x1: w, y0: TOP, y1: h }}
              count={rows.length * n}
              start={0}
              down={n}
              find={(px, py) => Math.min(rows.length - 1, Math.floor(py / S)) * n + Math.min(n - 1, Math.floor(px / S))}
              label={summaryLabel}
              say={(i) => `${rows[Math.floor(i / n)]}, ${cols[i % n]}: ${t.privacy ? "value hidden" : fmt(v(i))}`}
            />
            <ScrubTip scrub={scrub} box={{ x0: 0, x1: w, y0: 0, y1: h }} width={w} at={(i) => (at(i)?.x ?? 0) + C / 2} top={(i) => Math.max(0, (at(i)?.y ?? 0) - 16)}>
              {(i) => <ChartTooltip privacy={t.privacy} title={`${rows[Math.floor(i / n)]}, ${cols[i % n]}`} rows={[{ key: "v", label: "Value", value: fmt(v(i)) }]} />}
            </ScrubTip>
          </div>
        </div>
      )}
    </ChartFrame>
  );
}
