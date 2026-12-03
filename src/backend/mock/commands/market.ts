/**
 * Mock `market_*` commands (§11.3 Markets, §17.2): providers, search, quotes, daily bars, indicators and
 * ref-counted live subscriptions. Watchlist alerts are evaluated on every quote refresh and fire `market:alert`
 * at most once per symbol per rule per day.
 */
import type { Id, InstrumentType, MarketSearchResult, ProviderInfo, ProviderTestResult, Quote, SymbolKey, Watchlist } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { barsFor, indicators, instrument, quoteFor, resolveSymbol, search } from '../market';
import { ownedSecurities } from './portfolio';

interface ProviderRec extends ProviderInfo {
  priority: number;
  hasKey: boolean;
}

interface SubRec {
  id: Id;
  symbols: SymbolKey[];
  stop: () => void;
}

/** The same providers, order, capabilities and rate-limit labels as Rust's router (a new workspace has no keys). */
const DEFAULT_PROVIDERS: ProviderRec[] = [
  { id: 'frankfurter', name: 'Frankfurter (ECB)', needsKey: false, configured: true, enabled: true, termsUrl: 'https://www.frankfurter.app/docs/', community: false, caps: ['fx', 'daily', 'quote'], rateLimit: '60/min', health: 'unknown', priority: 0, hasKey: false },
  { id: 'stooq', name: 'Stooq', needsKey: false, configured: true, enabled: true, termsUrl: 'https://stooq.com/', community: false, caps: ['daily', 'quote'], rateLimit: '30/min', health: 'unknown', priority: 1, hasKey: false },
  { id: 'coingecko', name: 'CoinGecko', needsKey: false, configured: true, enabled: true, termsUrl: 'https://www.coingecko.com/en/api_terms', community: false, caps: ['crypto', 'quote', 'daily', 'search'], rateLimit: '10/min', health: 'unknown', priority: 2, hasKey: false },
  { id: 'finnhub', name: 'Finnhub', needsKey: true, configured: false, enabled: true, termsUrl: 'https://finnhub.io/terms-of-service', community: false, caps: ['quote', 'search', 'dividends'], rateLimit: '60/min', health: 'unknown', priority: 3, hasKey: false },
  { id: 'tiingo', name: 'Tiingo', needsKey: true, configured: false, enabled: true, termsUrl: 'https://www.tiingo.com/about/terms', community: false, caps: ['daily', 'dividends', 'search'], rateLimit: '50/hour, 1,000/day', health: 'unknown', priority: 4, hasKey: false },
];

/** Rust `key_shape`: 8–200 visible ASCII characters, no spaces. */
function keyShapeError(name: string, key: string): string | null {
  return key.length >= 8 && key.length <= 200 && /^[\x21-\x7e]+$/.test(key) ? null : `This doesn’t look like a ${name} key. Copy the whole key from your ${name} account and paste it here.`;
}

const OFFLINE_TEST = 'Offline mode is on, so nothing was sent. You can turn it off in Settings, Privacy & security.';

/** One simulated provider request, worded like Rust's `plain_test_error`. */
async function simulatedCheck(ctx: MockCtx, p: ProviderRec, withKey: boolean): Promise<ProviderTestResult> {
  if (ctx.isOffline()) return { ok: false, latencyMs: 0, error: OFFLINE_TEST, code: 'OFFLINE' };
  if (p.needsKey && !withKey) return { ok: false, latencyMs: 0, error: `Add a ${p.name} key first.`, code: 'UNSUPPORTED' };
  const latency = 60 + Math.round(ctx.rng.next() * 180);
  await ctx.sleep(Math.min(400, latency));
  return { ok: true, latencyMs: latency };
}

const providers = (ctx: MockCtx) => ctx.db.table<ProviderRec>('market_providers');
const quoteCaches = new WeakMap<object, Map<SymbolKey, Quote>>();
/** Last delivered quotes (memory only: ticking must not churn the persisted tables). */
function quoteCache(ctx: MockCtx): Map<SymbolKey, Quote> {
  let m = quoteCaches.get(ctx.db);
  if (!m) quoteCaches.set(ctx.db, (m = new Map()));
  return m;
}
const fired = (ctx: MockCtx) => ctx.db.table<{ id: string; at: number }>('market_alerts_fired');

