/** Market data helpers: symbol metadata cache, bars → OHLCV, ranges, watchlist store. */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { api, backendMode, hasCode, isApiError } from "@/backend";
import type { BarInterval, Bars, MarketSearchResult, SymbolKey, Watchlist, WatchlistSymbol } from "@/backend/types";
import type { Ohlcv } from "@/charts/Candles";
import { useMarket, whenMarketReadsFree } from "@/stores/market";
import { notify } from "@/stores/toasts";

export type ChartRange = "1m" | "3m" | "6m" | "ytd" | "1y" | "5y";

export function rangeFrom(r: ChartRange, today = new Date()): string {
  const d = new Date(today);
  if (r === "ytd") return `${d.getFullYear()}-01-01`;
  const months = { "1m": 1, "3m": 3, "6m": 6, "1y": 12, "5y": 60 }[r];
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}

export function intervalFor(r: ChartRange): "1d" | "1wk" | "1mo" {
  return r === "5y" ? "1wk" : "1d";
}

/** Symbols per batched request (Rust `MAX_SYMBOLS`). */
const MAX_BATCH = 200;

const infoCache = new Map<SymbolKey, Promise<MarketSearchResult | null>>();

/** Keeps a search result's name and exchange for this session (its page may find no provider for the symbol). */
export function rememberSymbol(r: MarketSearchResult): void {
  infoCache.set(r.symbol, Promise.resolve(r));
}
/** Lookups asked in the same tick, sent as one `market_symbols` (3d M3: every tile and row asked on its own). */
let infoQueue: Map<SymbolKey, (r: MarketSearchResult | null) => void> | null = null;

function flushInfo() {
  const q = infoQueue;
  infoQueue = null;
  if (!q) return;
  const keys = [...q.keys()];
  for (let i = 0; i < keys.length; i += MAX_BATCH) {
    const part = keys.slice(i, i + MAX_BATCH);
    void api.market
      .symbols({ symbols: part })
      .catch(() => [] as MarketSearchResult[])
      .then((found) => {
        for (const k of part) {
          const hit = found.find((x) => x.symbol === k) ?? null;
          // Not found (offline, no provider): asked again on the next visit rather than remembered as nameless.
          if (!hit) infoCache.delete(k);
          q.get(k)?.(hit);
        }
      });
  }
}

/** Name / exchange / type for a symbol (served by `market_symbols`, batched per tick and cached for the session). */
export function symbolInfo(key: SymbolKey): Promise<MarketSearchResult | null> {
  if (!infoCache.has(key)) {
    const p = new Promise<MarketSearchResult | null>((resolve) => {
      if (!infoQueue) {
        infoQueue = new Map();
        // Held while the Markets page reads its watchlists (`holdMarketReads`): the queue keeps taking asks meanwhile.
        setTimeout(() => whenMarketReadsFree(flushInfo), 0);
      }
      infoQueue.set(key, resolve);
    });
    infoCache.set(key, p);
  }
  return infoCache.get(key)!;
}

