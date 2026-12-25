/**
 * Markets (§17.2, calm plan D): what is happening to the prices I follow? The indices in one line, one list, one symbol:
 * its price, its chart, where it stands in the past year, what you hold of it. Only ticker symbols ever leave the device.
 * When no price can be loaded (offline mode, no connection, no provider) the page says so and offers to try again.
 */
import { Bell, BellRing, ChevronDown, RotateCw } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, listen } from "@/backend";
import type { SymbolKey } from "@/backend/types";
import { navigate } from "@/app/router";
import { formatNumber } from "@/lib/format";
import { holdMarketReads, useMarket, useQuote, useQuotes } from "@/stores/market";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Delta } from "@/ui/Delta";
import { IconButton } from "@/ui/IconButton";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { Menu, MenuCheckboxItem, MenuContent, MenuTrigger } from "@/ui/Menu";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { PriceFlash } from "@/ui/PriceFlash";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { fmtPct, fmtPriceMove, fmtQty, fmtWhole } from "../finance/shared/format";
import { baseCurrency } from "../finance/shared/currency";
import { Fold } from "../finance/shared/Fold";
import { readKey, useAsync } from "../finance/shared/hooks";
import { kvIo } from "../finance/shared/statements";
import { createVaultKv } from "../finance/shared/vaultKv";
import { Disclaimer, FreshnessBadge, HubPage, Signed } from "../finance/shared/ui";
import "../finance/MoneyHQ/money.css";
import "../portfolio/portfolio.css";
import "./markets.css";
import PriceChart from "./CandleChart";
import { commonName, DEFAULT_STRIP, hasHours, isMoneyPrice, ticker, useBars, useMarketAvailability, useSymbolInfo, useWatchlists, useWatchlistsLoaded, type MarketAvailability } from "./data";
import { quotePrice } from "./QuoteTile";
import { marketsRequest } from "./request";
import { priceState } from "./session";
import { PriceDay } from "./PriceDay";
import { SymbolSearch } from "./SymbolSearch";
import { AlertDialog, alertText, MARKETS, WatchlistPanel } from "./Watchlist";

const lastList = createVaultKv<string>("ui.portfolio", (raw) => (typeof raw === "string" ? raw : null), kvIo);
listen("vault:locked", () => lastList.getState().reset());

export interface MarketsPageProps {
  symbol?: SymbolKey;
}

export default function MarketsPage({ symbol }: MarketsPageProps) {
  const lists = useWatchlistsLoaded();
  useOneMarketWave(useWatchlists((s) => s.loaded));
  // The list used last is the one Markets opens on.
  const active = lastList((s) => s.values.list) ?? null;
  useEffect(() => void lastList.getState().load("list"), []);
  const setActive = (id: string) => void lastList.getState().put("list", id);
  const fallback = (lists.find((l) => l.id === active) ?? lists[0])?.symbols[0]?.key ?? DEFAULT_STRIP[0];
  const selected = symbol ?? fallback;
  const offlineMode = useSettings((s) => s.vault?.offline ?? false);
  const { status, retry, waiting } = useMarketAvailability(DEFAULT_STRIP, offlineMode);
  // No price yet after a short wait (or none can come): plain words, not loading placeholders.
  const noPrices = status === "offline" || status === "unavailable" || waiting;
  const select = (s: SymbolKey) => navigate({ t: "markets", symbol: s }, { replace: true });
  const search = useRef<HTMLInputElement>(null);
  useScreenKeys({ "/": () => search.current?.focus(), "mod+f": () => search.current?.focus() });
  // The palette's "New watchlist" and "Set a price alert": the list and the open symbol own those dialogs.
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  const [alerting, setAlerting] = useState(false);
  marketsRequest.useRequest(null, (a) => (a.do === "find" ? search.current?.focus() : a.do === "newList" ? setNaming("new") : setAlerting(true)));
  return (
    <HubPage
      title="Markets"
      subtitle={<IndexLine onSelect={select} />}
      actions={<SymbolSearch inputRef={search} onPick={select} className="mk-find" />}
      footer={
        <Disclaimer>
          Only symbols leave this device. Prices are for information only.{" "}
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="mo-inline">
                What providers see
              </button>
            </PopoverTrigger>
            <PopoverContent className="fh-figure-pop">
              <div className="fh-figure-title">What providers see</div>
              <p className="fh-figure-def">The symbols you look up, and your internet address. Never how much you have, what it cost, or the names of your accounts.</p>
              <button type="button" className="fh-figure-action" onClick={() => navigate({ t: "settings", section: "connections" })}>
                Price sources
              </button>
            </PopoverContent>
          </Popover>
        </Disclaimer>
      }
    >
      {status === "offline" || status === "unavailable" ? <Unavailable status={status} onRetry={retry} /> : null}
      <div className="mk-page">
        <WatchlistPanel selected={selected} onSelect={select} unavailable={noPrices} active={active} onActive={setActive} naming={naming} onNaming={setNaming} />
        <SymbolDetail key={selected} symbol={selected} status={status} waiting={waiting} listId={active} alerting={alerting} onAlerted={() => setAlerting(false)} />
      </div>
    </HubPage>
  );
}

