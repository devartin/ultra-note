/**
 * Live quotes (§17.2): reference-counted subscriptions multiplexed onto one `market_subscribe`, cached quotes, and
 * price-flash direction (at most one flash per symbol per second, §4.2).
 *
 *   const q = useQuote('EMPX:XNAS');          // subscribes while mounted
 *   const quotes = useQuotes(['NOVA:XNAS', 'BTC:CRYPTO']);
 */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { api } from '@/backend';
import type { Quote, SymbolKey } from '@/backend/types';

export interface Flash {
  dir: 'up' | 'down';
  at: number;
}

interface MarketState {
  quotes: Record<SymbolKey, Quote>;
  flashes: Record<SymbolKey, Flash>;
  /**
   * Symbols whose last fetch came back without a quote (offline mode, no connection, no provider for them): screens
   * show a plain dash for these instead of a loading placeholder. A quote arriving later clears the mark.
   */
  missing: Record<SymbolKey, true>;
  /** Merge quotes (from market_quotes or the subscription channel). */
  ingest(quotes: Quote[]): void;
  /** Ref-counted; returns the release function. */
  subscribe(symbols: SymbolKey[]): () => void;
  /**
   * One-shot fetch (served from the backend cache). Asks made in the same tick go out as one `market_quotes`, and a
   * symbol already being fetched joins that request instead of asking again. Resolves once every symbol was
   * answered (with a quote or without one).
   */
  fetch(symbols: SymbolKey[]): Promise<void>;
}

const FLASH_MIN_INTERVAL = 1000;
const refs = new Map<SymbolKey, number>();
let subId: string | null = null;
let resubTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

/** `market_quotes` takes at most this many symbols (Rust `MAX_SYMBOLS`). */
const MAX_QUOTE_SYMBOLS = 200;
/**
 * Quote fetches asked in the same tick, sent together (3d M3: every tile, row and probe on the Markets page asked on
 * its own, and each request waited up to the backend's 8 s first-fetch deadline when no provider answered).
 */
let queued: { symbols: Set<SymbolKey>; done: Promise<void> } | null = null;
/** Symbols with a fetch under way, and the batch that answers them. */
const fetching = new Map<SymbolKey, Promise<void>>();
/** Bumped by `resetMarket`: a batch from before a lock must not write into the next session. */
let epoch = 0;

function sendBatch(symbols: SymbolKey[], done: Promise<void>, resolve: () => void) {
  const at = epoch;
  const chunks: SymbolKey[][] = [];
  for (let i = 0; i < symbols.length; i += MAX_QUOTE_SYMBOLS) chunks.push(symbols.slice(i, i + MAX_QUOTE_SYMBOLS));
  void Promise.all(chunks.map((c) => api.market.quotes({ symbols: c }).catch(() => [] as Quote[])))
    .then((answers) => {
      if (at !== epoch) return;
      const store = useMarket.getState();
      store.ingest(answers.flat());
      const have = useMarket.getState().quotes;
      const none = symbols.filter((k) => !have[k]);
      if (none.length) useMarket.setState((st) => ({ missing: { ...st.missing, ...Object.fromEntries(none.map((k) => [k, true as const])) } }));
    })
    .finally(() => {
      // Only this batch's entries: after a lock, a newer batch may hold the same symbol.
      for (const k of symbols) if (fetching.get(k) === done) fetching.delete(k);
      resolve();
    });
}

function requestQuotes(symbols: SymbolKey[]): Promise<void> {
  const waits = new Set<Promise<void>>();
  for (const k of new Set(symbols.filter(Boolean))) {
    const running = fetching.get(k);
    if (running) {
      waits.add(running);
      continue;
    }
    if (!queued) {
      const batch = new Set<SymbolKey>();
      let resolveBatch: () => void = () => undefined;
      const done = new Promise<void>((r) => (resolveBatch = r));
      queued = { symbols: batch, done };
      const at = epoch;
      // A macrotask, not a microtask: sibling tiles mount in one commit, and their effects may run in a later task.
      setTimeout(() => {
        if (queued?.done === done) queued = null;
        if (at !== epoch) resolveBatch();
        else sendBatch([...batch], done, resolveBatch);
      }, 0);
    }
    queued.symbols.add(k);
    fetching.set(k, queued.done);
    waits.add(queued.done);
  }
  return Promise.all(waits).then(() => undefined);
}

/**
 * Live quotes pause while the window is hidden or minimised (3c perf M4: the subscription fetched every minute for
 * as long as Investments or Markets stayed open behind other windows). Subscriptions keep their reference counts;
 * coming back resubscribes, and the backend pushes fresh quotes at once.
 */
