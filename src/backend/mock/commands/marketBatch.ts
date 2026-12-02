/**
 * Mock batched market reads (3d M3), the same shapes as Rust's `market_symbols` and `market_bars_batch`: names for
 * many symbols at once and one range of bars for many symbols, so a Markets page asks once instead of once per tile.
 */
import type { Bars, MarketSearchResult, SymbolKey } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { barsFor, resolveSymbol, search } from '../market';
import { pfSets } from '../seed/finance';
import { readPortfolio } from './portfolio';

/** Rust `MAX_SYMBOLS`. */
const MAX_SYMBOLS = 200;

export const handlers: MockHandlers = {
  market_symbols: (req, ctx) => {
    if (!Array.isArray(req.symbols)) ctx.fail('INVALID', 'symbols must be a list', { field: 'symbols' });
    if (req.symbols.length > MAX_SYMBOLS) ctx.fail('INVALID', `at most ${MAX_SYMBOLS} symbols`, { field: 'symbols' });
    const keys = [...new Set<SymbolKey>(req.symbols)];
    const found = keys.map((s) => pickSymbol(s, resolveSymbol(s) ?? s, search(tickerOf(resolveSymbol(s) ?? s), 10)));
    // As Rust: symbols the built-in list does not know are looked up among the securities in Investments.
    return keys.flatMap((s, i) => found[i] ?? pickSymbol(s, s, ownedSecurities(ctx, tickerOf(s), 10)) ?? []);
  },

  market_bars_batch: (req, ctx) => {
    if (!Array.isArray(req.symbols)) ctx.fail('INVALID', 'symbols must be a list', { field: 'symbols' });
    if (req.symbols.length > MAX_SYMBOLS) ctx.fail('INVALID', `at most ${MAX_SYMBOLS} symbols`, { field: 'symbols' });
    if (req.to < req.from) ctx.fail('INVALID', 'must not be before from', { field: 'to' });
    return req.symbols.map((s): Bars | null => {
      const key = resolveSymbol(s) ?? s;
      const bars = barsFor(key, req.interval, req.from, req.to, ctx.clock.now());
      if (!bars) return null;
      if (ctx.isOffline()) bars.stale = true;
      return bars;
    });
  },
};

const tickerOf = (key: SymbolKey): string => key.split(':')[0];

/**
 * Rust `pick_symbol`: the hit that names `key` itself, else the same ticker on another exchange, answered under the
 * key that was asked for (`asked`); never another instrument.
 */
function pickSymbol(asked: SymbolKey, key: SymbolKey, hits: MarketSearchResult[]): MarketSearchResult | null {
  const ticker = tickerOf(key).toLowerCase();
  const hit = hits.find((h) => h.symbol === key) ?? hits.find((h) => tickerOf(h.symbol).toLowerCase() === ticker);
  return hit ? { ...hit, symbol: asked } : null;
}

/**
 * Rust `owned_securities`: the securities of every Investments app whose ticker starts with `q` (first) or whose name
 * contains it, by symbol; named by the security (else its ticker), the exchange is the key's MIC, the currency the
 * book's.
 */
function ownedSecurities(ctx: MockCtx, q: string, limit: number): MarketSearchResult[] {
  const needle = q.replace(/^\$+/, '').toLowerCase();
  if (!needle) return [];
  const live = pfSets(ctx).filter((set) => ctx.db.table('db_databases').has(set.dbs.txns) && !ctx.pages.get(set.dbs.txns)?.deletedAt);
  const hits: { rank: number; r: MarketSearchResult }[] = [];
  const seen = new Set<SymbolKey>();
  for (const set of live) {
    for (const sec of readPortfolio(ctx, set).securities) {
      const [ticker, mic = ''] = sec.key.split(':');
      const rank = ticker.toLowerCase().startsWith(needle) ? 0 : sec.name.toLowerCase().includes(needle) ? 1 : -1;
      if (rank < 0 || seen.has(sec.key)) continue;
      seen.add(sec.key);
      // The mock book is kept in US dollars (`portfolio_book`).
      hits.push({ rank, r: { symbol: sec.key, name: sec.name && sec.name !== sec.key ? sec.name : ticker, exchange: mic, type: sec.cls.toLowerCase() === 'crypto' ? 'crypto' : 'equity', currency: 'USD' } });
    }
  }
  return hits
    .sort((a, b) => a.rank - b.rank || (a.r.symbol < b.r.symbol ? -1 : a.r.symbol > b.r.symbol ? 1 : 0))
    .slice(0, limit)
    .map((h) => h.r);
}
