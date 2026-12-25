/**
 * Portfolio client data (ULTRANOTE-1.0 §5): summary and performance via commands; accounts, securities, open lots
 * (each account's cost-basis method), income and recent transactions from the backend's compact book
 * (`portfolio_book`), with option keys and exact lot figures — no whole databases over IPC, no lot replay in TypeScript.
 */
import { useEffect, useMemo, useRef } from "react";
import { useQuotes } from "@/stores/market";
import { api } from "@/backend";
import type { CostBasisMethod, Id, PortfolioBook as BookView, PortfolioSummary, Quote, TaxTreatmentKey } from "@/backend/types";
import { useAsync, useDbChanged } from "../finance/shared/hooks";
import { num } from "../finance/shared/format";

export interface OpenLot {
  accountId: Id;
  accountName: string;
  taxTreatment: TaxTreatmentKey;
  acquired: string;
  qty: number;
  costPerUnit: number;
  /** Exact remaining cost basis of the lot. */
  basis: number;
}

export interface IncomeRow {
  id: Id;
  date: string;
  symbol: string;
  accountId: Id;
  amount: number;
  /** `dividend` or `interest`. */
  kind: string;
  reinvested: boolean;
  taxTreatment: TaxTreatmentKey;
}

export interface BookTxn {
  id: Id;
  date: string;
  /** buy, sell, dividend, reinvest, fee, split, transfer_in, transfer_out, return_of_capital, interest */
  type: string;
  symbol: string;
  name: string;
  accountId: Id;
  qty: number | null;
  price: number | null;
  amount: number | null;
  fees: number;
}

