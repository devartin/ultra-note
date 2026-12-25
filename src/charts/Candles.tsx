import {
  AreaSeries, CandlestickSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineSeries, LineStyle,
  type IChartApi, type ISeriesApi, type MouseEventParams, type SeriesType, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { wordsTag } from "@/lib/dates";
import { summarizeSeries } from "./a11y";
import { MASK, valueFormatter, withAlpha, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { vars } from "./vars";
import { AREA, resolveVar, useChartTheme, type ChartTheme } from "./theme";

export interface Ohlcv {
  /** Unix seconds (UTC) or 'YYYY-MM-DD'. */
  time: number | string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type CandleMode = "candles" | "line" | "area";

export interface CandleChartProps {
  data: Ohlcv[];
  mode?: CandleMode;
  /** SMA periods to overlay (default 20/50/200): told apart by their line (solid, dashed, dotted), not by hue. */
  sma?: number[];
  volume?: boolean;
  height?: number;
  format?: ValueFormat;
  currency?: string;
  /** Crosshair readout: the hovered bar or null on leave. */
  onCrosshair?: (bar: Ohlcv | null) => void;
  header?: ReactNode;
  loading?: boolean;
  cached?: boolean | string;
  summaryLabel?: string;
  className?: string;
}

/** The averages, in the order given: the accent, then quiet ink, solid and dashed. `key` draws the same line in the legend. */
const SMA_LINES = [
  { ink: "area", style: LineStyle.Solid, key: "accent" },
  { ink: "textTertiary", style: LineStyle.Solid, key: "solid" },
  { ink: "textTertiary", style: LineStyle.Dashed, key: "dashed" },
] as const;

/** An average by what it is over: "20-day average", or weeks and months where each point of the chart is one. */
export function averageName(data: readonly Pick<Ohlcv, "time">[], period: number): string {
  const at = (t: number | string) => (typeof t === "number" ? t * (t < 1e11 ? 1000 : 1) : Date.parse(t));
  const n = data.length;
  const gap = n > 1 ? (at(data[n - 1].time) - at(data[0].time)) / (n - 1) / 86_400_000 : 1;
  return `${period}-${gap < 4 ? "day" : gap < 15 ? "week" : "month"} average`;
}

/** The theme with the accent as a concrete colour: a canvas cannot read var(). */
type Inks = ChartTheme & { area: string };
const smaLook = (t: Inks, i: number) => {
  const l = SMA_LINES[i % SMA_LINES.length];
  return { color: t[l.ink], lineStyle: l.style, lineWidth: 1 as const };
};

export function sma(data: readonly Ohlcv[], period: number): { time: Time; value: number }[] {
  const out: { time: Time; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i].close;
    if (i >= period) sum -= data[i - period].close;
    if (i >= period - 1) out.push({ time: toTime(data[i].time), value: sum / period });
  }
  return out;
}

function toTime(t: number | string): Time {
  return (typeof t === "number" ? (t as UTCTimestamp) : t) as Time;
}

/** At least this many text heights between two price lines: two or three lines, as the other charts have. */
const LINES_APART = 7.5;
/** Closer to the price tag than this (px), a price on the axis would stand under it. */
const TAG_ROOM = 18;

function chartOptions(t: ChartTheme, fmt: (n: number) => string, floor: number, underTag: (price: number) => boolean) {
  const cross = withAlpha(t.text, 0.3);
  const price = (p: number) => (t.privacy ? MASK : p < floor ? "" : fmt(p));
  return {
    layout: {
      background: { type: ColorType.Solid, color: "transparent" },
      textColor: t.textTertiary,
      fontFamily: t.fontFamily,
      fontSize: 12,
      attributionLogo: false,
    },
    grid: { vertLines: { visible: false }, horzLines: { visible: true, color: t.grid, style: LineStyle.Solid } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.24 }, tickMarkDensity: LINES_APART },
    timeScale: { borderVisible: false, rightOffset: 6, barSpacing: 8, minBarSpacing: 2, fixLeftEdge: true, allowBoldLabels: false },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: { color: cross, style: LineStyle.Solid, width: 1 as const, labelBackgroundColor: t.text },
      horzLine: { color: cross, style: LineStyle.Solid, width: 1 as const, labelBackgroundColor: t.text },
    },
    localization: { locale: wordsTag(), priceFormatter: price, tickmarksPriceFormatter: (all: number[]) => all.map((p) => (underTag(p) ? "" : price(p))) },
    handleScale: { axisPressedMouseMove: { time: true, price: false } },
  };
}

