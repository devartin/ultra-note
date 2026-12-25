/**
 * Mock `portfolio_*` commands (§11.3 Portfolio, §15.7): FIFO / average-cost lots rebuilt from the Investment
 * transactions database (each account's "Basis method", else the method chosen in setup, as Rust's
 * `PortfolioData::rebuild_options`), realised gains (long-term after 365 days), XIRR (Newton–Raphson with a bisection
 * fallback), daily TWR, allocation drift with absolute/relative bands, the rebalance plan (new cash first,
 * tax-advantaged trades next, taxable sells last — losses first), dividends TTM / forward and calendar.
 *
 * Units: holding `weight`, `gainPct`, `dayPct` and `dayChangePct` are fractions; allocation `current`, `target`,
 * `drift` and `maxDrift` are percentage points (§15.7 "drift … in percentage points").
 */
import type { CellValue, CostBasisMethod, Id, MarketSearchResult, PlanDiff, SymbolKey } from '../../types';
import type { Req } from '../../contract';
import type { MockCallCtx, MockCtx, MockHandlers } from '../ctx';
import { liveRows, type DbApi, type DbRecord, type PropRecord, type RowRecord } from './db';
import { quoteNow } from './market';
import { closeOn, fxRate, instrument, priceNow } from '../market';
import { centsToStr, pfSets, strToCents, type PfSet } from '../seed/finance';
import { vaultSettings } from '../lib/settings';

const DAY = 86_400_000;

// ───────────────────────────────────────────────────────────────────────────── model

export interface PfAccount {
  id: Id;
  name: string;
  type: string;
  tax: 'taxable' | 'deferred' | 'free';
  /** The account's cost-basis method: its own "Basis method", else the setup's. */
  basis: CostBasisMethod;
  /** Whether its "Basis method" names a method of its own (Rust `PortfolioData::methods`). */
  own: boolean;
}
export interface PfSecurity {
  id: Id;
  name: string;
  key: SymbolKey;
  cls: string;
  er: number;
}
export interface PfTxn {
  id: Id;
  date: string;
  type: string;
  secId: Id | null;
  qty: number;
  price: number;
  amount: number;
  fees: number;
  accountId: Id | null;
}
export interface PfTarget {
  cls: string;
  target: number;
  bandAbs: number;
  bandRel: number;
}
export interface Lot {
  accountId: Id;
  secId: Id;
  acquired: string;
  qty: number;
  /** cost per unit in cents */
  cost: number;
}
export interface RealizedEvent {
  accountId: Id;
  secId: Id;
  acquired: string;
  sold: string;
  qty: number;
  proceeds: number;
  basis: number;
  gain: number;
  term: 'short' | 'long';
}
interface PfLedger {
  set: PfSet;
  /** The setup's cost-basis method (Portfolio's `basis` answer), for accounts without one of their own. */
  basisDefault: CostBasisMethod;
  accounts: PfAccount[];
  securities: PfSecurity[];
  txns: PfTxn[];
  /** Prices set by hand (Rust `PortfolioData::own_prices`), oldest first; `price` in units of the currency. */
  prices: { id: Id; date: string; secId: Id; price: number }[];
  /** Each entry's place in the order they were recorded (Rust compares the row ids, which carry the time). */
  order: Map<Id, number>;
  targets: PfTarget[];
  acctById: Map<Id, PfAccount>;
  secById: Map<Id, PfSecurity>;
}

const dbs = (ctx: MockCtx) => ctx.db.table<DbRecord>('db_databases');

function text(v: CellValue | undefined): string {
  return v && v.t === 'text' ? v.v.map((x) => x.text).join('') : '';
}
const num = (v: CellValue | undefined): number | null => (v && v.t === 'number' ? v.v : null);
const cents = (v: CellValue | undefined): number => (v && v.t === 'money' && v.v !== null ? strToCents(v.v) : 0);
const date = (v: CellValue | undefined): string | null => (v && v.t === 'date' && v.v ? v.v.start.slice(0, 10) : null);
const rel = (v: CellValue | undefined): Id | null => (v && v.t === 'relation' ? (v.v[0] ?? null) : null);
const sel = (v: CellValue | undefined): string | null => (v && (v.t === 'select' || v.t === 'status') ? v.v : null);

function optName(ctx: MockCtx, propId: Id | undefined, id: string | null): string {
  if (!propId || !id) return '';
  const p = ctx.db.table<PropRecord>('db_properties').get(propId);
  return ((p?.config.options as { id: string; name: string }[] | undefined) ?? []).find((o) => o.id === id)?.name ?? id;
}

/** Rust `CostMethod::from_choice`: `fifo` / `average` keys, or an option's label ("FIFO", "Average cost"). */
export function basisOf(s: unknown): CostBasisMethod | null {
  const k = typeof s === 'string' ? s.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  if (k === 'fifo' || k === 'firstinfirstout') return 'fifo';
  if (k === 'average' || k === 'averagecost' || k === 'avg' || k === 'avgcost') return 'average';
  return null;
}

/** Rust `portfolio::default_method`: the setup's `basis` answer, FIFO unless the person chose average cost. */
function setupBasis(ctx: MockCtx, set: PfSet): CostBasisMethod {
  const inst = set.instanceId ? ctx.services.get<{ get(id: Id): { answers?: Record<string, unknown> } | undefined }>('lifeapp.api')?.get(set.instanceId) : undefined;
  return basisOf(inst?.answers?.basis) ?? 'fifo';
}

/**
 * The asset class a target row is for. Rust reads the row's class option; here the title says it, and the setup's
 * three-fund targets title theirs in everyday words ("International" is the class "Intl developed").
 */
function targetClass(title: string): string {
  const k = title.trim().toLowerCase();
  if (/^international( stocks| developed)?$/.test(k)) return 'Intl developed';
  if (/^(us|u\.s\.) stocks$/.test(k)) return 'US equity';
  return title;
}

const cache = new WeakMap<object, Map<Id, { v: number; l: PfLedger }>>();

