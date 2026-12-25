/**
 * Price chart for a symbol (§13.5 candlesticks, calm plan D): the ranges in sight, everything else behind one Chart menu
 * (line, area or candles; the 20, 50 and 200-day averages; volume), which stays open while you tick. The day's open, high,
 * low and close show while you point at the chart, and always with candles. What was chosen last is what the next chart
 * opens with (kv `ui.portfolio`, `chart`).
 */
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { SymbolKey } from "@/backend/types";
import { CandleChart as LwCandles, type CandleMode, type Ohlcv } from "@/charts/Candles";
import { Delta } from "@/ui/Delta";
import { Button } from "@/ui/Button";
import { Menu, MenuCheckboxItem, MenuContent, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { Segmented } from "@/ui/Segmented";
import { dayText } from "@/lib/dates";
import { baseCurrency } from "../finance/shared/currency";
import { kvIo } from "../finance/shared/statements";
import { createVaultKv } from "../finance/shared/vaultKv";
import { listen } from "@/backend";
import { type ChartRange, useBars } from "./data";
import { chartFormat, quotePrice } from "./QuoteTile";

/** How charts were left. */
interface ChartLook {
  mode: CandleMode;
  smas: number[];
  volume: boolean;
}
const AVERAGES = [20, 50, 200];
const looks = createVaultKv<ChartLook>(
  "ui.portfolio",
  (raw) => {
    const v = raw as Partial<ChartLook> | null;
    if (!v || !["line", "area", "candles"].includes(String(v.mode))) return null;
    return { mode: v.mode as CandleMode, smas: (Array.isArray(v.smas) ? v.smas : []).filter((n) => AVERAGES.includes(n)), volume: v.volume !== false };
  },
  kvIo,
);
listen("vault:locked", () => looks.getState().reset());

const WORDS: Record<ChartRange, string> = { "1m": "in a month", "3m": "in 3 months", "6m": "in 6 months", ytd: "this year", "1y": "in a year", "5y": "in 5 years" };
const RANGES: { value: ChartRange; label: string }[] = [
  { value: "1m", label: "1M" },
  { value: "3m", label: "3M" },
  { value: "6m", label: "6M" },
  { value: "ytd", label: "YTD" },
  { value: "1y", label: "1Y" },
  { value: "5y", label: "5Y" },
];

export interface PriceChartProps {
  symbol: SymbolKey;
  currency?: string;
  height?: number;
  defaultRange?: ChartRange;
  defaultMode?: CandleMode;
  /** Start with the 20 and 50-day averages (setup said "Advanced"), until something else is chosen. */
  indicators?: boolean;
  onRangeChange?: (r: ChartRange, bars: Ohlcv[]) => void;
  /** No prices can be loaded (the page's availability check): say so instead of waiting on the request. */
  unavailable?: "offline" | "unavailable";
  /**
   * The page has waited a moment for prices without any (`useMarketAvailability().waiting`): while the bars are still
   * on their way, say so plainly instead of showing a loading placeholder for the backend's whole deadline.
   */
  waiting?: boolean;
}

export default function PriceChart({ symbol, currency = baseCurrency(), height = 340, defaultRange = "6m", defaultMode = "line", indicators = true, unavailable, waiting }: PriceChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const kept = looks((s) => s.values.chart);
  useEffect(() => void looks.getState().load("chart"), []);
  const look: ChartLook = kept ?? { mode: defaultMode, smas: indicators && defaultMode === "candles" ? [20, 50] : [], volume: true };
  const { mode, smas } = look;
  const keep = (next: Partial<ChartLook>) => void looks.getState().put("chart", { ...look, ...next });
  const [hover, setHover] = useState<Ohlcv | null>(null);
  const { bars, stale, loading, error, failure } = useBars(symbol, range);
  const first = bars[0];
  const shown = hover ?? bars[bars.length - 1];
  const change = shown && first ? shown.close - first.open : 0;
  const changePct = first && first.open ? change / first.open : 0;
  const price = (v: number) => quotePrice(symbol, v, currency);
  const format = useMemo(() => chartFormat(symbol), [symbol]);
  const header = (
    <div className="mk-chart-head">
      <Segmented value={range} onValueChange={setRange} aria-label="Range" options={RANGES} />
      <div className="mk-ohlc tabular" aria-live="off">
        {shown && (hover || mode === "candles") ? (
          <>
            {hover ? <b>{dayText(new Date(Number(hover.time) * 1000), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</b> : null}
            <span>
              <i>Open</i>
              {price(shown.open)}
            </span>
            <span>
              <i>High</i>
              {price(shown.high)}
            </span>
            <span>
              <i>Low</i>
              {price(shown.low)}
            </span>
            <span>
              <i>Close</i>
              {price(shown.close)}
            </span>
          </>
        ) : shown && first ? (
          <Delta percent={changePct} label={WORDS[range]} />
        ) : null}
      </div>
      <Menu>
        <MenuTrigger asChild>
          <Button size="sm" variant="ghost" iconRight={ChevronDown}>
            Chart
          </Button>
        </MenuTrigger>
        <MenuContent align="end" width={200}>
          {(
            [
              ["line", "Line"],
              ["area", "Area"],
              ["candles", "Candles"],
            ] as const
          ).map(([v, label]) => (
            <MenuCheckboxItem key={v} checked={mode === v} onCheckedChange={() => keep({ mode: v })}>
              {label}
            </MenuCheckboxItem>
          ))}
          <MenuSeparator />
          {AVERAGES.map((n) => (
            <MenuCheckboxItem key={n} checked={smas.includes(n)} onCheckedChange={() => keep({ smas: smas.includes(n) ? smas.filter((x) => x !== n) : [...smas, n].sort((a, b) => a - b), ...(mode === "line" && !smas.includes(n) ? { mode: "area" as const } : {}) })}>
              {n}-day average
            </MenuCheckboxItem>
          ))}
          <MenuSeparator />
          <MenuCheckboxItem checked={look.volume} onCheckedChange={() => keep({ volume: !look.volume })}>
            Volume
          </MenuCheckboxItem>
        </MenuContent>
      </Menu>
    </div>
  );
  // The chart draws averages over an area or candles; a plain line stays plain.
  const sma = useMemo(() => (mode !== "line" ? smas : []), [mode, smas]);
  // No cached bars and none can be fetched (or the fetch failed): a plain explanation, not a loading block or
  // "not enough history". Only a failed connection asks to check it (the Markets page then says prices aren't
  // available as well, `useMarketNet`); providers paused after failing several times say so (on Markets the page then
  // says prices aren't available, the same words as a failed connection); a provider without this symbol's history
  // says just that.
  const note =
    !bars.length && (unavailable || (error && !loading))
      ? {
          title: "No price history to show",
          body:
            (unavailable ?? failure) === "offline"
              ? "Offline mode is on, so no prices are loaded. Turn it off in Settings, Privacy & security."
              : unavailable || failure === "network"
                ? "Prices couldn’t be loaded. Check your connection and try again."
                : failure === "paused"
                  ? "The price providers failed several times in a row, so Ultranote is waiting a few minutes before asking them again."
                  : "The price providers didn’t send a history for this symbol. Try again in a few minutes.",
        }
      : !bars.length && loading && waiting
        ? { title: "No prices yet", body: "Still waiting for the price providers. A slow connection can take a few seconds." }
        : null;
  if (note) {
    return (
      <div className="mk-chart-empty well flex flex-col items-center justify-center gap-1 rounded-[12px] px-6 text-center" style={{ height }} role="status" data-static="">
        <span className="text-body font-medium text-primary">{note.title}</span>
        <span className="max-w-[420px] text-body-sm text-secondary">{note.body}</span>
      </div>
    );
  }
  return <LwCandles data={bars} mode={mode} sma={sma} volume={look.volume} height={height} currency={currency} format={format} onCrosshair={setHover} header={header} loading={loading && !bars.length} cached={stale ? "Offline, earlier prices" : false} summaryLabel={`${symbol} price`} />;
}