/**
 * lightweight-charts v5 wrapper: transparent layout, quiet 12px text in the UI face, faint level lines, a 1px crosshair. Candles
 * take the muted gain and loss colours; up is outlined and down is filled, so they read without colour too (and with the "one
 * colour" number setting); volume is a quiet row of ink. Theme changes call applyOptions and a resize goes to
 * the library's own observer — the chart is never recreated.
 */
export function CandleChart({ data, mode = "candles", sma: smaPeriods = [20, 50, 200], volume = true, height = 320, format = "money", currency = "USD", onCrosshair, header, loading, cached, summaryLabel = "Price", className }: CandleChartProps) {
  const theme = useChartTheme();
  const fmt = useMemo(() => valueFormatter(format, currency), [format, currency]);
  const host = useRef<HTMLDivElement | null>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<SeriesType> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const smaSeries = useRef<ISeriesApi<"Line">[]>([]);
  const [ready, setReady] = useState(false);
  // The room kept for volume can run the axis below zero: a price that was never negative gets no label there.
  const floor = useMemo(() => (data.every((d) => d.low >= 0) ? 0 : -Infinity), [data]);
  // An index has no volume: no row of empty marks under it.
  const hasVolume = useMemo(() => volume && data.some((d) => (d.volume ?? 0) > 0), [volume, data]);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const t = useMemo<Inks>(() => ({ ...theme, area: el ? resolveVar(el, AREA) : theme.text }), [theme, el]);
  const cb = useRef(onCrosshair);
  cb.current = onCrosshair;
  const byTime = useMemo(() => new Map(data.map((d) => [String(toTime(d.time)), d])), [data]);
  const barsRef = useRef(byTime);
  barsRef.current = byTime;
  const last = useRef<number | undefined>(undefined);
  last.current = data.at(-1)?.close;
  const underTag = useCallback((price: number) => {
    const [at, tag] = [price, last.current].map((p) => (p === undefined ? null : (main.current?.priceToCoordinate(p) ?? null)));
    return at !== null && tag !== null && Math.abs(at - tag) < TAG_ROOM;
  }, []);

  // Create once per host element.
  useEffect(() => {
    if (!el) return;
    host.current = el;
    const c = createChart(el, { ...chartOptions(t, fmt, floor, underTag), autoSize: true });
    chart.current = c;
    const onMove = (p: MouseEventParams<Time>) => {
      if (!cb.current) return;
      if (!p.time || !p.point || p.point.x < 0) return cb.current(null);
      cb.current(barsRef.current.get(String(p.time)) ?? null);
    };
    c.subscribeCrosshairMove(onMove);
    setReady(true);
    return () => {
      c.unsubscribeCrosshairMove(onMove);
      c.remove();
      chart.current = null;
      main.current = null;
      vol.current = null;
      smaSeries.current = [];
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el]);

  // Theme → applyOptions (never recreate).
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    c.applyOptions(chartOptions(t, fmt, floor, underTag));
    if (main.current) main.current.applyOptions(mainOptions(mode, t) as never);
    smaSeries.current.forEach((s, i) => s.applyOptions(smaLook(t, i)));
    if (vol.current) vol.current.setData(volumeData(data, t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, fmt, floor, ready]);

  // Main series by mode.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    if (main.current) {
      c.removeSeries(main.current);
      main.current = null;
    }
    const opts = mainOptions(mode, t);
    if (mode === "candles") {
      const s = c.addSeries(CandlestickSeries, opts as never);
      s.setData(data.map((d) => ({ time: toTime(d.time), open: d.open, high: d.high, low: d.low, close: d.close })));
      main.current = s as unknown as ISeriesApi<SeriesType>;
    } else if (mode === "area") {
      const s = c.addSeries(AreaSeries, opts as never);
      s.setData(data.map((d) => ({ time: toTime(d.time), value: d.close })));
      main.current = s as unknown as ISeriesApi<SeriesType>;
    } else {
      const s = c.addSeries(LineSeries, opts as never);
      s.setData(data.map((d) => ({ time: toTime(d.time), value: d.close })));
      main.current = s as unknown as ISeriesApi<SeriesType>;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, data, ready]);

  // Volume.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    if (!hasVolume) {
      if (vol.current) c.removeSeries(vol.current);
      vol.current = null;
      return;
    }
    if (!vol.current) {
      vol.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
      c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 }, visible: false });
    }
    vol.current.setData(volumeData(data, t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasVolume, data, ready]);

  // SMA overlays.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    smaSeries.current.forEach((s) => c.removeSeries(s));
    smaSeries.current = smaPeriods
      .filter((p) => data.length >= p)
      .map((p, i) => {
        const s = c.addSeries(LineSeries, { ...smaLook(t, i), lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, title: "" });
        s.setData(sma(data, p));
        return s;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [smaPeriods.join(","), data, ready]);

  useEffect(() => {
    chart.current?.timeScale().fitContent();
  }, [data, ready]);

  const summary = summarizeSeries(summaryLabel, data.map((d) => d.close), fmt);
  return (
    <ChartFrame
      height={height}
      summary={summary}
      loading={loading}
      empty={data.length < 2 ? "Not enough price history yet" : false}
      cached={cached}
      header={header}
      className={className}
      footer={
        <div className="ch-legend">
          {mode !== "line" && smaPeriods.length
            ? smaPeriods.map((p, i) => (
                <span key={p}>
                  <i className="ch-legend-line" data-line={SMA_LINES[i % SMA_LINES.length].key} />
                  {averageName(data, p)}
                </span>
              ))
            : null}
          <span className="ch-legend-end">Charts by TradingView Lightweight Charts™</span>
        </div>
      }
    >
      {() => <div ref={setEl} className="ch-canvas emp-fade-enter" style={vars({ "--h": `${height}px` })} />}
    </ChartFrame>
  );
}

function mainOptions(mode: CandleMode, t: Inks) {
  if (mode === "candles") {
    // An up body is paper inside its outline; below about 5px a bar the outline is all there is, which still reads as light.
    return { upColor: t.canvas, borderUpColor: t.gain, wickUpColor: t.gain, downColor: t.loss, borderDownColor: t.loss, wickDownColor: t.loss, borderVisible: true, priceLineColor: t.textTertiary, priceLineStyle: LineStyle.Dotted };
  }
  const line = { lineWidth: 2 as const, priceLineColor: t.textTertiary, priceLineStyle: LineStyle.Dotted, crosshairMarkerRadius: 4, crosshairMarkerBorderColor: t.canvas, crosshairMarkerBackgroundColor: t.area };
  // A flat fill, never a gradient: both stops are the same colour.
  if (mode === "area") return { ...line, lineColor: t.area, topColor: withAlpha(t.area, 0.09), bottomColor: withAlpha(t.area, 0.09) };
  return { ...line, color: t.area };
}

function volumeData(data: readonly Ohlcv[], t: Inks) {
  const ink = withAlpha(t.text, 0.14);
  return data.map((d) => ({ time: toTime(d.time), value: d.volume ?? 0, color: ink }));
}