const subs = new WeakMap<object, Map<Id, SubRec>>();
function subsOf(ctx: MockCtx): Map<Id, SubRec> {
  let m = subs.get(ctx.db);
  if (!m) subs.set(ctx.db, (m = new Map()));
  return m;
}

function ensureProviders(ctx: MockCtx): void {
  if (providers(ctx).all().length) return;
  for (const p of DEFAULT_PROVIDERS) providers(ctx).insert({ ...p });
}

function publicInfo(p: ProviderRec): ProviderInfo {
  const { priority: _p, hasKey: _k, ...info } = p;
  return { ...info, configured: !p.needsKey || p.hasKey };
}

function liveEquities(ctx: MockCtx): boolean {
  const f = providers(ctx).get('finnhub');
  return !!f && f.enabled && f.hasKey;
}

/** Quote now, or the last cached quote while offline. */
export function quoteNow(ctx: MockCtx, key: SymbolKey): Quote | null {
  const resolved = resolveSymbol(key) ?? key;
  if (ctx.isOffline()) {
    const c = quoteCache(ctx).get(resolved);
    if (c) return { ...c, freshness: 'eod', marketState: 'closed' };
  }
  const q = quoteFor(resolved, ctx.clock.now(), { liveEquities: liveEquities(ctx) });
  if (!q) return null;
  quoteCache(ctx).set(q.symbol, q);
  return q;
}

function checkAlerts(ctx: MockCtx, quotes: Quote[]): void {
  const lists = ctx.db.table<Watchlist>('watchlists').all();
  if (!lists.length) return;
  const today = ctx.clock.today();
  for (const q of quotes) {
    for (const wl of lists) {
      for (const s of wl.symbols) {
        if (s.key !== q.symbol) continue;
        const hits: ('above' | 'below' | 'pct')[] = [];
        if (s.alertAbove !== undefined && q.price >= s.alertAbove) hits.push('above');
        if (s.alertBelow !== undefined && q.price <= s.alertBelow) hits.push('below');
        if (s.alertPct !== undefined && Math.abs(q.changePct) * 100 >= s.alertPct) hits.push('pct');
        for (const kind of hits) {
          const id = `${q.symbol}:${kind}:${today}`;
          if (fired(ctx).has(id)) continue;
          fired(ctx).insert({ id, at: ctx.clock.now() });
          ctx.emit('market:alert', { symbol: q.symbol, kind, price: q.price });
        }
      }
    }
  }
}

