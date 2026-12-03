/**
 * Markets (§17.2): index strip, watchlists with live quotes, a symbol page with the price chart, key stats,
 * 52-week range, your position (from Investments) and alerts. Only ticker symbols ever leave the device. Desktop
 * defaults are real symbols; when no price can be loaded (offline mode, no connection, no provider) the page says
 * so and offers to try again instead of showing placeholders forever.
 */
import { Bell, CandlestickChart, CloudOff, Plus, RotateCw, ShieldCheck } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { SymbolKey } from "@/backend/types";
import { navigate } from "@/app/router";
import { holdMarketReads, useQuote } from "@/stores/market";
import { useSettings } from "@/stores/settings";
import { useWorkspace } from "@/stores/workspace";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Delta } from "@/ui/Delta";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/Menu";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { PriceFlash } from "@/ui/PriceFlash";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { formatNumber } from "@/lib/format";
import { fmtPct, fmtPrice, fmtPriceMove, fmtQty, fmtWhole, toMoney } from "../finance/shared/format";
import { baseCurrency } from "../finance/shared/currency";
import { readKey, useAsync } from "../finance/shared/hooks";
import { FreshnessBadge, HubPage, MarketStateChip } from "../finance/shared/ui";
import "./markets.css";
import PriceChart from "./CandleChart";
import { DEFAULT_STRIP, ticker, useBars, useMarketAvailability, useSymbolInfo, useWatchlists, useWatchlistsLoaded, type MarketAvailability } from "./data";
import { QuoteTile } from "./QuoteTile";
import { SymbolSearch } from "./SymbolSearch";
import { AlertDialog, WatchlistPanel } from "./Watchlist";

export interface MarketsPageProps {
  symbol?: SymbolKey;
}

export default function MarketsPage({ symbol }: MarketsPageProps) {
  const lists = useWatchlistsLoaded();
  useOneMarketWave(useWatchlists((s) => s.loaded));
  const fallback = lists[0]?.symbols[0]?.key ?? DEFAULT_STRIP[0];
  const selected = symbol ?? fallback;
  const bench = useQuote(DEFAULT_STRIP[0]);
  const offlineMode = useSettings((s) => s.vault?.offline ?? false);
  const { status, retry, waiting } = useMarketAvailability(DEFAULT_STRIP, offlineMode);
  // No price yet after a short wait (or none can come): plain dashes and notes, not loading placeholders.
  const noPrices = status === "offline" || status === "unavailable" || waiting;
  const select = (s: SymbolKey) => navigate({ t: "markets", symbol: s }, { replace: true });
  return (
    <HubPage
      icon={CandlestickChart}
      tone="iris"
      title="Markets"
      subtitle={bench ? <MarketStateChip state={bench.marketState} asOf={bench.asOf} /> : "Quotes, charts and watchlists"}
      actions={<SymbolSearch onPick={select} className="w-[300px]" />}
      wide
      footer={
        <footer className="fh-disclaimer">
          <ShieldCheck size={13} aria-hidden />
          <span>Providers see which symbols you look up and your IP address. Ultranote never sends quantities, cost basis, account names or balances. Market data is for information only, not investment advice.</span>
        </footer>
      }
    >
      {status === "offline" || status === "unavailable" ? <Unavailable status={status} onRetry={retry} /> : null}
      <div className="mk-indices">
        {DEFAULT_STRIP.map((s) => (
          <div key={s}>
            <QuoteTile symbol={s} onClick={() => select(s)} selected={s === selected} unavailable={noPrices} />
          </div>
        ))}
      </div>
      <div className="fh-grid">
        <div className="fh-span-4">
          <WatchlistPanel selected={selected} onSelect={select} unavailable={noPrices} />
        </div>
        <div className="fh-span-8">
          <SymbolDetail key={selected} symbol={selected} status={status} waiting={waiting} />
        </div>
      </div>
    </HubPage>
  );
}