export function useSymbolInfo(key: SymbolKey | null | undefined): MarketSearchResult | null {
  const [info, setInfo] = useState<MarketSearchResult | null>(null);
  useEffect(() => {
    let live = true;
    setInfo(null);
    if (key) void symbolInfo(key).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [key]);
  return info;
}

/**
 * The Markets index strip. On desktop: real symbols the keyless providers price (index funds stand in for the
 * indices, which have no `TICKER:MIC` key). The browser preview's mock serves fictional demo instruments instead.
 */
export const DEFAULT_STRIP: SymbolKey[] = backendMode === "tauri" ? ["SPY:ARCX", "QQQ:XNAS", "BTC:CRYPTO", "EURUSD:FX"] : ["EMP500:INDEX", "EMPT100:INDEX", "BTC:CRYPTO", "EURUSD:FX"];

/** Symbols for a new watchlist (e.g. the editor's watchlist block): real ones on desktop, demo ones in the preview. */
export const STARTER_WATCHLIST: SymbolKey[] = backendMode === "tauri" ? ["SPY:ARCX", "AAPL:XNAS", "MSFT:XNAS"] : ["EMPX:XNAS", "NOVA:XNAS", "ORBT:XNYS"];

export type MarketAvailability = "checking" | "ok" | "offline" | "unavailable";

/**
 * What the bar requests learned about the network. `unreachable`: a chart's request failed because no provider could
 * be reached (`NETWORK`, `OFFLINE` with offline mode on, or a provider Ultranote stopped asking for a few minutes after
 * it failed several times in a row) and nothing has been fetched since. Bars fail that way within a second or two (a
 * paused provider at once), while a quote probe tries every provider in turn (~5–8 s): the page says prices aren't
 * available as soon as either knows, so the price header, the chart and the banner say the same thing. `gen`: bumped
 * by a retry, so the charts ask again too.
 */
export const useMarketNet = create<{ unreachable: boolean; gen: number }>()(() => ({ unreachable: false, gen: 0 }));

/**
 * A provider Ultranote stopped asking for a while (its circuit breaker, SPEC: 5 failures → 5 minutes): `PROVIDER` with
 * `details.retryAfterMs`. With no network that is what a second Try again meets within milliseconds, and it says
 * nothing about the symbol (3d M3 review).
 */
export function isPausedProvider(e: unknown): boolean {
  return isApiError(e) && e.code === "PROVIDER" && typeof e.details?.retryAfterMs === "number";
}

/** Why a bar request failed, as the chart words it (see {@link BarsFailure}). */
export function barsFailure(e: unknown): BarsFailure {
  if (!isApiError(e)) return "data";
  if (e.code === "OFFLINE") return "offline";
  if (e.code === "NETWORK") return "network";
  if (isPausedProvider(e)) return "paused";
  return "data";
}

/**
 * How long a screen shows loading placeholders for prices before it says plainly that none have come yet (and stops
 * counting as loading for `emp:route-ready`): a first visit with no answer from any provider used to sit on skeletons
 * for the backend's whole 8 s first-fetch deadline (3d M3).
 */
export const PRICE_GRACE_MS = 600;

/**
 * Whether prices can be loaded at all. `ok` as soon as the market store holds a quote for any of `symbols`, however it
 * got there (this probe, a tile's fetch or a live subscription push). Otherwise one quote fetch for `symbols`, batched
 * with the screen's other quote fetches (the backend waits up to ~8 s for uncached symbols and returns what it got):
 * nothing back means offline mode is on or no provider answered. A chart that could not reach any provider
 * ({@link useMarketNet}) settles it sooner. While the system says there is no network the probe is skipped (no 8 s
 * wait for an answer that cannot come). The probe runs again when the network comes back or
 * the window is shown again, and `retry` runs it now; nothing polls on a timer (3c perf M4).
 *
 * `waiting`: still checking after {@link PRICE_GRACE_MS}: screens then show a plain "no prices yet" state instead of
 * loading placeholders.
 */
export function useMarketAvailability(symbols: SymbolKey[], offlineMode: boolean): { status: MarketAvailability; retry: () => void; waiting: boolean } {
  const key = symbols.join("|");
  // Every symbol came back without a quote last time (this session): say so at once while asking again, rather than
  // show placeholders for another first-fetch deadline (a second visit to Markets offline).
  const knownMissing = () => {
    const { quotes, missing } = useMarket.getState();
    return !!key && key.split("|").every((k) => !quotes[k] && missing[k]);
  };
  const [probe, setProbe] = useState<"checking" | "none">(() => (knownMissing() ? "none" : "checking"));
  const [slow, setSlow] = useState(false);
  const [tick, setTick] = useState(0);
  const priced = useMarket((s) => !!key && key.split("|").some((k) => !!s.quotes[k]));
  const unreachable = useMarketNet((s) => s.unreachable);
  useEffect(() => {
    let live = true;
    if (!key) return;
    // A fresh probe starts from what it finds: a retry also has the charts ask again.
    useMarketNet.setState((s) => ({ unreachable: false, gen: tick > 0 ? s.gen + 1 : s.gen }));
    if (!offlineMode && typeof navigator !== "undefined" && navigator.onLine === false) {
      setProbe("none");
      return;
    }
    // A retry shows that it is checking again; a visit that already knows nothing came back keeps saying so.
    if (tick > 0 || !knownMissing()) setProbe("checking");
    setSlow(false);
    const grace = window.setTimeout(() => live && setSlow(true), PRICE_GRACE_MS);
    const want = key.split("|");
    void useMarket
      .getState()
      .fetch(want)
      .then(() => {
        if (!live) return;
        const have = useMarket.getState().quotes;
        if (!want.some((k) => have[k])) setProbe("none");
      });
    return () => {
      live = false;
      window.clearTimeout(grace);
    };
  }, [key, offlineMode, tick]);
  const status: MarketAvailability = priced ? "ok" : probe === "none" || unreachable ? (offlineMode ? "offline" : "unavailable") : "checking";
  // Nothing to do while offline mode is on (turning it off re-probes: `offlineMode` is a dependency above). When no
  // provider answered, probe again when the network comes back or the window is shown again — events, no timer
  // (3c perf M4: it re-probed every minute, an 8 s wait each time, for as long as Markets stayed open offline).
  useEffect(() => {
    if (status !== "unavailable" || offlineMode) return;
    const bump = () => setTick((n) => n + 1);
    const onVisible = () => {
      if (document.visibilityState !== "hidden") bump();
    };
    window.addEventListener("online", bump);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", bump);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [status, offlineMode]);
  return { status, retry: () => setTick((n) => n + 1), waiting: status === "checking" && slow };
}

/** Display names for the fictional demo indices; the symbol keys (EMP500, EMPT100) are stable data ids. */
const INDEX_TICKERS: Record<string, string> = { EMP500: "US 500", EMPT100: "US Tech 100" };

/** What people call the things in the line at the top ("SPY" is the fund that follows the US 500; the page is about the index). */
const COMMON_NAME: Record<string, string> = { "SPY:ARCX": "US 500", "QQQ:XNAS": "US Tech 100", "EMP500:INDEX": "US 500", "EMPT100:INDEX": "US Tech 100", "BTC:CRYPTO": "Bitcoin", "EURUSD:FX": "Euro" };
export const commonName = (key: SymbolKey): string => COMMON_NAME[key] ?? ticker(key);

/** An index is points and a currency pair is a rate: neither is an amount of money. */
export const isMoneyPrice = (key: SymbolKey): boolean => !/:(INDEX|FX)$/.test(key);
/** A share or a fund trades in its market's hours; a coin does around the clock, an index or a currency has none here. */
export const hasHours = (key: SymbolKey): boolean => !/:(INDEX|FX|CRYPTO)$/.test(key);

export function ticker(key: SymbolKey): string {
  const [t, mic] = key.split(":");
  if (mic === "FX" && t.length === 6) return `${t.slice(0, 3)}/${t.slice(3)}`;
  if (mic === "INDEX") return INDEX_TICKERS[t] ?? t.replace(/(\d+)$/, " $1");
  return t;
}

const barsCache = new Map<string, Promise<{ bars: Ohlcv[]; stale: boolean; source: string }>>();

interface BarsGroup {
  interval: BarInterval;
  from: string;
  to: string;
  items: Map<SymbolKey, { resolve: (b: Bars) => void; reject: (e: unknown) => void }>;
}
/**
 * Bar requests asked in the same tick, by range: several symbols over one range go out as one `market_bars_batch`
 * (3d M3: every tile's and row's sparkline asked on its own); a single one stays a `market_bars`.
 */
let barsQueue: Map<string, BarsGroup> | null = null;

function flushBars() {
  const q = barsQueue;
  barsQueue = null;
  if (!q) return;
  for (const g of q.values()) {
    const symbols = [...g.items.keys()];
    if (symbols.length === 1) {
      const it = g.items.get(symbols[0])!;
      api.market.bars({ symbol: symbols[0], interval: g.interval, from: g.from, to: g.to, adjusted: true }).then(it.resolve, it.reject);
      continue;
    }
    for (let i = 0; i < symbols.length; i += MAX_BATCH) {
      const part = symbols.slice(i, i + MAX_BATCH);
      api.market.barsBatch({ symbols: part, interval: g.interval, from: g.from, to: g.to, adjusted: true }).then(
        (list) =>
          part.forEach((sym, k) => {
            const it = g.items.get(sym)!;
            const b = list[k];
            if (b) it.resolve(b);
            else it.reject(new Error(`No prices for ${sym}`));
          }),
        (e) => part.forEach((sym) => g.items.get(sym)!.reject(e)),
      );
    }
  }
}

function queueBars(symbol: SymbolKey, interval: BarInterval, from: string, to: string): Promise<Bars> {
  return new Promise<Bars>((resolve, reject) => {
    if (!barsQueue) {
      barsQueue = new Map();
      setTimeout(() => whenMarketReadsFree(flushBars), 0);
    }
    const gk = `${interval}|${from}|${to}`;
    let g = barsQueue.get(gk);
    if (!g) {
      g = { interval, from, to, items: new Map() };
      barsQueue.set(gk, g);
    }
    g.items.set(symbol, { resolve, reject });
  });
}

export function loadBars(key: SymbolKey, range: ChartRange): Promise<{ bars: Ohlcv[]; stale: boolean; source: string }> {
  const today = new Date().toISOString().slice(0, 10);
  const k = `${key}|${range}|${today}`;
  if (!barsCache.has(k)) {
    const p = queueBars(key, intervalFor(range), rangeFrom(range), today).then((b) => ({
      bars: b.t.map((t, i) => ({ time: t, open: b.o[i], high: b.h[i], low: b.l[i], close: b.c[i], volume: b.v[i] })),
      stale: b.stale,
      source: b.source,
    }));
    p.then(
      (r) => {
        // Fetched now (not served stale from the cache): a provider answered.
        if (!r.stale && useMarketNet.getState().unreachable) useMarketNet.setState({ unreachable: false });
      },
      (e) => {
        barsCache.delete(k);
        if (hasCode(e, "NETWORK", "OFFLINE") || isPausedProvider(e)) useMarketNet.setState({ unreachable: true });
      },
    );
    barsCache.set(k, p);
  }
  return barsCache.get(k)!;
}

/**
 * Why a bar request failed: offline mode, no provider could be reached (`network`), the providers failed several times
 * in a row and Ultranote waits a few minutes before asking them again (`paused`), or they had nothing for the symbol
 * (`data`).
 */
export type BarsFailure = "offline" | "network" | "paused" | "data";

export function useBars(key: SymbolKey | null | undefined, range: ChartRange) {
  // `failure`: why the request failed (`BarsFailure`).
  const [state, setState] = useState<{ bars: Ohlcv[]; stale: boolean; source: string; loading: boolean; error: string | null; failure: BarsFailure | null }>({ bars: [], stale: false, source: "", loading: true, error: null, failure: null });
  // A retry on the Markets page asks again (a failed request is not cached).
  const gen = useMarketNet((s) => s.gen);
  useEffect(() => {
    if (!key) return;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    loadBars(key, range)
      .then((r) => live && setState({ ...r, loading: false, error: null, failure: null }))
      .catch((e) => live && setState({ bars: [], stale: false, source: "", loading: false, error: e instanceof Error ? e.message : "No data", failure: barsFailure(e) }));
    return () => {
      live = false;
    };
  }, [key, range, gen]);
  return state;
}

/** Last ~30 closes for sparklines. */
export function useSparkline(key: SymbolKey): number[] {
  const { bars } = useBars(key, "1m");
  return bars.map((b) => b.close);
}

// ───────────────────────────────────────────────────────────────────────────── watchlists

interface WatchState {
  lists: Watchlist[];
  loaded: boolean;
  load(): Promise<void>;
  save(list: Watchlist): Promise<void>;
  create(name: string, symbols?: WatchlistSymbol[]): Promise<string | null>;
  add(listId: string, key: SymbolKey): Promise<void>;
  remove(listId: string, key: SymbolKey): Promise<void>;
  setAlerts(listId: string, key: SymbolKey, alerts: Omit<WatchlistSymbol, "key">): Promise<void>;
}

/** The watchlist read under way: every screen part that asks while it runs joins it (fix1 K2: one read, not four). */
let watchLoading: Promise<void> | null = null;

export const useWatchlists = create<WatchState>()((set, get) => ({
  lists: [],
  loaded: false,
  load() {
    watchLoading ??= (async () => {
      try {
        set({ lists: await api.watchlist.list({}), loaded: true });
      } catch {
        set({ loaded: true });
      } finally {
        watchLoading = null;
      }
    })();
    return watchLoading;
  },
  async save(list) {
    const prev = get().lists;
    set({ lists: prev.map((l) => (l.id === list.id ? list : l)) });
    try {
      await api.watchlist.save({ id: list.id, name: list.name, symbols: list.symbols });
    } catch (e) {
      set({ lists: prev });
      notify.fromError(e, "Couldn’t save the watchlist");
    }
  },
  async create(name, symbols = []) {
    try {
      const { id } = await api.watchlist.save({ name, symbols });
      set({ lists: [...get().lists, { id, name, symbols }] });
      return id;
    } catch (e) {
      notify.fromError(e, "Couldn’t create the watchlist");
      return null;
    }
  },
  async add(listId, key) {
    const l = get().lists.find((x) => x.id === listId);
    if (!l || l.symbols.some((s) => s.key === key)) return;
    await get().save({ ...l, symbols: [...l.symbols, { key }] });
  },
  async remove(listId, key) {
    const l = get().lists.find((x) => x.id === listId);
    if (!l) return;
    await get().save({ ...l, symbols: l.symbols.filter((s) => s.key !== key) });
  },
  async setAlerts(listId, key, alerts) {
    const l = get().lists.find((x) => x.id === listId);
    if (!l) return;
    await get().save({ ...l, symbols: l.symbols.map((s) => (s.key === key ? { key, ...alerts } : s)) });
  },
}));

export function useWatchlistsLoaded(): Watchlist[] {
  const lists = useWatchlists((s) => s.lists);
  const loaded = useWatchlists((s) => s.loaded);
  useEffect(() => {
    if (!loaded) void useWatchlists.getState().load();
  }, [loaded]);
  return lists;
}