export const handlers: MockHandlers = {
  market_providers: (_req, ctx) => {
    ensureProviders(ctx);
    // Rust lists providers in its fixed order (priority changes the fallback chains, not the list).
    const order = DEFAULT_PROVIDERS.map((p) => p.id);
    return providers(ctx)
      .all()
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
      .map(publicInfo);
  },

  market_provider_configure: async (req, ctx) => {
    ensureProviders(ctx);
    const p = providers(ctx).get(req.id);
    if (!p) ctx.fail('NOT_FOUND', 'provider not found');
    let keyCheck: ProviderTestResult | undefined;
    if (typeof req.apiKey === 'string') {
      const key = req.apiKey.trim();
      if (!key || req.apiKey.length > 512) ctx.fail('INVALID', 'must not be empty', { field: 'apiKey' });
      if (!p!.needsKey) ctx.fail('INVALID', `${p!.name} doesn’t use a key.`, { field: 'apiKey' });
      const shape = keyShapeError(p!.name, key);
      if (shape) ctx.fail('INVALID', shape, { field: 'apiKey' });
      keyCheck = await simulatedCheck(ctx, p!, true);
    }
    const next = providers(ctx).update(req.id, (x) => {
      if (req.apiKey !== undefined) x.hasKey = !!req.apiKey;
      x.enabled = req.enabled;
      if (typeof req.priority === 'number' && Number.isFinite(req.priority)) x.priority = req.priority;
      if (keyCheck?.ok) x.health = 'ok';
    });
    return keyCheck ? { ...publicInfo(next), keyCheck } : publicInfo(next);
  },

  market_provider_test: async (req, ctx) => {
    ensureProviders(ctx);
    const p = providers(ctx).get(req.id);
    if (!p) ctx.fail('NOT_FOUND', 'provider not found');
    const r = await simulatedCheck(ctx, p!, p!.hasKey);
    if (r.ok) providers(ctx).update(req.id, (x) => void (x.health = 'ok'));
    return r;
  },

  // Rust `market_search`: the provider first; offline, or when it finds nothing, the symbols the app already knows
  // (`knownSymbols`: Investments, watchlists, built-ins; fix1 K7, fix round 2C MO-12). Offline with none of those
  // either, the provider's error.
  market_search: (req, ctx) => {
    // Rust validates rather than clamps: `validate::query` (≤ 512 characters) and `validate::limit` (1–50).
    if ([...String(req.q ?? '')].length > 512) ctx.fail('INVALID', 'must be at most 512 characters', { field: 'q' });
    if (!Number.isInteger(req.limit) || req.limit < 1 || req.limit > 50) ctx.fail('INVALID', 'must be 1–50', { field: 'limit' });
    const q = String(req.q ?? '').trim();
    const limit = req.limit;
    if (!q) return { reqId: req.reqId, results: [] };
    const found = ctx.isOffline() ? null : search(q, limit);
    if (found?.length) return { reqId: req.reqId, results: found };
    const own = knownSymbols(ctx, q, limit);
    if (!found && !own.length) ctx.fail('OFFLINE', 'Market data is not reachable right now');
    return { reqId: req.reqId, results: own };
  },

  market_quotes: (req, ctx) => {
    if (!Array.isArray(req.symbols)) ctx.fail('INVALID', 'symbols must be a list', { field: 'symbols' });
    const out: Quote[] = [];
    for (const s of req.symbols.slice(0, 500)) {
      const q = quoteNow(ctx, s);
      if (q) out.push(q);
    }
    if (out.length) checkAlerts(ctx, out);
    return out;
  },

  market_bars: (req, ctx) => {
    const key = resolveSymbol(req.symbol) ?? req.symbol;
    const bars = barsFor(key, req.interval, req.from, req.to, ctx.clock.now());
    if (!bars) ctx.fail('NOT_FOUND', `No data for ${req.symbol}`);
    if (ctx.isOffline()) bars!.stale = true;
    return bars!;
  },

  market_indicators: (req, ctx) => {
    const key = resolveSymbol(req.symbol) ?? req.symbol;
    const bars = barsFor(key, '1d', req.from, req.to, ctx.clock.now());
    if (!bars) ctx.fail('NOT_FOUND', `No data for ${req.symbol}`);
    return indicators(bars!.c, req.ind ?? []);
  },

  market_subscribe: (req, ctx) => {
    const onQuote = (req as unknown as { onQuote?: (q: Quote[]) => void }).onQuote;
    const symbols = Array.from(new Set((req.symbols ?? []).map((s) => resolveSymbol(s) ?? s))).filter((s) => instrument(s));
    const id = ctx.id();
    const last = new Map<SymbolKey, number>();
    const tick = () => {
      if (ctx.isOffline() || !onQuote) return;
      const out: Quote[] = [];
      for (const s of symbols) {
        const q = quoteNow(ctx, s);
        if (!q) continue;
        if (last.get(s) === q.price) continue;
        last.set(s, q.price);
        out.push(q);
      }
      if (!out.length) return;
      checkAlerts(ctx, out);
      try {
        onQuote(structuredClone(out));
      } catch (err) {
        console.error('[emp mock] onQuote listener failed', err);
      }
    };
    const stop = ctx.every(1500, tick);
    subsOf(ctx).set(id, { id, symbols, stop });
    setTimeout(tick, 0);
    return { subId: id };
  },

  market_unsubscribe: (req, ctx) => {
    const s = subsOf(ctx).get(req.subId);
    if (s) {
      s.stop();
      subsOf(ctx).delete(req.subId);
    }
  },
};

export function setup(ctx: MockCtx): void {
  ensureProviders(ctx);
}

// ───────────────────────────────────────────────────────────── offline search (fix round 2C, MO-12)

/** Rust `BUILTIN_SYMBOLS` (`src-tauri/src/commands/market.rs`): the starter symbols' names and kinds. */
const BUILTIN_SYMBOLS: readonly (readonly [SymbolKey, string, InstrumentType])[] = [
  ['SPY:ARCX', 'SPDR S&P 500 ETF Trust', 'etf'],
  ['QQQ:XNAS', 'Invesco QQQ Trust', 'etf'],
  ['AAPL:XNAS', 'Apple Inc.', 'equity'],
  ['MSFT:XNAS', 'Microsoft Corporation', 'equity'],
  ['BTC:CRYPTO', 'Bitcoin', 'crypto'],
  ['EURUSD:FX', 'Euro / US dollar', 'fx'],
];