let paused = typeof document !== 'undefined' && document.visibilityState === 'hidden';
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    if (hidden === paused) return;
    paused = hidden;
    if (refs.size) scheduleResubscribe();
  });
}

function scheduleResubscribe() {
  if (resubTimer) return;
  resubTimer = setTimeout(() => {
    resubTimer = null;
    void resubscribe();
  }, 40);
}

async function resubscribe() {
  const gen = ++generation;
  const symbols = Array.from(refs.keys()).sort();
  const old = subId;
  subId = null;
  if (old) api.market.unsubscribe({ subId: old }).catch(() => undefined);
  if (!symbols.length || paused) return;
  try {
    const res = await api.market.subscribe({
      symbols,
      onQuote: (quotes) => {
        if (gen === generation) useMarket.getState().ingest(quotes);
      },
    });
    if (gen !== generation) {
      api.market.unsubscribe({ subId: res.subId }).catch(() => undefined);
      return;
    }
    subId = res.subId;
  } catch {
    /* market data unavailable (offline, locked) — cached quotes remain */
  }
}

export const useMarket = create<MarketState>()((set, get) => ({
  quotes: {},
  flashes: {},
  missing: {},

  ingest(quotes) {
    if (!quotes.length) return;
    const now = Date.now();
    const prevQuotes = get().quotes;
    const prevFlashes = get().flashes;
    const nextQuotes = { ...prevQuotes };
    let nextFlashes: Record<SymbolKey, Flash> | null = null;
    for (const q of quotes) {
      if (!Number.isFinite(q.price)) continue;
      const before = prevQuotes[q.symbol];
      if (before && before.asOf > q.asOf) continue;
      nextQuotes[q.symbol] = q;
      if (before && before.price !== q.price) {
        const last = prevFlashes[q.symbol];
        if (!last || now - last.at >= FLASH_MIN_INTERVAL) {
          nextFlashes ??= { ...prevFlashes };
          nextFlashes[q.symbol] = { dir: q.price > before.price ? 'up' : 'down', at: now };
        }
      }
    }
    const prevMissing = get().missing;
    let nextMissing: Record<SymbolKey, true> | null = null;
    for (const q of quotes) {
      if (prevMissing[q.symbol] && nextQuotes[q.symbol]) {
        nextMissing ??= { ...prevMissing };
        delete nextMissing[q.symbol];
      }
    }
    set({ quotes: nextQuotes, ...(nextFlashes ? { flashes: nextFlashes } : {}), ...(nextMissing ? { missing: nextMissing } : {}) });
  },

  subscribe(symbols) {
    const unique = Array.from(new Set(symbols.filter(Boolean)));
    let added = false;
    for (const s of unique) {
      const n = refs.get(s) ?? 0;
      refs.set(s, n + 1);
      if (n === 0) added = true;
    }
    if (added) {
      scheduleResubscribe();
      void get().fetch(unique.filter((s) => !get().quotes[s]));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      let removed = false;
      for (const s of unique) {
        const n = (refs.get(s) ?? 1) - 1;
        if (n <= 0) {
          refs.delete(s);
          removed = true;
        } else refs.set(s, n);
      }
      if (removed) scheduleResubscribe();
    };
  },

  fetch(symbols) {
    if (!symbols.length) return Promise.resolve();
    return requestQuotes(symbols);
  },
}));

export function useQuote(symbol: SymbolKey | null | undefined): Quote | undefined {
  useEffect(() => {
    if (!symbol) return;
    return useMarket.getState().subscribe([symbol]);
  }, [symbol]);
  return useMarket((s) => (symbol ? s.quotes[symbol] : undefined));
}

export function useQuotes(symbols: SymbolKey[]): (Quote | undefined)[] {
  const key = symbols.join('|');
  useEffect(() => {
    if (!key) return;
    return useMarket.getState().subscribe(key.split('|'));
  }, [key]);
  const list = useMemo(() => (key ? key.split('|') : []), [key]);
  return useMarket(useShallow((s) => list.map((k) => s.quotes[k])));
}

export function useFlash(symbol: SymbolKey | null | undefined): Flash | undefined {
  return useMarket((s) => (symbol ? s.flashes[symbol] : undefined));
}

/** Drop subscriptions (lock). */
export function resetMarket(): void {
  refs.clear();
  generation++;
  epoch++;
  fetching.clear();
  queued = null;
  if (subId) api.market.unsubscribe({ subId }).catch(() => undefined);
  subId = null;
  useMarket.setState({ quotes: {}, flashes: {}, missing: {} });
}