/** "US 500 down 0.4%, US Tech 100 down 1.0%, Bitcoin up 0.4%": each opens its page. */
function IndexLine({ onSelect }: { onSelect: (s: SymbolKey) => void }) {
  const quotes = useQuotes(DEFAULT_STRIP);
  const known = DEFAULT_STRIP.map((s, i) => ({ s, q: quotes[i] })).filter((x) => x.q);
  if (!known.length) return "Prices, charts and the symbols you follow.";
  return (
    <span className="mk-line">
      {known.map(({ s, q }) => (
        <button key={s} type="button" title={`${ticker(s)} ${quotePrice(s, q!.price, q!.currency)}`} onClick={() => onSelect(s)}>
          {commonName(s)} <Signed value={q!.changePct}>{Math.abs(q!.changePct) < 0.00005 ? "unchanged" : `${q!.changePct > 0 ? "up" : "down"} ${fmtPct(Math.abs(q!.changePct), 1)}`}</Signed>
        </button>
      ))}
    </span>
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
    <div className="mk-unavailable" role="status">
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

function SymbolDetail({ symbol, status, waiting, listId, alerting, onAlerted }: { symbol: SymbolKey; status: MarketAvailability; waiting: boolean; listId: string | null; alerting: boolean; onAlerted: () => void }) {
  const down = status === "offline" || status === "unavailable";
  const q = useQuote(symbol);
  // The page has prices, but none for this symbol: say so rather than keep a loading placeholder.
  const none = useMarket((s) => !!s.missing[symbol]);
  const info = useSymbolInfo(symbol);
  const lists = useWatchlists((s) => s.lists);
  const year = useBars(symbol, "1y");
  const hi52 = year.bars.length ? Math.max(...year.bars.map((b) => b.high)) : null;
  const lo52 = year.bars.length ? Math.min(...year.bars.map((b) => b.low)) : null;
  const pfInstance = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "portfolio" && !i.detached)?.id);
  // A remembered read: the detail mounts again as the first symbol settles, and joins the read under way (fix1 K2).
  const pf = useAsync(() => (pfInstance ? api.portfolio.summary({ instanceId: pfInstance }) : Promise.resolve(null)), [pfInstance], { cacheKey: pfInstance ? readKey("portfolio_summary", { instanceId: pfInstance }) : undefined });
  const holding = pf.data?.holdings.find((h) => h.symbol === symbol);
  const inList = lists.find((l) => l.id === listId && l.symbols.some((s) => s.key === symbol)) ?? lists.find((l) => l.symbols.some((s) => s.key === symbol));
  const item = inList?.symbols.find((s) => s.key === symbol);
  const [alertIn, setAlertIn] = useState<string | null>(null);
  const alertItem = lists.find((l) => l.id === alertIn)?.symbols.find((s) => s.key === symbol);
  const pos = useMemo(() => (q && lo52 !== null && hi52 !== null && hi52 > lo52 ? (q.price - lo52) / (hi52 - lo52) : null), [q, lo52, hi52]);
  const price = (v: number) => quotePrice(symbol, v, q?.currency);
  const hasAlert = !!(item?.alertAbove || item?.alertBelow || item?.alertPct);
  /** An alert belongs to a list: a symbol in none joins the open one first (and "Watching" is made if there is no list). */
  const openAlert = async () => {
    if (inList) return setAlertIn(inList.id);
    const target = lists.find((l) => l.id === listId) ?? lists[0];
    const id = target ? target.id : await useWatchlists.getState().create("Watching", [{ key: symbol }]);
    if (target) await useWatchlists.getState().add(target.id, symbol);
    if (!id) return;
    notify.info(`${ticker(symbol)} is now in ${target?.name ?? "Watching"}.`);
    setAlertIn(id);
  };
  const loaded = useWatchlists((s) => s.loaded);
  useEffect(() => {
    if (!alerting || !loaded) return;
    onAlerted();
    void openAlert();
  }, [alerting, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const flip = (l: (typeof lists)[number]) => void (l.symbols.some((s) => s.key === symbol) ? useWatchlists.getState().remove(l.id, symbol) : useWatchlists.getState().add(l.id, symbol));
  const watch = () => (lists.length === 0 ? void useWatchlists.getState().create("Watching", [{ key: symbol }]) : undefined);
  useScreenKeys({ a: () => void openAlert(), w: () => (lists.length ? flip(lists.find((l) => l.id === listId) ?? lists[0]) : watch()) });
  const gain = holding ? Number(holding.gain.amount) : 0;
  return (
    <section className="mk-detail" aria-label={info?.name ?? ticker(symbol)}>
      <div className="mk-title">
        <h2>{info?.name ?? ticker(symbol)}</h2>
        <span className="mo-note">{[info?.name && !info.name.startsWith(ticker(symbol)) ? ticker(symbol) : null, info?.exchange].filter(Boolean).join(", ")}</span>
        <span className="mk-title-keys">
          <IconButton icon={hasAlert ? BellRing : Bell} size="md" label={hasAlert && item ? alertText(item) : "Set a price alert"} onClick={() => void openAlert()} />
          {lists.length ? (
            <Menu>
              <MenuTrigger asChild>
                <Button size="md" variant="secondary" iconRight={ChevronDown}>
                  {inList ? "Watching" : "Watch"}
                </Button>
              </MenuTrigger>
              <MenuContent align="end" width={220}>
                {lists.map((l) => (
                  <MenuCheckboxItem key={l.id} checked={l.symbols.some((s) => s.key === symbol)} onCheckedChange={() => flip(l)}>
                    {l.name}
                  </MenuCheckboxItem>
                ))}
              </MenuContent>
            </Menu>
          ) : (
            <Button size="md" variant="secondary" onClick={watch}>
              Watch
            </Button>
          )}
        </span>
      </div>
      <div className="mo-stand mk-stand">
        {q ? (
          <>
            <div className="mo-figure md-when">
              <PriceFlash value={q.price} symbol={symbol}>
                <RollingNumber value={q.price} format={price} countUp={false} />
              </PriceFlash>
            </div>
            <p className="mo-said pf-status">
              <Delta text={isMoneyPrice(symbol) ? fmtPriceMove(q.change, q.price, q.currency) : quotePrice(symbol, Math.abs(q.change))} dir={q.change > 0 ? "up" : q.change < 0 ? "down" : "flat"} percent={q.changePct} digits={2} label={<PriceDay quote={q} hours={hasHours(symbol)} />} />
              {priceState(q, hasHours(symbol)) ? null : <FreshnessBadge freshness={q.freshness} source={q.source} delayedMin={q.delayedMin} />}
            </p>
          </>
        ) : down || none ? (
          <p className="mo-said">
            No price available.{" "}
            {none && !down ? (
              <button type="button" className="mo-inline" onClick={() => void useMarket.getState().fetch([symbol])}>
                Try again
              </button>
            ) : null}
          </p>
        ) : waiting ? (
          <p className="mo-said">No price yet.</p>
        ) : (
          <Skeleton width={200} height={36} radius={6} />
        )}
      </div>

      <PriceChart symbol={symbol} currency={q?.currency ?? baseCurrency()} height={330} indicators={false} unavailable={down ? (status as "offline" | "unavailable") : undefined} waiting={waiting} />

      {lo52 !== null && hi52 !== null ? (
        <div className="mk-year">
          <span>Past year</span>
          <span className="tabular">{price(lo52)}</span>
          <span className="mk-range">
            {/* Placed, not animated: no motion on arrival (DESIGN §7). */}
            {pos !== null ? <i style={{ left: `${Math.max(0, Math.min(1, pos)) * 100}%` }} /> : null}
          </span>
          <span className="tabular">{price(hi52)}</span>
        </div>
      ) : null}
      {holding && pfInstance ? (
        <p className="mo-said">
          You hold <Sensitive>{fmtQty(holding.qty)}</Sensitive> shares worth <Sensitive>{fmtWhole(holding.value.amount, { currency: holding.value.currency })}</Sensitive>, {gain < 0 ? "down" : "up"} <Sensitive>{fmtWhole(Math.abs(gain), { currency: holding.gain.currency })}</Sensitive> ({fmtPct(Math.abs(holding.gainPct), 0)}).{" "}
          <button type="button" className="mo-inline" onClick={() => navigate({ t: "app", instanceId: pfInstance, tab: `holding:${symbol}` })}>
            Open
          </button>
        </p>
      ) : null}
      {q ? (
        <Fold scope={MARKETS} name="figures" title="More figures">
          <dl className="mo-slow mk-figures">
            {q.open !== undefined ? <div><dt>Open</dt><dd>{price(q.open)}</dd></div> : null}
            {q.high !== undefined ? <div><dt>Day high</dt><dd>{price(q.high)}</dd></div> : null}
            {q.low !== undefined ? <div><dt>Day low</dt><dd>{price(q.low)}</dd></div> : null}
            {q.prevClose !== undefined ? <div><dt>Previous close</dt><dd>{price(q.prevClose)}</dd></div> : null}
            {q.volume ? <div><dt>Volume</dt><dd>{compactVol(q.volume)}</dd></div> : null}
          </dl>
        </Fold>
      ) : null}
      {alertIn && alertItem ? <AlertDialog listId={alertIn} item={alertItem} onClose={() => setAlertIn(null)} /> : null}
    </section>
  );
}

function compactVol(v: number): string {
  return formatNumber(v, { notation: "compact", maximumFractionDigits: v >= 1e6 ? 2 : 1 });
}
