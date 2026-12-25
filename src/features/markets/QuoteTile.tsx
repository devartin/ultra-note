/** One quote line (watchlists, doc blocks): name and ticker, price and move; a small chart when it is asked for. */
import type { Quote, SymbolKey } from "@/backend/types";
import { Sparkline } from "@/charts/Sparkline";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { useMarket, useQuote } from "@/stores/market";
import type { RowProps } from "@/ui/lists/useRowKeys";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { PriceFlash } from "@/ui/PriceFlash";
import { Skeleton } from "@/ui/Skeleton";
import { fmtPct, fmtPrice } from "../finance/shared/format";
import { Signed } from "../finance/shared/ui";
import { isMoneyPrice, ticker, useSparkline, useSymbolInfo } from "./data";

/** No price can be shown: none can be loaded at all (`unavailable`), or the last request had none for this symbol. */
function useNoPrice(symbol: SymbolKey, unavailable?: boolean): boolean {
  return useMarket((s) => !!s.missing[symbol]) || !!unavailable;
}

/** A price as its kind is written: "$283.62", an index as "6,201.07", a currency pair as "1.0768". */
export function quotePrice(symbol: SymbolKey, price: number, currency?: string): string {
  if (isMoneyPrice(symbol)) return fmtPrice(price, currency);
  const digits = symbol.endsWith(":FX") ? 4 : 2;
  return formatNumber(price, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** How a chart of `symbol` writes its scale: undefined leaves the chart's own money format, which an index and a pair must not have. */
export function chartFormat(symbol: SymbolKey): ((n: number) => string) | undefined {
  if (isMoneyPrice(symbol)) return undefined;
  return symbol.endsWith(":FX") ? (n) => quotePrice(symbol, n) : (n) => formatNumber(n, { maximumFractionDigits: Math.abs(n) < 1000 ? 2 : 0 });
}

function Spark({ symbol }: { symbol: SymbolKey }) {
  const spark = useSparkline(symbol);
  return <span className="mk-spark">{spark.length > 1 ? <Sparkline data={spark} height={22} endDot={false} aria-label={`${ticker(symbol)}, last month`} /> : null}</span>;
}

export function QuoteRow({ symbol, q, onClick, selected, trailing, unavailable, chart = true, mark, row }: { symbol: SymbolKey; q?: Quote; onClick?: () => void; selected?: boolean; trailing?: React.ReactNode; unavailable?: boolean; /** The small chart of the last month. */ chart?: boolean; /** Beside the name: an alert is set. */ mark?: React.ReactNode; row?: RowProps }) {
  const none = useNoPrice(symbol, unavailable);
  const live = useQuote(symbol);
  const quote = q ?? live;
  const info = useSymbolInfo(symbol);
  return (
    <div role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} className={cn("mk-row", selected && "is-selected")} aria-pressed={onClick ? !!selected : undefined} onClick={onClick} onKeyDown={row ? undefined : (e) => onClick && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick())} {...row}>
      <span className="mk-row-main">
        <span className="mk-row-name">
          <span className="truncate">{info?.name ?? ticker(symbol)}</span>
          {mark}
        </span>
        {/* A symbol nobody has named yet is its own name: said once. */}
        {info?.name && info.name !== ticker(symbol) ? <span className="mk-row-ticker">{ticker(symbol)}</span> : null}
      </span>
      {chart ? <Spark symbol={symbol} /> : null}
      <span className="mk-row-fig">
        {quote ? (
          <>
            <span className="mk-row-price">
              <PriceFlash value={quote.price} symbol={symbol}>
                <RollingNumber value={quote.price} format={(n) => quotePrice(symbol, n, quote.currency)} countUp={false} />
              </PriceFlash>
            </span>
            <Signed value={quote.changePct} className="mk-row-move">
              {fmtPct(quote.changePct, 2, true)}
            </Signed>
          </>
        ) : none ? (
          <span className="mk-row-ticker">No price</span>
        ) : (
          <Skeleton width={70} height={12} />
        )}
      </span>
      {trailing}
    </div>
  );
}