/**
 * A first visit asks for prices, names and sparklines once (fix 2C marketdup): the strip and the chart mount at once,
 * the watchlist rows only after `watchlist_list` answers, and each used to send its own `market_quotes`,
 * `market_symbols` and `market_bars_batch`. Market reads are held from the first layout pass (before any child's
 * effect asks) until the rows exist; the release runs in a passive effect, which React runs after the children's, so
 * the rows' asks join the held batches. A later visit has the watchlists already and releases at once.
 */
function useOneMarketWave(loaded: boolean) {
  const release = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    release.current = holdMarketReads();
    return () => {
      release.current?.();
      release.current = null;
    };
  }, []);
  useEffect(() => {
    if (!loaded) return;
    release.current?.();
    release.current = null;
  }, [loaded]);
}

/** The one message when prices can't be loaded (never an endless placeholder). */
function Unavailable({ status, onRetry }: { status: MarketAvailability; onRetry: () => void }) {
  return (
    <div className="mk-unavailable fh-card" role="status">
      <CloudOff size={18} className="flex-none text-tertiary" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium text-primary">{status === "offline" ? "Offline mode is on" : "Prices aren’t available right now"}</div>
        <p className="text-body-sm text-secondary">
          {status === "offline"
            ? "Ultranote isn’t connecting to the internet, so there are no new prices. Turn off offline mode in Settings, Privacy & security."
            : "Ultranote couldn’t reach the price providers. Check your internet connection, or add a provider key in Settings, Connections."}
        </p>
      </div>
      {status === "offline" ? (
        <Button size="sm" variant="secondary" onClick={() => navigate({ t: "settings", section: "privacy" })}>
          Open settings
        </Button>
      ) : (
        <Button size="sm" variant="secondary" icon={RotateCw} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function SymbolDetail({ symbol, status, waiting }: { symbol: SymbolKey; status: MarketAvailability; waiting: boolean }) {
  const down = status === "offline" || status === "unavailable";
  const q = useQuote(symbol);
  const info = useSymbolInfo(symbol);
  const lists = useWatchlists((s) => s.lists);
  const [alertOpen, setAlertOpen] = useState(false);
  const year = useBars(symbol, "1y");
  const hi52 = year.bars.length ? Math.max(...year.bars.map((b) => b.high)) : null;
  const lo52 = year.bars.length ? Math.min(...year.bars.map((b) => b.low)) : null;
  const pfInstance = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "portfolio" && !i.detached)?.id);
  // A remembered read: the detail mounts again as the first symbol settles, and joins the read under way (fix1 K2).
  const pf = useAsync(() => (pfInstance ? api.portfolio.summary({ instanceId: pfInstance }) : Promise.resolve(null)), [pfInstance], { cacheKey: pfInstance ? readKey("portfolio_summary", { instanceId: pfInstance }) : undefined });
  const holding = pf.data?.holdings.find((h) => h.symbol === symbol);
  const inList = lists.find((l) => l.symbols.some((s) => s.key === symbol));
  const item = inList?.symbols.find((s) => s.key === symbol);
  const [listForAlert, setListForAlert] = useState<string | null>(null);
  useEffect(() => setListForAlert(inList?.id ?? null), [inList?.id]);
  const pos = useMemo(() => (q && lo52 !== null && hi52 !== null && hi52 > lo52 ? (q.price - lo52) / (hi52 - lo52) : null), [q, lo52, hi52]);
  return (
    <section className="fh-card mk-detail">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-h3">{ticker(symbol)}</h2>
            <span className="text-body text-secondary truncate">{info?.name}</span>
            {info ? <Badge tone="outline">{info.exchange}</Badge> : null}
          </div>
          <div className="flex items-baseline gap-3 mt-1.5">
            {q ? (
              <>
                <span className="mk-price">
                  <PriceFlash value={q.price} symbol={symbol}>
                    <RollingNumber value={q.price} format={(n) => fmtPrice(n, q.currency)} countUp={false} />
                  </PriceFlash>
                </span>
                {/* One delta: the arrow carries the direction; the move is set at the price's own decimals. */}
                <Delta text={fmtPriceMove(q.change, q.price, q.currency)} percent={q.changePct} digits={2} label="today" />
              </>
            ) : down ? (
              <span className="text-body text-tertiary">No price available</span>
            ) : waiting ? (
              <span className="text-body text-tertiary">No price yet</span>
            ) : (
              <Skeleton width={200} height={34} />
            )}
          </div>
          <div className="flex items-center gap-3 mt-2">
            {q ? <FreshnessBadge freshness={q.freshness} source={q.source} delayedMin={q.delayedMin} /> : null}
            {q ? <MarketStateChip state={q.marketState} asOf={q.asOf} /> : null}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {inList ? (
            <Button size="sm" variant="secondary" icon={Bell} onClick={() => setAlertOpen(true)}>
              {item?.alertAbove || item?.alertBelow || item?.alertPct ? "Edit alerts" : "Set alert"}
            </Button>
          ) : null}
          <Menu>
            <MenuTrigger asChild>
              <Button size="sm" variant={inList ? "ghost" : "primary"} icon={Plus}>
                {inList ? `In ${inList.name}` : "Watch"}
              </Button>
            </MenuTrigger>
            <MenuContent align="end" width={220}>
              <MenuLabel>Add to watchlist</MenuLabel>
              {lists.map((l) => (
                <MenuItem key={l.id} disabled={l.symbols.some((s) => s.key === symbol)} onSelect={() => void useWatchlists.getState().add(l.id, symbol)}>
                  {l.name}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>
      </div>

      <div className="mt-4">
        <PriceChart symbol={symbol} currency={q?.currency ?? baseCurrency()} height={330} unavailable={down ? (status as "offline" | "unavailable") : undefined} waiting={waiting} />
      </div>

      <div className="mk-stats">
        <Stat label="Open" value={q?.open !== undefined ? fmtPrice(q.open, q.currency) : "—"} />
        <Stat label="Day high" value={q?.high !== undefined ? fmtPrice(q.high, q.currency) : "—"} />
        <Stat label="Day low" value={q?.low !== undefined ? fmtPrice(q.low, q.currency) : "—"} />
        <Stat label="Prev close" value={q?.prevClose !== undefined ? fmtPrice(q.prevClose, q.currency) : "—"} />
        <Stat label="Volume" value={q?.volume ? compactVol(q.volume) : "—"} />
        <div className="mk-stat mk-stat-wide">
          <span className="mk-stat-label">52-week range</span>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-caption tabular text-secondary">{lo52 !== null ? fmtPrice(lo52, q?.currency) : "—"}</span>
            <span className="mk-range">
              {/* Placed, not animated: no motion on arrival (DESIGN §7). */}
              {pos !== null ? <i style={{ left: `${Math.max(0, Math.min(1, pos)) * 100}%` }} /> : null}
            </span>
            <span className="text-caption tabular text-secondary">{hi52 !== null ? fmtPrice(hi52, q?.currency) : "—"}</span>
          </div>
        </div>
      </div>

      {holding && pfInstance ? (
        <button type="button" className="mk-position" onClick={() => navigate({ t: "app", instanceId: pfInstance, tab: `holding:${symbol}` })}>
          <span className="text-caption text-secondary font-medium">Your position</span>
          <span className="flex items-baseline gap-4 tabular">
            <span className="text-body font-medium">
              <Sensitive>{fmtQty(holding.qty)} sh · {fmtWhole(holding.value.amount, { currency: holding.value.currency })}</Sensitive>
            </span>
            <Delta money={toMoney(Math.round(Number(holding.gain.amount)), holding.gain.currency)} percent={holding.gainPct} arrow={false} className="text-body-sm" label="unrealised" />
            <span className="text-caption text-tertiary">{fmtPct(holding.weight, 1)} of your investments</span>
          </span>
        </button>
      ) : null}
      {alertOpen && listForAlert && item ? <AlertDialog listId={listForAlert} item={item} onClose={() => setAlertOpen(false)} /> : null}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="mk-stat">
      <span className="mk-stat-label">{label}</span>
      <span className="mk-stat-value tabular">{value}</span>
    </div>
  );
}

function compactVol(v: number): string {
  return formatNumber(v, { notation: "compact", maximumFractionDigits: v >= 1e6 ? 2 : 1 });
}