export interface PortfolioBook {
  dbs: BookView["dbs"];
  secByKey: Map<string, { id: Id; name: string; cls: string }>;
  accounts: Map<Id, { name: string; type: string; tax: TaxTreatmentKey }>;
  accountList: { id: Id; name: string; type: string; tax: TaxTreatmentKey }[];
  income: IncomeRow[];
  txns: BookTxn[];
  lotsFor: (symbol: string) => OpenLot[];
  /** An account's cost-basis method: its own "Basis method", else the one chosen in setup. */
  basisOf: (accountId: Id) => CostBasisMethod;
  /** The method chosen in setup (accounts without a "Basis method" of their own use it). */
  basisDefault: CostBasisMethod;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const nul = (s: string | null): number | null => (s === null ? null : num(s));

export function usePortfolioBook(instanceId: Id | undefined): PortfolioBook {
  const st = useAsync(() => (instanceId ? api.portfolio.book({ instanceId }) : Promise.resolve(null)), [instanceId]);
  const ids = st.data ? (Object.values(st.data.dbs).filter(Boolean) as Id[]) : [];
  useDbChanged(ids, st.reload);
  return useMemo(() => {
    const v = st.data;
    const lots = new Map<string, OpenLot[]>();
    for (const l of v?.lots ?? []) {
      const list = lots.get(l.symbol) ?? [];
      list.push({ accountId: l.accountId, accountName: l.accountName, taxTreatment: l.taxTreatment, acquired: l.acquired, qty: num(l.qty), costPerUnit: num(l.costPerUnit), basis: num(l.basis) });
      lots.set(l.symbol, list);
    }
    for (const list of lots.values()) list.sort((a, b) => (a.acquired < b.acquired ? -1 : a.acquired > b.acquired ? 1 : 0));
    const accountList = v?.accounts ?? [];
    return {
      dbs: v?.dbs ?? { accounts: null, securities: null, transactions: null, targets: null },
      secByKey: new Map((v?.securities ?? []).map((s) => [s.symbol, { id: s.id, name: s.name, cls: s.assetClass }])),
      accounts: new Map(accountList.map((a) => [a.id, { name: a.name, type: a.type, tax: a.tax }])),
      accountList,
      income: (v?.income ?? []).map((i) => ({ ...i, amount: num(i.amount) })),
      txns: (v?.txns ?? []).map((t) => ({ ...t, qty: nul(t.qty), price: nul(t.price), amount: nul(t.amount), fees: num(t.fees) })),
      lotsFor: (symbol: string) => lots.get(symbol) ?? [],
      basisOf: (accountId: Id) => v?.basisMethods?.[accountId] ?? v?.basisDefault ?? "fifo",
      basisDefault: v?.basisDefault ?? "fifo",
      loading: st.loading && !v,
      error: st.error,
      reload: st.reload,
    };
  }, [st.data, st.loading, st.error, st.reload]);
}

/**
 * How gains are worked out, in words: "first in, first out", "average cost", or both when accounts differ. With no
 * method at all (no accounts yet), the one chosen in setup (`fallback`).
 */
export function basisLabel(methods: Iterable<CostBasisMethod>, fallback: CostBasisMethod = "fifo"): string {
  const set = new Set(methods);
  if (set.size === 0) set.add(fallback);
  if (set.has("fifo") && set.has("average")) return "first in, first out and average cost";
  return set.has("average") ? "average cost" : "first in, first out";
}

/**
 * Which shares a sale counts as sold, as a sentence for the rebalance note: the oldest first (first in, first out),
 * at the average price paid (average cost), or each account's way. With no method at all, the one chosen in setup.
 */
export function basisSaleNote(methods: Iterable<CostBasisMethod>, fallback: CostBasisMethod = "fifo"): string {
  const set = new Set(methods);
  if (set.size === 0) set.add(fallback);
  const fifo = "your oldest shares are sold first (first in, first out)";
  const average = "each share sold costs the average price you paid (average cost)";
  if (set.has("fifo") && set.has("average")) return `The tax estimate follows each account’s method: ${fifo}, or ${average}.`;
  return `The tax estimate assumes ${set.has("average") ? average : fifo}.`;
}

export function usePortfolioSummary(instanceId: Id) {
  const s = useAsync(() => api.portfolio.summary({ instanceId }), [instanceId]);
  // The summary answers at once with the prices already on hand, a holding without one valued at cost (fix1
  // walk-enc#12, walk-plain#11). Those holdings are watched, and the summary is read again when a first quote arrives.
  const waiting = useMemo(() => (s.data?.holdings ?? []).filter((h) => h.price === null || h.price === undefined).map((h) => h.symbol), [s.data]);
  const quotes = useQuotes(waiting);
  const arrived = quotes.filter((q) => q && Number.isFinite(q.price)).map((q) => q!.symbol).join("|");
  const { reload } = s;
  useEffect(() => {
    if (arrived) reload();
  }, [arrived, reload]);
  return s;
}

export const CLASS_ORDER = ["US equity", "Intl developed", "Emerging", "Bonds", "Inflation-linked", "REIT", "Cash", "Crypto", "Other"];

/** Asset-class keys for a new security (`portfolio_trade.assetClass`) with their labels. */
export const ASSET_CLASS_OPTIONS = [
  { value: "us_equity", label: "US stocks" },
  { value: "intl_developed", label: "International stocks" },
  { value: "emerging", label: "Emerging markets" },
  { value: "bonds", label: "Bonds" },
  { value: "inflation_linked", label: "Inflation-protected bonds" },
  { value: "reit", label: "Real estate funds" },
  { value: "cash", label: "Cash" },
  { value: "crypto", label: "Crypto" },
  { value: "other", label: "Other" },
];

/** Asset classes of widely held funds, so a first trade in one lands in the right class without a lookup. */
const KNOWN_CLASSES: Record<string, string> = {
  BND: "bonds", AGG: "bonds", BNDX: "bonds", BSV: "bonds", BIV: "bonds", BLV: "bonds", VGIT: "bonds", VGSH: "bonds", VGLT: "bonds", IEF: "bonds", TLT: "bonds", SHY: "bonds", LQD: "bonds", VCIT: "bonds", VCSH: "bonds", MUB: "bonds", SCHZ: "bonds", FXNAX: "bonds", VBTLX: "bonds", VTEB: "bonds",
  TIP: "inflation_linked", SCHP: "inflation_linked", VTIP: "inflation_linked", STIP: "inflation_linked",
  VXUS: "intl_developed", VEA: "intl_developed", IEFA: "intl_developed", EFA: "intl_developed", SCHF: "intl_developed", VEU: "intl_developed", IXUS: "intl_developed", VTIAX: "intl_developed", FTIHX: "intl_developed", SPDW: "intl_developed",
  VWO: "emerging", IEMG: "emerging", EEM: "emerging", SCHE: "emerging", SPEM: "emerging",
  VNQ: "reit", SCHH: "reit", IYR: "reit", XLRE: "reit", VNQI: "reit",
  BTC: "crypto", ETH: "crypto", "BTC-USD": "crypto", "ETH-USD": "crypto", IBIT: "crypto", FBTC: "crypto",
  SGOV: "cash", BIL: "cash", VMFXX: "cash", SPAXX: "cash", SWVXX: "cash",
};

/** The asset class a ticker most likely belongs to (`null` when unknown: stocks and US funds default to US equity). */
export function guessAssetClass(symbol: string): string | null {
  return KNOWN_CLASSES[symbol.trim().toUpperCase()] ?? null;
}

/**
 * A holding's price in the portfolio's currency: the live quote when it is quoted in that currency, else the summary's,
 * which the backend converts. A dollar quote must not be shown, or multiplied, as euros.
 */
export function priceIn(currency: string, quote: Pick<Quote, "price" | "currency"> | undefined, h: { price?: number | null } | undefined): number | null {
  return quote && quote.currency === currency ? quote.price : (h?.price ?? null);
}

/** A price as the trade form keeps it: cents, or four decimals for a coin worth less than $2 (as prices are shown). */
export function unitPrice(price: number): string {
  const f = Math.abs(price) < 2 ? 10_000 : 100;
  return String(Math.round(price * f) / f);
}

/**
 * How many holdings have no price (offline, never fetched). Their value is their cost, so their gain is unknown —
 * shown as "—", never as $0.
 */
export function unpriced(s: { holdings: { price?: number | null }[] } | null | undefined): { count: number; all: boolean } {
  const n = s ? s.holdings.filter((h) => h.price === null || h.price === undefined).length : 0;
  return { count: n, all: !!s && s.holdings.length > 0 && n === s.holdings.length };
}

/** What the person recorded, out of a summary: shares, costs, cash, money put in and prices set by hand, not the market's prices. */
export function recorded(s: PortfolioSummary): string {
  return JSON.stringify([s.contributed?.amount, s.cash?.amount, s.divTtm.amount, s.holdings.map((h) => [h.symbol, h.qty, h.costBasis.amount, h.ownPriceOn ? h.price : null])]);
}

/**
 * A number that goes up when something was recorded (a trade, a split, an import, their undo): the charts and lists worked
 * out from the whole history ask again then, and only then, not with every price.
 */
export function useBookRev(s: PortfolioSummary | undefined): number {
  const seen = useRef<{ key: string | null; rev: number }>({ key: null, rev: 0 });
  const key = s ? recorded(s) : null;
  if (key !== null && key !== seen.current.key) seen.current = { key, rev: seen.current.key === null ? 0 : seen.current.rev + 1 };
  return seen.current.rev;
}