export function readPortfolio(ctx: MockCtx, set: PfSet): PfLedger {
  let m = cache.get(ctx.db);
  if (!m) cache.set(ctx.db, (m = new Map()));
  const hit = m.get(set.id);
  if (hit && hit.v === ctx.db.version) return hit.l;
  const A = dbs(ctx).require(set.dbs.accounts);
  const S = dbs(ctx).require(set.dbs.securities);
  const X = dbs(ctx).require(set.dbs.txns);
  const T = dbs(ctx).require(set.dbs.targets);
  const basisDefault = setupBasis(ctx, set);
  const basisProp = A.roles['iacct.basis'];
  const accounts: PfAccount[] = liveRows(ctx, A.id).map((r) => {
    const b = sel(r.values[basisProp]);
    const own = basisOf(b) ?? basisOf(optName(ctx, basisProp, b));
    return {
      id: r.id,
      name: text(r.values[A.primaryPropId]) || 'Account',
      type: sel(r.values[A.roles['iacct.type']]) ?? 'taxable',
      tax: (sel(r.values[A.roles['iacct.tax']]) ?? 'taxable') as PfAccount['tax'],
      basis: own ?? basisDefault,
      own: own !== null,
    };
  });
  const securities: PfSecurity[] = liveRows(ctx, S.id).map((r) => {
    const tv = r.values[S.roles['sec.ticker']];
    const key = tv && tv.t === 'ticker' && tv.v ? tv.v : text(r.values[S.primaryPropId]);
    return { id: r.id, name: text(r.values[S.primaryPropId]) || key, key, cls: optName(ctx, S.roles['sec.class'], sel(r.values[S.roles['sec.class']])) || instrument(key)?.assetClass || 'Other', er: num(r.values[S.roles['sec.expense_ratio']]) ?? 0 };
  });
  const isPrice = (r: RowRecord) => {
    const id = sel(r.values[X.roles['inv.type']]);
    return id === 'price' || (!!id && /^price( set)?$/i.test(optName(ctx, X.roles['inv.type'], id)));
  };
  const entries = liveRows(ctx, X.id);
  const prices = entries
    .filter(isPrice)
    .flatMap((r) => {
      const v = r.values[X.roles['inv.price']];
      const day = date(r.values[X.roles['inv.date']]);
      const secId = rel(r.values[X.roles['inv.security']]);
      const price = v && v.t === 'money' && v.v !== null ? Number(v.v) : 0;
      return day && secId && price > 0 ? [{ id: r.id, date: day, secId, price }] : [];
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const txns: PfTxn[] = entries
    .filter((r) => !isPrice(r))
    .map((r) => ({
      id: r.id,
      date: date(r.values[X.roles['inv.date']]) ?? '1970-01-01',
      type: sel(r.values[X.roles['inv.type']]) ?? 'buy',
      secId: rel(r.values[X.roles['inv.security']]),
      qty: num(r.values[X.roles['inv.qty']]) ?? 0,
      price: cents(r.values[X.roles['inv.price']]),
      amount: cents(r.values[X.roles['inv.amount']]),
      fees: cents(r.values[X.roles['inv.fees']]),
      accountId: rel(r.values[X.roles['inv.account']]),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : typeRank(a.type) - typeRank(b.type)));
  const targets: PfTarget[] = liveRows(ctx, T.id).map((r) => ({
    cls: targetClass(text(r.values[T.primaryPropId])),
    target: num(r.values[T.roles['alloc.target']]) ?? 0,
    bandAbs: num(r.values[T.roles['alloc.band_abs']]) ?? 5,
    bandRel: num(r.values[T.roles['alloc.band_rel']]) ?? 0.25,
  }));
  const l: PfLedger = { set, basisDefault, accounts, securities, txns, prices, order: new Map(entries.map((r, i) => [r.id, i])), targets, acctById: new Map(accounts.map((a) => [a.id, a])), secById: new Map(securities.map((s) => [s.id, s])) };
  m.set(set.id, { v: ctx.db.version, l });
  return l;
}

/** Order within a day; a split comes first, the market opens with the new shares (Rust `lots::rebuild`). */
function typeRank(t: string): number {
  return ['split', 'transfer_in', 'dividend', 'interest', 'buy', 'reinvest', 'return_of_capital', 'sell', 'fee', 'transfer_out'].indexOf(t);
}

export function resolvePf(ctx: MockCtx, instanceId: Id | undefined | null): PfSet {
  const live = pfSets(ctx).filter((s) => dbs(ctx).has(s.dbs.txns) && !ctx.pages.get(s.dbs.txns)?.deletedAt);
  return (instanceId ? live.find((s) => s.instanceId === instanceId) : undefined) ?? live[0] ?? ctx.fail('NOT_FOUND', 'Portfolio is not set up yet');
}

/**
 * Rust `market::owned_securities`: the securities of every Investments app whose ticker starts with `q` (first) or
 * whose name contains it, for `market_search` when the provider is offline or finds nothing (fix1 K7).
 */
export function ownedSecurities(ctx: MockCtx, q: string, limit: number): MarketSearchResult[] {
  const needle = q.trim().replace(/^\$+/, '').toLowerCase();
  if (!needle) return [];
  const hits: { rank: number; r: MarketSearchResult }[] = [];
  const seen = new Set<string>();
  // Rust `owned_securities`: each result in the portfolio's currency, which is the workspace's base currency.
  const currency = vaultSettings(ctx).baseCurrency || 'USD';
  const live = pfSets(ctx).filter((s) => dbs(ctx).has(s.dbs.txns) && !ctx.pages.get(s.dbs.txns)?.deletedAt);
  for (const set of live) {
    for (const sec of readPortfolio(ctx, set).securities) {
      const [ticker, mic = ''] = sec.key.split(':');
      const rank = ticker.toLowerCase().startsWith(needle) ? 0 : sec.name.toLowerCase().includes(needle) ? 1 : -1;
      if (rank < 0 || seen.has(sec.key)) continue;
      seen.add(sec.key);
      hits.push({ rank, r: { symbol: sec.key, name: sec.name || ticker, exchange: mic, type: sec.cls.toLowerCase() === 'crypto' ? 'crypto' : 'equity', currency } });
    }
  }
  return hits
    .sort((a, b) => a.rank - b.rank || (a.r.symbol < b.r.symbol ? -1 : a.r.symbol > b.r.symbol ? 1 : 0))
    .slice(0, limit)
    .map((h) => h.r);
}

// ───────────────────────────────────────────────────────────────────────────── splits and own prices

/** Rust `lots::split_shares`: a ratio kept as a decimal is read back as the fraction it was (0.33333333 is 1 for 3). */
export function splitShares(qty: number, ratio: number): number {
  for (let old = 1; old <= 1000; old++) {
    const neu = Math.round(ratio * old);
    if (neu > 0 && Math.abs(neu / old - ratio) <= 1e-8) return Math.round(((qty * neu) / old) * 1e8) / 1e8;
  }
  return Math.round(qty * ratio * 1e8) / 1e8;
}

/** A split without an account is the company's: it counts in every account (Rust `lots::split_applies`). */
export const splitApplies = (t: PfTxn, accountId: Id | null, secId: Id | null) => t.type === 'split' && t.qty > 0 && t.secId === secId && (!t.accountId || t.accountId === accountId);

/** Shares held at the end of `on`, counted in today's shares: closes come adjusted for splits (Rust `in_todays_shares`). */
const inTodaysShares = (l: PfLedger, accountId: Id | null, secId: Id | null, on: string, qty: number) => l.txns.filter((t) => t.date > on && splitApplies(t, accountId, secId)).reduce((q, t) => splitShares(q, t.qty), qty);

/** The price set by hand that counts on `day`, per share of today, and the day it is from. */
function ownPrice(l: PfLedger, secId: Id, day: string): { price: number; on: string } | null {
  const p = l.prices.filter((x) => x.secId === secId && x.date <= day).at(-1);
  if (!p) return null;
  const seen = new Set<string>();
  // Of a price and a split of the same day, the one recorded first came first.
  const later = l.txns.filter((t) => t.type === 'split' && t.qty > 0 && t.secId === secId && (t.date > p.date || (t.date === p.date && (l.order.get(t.id) ?? 0) > (l.order.get(p.id) ?? 0))) && !seen.has(t.date) && !!seen.add(t.date));
  return { price: later.reduce((x, t) => x / t.qty, p.price), on: p.date };
}

// ───────────────────────────────────────────────────────────────────────────── lots

interface Book {
  lots: Lot[];
  realized: RealizedEvent[];
  /** cash per account, cents */
  cash: Map<Id, number>;
  /** inferred external contributions (date, cents) */
  contributions: { date: string; amount: number }[];
  /** Dividends (reinvested ones too) and interest; `held`: the account's shares on the day (Rust `IncomeEvent`). */
  dividends: { date: string; secId: Id | null; accountId: Id | null; amount: number; kind: 'dividend' | 'interest'; held: number }[];
}

/** Replay transactions up to and including `through` (default: all). */
export function rebuild(l: PfLedger, through?: string): Book {
  const lots: Lot[] = [];
  const realized: RealizedEvent[] = [];
  const cash = new Map<Id, number>();
  const contributions: Book['contributions'] = [];
  const dividends: Book['dividends'] = [];
  const heldBy = (a: Id | null, secId: Id | null) => lots.reduce((n, x) => (x.accountId === a && x.secId === secId ? n + x.qty : n), 0);
  const addCash = (a: Id | null, v: number, d: string) => {
    if (!a) return;
    let c = (cash.get(a) ?? 0) + v;
    if (c < 0) {
      // Buys beyond the available cash were funded by a new contribution.
      contributions.push({ date: d, amount: -c });
      c = 0;
    }
    cash.set(a, c);
  };
  for (const t of l.txns) {
    if (through && t.date > through) break;
    const a = t.accountId ?? '';
    const acct = l.acctById.get(a);
    switch (t.type) {
      case 'buy':
      case 'transfer_in': {
        if (t.secId && t.qty > 0) {
          const costTotal = Math.abs(t.amount) || Math.round(t.qty * t.price) + t.fees;
          lots.push({ accountId: a, secId: t.secId, acquired: t.date, qty: t.qty, cost: costTotal / t.qty });
          if (t.type === 'buy') addCash(a, -costTotal, t.date);
          // Shares coming in from outside are money put in, at what they cost (Rust `cash::replay`); no cash moves.
          else if (costTotal) contributions.push({ date: t.date, amount: costTotal });
        } else if (!t.secId && t.type === 'transfer_in') {
          addCash(a, Math.abs(t.amount), t.date);
          contributions.push({ date: t.date, amount: Math.abs(t.amount) });
        }
        break;
      }
      case 'reinvest': {
        // One row is both the dividend and the shares it bought: no cash moves and no new money comes in.
        const paid = Math.abs(t.amount) || Math.round(t.qty * t.price);
        dividends.push({ date: t.date, secId: t.secId, accountId: t.accountId, amount: paid, kind: 'dividend', held: heldBy(t.accountId, t.secId) });
        if (t.secId && t.qty > 0) lots.push({ accountId: a, secId: t.secId, acquired: t.date, qty: t.qty, cost: paid / t.qty });
        break;
      }
      case 'sell':
      case 'transfer_out': {
        if (!t.secId) {
          addCash(a, -Math.abs(t.amount), t.date);
          if (t.type === 'transfer_out') contributions.push({ date: t.date, amount: -Math.abs(t.amount) });
          break;
        }
        let left = t.qty;
        const proceedsPerUnit = t.qty ? (Math.abs(t.amount) - t.fees) / t.qty : 0;
        const open = lots.filter((x) => x.accountId === a && x.secId === t.secId && x.qty > 1e-9);
        if (acct?.basis === 'average' && open.length) {
          const q = open.reduce((s, x) => s + x.qty, 0);
          const avg = open.reduce((s, x) => s + x.qty * x.cost, 0) / q;
          for (const x of open) x.cost = avg;
        }
        for (const lot of open) {
          if (left <= 1e-9) break;
          const take = Math.min(lot.qty, left);
          lot.qty -= take;
          left -= take;
          if (t.type === 'sell') {
            const held = (new Date(`${t.date}T12:00:00`).getTime() - new Date(`${lot.acquired}T12:00:00`).getTime()) / DAY;
            const basis = Math.round(take * lot.cost);
            const proceeds = Math.round(take * proceedsPerUnit);
            realized.push({ accountId: a, secId: t.secId, acquired: lot.acquired, sold: t.date, qty: take, proceeds, basis, gain: proceeds - basis, term: held > 365 ? 'long' : 'short' });
          }
        }
        // What reaches the account is net of the sale's fees (Rust `cash_effect`).
        if (t.type === 'sell') addCash(a, Math.abs(t.amount) - t.fees, t.date);
        else if (t.amount) contributions.push({ date: t.date, amount: -Math.abs(t.amount) });
        break;
      }
      case 'split': {
        for (const x of lots) {
          if (!splitApplies(t, x.accountId, x.secId) || x.qty <= 0) continue;
          const cost = x.qty * x.cost;
          x.qty = splitShares(x.qty, t.qty);
          x.cost = cost / x.qty;
        }
        for (const d of dividends) if (splitApplies(t, d.accountId, d.secId)) d.held = splitShares(d.held, t.qty);
        break;
      }
      case 'return_of_capital': {
        const open = lots.filter((x) => x.accountId === a && x.secId === t.secId && x.qty > 0);
        const q = open.reduce((s, x) => s + x.qty, 0);
        for (const x of open) x.cost = Math.max(0, x.cost - Math.abs(t.amount) / q);
        addCash(a, Math.abs(t.amount), t.date);
        break;
      }
      case 'dividend':
      case 'interest':
        dividends.push({ date: t.date, secId: t.secId, accountId: t.accountId, amount: Math.abs(t.amount), kind: t.type, held: heldBy(t.accountId, t.secId) });
        addCash(a, Math.abs(t.amount), t.date);
        break;
      case 'fee':
        addCash(a, -Math.abs(t.amount), t.date);
        break;
    }
  }
  const open = lots.filter((x) => x.qty > 1e-9);
  // Average cost: every open lot of a position carries the position's average cost per share, before any sale too
  // (Rust `lots::pool`), so lots, the holding page and the rebalance estimate read the pooled cost.
  const pools = new Map<string, Lot[]>();
  for (const x of open) {
    if (l.acctById.get(x.accountId)?.basis !== 'average') continue;
    const k = `${x.accountId}|${x.secId}`;
    const pos = pools.get(k);
    if (pos) pos.push(x);
    else pools.set(k, [x]);
  }
  for (const pos of pools.values()) {
    const q = pos.reduce((s, x) => s + x.qty, 0);
    const avg = pos.reduce((s, x) => s + x.qty * x.cost, 0) / q;
    for (const x of pos) x.cost = avg;
  }
  return { lots: open, realized, cash, contributions, dividends };
}

// ───────────────────────────────────────────────────────────────────────────── Lots database

/** The Lots database of a Portfolio set (portfolio.json `lots`), when the app made one and it is not in the Trash. */
function lotsDbOf(ctx: MockCtx, set: PfSet): Id | null {
  if (!set.instanceId) return null;
  const inst = ctx.services.get<{ get(id: Id): { keyMap?: Record<string, Id> } | undefined }>('lifeapp.api')?.get(set.instanceId);
  const id = inst?.keyMap?.lots;
  return id && dbs(ctx).has(id) && !ctx.pages.get(id)?.deletedAt ? id : null;
}

/** The Lots columns a row is compared and written by (Rust `LotCols`). */
const LOT_ROLES = ['lot.security', 'lot.account', 'lot.acquired', 'lot.qty', 'lot.basis', 'lot.term'] as const;

/** Rust `lot_term`: a lot's holding term on `today` — "Long" once held more than a year (the US rule), "Short" until then. */
function lotTerm(acquired: string, today: string): 'Long' | 'Short' {
  return (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${acquired}T00:00:00Z`)) / DAY > 365 ? 'Long' : 'Short';
}

/**
 * Rust `sync_lots`: the Lots database holds one row per open lot — "VTI · 2026-01-05", its security and account, the
 * day it was bought, the shares, their cost by the account's cost-basis method and the holding term — and is rewritten
 * only when its rows no longer match. Returns whether it rewrote.
 */
export function syncLots(ctx: MockCtx, set: PfSet): boolean {
  const lotsId = lotsDbOf(ctx, set);
  if (!lotsId) return false;
  const D = dbs(ctx).require(lotsId);
  const col = Object.fromEntries(LOT_ROLES.map((r) => [r, D.roles[r] as Id | undefined])) as Record<(typeof LOT_ROLES)[number], Id | undefined>;
  const l = readPortfolio(ctx, set);
  const book = rebuild(l);
  const today = ctx.clock.today();
  const cur = vaultSettings(ctx).baseCurrency || 'USD';
  const want = book.lots.map((x) => {
    const sec = l.secById.get(x.secId);
    const v: Record<Id, CellValue> = { [D.primaryPropId]: { t: 'text', v: [{ text: `${(sec?.key ?? '').split(':')[0]} · ${x.acquired}` }] } };
    if (col['lot.security'] && sec) v[col['lot.security']] = { t: 'relation', v: [x.secId] };
    if (col['lot.account'] && x.accountId) v[col['lot.account']] = { t: 'relation', v: [x.accountId] };
    if (col['lot.acquired']) v[col['lot.acquired']] = { t: 'date', v: { start: x.acquired, time: false } };
    if (col['lot.qty']) v[col['lot.qty']] = { t: 'number', v: Math.round(x.qty * 1e8) / 1e8 };
    if (col['lot.basis']) v[col['lot.basis']] = { t: 'money', v: centsToStr(Math.round(x.qty * x.cost)), cur };
    if (col['lot.term']) v[col['lot.term']] = { t: 'text', v: [{ text: lotTerm(x.acquired, today) }] };
    return v;
  });
  const g = (v: Record<Id, CellValue>, id: Id | undefined) => (id ? v[id] : undefined);
  const sig = (v: Record<Id, CellValue>) =>
    [text(v[D.primaryPropId]), rel(g(v, col['lot.security'])) ?? '', rel(g(v, col['lot.account'])) ?? '', date(g(v, col['lot.acquired'])) ?? '', num(g(v, col['lot.qty'])) ?? '', cents(g(v, col['lot.basis'])), text(g(v, col['lot.term']))].join('|');
  const rows = liveRows(ctx, lotsId);
  const have = rows.map((r) => sig(r.values)).sort();
  const next = want.map(sig).sort();
  if (have.length === next.length && have.every((x, i) => x === next[i])) return false;
  const table = ctx.db.table<RowRecord>('db_rows');
  for (const r of table.filter((x) => x.databaseId === lotsId)) table.delete(r.id);
  const api = ctx.services.get<DbApi>('db.api')!;
  for (const values of want) api.createRow(ctx, lotsId, { values, silent: true });
  if (!ctx.seeding) api.emitChanged(ctx, lotsId);
  return true;
}

/**
 * Rust `refresh_lot_terms` (r5-fin-lotsterm): a lot turns long-term the day after it has been held a year, with no write
 * to anything the lots are made from. Sets each Lots row's Term to what its Acquired date makes it today, in place (the
 * rows, their ids, their sample flag and their other cells stay); writes nothing while every Term is current. Returns
 * how many rows changed.
 */
export function refreshLotTerms(ctx: MockCtx, set: PfSet): number {
  const lotsId = lotsDbOf(ctx, set);
  if (!lotsId) return 0;
  const D = dbs(ctx).require(lotsId);
  const termCol = D.roles['lot.term'] as Id | undefined;
  const acqCol = D.roles['lot.acquired'] as Id | undefined;
  if (!termCol || !acqCol) return 0;
  const today = ctx.clock.today();
  const table = ctx.db.table<RowRecord>('db_rows');
  let n = 0;
  for (const r of liveRows(ctx, lotsId)) {
    const acquired = date(r.values[acqCol]);
    if (!acquired) continue;
    const want = lotTerm(acquired, today);
    if (text(r.values[termCol]) === want) continue;
    table.update(r.id, (x) => {
      x.values = { ...x.values, [termCol]: { t: 'text', v: [{ text: want }] } };
      x.updatedAt = ctx.clock.now();
    });
    n++;
  }
  if (n && !ctx.seeding) ctx.services.get<DbApi>('db.api')!.emitChanged(ctx, lotsId);
  return n;
}

/**
 * What a Portfolio's Lots database is made from, as one string: the setup's method, the Lots database, and every live
 * row (id and revision) and the columns of its accounts, securities and transactions (Rust `LOT_INPUTS`; as there, the
 * Lots database's own rows are not an input). `null` when there is no Lots database to keep (none made, or in the
 * Trash).
 */
function lotInputs(ctx: MockCtx, set: PfSet): string | null {
  const lotsId = lotsDbOf(ctx, set);
  if (!lotsId || !dbs(ctx).has(set.dbs.txns)) return null;
  let k = `${lotsId}|${setupBasis(ctx, set)}`;
  for (const id of [set.dbs.accounts, set.dbs.securities, set.dbs.txns]) {
    k += `|${id}:${dbs(ctx).get(id)?.schemaRev ?? 0}`;
    for (const r of liveRows(ctx, id)) k += `,${r.id}.${r.rev}.${r.updatedAt}`;
  }
  return k;
}

/** Brings every Portfolio's Lots database up to date (the demo seed's last step, so its Lots are there from the start). */
export function syncAllLots(ctx: MockCtx): void {
  for (const set of pfSets(ctx).all()) if (lotsDbOf(ctx, set)) syncLots(ctx, set);
}

/**
 * Rust `tuneup_lots` (r3-fin-basis review#2): a tune-up to a new cost-basis method works the Lots out again for every
 * account without a "Basis method" of its own, so its review lists the Lots database as updated ("Update Lots") —
 * when that database is there and such an account has transactions.
 */
export function tuneupLots(ctx: MockCtx, instanceId: Id, answers: Record<string, unknown>, diff: PlanDiff): void {
  if (diff.update.some((u) => u.key === 'lots')) return;
  const set = pfSets(ctx).find((s) => s.instanceId === instanceId);
  if (!set || !lotsDbOf(ctx, set) || !dbs(ctx).has(set.dbs.txns)) return;
  if ((basisOf(answers.basis) ?? 'fifo') === setupBasis(ctx, set)) return;
  const l = readPortfolio(ctx, set);
  if (!l.txns.some((t) => !(t.accountId && l.acctById.get(t.accountId)?.own))) return;
  diff.keep = diff.keep.filter((k) => k !== 'lots');
  diff.update.push({ key: 'lots', fields: ['basis'], conflict: false });
}

/** Writes settle this long before the Lots databases follow them (one pass for a burst of writes). */
const FOLLOW_MS = 40;

/**
 * Rust app upkeep (`follow_lots`) after writes: each Portfolio's Lots database follows its inputs whatever wrote them —
 * a setup or sample data (written without events), a tune-up that changes the setup's method, an account's "Basis
 * method" or a transaction edited in its table, a restore from the Trash. Trades bring it up to date themselves.
 * Writes are coalesced into one pass; a Portfolio whose inputs are as the last pass left them is not rebuilt.
 */
function followWrites(ctx: MockCtx): void {
  const seen = new Map<Id, string>();
  /** The day of the last pass (Rust upkeep's `last_day`): none before the session's first pass. */
  let day: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (!timer) timer = setTimeout(pass, FOLLOW_MS);
  };
  function pass(): void {
    timer = null;
    // The demo seed stamps its ids in order and brings its Lots up to date at its end; the pass waits for it.
    if (ctx.seeding) return schedule();
    // As desktop: no upkeep while Ultranote is locked; unlocking is a write, which brings the pass back.
    if (ctx.db.meta<{ state?: string }>('vault')?.state !== 'unlocked') {
      day = null;
      return;
    }
    // Rust upkeep's daily step (r5-fin-lotsterm): the session's first pass and the first pass of each new day set the
    // Lots' Terms before anything else, so a write the same pass follows does not rebuild the rows for a Term alone.
    // Desktop's upkeep also wakes every ten minutes while idle; the mock has no idle timers, so here the first write
    // of the day (unlocking, a page visit, any edit) brings it.
    const today = ctx.clock.today();
    const newDay = day !== today;
    day = today;
    for (const set of pfSets(ctx).all()) {
      try {
        if (newDay) refreshLotTerms(ctx, set);
        const k = lotInputs(ctx, set);
        if (k === null) {
          seen.delete(set.id);
          continue;
        }
        if (seen.get(set.id) === k) continue;
        syncLots(ctx, set);
        seen.set(set.id, k);
      } catch (err) {
        console.error('[emp mock] Lots database not refreshed', err);
      }
    }
  }
  ctx.db.onChange(schedule);
}

// ───────────────────────────────────────────────────────────────────────────── valuation

function priceFor(ctx: MockCtx, key: SymbolKey, day: string, today: string): number | null {
  if (day >= today) return priceNow(key, ctx.clock.now());
  return closeOn(key, new Date(`${day}T12:00:00Z`).getTime());
}

/**
 * Units of the portfolio's currency per unit a security is quoted in, at today's rate for every day (Rust `quotes_in`);
 * null without one: the price is then unknown, never taken one to one.
 */
function toBase(ctx: MockCtx, key: SymbolKey): number | null {
  const from = instrument(key)?.currency;
  return from ? fxRate(from, baseCurrency(ctx)) : null;
}

/** A security's price in the portfolio's currency. */
function basePrice(ctx: MockCtx, key: SymbolKey, day: string, today: string): number | null {
  const p = priceFor(ctx, key, day, today);
  const rate = toBase(ctx, key);
  return p === null || rate === null ? null : p * rate;
}

function valueOfBook(ctx: MockCtx, l: PfLedger, book: Book, day: string, today: string): number {
  let v = 0;
  for (const lot of book.lots) {
    const s = l.secById.get(lot.secId);
    if (!s) continue;
    const p = basePrice(ctx, s.key, day, today) ?? ownPrice(l, lot.secId, day)?.price ?? null;
    // Without a price the shares are worth what they cost, as in the summary (Rust `values_by_day`).
    v += p === null ? lot.qty * lot.cost : inTodaysShares(l, lot.accountId, lot.secId, day, lot.qty) * p * 100;
  }
  for (const c of book.cash.values()) v += c;
  return Math.round(v);
}

/** Daily value / contributions sweep from `from` to `today` (weekdays; `step` days). */
function sweep(ctx: MockCtx, l: PfLedger, from: string, today: string, step: number) {
  const out: { day: string; value: number; contrib: number; flow: number }[] = [];
  let lastContribCount = 0;
  let cumContrib = 0;
  const full = rebuild(l);
  const allContrib = full.contributions.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  // contributions before `from`
  for (const c of allContrib) if (c.date < from) cumContrib += c.amount;
  let ci = allContrib.findIndex((c) => c.date >= from);
  if (ci < 0) ci = allContrib.length;
  for (let d = from; d <= today; d = addDays(d, step)) {
    const wd = new Date(`${d}T12:00:00`).getDay();
    if (step === 1 && (wd === 0 || wd === 6) && d !== today) continue;
    const book = rebuild(l, d);
    let flow = 0;
    while (ci < allContrib.length && allContrib[ci].date <= d) {
      flow += allContrib[ci].amount;
      cumContrib += allContrib[ci].amount;
      ci++;
    }
    out.push({ day: d, value: valueOfBook(ctx, l, book, d, today), contrib: cumContrib, flow });
    lastContribCount = ci;
  }
  if (out[out.length - 1]?.day !== today) {
    const book = rebuild(l, today);
    let flow = 0;
    while (ci < allContrib.length) {
      flow += allContrib[ci].amount;
      cumContrib += allContrib[ci].amount;
      ci++;
    }
    out.push({ day: today, value: valueOfBook(ctx, l, book, today, today), contrib: cumContrib, flow });
  }
  void lastContribCount;
  return out;
}

export function xirr(flows: { date: string; amount: number }[]): number | undefined {
  if (flows.length < 2 || !flows.some((f) => f.amount < 0) || !flows.some((f) => f.amount > 0)) return undefined;
  // All on one day: there is no time for a yearly rate to run over (it used to fall through to the upper bound, 1000%).
  if (flows.every((f) => f.date === flows[0].date)) return undefined;
  const t0 = new Date(`${flows[0].date}T12:00:00`).getTime();
  const yrs = flows.map((f) => (new Date(`${f.date}T12:00:00`).getTime() - t0) / (365 * DAY));
  const npv = (r: number) => flows.reduce((s, f, i) => s + f.amount / (1 + r) ** yrs[i], 0);
  const d = (r: number) => flows.reduce((s, f, i) => s - (yrs[i] * f.amount) / (1 + r) ** (yrs[i] + 1), 0);
  let r = 0.1;
  for (let i = 0; i < 50; i++) {
    const f = npv(r);
    const df = d(r);
    if (!Number.isFinite(f) || !Number.isFinite(df) || df === 0) break;
    const next = r - f / df;
    if (Math.abs(next - r) < 1e-7) return next > -0.9999 ? next : undefined;
    r = next;
    if (r <= -0.9999 || r > 10) break;
  }
  let lo = -0.9999;
  let hi = 10;
  let flo = npv(lo);
  // No rate in range explains the flows (Rust `xirr`).
  if (Math.sign(flo) === Math.sign(npv(hi))) return undefined;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-6 || hi - lo < 1e-9) return mid;
    if (fm * flo < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return undefined;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** `n` months later, held to the month's last day (Rust `add_months`). */
function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

interface HoldingAgg {
  sec: PfSecurity;
  qty: number;
  cost: number;
  accounts: Set<Id>;
}

function holdingsOf(l: PfLedger, book: Book): HoldingAgg[] {
  const m = new Map<Id, HoldingAgg>();
  for (const lot of book.lots) {
    const sec = l.secById.get(lot.secId);
    if (!sec) continue;
    const h = m.get(lot.secId) ?? { sec, qty: 0, cost: 0, accounts: new Set<Id>() };
    h.qty += lot.qty;
    h.cost += lot.qty * lot.cost;
    h.accounts.add(lot.accountId);
    m.set(lot.secId, h);
  }
  return [...m.values()];
}

const daysApart = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);

interface Outlook {
  /** Paid in the last 365 days, cents. */
  ttm: number;
  /** Expected over the next 12 months, cents. */
  forward: number;
  bySecurity: { secId: Id; frequency: number; forward: number; last: string }[];
}

/**
 * Rust `dividends::summary`: what each holding paid last, how often it pays, and so what the next twelve months bring.
 * Rows within five days are one payment (a fund in two accounts, or a dividend and its reinvestment), a payment over
 * three times the median per share is a special one, and a payer that has missed its turn has stopped.
 */
export function dividendOutlook(book: Pick<Book, 'dividends'>, heldNow: ReadonlyMap<Id, number>, today: string): Outlook {
  const divs = book.dividends.filter((d) => d.kind === 'dividend').sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const ttm = divs.filter((d) => d.date <= today && daysApart(d.date, today) < 365).reduce((s, d) => s + d.amount, 0);
  const median = (v: number[]) => {
    const x = v.slice().sort((a, b) => a - b);
    return x.length ? (x[(x.length - 1) >> 1] + x[x.length >> 1]) / 2 : 0;
  };
  const bySec = new Map<Id, Book['dividends']>();
  for (const d of divs) if (d.secId) bySec.set(d.secId, [...(bySec.get(d.secId) ?? []), d]);
  const bySecurity: Outlook['bySecurity'] = [];
  for (const [secId, rows] of bySec) {
    const groups: Book['dividends'][] = [];
    for (const d of rows) {
      const g = groups.at(-1);
      if (g && daysApart(g[0].date, d.date) <= 5) g.push(d);
      else groups.push([d]);
    }
    const payments = groups.map((g) => {
      // An account's shares count once however many rows it has for the payment.
      const shares = new Map<Id | null, number>();
      for (const d of g) shares.set(d.accountId, Math.max(shares.get(d.accountId) ?? 0, d.held));
      const held = [...shares.values()].reduce((a, x) => a + x, 0);
      const amount = g.reduce((a, d) => a + d.amount, 0);
      const known = g.filter((d) => shares.get(d.accountId)! > 0).reduce((a, d) => a + d.amount, 0);
      return { date: g[0].date, amount, perShare: held > 0 ? known / held : amount, known: held > 0 };
    });
    const med = median(payments.map((p) => p.perShare));
    const regular = payments.filter((p) => med === 0 || p.perShare <= med * 3);
    const last = regular.at(-1);
    if (!last) continue;
    const recent = regular.filter((p) => daysApart(p.date, last.date) <= 730).map((p) => p.date);
    const gaps = recent.slice(1).map((d, i) => daysApart(recent[i], d)).sort((a, b) => a - b);
    const gap = gaps[gaps.length >> 1];
    const frequency = gap === undefined ? 1 : gap <= 45 ? 12 : gap <= 135 ? 4 : gap <= 270 ? 2 : 1;
    if (daysApart(last.date, today) > (Math.floor(365 / frequency) * 3) / 2 + 15) continue;
    bySecurity.push({ secId, frequency, forward: last.known ? last.perShare * frequency * (heldNow.get(secId) ?? 0) : last.amount * frequency, last: last.date });
  }
  return { ttm, forward: bySecurity.reduce((a, x) => a + x.forward, 0), bySecurity };
}

function summary(ctx: MockCtx, l: PfLedger) {
  const cur = baseCurrency(ctx);
  const m$ = (c: number) => ({ amount: centsToStr(c), currency: cur });
  const today = ctx.clock.today();
  const now = ctx.clock.now();
  const book = rebuild(l);
  const hs = holdingsOf(l, book);
  const cashTotal = [...book.cash.values()].reduce((s, v) => s + v, 0);
  let total = cashTotal;
  let dayChange = 0;
  let unrealized = 0;
  let costTotal = 0;
  const rows = hs.map((h) => {
    const q = quoteNow(ctx, h.sec.key);
    const rate = toBase(ctx, h.sec.key);
    const live = q?.price ?? priceNow(h.sec.key, now);
    // The market's price, else the person's, else what the shares cost.
    const mine = live === null || rate === null ? ownPrice(l, h.sec.id, today) : null;
    const price = live === null || rate === null ? (mine?.price ?? null) : live * rate;
    // Without a price a holding is worth what it cost: its gain is unknown, never a loss of everything.
    const value = price !== null ? Math.round(h.qty * price * 100) : Math.round(h.cost);
    const gain = value - Math.round(h.cost);
    total += value;
    unrealized += gain;
    costTotal += h.cost;
    if (q && rate !== null) dayChange += h.qty * q.change * rate * 100;
    const stale = !!q && q.marketState === 'closed' && now - q.asOf > 3 * DAY;
    return { h, price, value, gain, q, stale, ownPriceOn: mine?.on };
  });
  const byClass = new Map<string, number>();
  for (const r of rows) byClass.set(r.h.sec.cls, (byClass.get(r.h.sec.cls) ?? 0) + r.value);
  if (cashTotal > 0) byClass.set('Cash', (byClass.get('Cash') ?? 0) + cashTotal);
  const classes = new Set([...l.targets.map((t) => t.cls), ...byClass.keys()]);
  const allocation = [...classes].map((cls) => {
    const t = l.targets.find((x) => x.cls === cls);
    const current = total > 0 ? ((byClass.get(cls) ?? 0) / total) * 100 : 0;
    const target = t?.target ?? 0;
    const drift = current - target;
    // Same test as emp-finance `outside_band`: a class without a target (0%) is outside as soon as it holds anything.
    const out = Math.abs(drift) > (t?.bandAbs ?? 5) + 1e-9 || Math.abs(drift) > (t?.bandRel ?? 0.25) * target + 1e-9;
    return { assetClass: cls, current: round2(current), target, drift: round2(drift), status: (out ? 'outside_band' : 'ok') as 'ok' | 'outside_band' };
  });
  const order = ['US equity', 'Intl developed', 'Emerging', 'Bonds', 'Inflation-linked', 'REIT', 'Cash', 'Crypto', 'Other'];
  allocation.sort((a, b) => (order.indexOf(a.assetClass) + 99) % 99 - ((order.indexOf(b.assetClass) + 99) % 99));
  // XIRR: contributions negative, current value positive.
  const flowsAll = [...book.contributions.map((c) => ({ date: c.date, amount: -c.amount })), { date: today, amount: total }].sort((a, b) => (a.date < b.date ? -1 : 1));
  const jan1 = `${today.slice(0, 4)}-01-01`;
  const startBook = rebuild(l, addDays(jan1, -1));
  const startVal = valueOfBook(ctx, l, startBook, addDays(jan1, -1), today);
  const flowsYtd = [{ date: jan1, amount: -startVal }, ...book.contributions.filter((c) => c.date >= jan1).map((c) => ({ date: c.date, amount: -c.amount })), { date: today, amount: total }];
  const ytdYears = Math.max(1 / 365, (new Date(`${today}T12:00:00`).getTime() - new Date(`${jan1}T12:00:00`).getTime()) / (365 * DAY));
  const xYtdAnnual = xirr(flowsYtd);
  // Report YTD as the period return (de-annualised) — what people expect to read next to "YTD".
  const xirrYtd = xYtdAnnual !== undefined ? (1 + xYtdAnnual) ** ytdYears - 1 : undefined;
  const yearAgo = addDays(today, -365);
  const div = dividendOutlook(book, new Map(hs.map((h) => [h.sec.id, h.qty])), today);
  const fees = rows.reduce((s, r) => s + r.value * (r.h.sec.er || 0), 0) + l.txns.filter((t) => t.type === 'fee' && t.date > yearAgo).reduce((s, t) => s + Math.abs(t.amount), 0);
  const prevTotal = total - dayChange;
  return {
    totalValue: m$(total),
    dayChange: m$(Math.round(dayChange)),
    dayChangePct: prevTotal > 0 ? dayChange / prevTotal : 0,
    unrealized: m$(unrealized),
    unrealizedPct: costTotal > 0 ? unrealized / costTotal : 0,
    xirrYtd,
    xirrAll: xirr(flowsAll),
    divTtm: m$(div.ttm),
    divFwd12m: m$(Math.round(div.forward)),
    maxDrift: round2(Math.max(0, ...allocation.map((a) => Math.abs(a.drift)))),
    feesPerYear: m$(Math.round(fees)),
    cash: m$(cashTotal),
    since: book.contributions.filter((c) => c.amount > 0).map((c) => c.date).sort()[0],
    contributed: m$(book.contributions.reduce((a, c) => a + c.amount, 0)),
    totalCost: m$(rows.reduce((a, r) => a + Math.round(r.h.cost), 0)),
    holdings: rows
      .sort((a, b) => b.value - a.value)
      .map((r) => ({
        symbol: r.h.sec.key,
        name: r.h.sec.name,
        qty: String(Math.round(r.h.qty * 10_000) / 10_000),
        price: r.price,
        value: m$(r.value),
        costBasis: m$(Math.round(r.h.cost)),
        gain: m$(r.gain),
        gainPct: r.h.cost > 0 ? r.gain / r.h.cost : 0,
        weight: total > 0 ? r.value / total : 0,
        dayPct: r.q?.changePct,
        stale: r.stale,
        assetClass: r.h.sec.cls,
        ...(r.ownPriceOn ? { ownPriceOn: r.ownPriceOn } : {}),
      })),
    allocation,
    // The oldest price among the holdings, so an old one is never called current (Rust `oldest_quote`).
    asOf: rows.reduce((t, r) => (r.q ? Math.min(t, r.q.asOf) : t), now),
  };
}

const baseCurrency = (ctx: MockCtx) => vaultSettings(ctx).baseCurrency || 'USD';
const round2 = (n: number) => Math.round(n * 100) / 100;

// ───────────────────────────────────────────────────────────────────────────── rebalance

/** Rust `fixed_menu_label`: accounts that can only buy what they already hold, and what to call them. */
const FIXED_MENU: Record<string, string> = { '401k': '401(k)', '403b': '403(b)', '529': '529 plan', pension: 'pension', crypto: 'crypto account' };

function rebalance(ctx: MockCtx, l: PfLedger, req: { newCash: string; allowTaxableSells: boolean; minTrade: string; fractional: boolean; cashAccountId?: Id }) {
  const s = summary(ctx, l);
  const book = rebuild(l);
  const newCash = Math.max(0, strToCents(req.newCash));
  const minTrade = Math.max(0, strToCents(req.minTrade));
  const total = strToCents(s.totalValue.amount) + newCash;
  const classValue = new Map<string, number>(s.allocation.map((a) => [a.assetClass, (a.current / 100) * strToCents(s.totalValue.amount)]));
  const target = new Map<string, number>(s.allocation.map((a) => [a.assetClass, (a.target / 100) * total]));
  const band = new Map(l.targets.map((t) => [t.cls, t] as const));
  const price = (key: SymbolKey) => basePrice(ctx, key, ctx.clock.today(), ctx.clock.today()) ?? 0;
  // Rust `State::proxy`: an account buys what it holds for a class, else what another account holds for it. A workplace
  // plan or an exchange buys only what it holds (`fixed_menu_label`), and a retirement account does not start on crypto.
  const largest = (cls: string, accountId?: Id) =>
    holdingsOf(l, accountId ? { ...book, lots: book.lots.filter((x) => x.accountId === accountId) } : book)
      .filter((h) => h.sec.cls === cls)
      .sort((a, b) => b.qty * price(b.sec.key) - a.qty * price(a.sec.key))[0]?.sec;
  const isCrypto = (cls: string) => cls.toLowerCase() === 'crypto';
  const repFor = (acct: PfAccount, cls: string): PfSecurity | undefined => largest(cls, acct.id) ?? (FIXED_MENU[acct.type] || (isCrypto(cls) && acct.tax !== 'taxable') ? undefined : largest(cls));
  const notes: string[] = [];
  const noteMissing = (acct: PfAccount, cls: string) => {
    if (cls === 'Cash') return;
    const menu = FIXED_MENU[acct.type];
    const note = menu
      ? `Your ${menu} has no fund for ${cls}, so that part is left for your other accounts`
      : isCrypto(cls) && acct.tax !== 'taxable' && largest(cls)
        ? `Retirement accounts can’t buy ${cls} directly, so that part is left for your other accounts`
        : `Nothing held in ${cls} yet: use Add trade to buy your first ${cls} holding`;
    if (!notes.includes(note)) notes.push(note);
  };
  const trades: { accountId: Id; symbol: SymbolKey; side: 'buy' | 'sell'; qty: string; amount: string; estRealizedGain?: string }[] = [];
  // The account that receives new cash: the one asked for (Rust `cashAccountId`), else the taxable brokerage.
  const taxable = (req.cashAccountId ? l.accounts.find((a) => a.id === req.cashAccountId) : undefined) ?? l.accounts.find((a) => a.tax === 'taxable' && a.type === 'taxable') ?? l.accounts[0];
  const sheltered = l.accounts.filter((a) => a.tax !== 'taxable');
  const heldQty = (accountId: Id, secId: Id) => book.lots.filter((x) => x.accountId === accountId && x.secId === secId).reduce((a, x) => a + x.qty, 0) - soldQty.get(`${accountId}|${secId}`)!;
  const soldQty = new Map<string, number>();
  const pushTrade = (accountId: Id, sec: PfSecurity, side: 'buy' | 'sell', dollars: number, gain?: number) => {
    const p = price(sec.key) * 100;
    if (p <= 0 || dollars < minTrade || dollars <= 0) return 0;
    let qty = dollars / p;
    const whole = !req.fractional && instrument(sec.key)?.type !== 'crypto';
    if (whole) qty = Math.floor(qty);
    if (side === 'sell') {
      const k = `${accountId}|${sec.id}`;
      if (!soldQty.has(k)) soldQty.set(k, 0);
      qty = Math.min(qty, Math.max(0, heldQty(accountId, sec.id)));
      if (whole) qty = Math.floor(qty);
      soldQty.set(k, (soldQty.get(k) ?? 0) + qty);
    }
    if (qty <= 0) return 0;
    const amt = Math.round(qty * p);
    if (amt < minTrade) return 0;
    trades.push({ accountId, symbol: sec.key, side, qty: String(Math.round(qty * 10_000) / 10_000), amount: centsToStr(amt), ...(gain !== undefined ? { estRealizedGain: centsToStr(Math.round(gain)) } : {}) });
    classValue.set(sec.cls, (classValue.get(sec.cls) ?? 0) + (side === 'buy' ? amt : -amt));
    return amt;
  };
  const deficit = (c: string) => (target.get(c) ?? 0) - (classValue.get(c) ?? 0);
  const outOfBand = (c: string) => {
    const t = band.get(c);
    const cur = ((classValue.get(c) ?? 0) / total) * 100;
    const tg = t?.target ?? 0;
    const d = Math.abs(cur - tg);
    return d > (t?.bandAbs ?? 5) + 1e-9 || d > (t?.bandRel ?? 0.25) * tg + 1e-9;
  };
  // 1. New cash (plus the cash already in the receiving account, as Rust) → underweight classes in proportion to
  //    their deficit (when it covers every deficit, the rest by target weight). Rust `rebalance::plan` step 1.
  const idle = Math.max(0, book.cash.get(taxable.id) ?? 0);
  const investable = newCash + idle;
  if (investable > 0) {
    const classes = [...target.keys()].filter((c) => c !== 'Cash');
    const defs = classes.map((c) => [c, Math.max(0, deficit(c))] as const).filter(([, d]) => d > 0);
    const totalDef = defs.reduce((acc, [, d]) => acc + d, 0);
    const alloc = totalDef >= investable ? defs.map(([c, d]) => [c, (investable * d) / totalDef] as const) : classes.map((c) => [c, Math.max(0, deficit(c)) + ((investable - totalDef) * (target.get(c) ?? 0)) / total] as const);
    let left = investable;
    for (const [c, amt] of [...alloc].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (amt <= 0) continue;
      const sec = repFor(taxable, c);
      if (sec) left -= pushTrade(taxable.id, sec, 'buy', Math.min(left, Math.round(amt)));
      else noteMissing(taxable, c);
    }
    // The share meant for a class with nothing to buy tops up the other underweight classes, never past their targets;
    // the rest stays as cash (`cashLeft`).
    for (const c of classes.filter((x) => repFor(taxable, x) && deficit(x) > 0).sort((a, b) => deficit(b) - deficit(a) || a.localeCompare(b))) {
      if (left < minTrade || left <= 0) break;
      left -= pushTrade(taxable.id, repFor(taxable, c)!, 'buy', Math.min(left, Math.round(deficit(c))));
    }
  }
  // 2. Still out of band → swap inside one account: what is over for what is under and can be bought there. The buys
  //    are worked out first, so nothing is sold with nothing to buy.
  let estGain = 0;
  const under = () => [...target.keys()].filter((x) => x !== 'Cash' && deficit(x) > 0).sort((a, b) => deficit(b) - deficit(a) || a.localeCompare(b));
  const swapWithin = (acct: PfAccount, sellLots: (cls: string) => { sec: PfSecurity; qty: number; gainPer?: number }[]) => {
    for (const over of [...target.keys()].filter((c) => c !== 'Cash' && deficit(c) < 0 && outOfBand(c))) {
      if (!sellLots(over).length) continue;
      const missing = under().filter((c) => !repFor(acct, c));
      for (const c of missing) if (outOfBand(c)) noteMissing(acct, c);
      let want = Math.min(-deficit(over), under().filter((c) => repFor(acct, c)).reduce((a, c) => a + deficit(c), 0));
      for (const { sec, qty, gainPer } of sellLots(over)) {
        if (want < Math.max(1, minTrade)) break;
        const p = price(sec.key) * 100;
        const sold = pushTrade(acct.id, sec, 'sell', Math.min(qty * p, want), gainPer === undefined ? undefined : (gainPer * Math.min(qty * p, want)) / p);
        if (!sold) continue;
        if (gainPer !== undefined) estGain += (gainPer * sold) / p;
        want -= sold;
        let left = sold;
        for (const u of under().filter((c) => repFor(acct, c))) {
          if (left < minTrade || left <= 0) break;
          left -= pushTrade(acct.id, repFor(acct, u)!, 'buy', Math.min(left, deficit(u)));
        }
      }
    }
  };
  const lotsIn = (acct: PfAccount, cls: string) => book.lots.filter((x) => x.accountId === acct.id && l.secById.get(x.secId)?.cls === cls).map((x) => ({ x, sec: l.secById.get(x.secId)! }));
  for (const acct of sheltered) swapWithin(acct, (cls) => lotsIn(acct, cls).map(({ x, sec }) => ({ sec, qty: x.qty })));
  // 3. Taxable sells only if allowed: losses first, then the highest cost (the smallest gain).
  if (req.allowTaxableSells) {
    for (const acct of l.accounts.filter((a) => a.tax === 'taxable')) {
      swapWithin(acct, (cls) =>
        lotsIn(acct, cls)
          .map(({ x, sec }) => ({ sec, qty: x.qty, gainPer: price(sec.key) * 100 - x.cost, cost: x.cost }))
          .sort((a, b) => Number(b.gainPer < 0) - Number(a.gainPer < 0) || a.gainPer - b.gainPer || b.cost - a.cost),
      );
    }
  }
  // After: the whole portfolio as the summary counts it, with a Cash class for what stays uninvested.
  const spentNet = trades.filter((t) => t.side === 'buy').reduce((a, t) => a + strToCents(t.amount), 0) - trades.filter((t) => t.side === 'sell').reduce((a, t) => a + strToCents(t.amount), 0);
  const cashAfter = Math.max(0, (classValue.get('Cash') ?? 0) + newCash - spentNet);
  if (cashAfter > 0 || classValue.has('Cash')) classValue.set('Cash', cashAfter);
  const finalTotal = [...classValue.values()].reduce((a, v) => a + v, 0);
  const denom = finalTotal > 0 ? finalTotal : total;
  // One line per account × symbol × side.
  const merged = new Map<string, (typeof trades)[number]>();
  for (const t of trades) {
    const k = `${t.accountId}|${t.symbol}|${t.side}`;
    const m = merged.get(k);
    if (!m) merged.set(k, { ...t });
    else {
      m.qty = String(Math.round((Number(m.qty) + Number(t.qty)) * 10_000) / 10_000);
      m.amount = centsToStr(strToCents(m.amount) + strToCents(t.amount));
      if (t.estRealizedGain !== undefined) m.estRealizedGain = centsToStr(strToCents(m.estRealizedGain ?? '0') + strToCents(t.estRealizedGain));
    }
  }
  const spent = trades.filter((t) => t.side === 'buy').reduce((a, t) => a + strToCents(t.amount), 0) - trades.filter((t) => t.side === 'sell').reduce((a, t) => a + strToCents(t.amount), 0);
  if (idle > 0) notes.unshift(`Includes the cash already in ${taxable.name}`);
  return {
    trades: [...merged.values()].sort((a, b) => (a.side === b.side ? strToCents(b.amount) - strToCents(a.amount) : a.side === 'sell' ? -1 : 1)),
    after: [...classValue.entries()].map(([assetClass, v]) => ({ assetClass, pct: round2((v / denom) * 100) })),
    estRealizedGain: centsToStr(Math.round(estGain)),
    stillOutside: [...target.keys()].filter((c) => c !== 'Cash' && outOfBand(c)),
    cashLeft: centsToStr(Math.max(0, investable - spent)),
    notes,
  };
}

// ───────────────────────────────────────────────────────────────────────────── trade checks (Rust `book_problems`)

/** Rows the book cannot honour: a sale of more shares than the account held on its date, a withdrawal of more cash. */
export function bookProblems(l: PfLedger, txns: PfTxn[], leaveOut = false): { id: Id; msg: string }[] {
  const out: { id: Id; msg: string }[] = [];
  const acct = (id: Id | null) => (id ? (l.acctById.get(id)?.name ?? 'this account') : 'this account');
  const sym = (id: Id | null) => (id ? (l.secById.get(id)?.key.split(':')[0] ?? 'shares') : 'shares');
  const outOf = (t: PfTxn) => (t.type === 'sell' || t.type === 'transfer_out') && !!t.secId;
  const turn = (t: PfTxn) => (t.type === 'split' ? 0 : outOf(t) ? 2 : 1);
  const sorted = txns.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : turn(a) - turn(b) || (a.id < b.id ? -1 : 1)));
  const held = new Map<string, number>();
  for (const t of sorted) {
    if (!t.secId) continue;
    if (t.type === 'split') {
      for (const [k, h] of held) {
        const [a, sec] = k.split('|');
        if (splitApplies(t, a, sec)) held.set(k, splitShares(h, t.qty));
      }
      continue;
    }
    const k = `${t.accountId}|${t.secId}`;
    const h = held.get(k) ?? 0;
    if (t.type === 'buy' || t.type === 'reinvest' || t.type === 'transfer_in') held.set(k, h + t.qty);
    else if (outOf(t)) {
      if (t.qty > h + 1e-9) {
        out.push({ id: t.id, msg: `on ${t.date} ${acct(t.accountId)} held ${Math.round(h * 1e4) / 1e4} ${sym(t.secId)}: ${t.type === 'sell' ? 'a sale' : 'a transfer'} of ${t.qty} is more than that` });
        if (!leaveOut) held.set(k, 0);
      } else held.set(k, h - t.qty);
    }
  }
  // Cash: money in settles before money out within a day; buys beyond the cash are new money, withdrawals are not.
  const effect = (t: PfTxn) => (t.type === 'buy' ? -Math.abs(t.amount) : t.type === 'sell' ? Math.abs(t.amount) - t.fees : t.type === 'dividend' || t.type === 'interest' || t.type === 'return_of_capital' ? Math.abs(t.amount) : t.type === 'fee' ? -Math.abs(t.amount) : !t.secId && t.type === 'transfer_in' ? Math.abs(t.amount) : !t.secId && t.type === 'transfer_out' ? -Math.abs(t.amount) : 0);
  const byCash = txns.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : Number(effect(a) < 0) - Number(effect(b) < 0) || (a.id < b.id ? -1 : 1)));
  const cash = new Map<string, number>();
  for (const t of byCash) {
    const k = t.accountId ?? '';
    const c = (cash.get(k) ?? 0) + effect(t);
    if (c < 0 && !t.secId && t.type === 'transfer_out') {
      out.push({ id: t.id, msg: `on ${t.date} ${acct(t.accountId)} had less than ${centsToStr(Math.abs(t.amount))} in cash to withdraw` });
      cash.set(k, 0);
    } else cash.set(k, Math.max(0, c));
  }
  return out;
}

export function checkBook(ctx: MockCtx, l: PfLedger, after: PfTxn[], field: string): void {
  const before = new Set(bookProblems(l, l.txns).map((p) => p.id));
  const fresh = bookProblems(l, after).find((p) => !before.has(p.id));
  if (fresh) ctx.fail('INVALID', fresh.msg.charAt(0).toUpperCase() + fresh.msg.slice(1), { field });
}

/** An investment account row (`type` key; the tax treatment follows from it). */
export function createAccount(ctx: MockCtx, set: PfSet, name: string, type: string): Id {
  const A = dbs(ctx).require(set.dbs.accounts);
  const tax = ['401k', '403b', 'ira', 'pension'].includes(type) ? 'deferred' : ['roth_ira', 'hsa', '529'].includes(type) ? 'free' : 'taxable';
  const optId = (propId: Id | undefined, k: string): string | null => {
    if (!propId) return null;
    const p = ctx.db.table<PropRecord>('db_properties').get(propId);
    const opts = (p?.config.options as { id: string; name: string }[] | undefined) ?? [];
    return opts.find((o) => o.id === k)?.id ?? null;
  };
  const values: Record<Id, CellValue> = { [A.primaryPropId]: { t: 'text', v: [{ text: name }] } };
  const t = optId(A.roles['iacct.type'], type);
  if (t) values[A.roles['iacct.type']] = { t: 'select', v: t };
  const tx = optId(A.roles['iacct.tax'], tax);
  if (tx) values[A.roles['iacct.tax']] = { t: 'select', v: tx };
  return ctx.services.get<DbApi>('db.api')!.createRow(ctx, A.id, { values }).id;
}

// ───────────────────────────────────────────────────────────────────────────── writing entries

/** The option of `propId` for `key`. */
function optionFor(ctx: MockCtx, propId: Id | undefined, key: string): string | null {
  if (!propId) return null;
  const p = ctx.db.table<PropRecord>('db_properties').get(propId);
  const opts = (p?.config.options as { id: string; name: string }[] | undefined) ?? [];
  const n = (x: string) => x.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return opts.find((o) => o.id === key)?.id ?? opts.find((o) => n(o.id) === key || n(o.name) === key)?.id ?? null;
}

/** Rust `type_option`: the Type option for `key`, added to a workspace made before that kind existed. */
function typeOption(ctx: MockCtx, propId: Id | undefined, key: string): string {
  const have = optionFor(ctx, propId, key);
  if (have || !propId) return have ?? key;
  const name = key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
  ctx.db.table<PropRecord>('db_properties').update(propId, (p) => void (p.config = { ...p.config, options: [...((p.config.options as unknown[] | undefined) ?? []), { id: key, name, color: 'gray' }] }));
  return key;
}

/** Rust `add_security`: the row of a ticker not seen before. */
export function addSecurity(ctx: MockCtx, set: PfSet, ticker: string, name: string, cls: string | undefined): Id {
  const S = dbs(ctx).require(set.dbs.securities);
  const values: Record<Id, CellValue> = { [S.primaryPropId]: { t: 'text', v: [{ text: name.trim() || ticker }] }, [S.roles['sec.ticker']]: { t: 'ticker', v: ticker } };
  const c = optionFor(ctx, S.roles['sec.class'], cls ?? 'us_equity');
  if (c) values[S.roles['sec.class']] = { t: 'select', v: c };
  return ctx.services.get<DbApi>('db.api')!.createRow(ctx, S.id, { values }).id;
}

/** Rust `entry_title`. */
export function entryTitle(kind: string, label: string): string {
  return ({ buy: `Buy ${label}`, sell: `Sell ${label}`, dividend: `Dividend ${label}`, interest: `Interest ${label}`, reinvest: `Reinvest ${label}`, fee: `Fee ${label}`, deposit: 'Cash deposit', withdraw: 'Cash withdrawal', opening: `Already owned ${label}`, split: `Split ${label}`, price: `Price of ${label}` } as Record<string, string>)[kind];
}

export interface PfEntry {
  title: string;
  date: string;
  type: string;
  secId: Id | null;
  accountId: Id | null;
  qty: number | null;
  /** In units of the currency. */
  price: number | null;
  /** In cents; `null` for a split or a price. */
  amount: number | null;
  fees: number;
}

/** Rust `entry_cells` and `put_entry`: writes an entry, or over the row `id`. */
export function putEntry(ctx: MockCtx, set: PfSet, e: PfEntry, id?: Id): Id {
  const X = dbs(ctx).require(set.dbs.txns);
  const api = ctx.services.get<DbApi>('db.api')!;
  const cur = baseCurrency(ctx);
  const values: Record<Id, CellValue | null> = {
    [X.primaryPropId]: { t: 'text', v: [{ text: e.title }] },
    [X.roles['inv.date']]: { t: 'date', v: { start: e.date, time: false } },
    [X.roles['inv.type']]: { t: 'select', v: typeOption(ctx, X.roles['inv.type'], e.type) },
    [X.roles['inv.account']]: { t: 'relation', v: e.accountId ? [e.accountId] : [] },
    [X.roles['inv.security']]: { t: 'relation', v: e.secId ? [e.secId] : [] },
    [X.roles['inv.qty']]: e.qty !== null ? { t: 'number', v: e.qty } : null,
    [X.roles['inv.price']]: e.price !== null ? { t: 'money', v: e.type === 'price' ? String(Math.round(e.price * 10_000) / 10_000) : centsToStr(Math.round(e.price * 100)), cur } : null,
    [X.roles['inv.amount']]: e.amount !== null ? { t: 'money', v: centsToStr(e.amount), cur } : null,
    [X.roles['inv.fees']]: { t: 'money', v: centsToStr(e.fees), cur },
  };
  if (id) {
    api.updateRows(ctx, [{ id, values }]);
    return id;
  }
  return api.createRow(ctx, X.id, { values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Record<Id, CellValue> }).id;
}

/** Rust `mark`: a stock split or a price set by hand, an entry about a security and not about an account's cash. */
function mark(ctx: MockCtx, set: PfSet, l: PfLedger, req: PortfolioTradeReq): { id: Id; accountId: Id; securityId: Id } {
  const positive = (field: string, v?: string): number | null => {
    if (v === undefined || !v.trim()) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) ctx.fail('INVALID', 'invalid amount', { field });
    if (n <= 0) ctx.fail('INVALID', 'must be more than zero', { field });
    return n;
  };
  const symbol = req.symbol?.trim().toUpperCase() ?? '';
  if (!symbol) ctx.fail('INVALID', 'enter a ticker symbol', { field: 'symbol' });
  if (req.date > ctx.clock.today()) ctx.fail('INVALID', 'choose today or a day before it', { field: 'date' });
  const label = symbol.split(':')[0];
  const sec = l.securities.find((s) => s.key.split(':')[0].toUpperCase() === label);
  if (!sec) return ctx.fail('INVALID', `You don’t hold ${label} yet`, { field: 'symbol' });
  const base: PfEntry = { title: entryTitle(req.type, label), date: req.date, type: req.type, secId: sec.id, accountId: null, qty: null, price: null, amount: null, fees: 0 };
  if (req.type === 'price') {
    const price = positive('price', req.price) ?? ctx.fail('INVALID', 'enter the price per share', { field: 'price' });
    // One price a day: setting it again corrects it.
    const same = l.prices.find((p) => p.secId === sec.id && p.date === req.date)?.id;
    return { id: putEntry(ctx, set, { ...base, price }, req.id ?? same), accountId: '', securityId: sec.id };
  }
  const neu = positive('qty', req.qty) ?? ctx.fail('INVALID', 'enter how many new shares', { field: 'qty' });
  const ratio = neu / (positive('oldShares', req.oldShares) ?? 1);
  if (ratio > 1000 || ratio * 1000 < 1) ctx.fail('INVALID', 'check the numbers of the split', { field: 'qty' });
  if (ratio === 1) ctx.fail('INVALID', 'the number of shares stays the same', { field: 'qty' });
  if (req.accountId && !l.acctById.has(req.accountId)) ctx.fail('INVALID', 'unknown investment account', { field: 'accountId' });
  const others = l.txns.filter((t) => t.id !== req.id);
  const countsFor = (a: Id | null) => !req.accountId || req.accountId === a;
  if (others.some((t) => t.type === 'split' && t.secId === sec.id && t.date === req.date && (!t.accountId || countsFor(t.accountId)))) ctx.fail('INVALID', `A split of ${label} on this day is already recorded`, { field: 'date' });
  const held = rebuild({ ...l, txns: others.filter((t) => t.date < req.date) }).lots.some((x) => x.secId === sec.id && countsFor(x.accountId));
  if (!held) ctx.fail('INVALID', `You held no ${label} before this day`, { field: 'date' });
  checkBook(ctx, l, [...others, { id: req.id ?? '#new', date: req.date, type: 'split', secId: sec.id, qty: ratio, price: 0, amount: 0, fees: 0, accountId: req.accountId ?? null }], 'qty');
  const id = putEntry(ctx, set, { ...base, qty: ratio, accountId: req.accountId ?? null }, req.id);
  syncLots(ctx, set);
  return { id, accountId: req.accountId ?? '', securityId: sec.id };
}
type PortfolioTradeReq = Req<'portfolio_trade'>;

// ───────────────────────────────────────────────────────────────────────────── handlers

export const handlers: MockHandlers = {
  /** Rust `portfolio_book`: accounts, securities, open lots (each account's cost-basis method), income and the latest transactions. */
  portfolio_book: (req, ctx) => {
    const set = resolvePf(ctx, req.instanceId);
    const l = readPortfolio(ctx, set);
    const book = rebuild(l);
    const tax = (id: Id | null) => (id ? (l.acctById.get(id)?.tax ?? 'taxable') : 'taxable');
    const key = (secId: Id | null) => (secId ? (l.secById.get(secId)?.key ?? '') : '');
    return {
      currency: baseCurrency(ctx),
      dbs: { accounts: set.dbs.accounts, securities: set.dbs.securities, transactions: set.dbs.txns, targets: set.dbs.targets },
      accounts: l.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, tax: a.tax })),
      securities: l.securities.map((s) => ({ id: s.id, symbol: s.key, name: s.name, assetClass: s.cls })).sort((a, b) => (a.symbol < b.symbol ? -1 : 1)),
      lots: book.lots.map((x) => ({ symbol: key(x.secId), accountId: x.accountId, accountName: l.acctById.get(x.accountId)?.name ?? '', taxTreatment: tax(x.accountId), acquired: x.acquired, qty: String(Math.round(x.qty * 1e8) / 1e8), costPerUnit: String(Math.round(x.cost) / 100), basis: centsToStr(Math.round(x.qty * x.cost)) })),
      income: l.txns
        .filter((t) => t.type === 'dividend' || t.type === 'interest' || t.type === 'reinvest')
        .map((t) => ({ id: t.id, date: t.date, symbol: key(t.secId), accountId: t.accountId ?? '', amount: centsToStr(Math.abs(t.amount) || Math.round(t.qty * t.price)), kind: t.type === 'interest' ? 'interest' : 'dividend', reinvested: t.type === 'reinvest', taxTreatment: tax(t.accountId) })),
      txns: [
        ...l.txns.slice().reverse().slice(0, 500).map((t) => ({ id: t.id, date: t.date, type: t.type, symbol: key(t.secId), name: t.secId ? (l.secById.get(t.secId)?.name ?? '') : '', accountId: t.accountId ?? '', qty: t.qty ? String(t.qty) : null, price: t.price ? centsToStr(t.price) : null, amount: t.amount ? centsToStr(Math.abs(t.amount)) : null, fees: centsToStr(t.fees) })),
        ...l.prices.slice().reverse().map((p) => ({ id: p.id, date: p.date, type: 'price', symbol: key(p.secId), name: l.secById.get(p.secId)?.name ?? '', accountId: '', qty: null, price: String(p.price), amount: null, fees: '0.00' })),
      ]
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .slice(0, 500),
      warnings: [],
      basisMethods: Object.fromEntries(l.accounts.map((a) => [a.id, a.basis])),
      basisDefault: l.basisDefault,
    };
  },

  /** Rust `portfolio_trade`: records a trade, dividend, interest or fee (adding the security and a Brokerage account when needed). */
  portfolio_trade: (req, ctx) => {
    const set = resolvePf(ctx, req.instanceId);
    const l = readPortfolio(ctx, set);
    const kind = req.type;
    if (!['buy', 'sell', 'dividend', 'interest', 'reinvest', 'fee', 'deposit', 'withdraw', 'opening', 'split', 'price'].includes(kind)) ctx.fail('INVALID', 'must be buy, sell, dividend, interest, reinvest, fee, deposit, withdraw, opening, split or price', { field: 'type' });
    if (req.id && !l.txns.some((t) => t.id === req.id) && !l.prices.some((p) => p.id === req.id)) ctx.fail('NOT_FOUND', 'investment transaction not found');
    const cashMove = kind === 'deposit' || kind === 'withdraw';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.date ?? '')) ctx.fail('INVALID', 'must be a date (YYYY-MM-DD)', { field: 'date' });
    if (kind === 'split' || kind === 'price') return mark(ctx, set, l, req);
    const dec = (field: string, v?: string): number | null => {
      if (v === undefined || String(v).trim() === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) ctx.fail('INVALID', 'invalid amount', { field });
      return n;
    };
    const qty = dec('qty', req.qty);
    const price = dec('price', req.price);
    const cash = dec('amount', req.amount);
    const fees = dec('fees', req.fees) ?? 0;
    if (fees < 0) ctx.fail('INVALID', 'must not be negative', { field: 'fees' });
    // `opening`: shares owned before they were recorded here, a transfer in at their cost (no cash pays for them).
    const trades = kind === 'buy' || kind === 'sell' || kind === 'reinvest' || kind === 'opening';
    if (trades && !(qty !== null && qty > 0)) ctx.fail('INVALID', 'enter how many shares', { field: 'qty' });
    if (trades && !(price !== null && price >= 0)) ctx.fail('INVALID', 'enter the price per share', { field: 'price' });
    if (!trades && !(cash !== null && cash > 0)) ctx.fail('INVALID', 'enter the amount', { field: 'amount' });
    const symbol = cashMove ? '' : req.symbol?.trim().toUpperCase() || '';
    if (!symbol && kind !== 'interest' && kind !== 'fee' && !cashMove) ctx.fail('INVALID', 'enter a ticker symbol', { field: 'symbol' });
    let accountId = req.accountId ?? l.accounts[0]?.id;
    if (req.accountId && !l.acctById.has(req.accountId)) ctx.fail('INVALID', 'unknown investment account', { field: 'accountId' });
    const sec = symbol ? l.securities.find((s) => s.key.split(':')[0].toUpperCase() === symbol.split(':')[0] || s.key.toUpperCase() === symbol) : undefined;
    const gross = trades ? (cash ?? (qty ?? 0) * (price ?? 0)) : (cash ?? 0);
    const storedType = kind === 'deposit' || kind === 'opening' ? 'transfer_in' : kind === 'withdraw' ? 'transfer_out' : kind;
    // The mock's lot replay reads a buy's cost as |amount| (fees included), sells' proceeds as |amount| − fees.
    const amountCents = Math.round(gross * 100) + (kind === 'buy' || kind === 'reinvest' ? Math.round(fees * 100) : 0);
    // Rust `check_book`: every sale needs the shares on its date, every withdrawal the cash (new problems only).
    const candidate: PfTxn = { id: req.id ?? '#new', date: req.date, type: storedType, secId: sec?.id ?? (symbol ? '#new-sec' : null), qty: trades ? (qty ?? 0) : 0, price: trades ? Math.round((price ?? 0) * 100) : 0, amount: amountCents, fees: Math.round(fees * 100), accountId: accountId ?? '#new-account' };
    checkBook(ctx, l, [...l.txns.filter((t) => t.id !== req.id), candidate], trades ? 'qty' : 'amount');
    if (!accountId) accountId = createAccount(ctx, set, 'Brokerage', 'taxable');
    const securityId: Id | null = sec?.id ?? (symbol ? addSecurity(ctx, set, symbol, req.name ?? '', req.assetClass) : null);
    const entry: PfEntry = { title: entryTitle(kind, symbol ? symbol.split(':')[0] : 'cash'), date: req.date, type: storedType, secId: securityId, accountId, qty: trades ? qty : null, price: trades ? price : null, amount: amountCents, fees: Math.round(fees * 100) };
    const id = putEntry(ctx, set, entry, req.id);
    // Rust `refresh_lots`: the Lots database follows the trade at once.
    syncLots(ctx, set);
    return { id, accountId, securityId };
  },

  /** Rust `portfolio_trade_delete`: refused while a later sale or withdrawal depends on the transaction. */
  portfolio_trade_delete: (req, ctx) => {
    const set = resolvePf(ctx, req.instanceId);
    const l = readPortfolio(ctx, set);
    if (!l.txns.some((t) => t.id === req.id) && !l.prices.some((p) => p.id === req.id)) ctx.fail('NOT_FOUND', 'investment transaction not found');
    checkBook(ctx, l, l.txns.filter((t) => t.id !== req.id), 'id');
    ctx.db.table<RowRecord>('db_rows').update(req.id, (x) => void (x.deletedAt = ctx.clock.now()));
    ctx.services.get<DbApi>('db.api')!.emitChanged(ctx, set.dbs.txns);
    syncLots(ctx, set);
  },

  /** Rust `portfolio_account_create`: an investment account with the tax treatment of its type. */
  portfolio_account_create: (req, ctx) => {
    const set = resolvePf(ctx, req.instanceId);
    if (!req.name?.trim()) ctx.fail('INVALID', 'must not be empty', { field: 'name' });
    if (!['401k', '403b', 'ira', 'roth_ira', 'hsa', 'taxable', '529', 'crypto', 'pension', 'other'].includes(req.type)) ctx.fail('INVALID', 'unknown account type', { field: 'type' });
    return { id: createAccount(ctx, set, req.name.trim(), req.type) };
  },

  portfolio_rebuild: async (req, ctx) => {
    const set = resolvePf(ctx, req.instanceId);
    const l = readPortfolio(ctx, set);
    const c = ctx as MockCallCtx;
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      c.checkCancelled();
      c.progress(i, steps, ['Reading transactions', 'Replaying lots', 'Matching sales', 'Classifying gains', 'Valuing positions', 'Checking invariants'][i]);
      await ctx.sleep(90);
    }
    const book = rebuild(l);
    syncLots(ctx, set);
    c.progress(steps, steps, 'Done');
    return { lots: book.lots.length, realizedEvents: book.realized.length };
  },

  portfolio_summary: (req, ctx) => summary(ctx, readPortfolio(ctx, resolvePf(ctx, req.instanceId))),

  portfolio_performance: (req, ctx) => {
    const l = readPortfolio(ctx, resolvePf(ctx, req.instanceId));
    const today = ctx.clock.today();
    const first = l.txns[0]?.date ?? today;
    const back = (days: number) => addDays(today, -days);
    const from = (() => {
      switch (req.range) {
        case '1m':
          return back(31);
        case '3m':
          return back(92);
        case 'ytd':
          return `${today.slice(0, 4)}-01-01`;
        case '1y':
          return back(365);
        case '5y':
          return back(365 * 5);
        default:
          return first;
      }
    })();
    const start = from < first ? first : from;
    const span = (new Date(`${today}T12:00:00`).getTime() - new Date(`${start}T12:00:00`).getTime()) / DAY;
    const step = span > 800 ? 7 : span > 400 ? 3 : 1;
    const pts = sweep(ctx, l, start, today, step);
    const twr: number[] = [];
    let idx = 1;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0 && pts[i - 1].value > 0) idx *= (pts[i].value - pts[i].flow) / pts[i - 1].value;
      twr.push(idx - 1);
    }
    const bench = req.benchmark ?? l.set.benchmark;
    let benchmark: number[] | undefined;
    if (bench && instrument(bench)) {
      const b0 = priceFor(ctx, bench, pts[0].day, today) ?? 1;
      benchmark = pts.map((p) => (priceFor(ctx, bench, p.day, today) ?? b0) / b0 - 1);
    }
    const flows = [{ date: pts[0].day, amount: -pts[0].value }, ...pts.slice(1).filter((p) => p.flow).map((p) => ({ date: p.day, amount: -p.flow })), { date: today, amount: pts[pts.length - 1].value }].filter((f) => f.amount !== 0);
    return {
      // Midnight UTC of each day, as Rust `date_to_millis`.
      t: pts.map((p) => Date.parse(`${p.day}T00:00:00Z`)),
      value: pts.map((p) => p.value / 100),
      contributions: pts.map((p) => p.contrib / 100),
      twr,
      benchmark,
      xirr: xirr(flows),
    };
  },

  portfolio_rebalance_plan: (req, ctx) => rebalance(ctx, readPortfolio(ctx, resolvePf(ctx, req.instanceId)), req),

  portfolio_dividends: (req, ctx) => {
    const l = readPortfolio(ctx, resolvePf(ctx, req.instanceId));
    const book = rebuild(l);
    const today = ctx.clock.today();
    const year = Number(req.year) || Number(today.slice(0, 4));
    const held = new Map<Id, number>();
    for (const x of book.lots) held.set(x.secId, (held.get(x.secId) ?? 0) + x.qty);
    const paid = new Array<number>(12).fill(0);
    const projected = new Array<number>(12).fill(0);
    for (const d of book.dividends) if (d.kind === 'dividend' && d.date <= today && Number(d.date.slice(0, 4)) === year) paid[Number(d.date.slice(5, 7)) - 1] += d.amount;
    // Rust `dividends::calendar`: each payer's last regular date, stepped by how often it pays.
    for (const f of dividendOutlook(book, held, today).bySecurity) {
      for (let k = 1; k <= 24; k++) {
        const d = addMonths(f.last, (12 / f.frequency) * k);
        const y = Number(d.slice(0, 4));
        if (y > year) break;
        if (d > today && y === year) projected[Number(d.slice(5, 7)) - 1] += f.forward / f.frequency;
      }
    }
    return paid.map((c, m) => ({ month: `${year}-${String(m + 1).padStart(2, '0')}`, paid: centsToStr(c), projected: centsToStr(Math.round(projected[m])) }));
  },

  portfolio_realized: (req, ctx) => {
    const l = readPortfolio(ctx, resolvePf(ctx, req.instanceId));
    const year = String(req.year);
    const ev = rebuild(l).realized.filter((e) => e.sold.startsWith(year));
    const lots = ev.map((e) => ({ symbol: l.secById.get(e.secId)?.key ?? '', accountId: e.accountId, acquired: e.acquired, sold: e.sold, qty: String(Math.round(e.qty * 10_000) / 10_000), proceeds: centsToStr(e.proceeds), basis: centsToStr(e.basis), gain: centsToStr(e.gain), term: e.term }));
    // Rust `realized_report`: the methods behind the year's sales, every account's when nothing was sold.
    const basisOfAcct = (id: Id) => l.acctById.get(id)?.basis ?? l.basisDefault;
    const used = new Set<CostBasisMethod>(ev.length ? ev.map((e) => basisOfAcct(e.accountId)) : l.accounts.map((a) => a.basis));
    if (!used.size) used.add(l.basisDefault);
    return { lots, totals: { short: centsToStr(ev.filter((e) => e.term === 'short').reduce((s, e) => s + e.gain, 0)), long: centsToStr(ev.filter((e) => e.term === 'long').reduce((s, e) => s + e.gain, 0)) }, methods: [...used].sort() };
  },
};

export function setup(ctx: MockCtx): void {
  // Rust app upkeep (`follow_lots`): the Lots databases follow every write to their inputs.
  followWrites(ctx);
  ctx.services.provide('portfolio.syncAllLots', syncAllLots);
  ctx.services.provide('portfolio.tuneupLots', tuneupLots);
  // Money HQ values the investment account through this (§16.8 cross-app link).
  ctx.services.provide('portfolio.valueAt', (c: MockCtx, day: string): number | null => {
    const set = pfSets(c).all()[0];
    if (!set || !dbs(c).has(set.dbs.txns)) return null;
    const l = readPortfolio(c, set);
    const today = c.clock.today();
    // Today's value IS portfolio_summary.totalValue (same quotes and rounding), so Money HQ's Brokerage row, net
    // worth and Portfolio's "Total value" can never differ — not even by a cent.
    if (day >= today) return strToCents(summary(c, l).totalValue.amount);
    return valueOfBook(c, l, rebuild(l, day), day, today);
  });
  /** Date of Portfolio's first transaction (Money HQ's net-worth series reaches back to it, like Rust). */
  ctx.services.provide('portfolio.firstDate', (c: MockCtx): string | null => {
    const set = pfSets(c).all()[0];
    if (!set || !dbs(c).has(set.dbs.txns)) return null;
    const days = readPortfolio(c, set).txns.map((t) => t.date).filter((d) => d > '1970-01-01');
    return days.length ? days.reduce((a, b) => (a < b ? a : b)) : null;
  });
  /** Realised gains and dividends for the tax estimator (§16.4). */
  ctx.services.provide('portfolio.taxYear', (instanceId: Id | null, year: number) => {
    const set = resolvePf(ctx, instanceId);
    const l = readPortfolio(ctx, set);
    const book = rebuild(l);
    const y = String(year);
    const taxableIds = new Set(l.accounts.filter((a) => a.tax === 'taxable').map((a) => a.id));
    const ev = book.realized.filter((e) => e.sold.startsWith(y) && taxableIds.has(e.accountId));
    const div = book.dividends.filter((d) => d.kind === 'dividend' && d.date.startsWith(y) && d.accountId && taxableIds.has(d.accountId)).reduce((s, d) => s + d.amount, 0);
    return { stcg: ev.filter((e) => e.term === 'short').reduce((s, e) => s + e.gain, 0), ltcg: ev.filter((e) => e.term === 'long').reduce((s, e) => s + e.gain, 0), dividends: div };
  });
}