/** Rust `Symbol::parse` (`emp-integrations/src/market/symbols.rs`): `[ticker, mic]` upper-cased, or null. */
function parseKey(key: string): [string, string] | null {
  const k = key.trim();
  const at = k.lastIndexOf(':');
  if (at < 0) return null;
  const ticker = k.slice(0, at).toUpperCase();
  const mic = k.slice(at + 1).toUpperCase();
  if (!/^[A-Z0-9.\-^=/]{1,32}$/.test(ticker) || !/^[A-Z0-9]{2,8}$/.test(mic)) return null;
  if (mic === 'FX' && !/^[A-Z]{6}$/.test(ticker)) return null;
  return [ticker, mic];
}

/** Rust `Symbol::default_currency`: the venue's trading currency. */
function venueCurrency(mic: string): string {
  if (mic === 'XLON') return 'GBX';
  if (['XETR', 'XFRA', 'XPAR', 'XAMS', 'XBRU', 'XLIS', 'XMIL', 'XMAD'].includes(mic)) return 'EUR';
  if (mic === 'XTKS' || mic === 'XJPX') return 'JPY';
  return ({ XTSE: 'CAD', XASX: 'AUD', XHKG: 'HKD', XSWX: 'CHF' } as Record<string, string>)[mic] ?? 'USD';
}

/** Rust `STARTER_SYMBOLS`: the watchlist shown until one is saved. */
const STARTER_SYMBOLS: readonly SymbolKey[] = BUILTIN_SYMBOLS.map(([k]) => k);

/**
 * Rust `known_symbols`: what `market_search` finds without a provider — the securities in Investments, then every
 * watchlist's symbols (the starter list until one is saved) and the built-in symbols, whose ticker starts with `q`
 * (first) or whose name contains it, by symbol. A security keeps its Investments name and currency; otherwise the
 * built-in name (else the ticker), kind and the venue's currency.
 */
export function knownSymbols(ctx: MockCtx, q: string, limit: number): MarketSearchResult[] {
  const needle = q.replace(/^\$+/, '').toLowerCase();
  if (!needle) return [];
  const builtin = (key: string) => BUILTIN_SYMBOLS.find(([k]) => k === key);
  const hits: { rank: number; r: MarketSearchResult }[] = ownedSecurities(ctx, q, Number.MAX_SAFE_INTEGER).map((h) => {
    const b = builtin(h.symbol);
    return { rank: h.symbol.split(':')[0].toLowerCase().startsWith(needle) ? 0 : 1, r: b ? { ...h, type: b[2] } : h };
  });
  const seen = new Set(hits.map((h) => h.r.symbol));
  const saved = ctx.db.table<Watchlist>('watchlists').all();
  const listed = saved.length ? saved.flatMap((w) => w.symbols.map((s) => s.key)) : [...STARTER_SYMBOLS];
  for (const raw of [...listed, ...STARTER_SYMBOLS]) {
    const parsed = parseKey(raw);
    if (!parsed) continue;
    const [ticker, mic] = parsed;
    const key = `${ticker}:${mic}`;
    if (seen.has(key)) continue;
    const b = builtin(key);
    const name = b?.[1] ?? ticker;
    const rank = ticker.toLowerCase().startsWith(needle) ? 0 : name.toLowerCase().includes(needle) ? 1 : -1;
    if (rank < 0) continue;
    const type: InstrumentType = b?.[2] ?? (mic === 'CRYPTO' ? 'crypto' : mic === 'FX' ? 'fx' : 'equity');
    seen.add(key);
    hits.push({ rank, r: { symbol: key, name, exchange: mic, type, currency: mic === 'FX' ? ticker.slice(3) : venueCurrency(mic) } });
  }
  return hits
    .sort((a, b) => a.rank - b.rank || (a.r.symbol < b.r.symbol ? -1 : a.r.symbol > b.r.symbol ? 1 : 0))
    .slice(0, limit)
    .map((h) => h.r);
}
