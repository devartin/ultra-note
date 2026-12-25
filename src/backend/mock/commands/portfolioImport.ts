/**
 * Mock `portfolio_import_*` (Rust `commands/portfolio/broker.rs`): a broker's history file read, every row checked against
 * the book (new, already recorded, or a problem with its reason), added at once and taken back at once.
 */
import type { Id, PortfolioImportAccount, PortfolioImportPreview, PortfolioImportRow } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { readBrokerFile, type BrokerFile, type BrokerRow } from '../brokerFile';
import { centsToStr } from '../seed/finance';
import { vaultSettings } from '../lib/settings';
import type { DbApi, DbRecord, RowRecord } from './db';
import { addSecurity, bookProblems, checkBook, createAccount, entryTitle, putEntry, readPortfolio, resolvePf, splitApplies, splitShares, syncLots, type PfTxn } from './portfolio';

interface Staged {
  instanceId: Id;
  name: string;
  file: BrokerFile;
}
const files = new WeakMap<object, Map<Id, Staged>>();
const stagedOf = (ctx: MockCtx) => {
  let m = files.get(ctx.db);
  if (!m) files.set(ctx.db, (m = new Map()));
  return m;
};
type Ledger = ReturnType<typeof readPortfolio>;
type FileAccount = PortfolioImportPreview['accounts'][number];

const BROKER_NAME: Record<BrokerFile['broker'], string> = { fidelity: 'Fidelity', schwab: 'Schwab', vanguard: 'Vanguard', robinhood: 'Robinhood', trading212: 'Trading 212', interactive_brokers: 'Interactive Brokers', other: 'Brokerage' };
const STORED: Record<string, string> = { deposit: 'transfer_in', opening: 'transfer_in', withdraw: 'transfer_out' };
const TRADES = ['buy', 'sell', 'reinvest', 'opening'];

/** Rust `VaultSettings::day_first`: the date format when it says so, else what the region writes. */
function dayFirstOf(v: { dateFormat: string; locale: string }): boolean {
  if (v.dateFormat === 'dmy' || v.dateFormat === 'mdy') return v.dateFormat === 'dmy';
  try {
    const parts = new Intl.DateTimeFormat(v.locale || 'en-US', { day: 'numeric', month: 'numeric' }).formatToParts(new Date(2026, 11, 25));
    return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month');
  } catch {
    return false;
  }
}

function accountsOf(ctx: MockCtx, l: Ledger, file: BrokerFile, choices: PortfolioImportAccount[]): FileAccount[] {
  const names = [...file.accounts];
  if (!names.length || file.rows.some((r) => !r.account)) names.push('');
  const only = names.length === 1 && l.accounts.length === 1;
  return names.map((name) => {
    const chosen = choices.find((c) => c.name === name);
    if (chosen?.accountId && !l.acctById.has(chosen.accountId)) ctx.fail('INVALID', 'unknown investment account', { field: 'accountId' });
    const last4 = name.replace(/\D/g, '').slice(-4);
    const guess = l.accounts.find((a) => name && a.name.toLowerCase() === name.toLowerCase()) ?? l.accounts.find((a) => last4.length === 4 && a.name.includes(last4)) ?? (only ? l.accounts[0] : undefined);
    return { name, accountId: chosen ? (chosen.accountId ?? null) : (guess?.id ?? null), rows: file.rows.filter((r) => r.account === name).length };
  });
}

const dayNo = (d: string) => Date.parse(`${d}T12:00:00Z`) / 86_400_000;
const same = (t: PfTxn) => [t.date, t.type, t.accountId ?? '', t.secId ?? '', Math.round(t.qty * 1e4) / 1e4, Math.abs(t.amount) || Math.round(t.qty * t.price)].join('|');

/** 90 more shares on 10 is 10 for 1; brokers round shares, so the nearest plain ratio counts (Rust `ratio_from`). */
function ratioFrom(held: number, added: number): number | null {
  const r = (held + added) / held;
  if (!(r > 0)) return null;
  for (let old = 1; old <= 10; old++) {
    const neu = Math.round(r * old);
    if (neu > 0 && Math.abs(r - neu / old) <= 0.005 * r) return neu / old;
    const olds = Math.round(old / r);
    if (olds > 0 && Math.abs(r - old / olds) <= 0.005 * r) return old / olds;
  }
  return r;
}

function check(ctx: MockCtx, l: Ledger, file: BrokerFile, accounts: FileAccount[]): { rows: PortfolioImportRow[]; fresh: Map<number, PfTxn> } {
  const currency = vaultSettings(ctx).baseCurrency || 'USD';
  const today = ctx.clock.today();
  const accountFor = (r: BrokerRow) => accounts.find((a) => a.name === r.account)?.accountId ?? `#new:${r.account}`;
  const secFor = (symbol: string | null) => (symbol ? (l.securities.find((s) => s.key.split(':')[0].toUpperCase() === symbol)?.id ?? `#sec:${symbol}`) : null);
  const known = new Map<string, number>();
  for (const t of l.txns) known.set(same(t), (known.get(same(t)) ?? 0) + 1);
  const held = new Map<string, number>();
  const count = (t: PfTxn) => {
    if (t.type === 'split') {
      for (const [k, q] of held) if (splitApplies(t, k.split('|')[0], k.split('|')[1])) held.set(k, splitShares(q, t.qty));
      return;
    }
    const k = `${t.accountId}|${t.secId}`;
    if (['buy', 'reinvest', 'transfer_in'].includes(t.type)) held.set(k, (held.get(k) ?? 0) + t.qty);
    else if (t.type === 'sell' || t.type === 'transfer_out') held.set(k, Math.max(0, (held.get(k) ?? 0) - t.qty));
  };
  let next = 0;
  const fresh = new Map<number, PfTxn>();
  const status = new Map<number, [PortfolioImportRow['status'], string?]>();
  const ratios = new Map<number, number>();
  for (const r of file.rows) {
    const problem = r.problem ?? (r.currency && r.currency !== currency ? `This row is in ${r.currency}. Investments counts in ${currency}.` : r.date! > today ? 'This day has not come yet.' : null);
    if (problem || !r.kind || !r.date) {
      status.set(r.idx, ['problem', problem ?? undefined]);
      continue;
    }
    const trade = TRADES.includes(r.kind);
    const fees = Math.round(r.fees * 100);
    // The mock keeps a buy's cost with its fees inside (see `portfolio_trade`).
    const amount = Math.round(r.amount * 100) + (r.kind === 'buy' || r.kind === 'reinvest' ? fees : 0);
    const t: PfTxn = { id: `#file:${r.idx}`, date: r.date, type: STORED[r.kind] ?? r.kind, secId: secFor(r.symbol), qty: trade ? (r.qty ?? 0) : 0, price: trade ? Math.round((r.price ?? 0) * 100) : 0, amount, fees, accountId: accountFor(r) };
    while (next < l.txns.length && l.txns[next].date < t.date) count(l.txns[next++]);
    if (t.type === 'split') {
      if (l.txns.some((x) => splitApplies(x, t.accountId, t.secId) && Math.abs(dayNo(x.date) - dayNo(t.date)) <= 7)) {
        status.set(r.idx, ['duplicate']);
        continue;
      }
      const had = held.get(`${t.accountId}|${t.secId}`) ?? 0;
      const ratio = r.ratio ?? (had > 0 && r.qty !== null ? ratioFrom(had, r.qty) : null);
      if (!ratio) {
        status.set(r.idx, ['problem', 'The shares held before this split are not known. Record it with Add trade, Stock split.']);
        continue;
      }
      t.qty = ratio;
      ratios.set(r.idx, ratio);
    } else if ((known.get(same(t)) ?? 0) > 0) {
      known.set(same(t), known.get(same(t))! - 1);
      status.set(r.idx, ['duplicate']);
      continue;
    }
    count(t);
    status.set(r.idx, ['new']);
    fresh.set(r.idx, t);
  }
  const before = new Set(bookProblems(l, l.txns).map((p) => p.id));
  for (const p of bookProblems(l, [...l.txns, ...fresh.values()], true)) {
    if (before.has(p.id) || !p.id.startsWith('#file:')) continue;
    const idx = Number(p.id.slice(6));
    fresh.delete(idx);
    status.set(idx, ['problem', p.msg.includes('in cash') ? 'The account has less cash than this on that day. Add the cash it started with first.' : 'More shares than the account had on that day. Add what it held before this file starts first.']);
  }
  const str = (n: number | null, places: number) => (n === null ? null : String(Math.round(n * 10 ** places) / 10 ** places));
  const rows = file.rows.map((r): PortfolioImportRow => {
    const [st, note] = status.get(r.idx)!;
    return { idx: r.idx, date: r.date, type: r.kind, action: r.action.slice(0, 200), symbol: r.symbol, name: r.name.slice(0, 200), qty: str(r.kind === 'split' ? (ratios.get(r.idx) ?? r.ratio) : r.qty, 8), price: str(r.price, 4), amount: r.amount ? centsToStr(Math.round(r.amount * 100)) : null, fees: centsToStr(Math.round(r.fees * 100)), account: r.account, status: st, ...(note ? { note } : {}) };
  });
  return { rows, fresh };
}

function stagedFile(ctx: MockCtx, id: Id): Staged {
  return stagedOf(ctx).get(id) ?? ctx.fail('INVALID', 'this import expired; choose the file again', { field: 'importId' });
}

export const handlers: MockHandlers = {
  portfolio_import_preview: async (req, ctx) => {
    let importId = req.importId;
    if (!importId) {
      if (!req.grantId) ctx.fail('INVALID', 'choose a file', { field: 'grantId' });
      resolvePf(ctx, req.instanceId);
      const blob = ctx.grants.read(req.grantId!);
      const text = await blob.text();
      const dayFirst = dayFirstOf(vaultSettings(ctx));
      let file: BrokerFile;
      try {
        file = readBrokerFile(text, dayFirst);
      } catch (e) {
        return ctx.fail('INVALID', (e as Error).message, { field: 'grantId' });
      }
      importId = ctx.id();
      stagedOf(ctx).set(importId, { instanceId: req.instanceId, name: blob.name, file });
    }
    const { instanceId, name, file } = stagedFile(ctx, importId);
    const l = readPortfolio(ctx, resolvePf(ctx, instanceId));
    const accounts = accountsOf(ctx, l, file, req.accounts ?? []);
    const { rows, fresh } = check(ctx, l, file, accounts);
    const duplicates = rows.filter((r) => r.status === 'duplicate').length;
    return { importId, fileName: name, broker: file.broker, currency: vaultSettings(ctx).baseCurrency || 'USD', accounts, rows, newCount: fresh.size, duplicates, problems: rows.length - fresh.size - duplicates };
  },

  portfolio_import_commit: (req, ctx) => {
    const { instanceId, file } = stagedFile(ctx, req.importId);
    const set = resolvePf(ctx, instanceId);
    const l = readPortfolio(ctx, set);
    const accounts = accountsOf(ctx, l, file, req.accounts ?? []);
    const { fresh } = check(ctx, l, file, accounts);
    for (const i of req.skip ?? []) fresh.delete(i);
    if (!fresh.size) ctx.fail('INVALID', 'There is nothing left to add', { field: 'skip' });
    checkBook(ctx, l, [...l.txns, ...fresh.values()], 'skip');
    const out = { ids: [] as Id[], securityIds: [] as Id[], accountIds: [] as Id[] };
    const accountIds = new Map<string, Id>();
    const secIds = new Map<string, Id>();
    for (const r of file.rows) {
      const t = fresh.get(r.idx);
      if (!t || !r.kind) continue;
      if (!accountIds.has(r.account)) {
        const known = accounts.find((a) => a.name === r.account)?.accountId;
        const choice = req.accounts?.find((a) => a.name === r.account);
        const id = known ?? createAccount(ctx, set, choice?.newName?.trim() || r.account || BROKER_NAME[file.broker], choice?.newType ?? 'taxable');
        if (!known) out.accountIds.push(id);
        accountIds.set(r.account, id);
      }
      let secId = t.secId;
      if (secId?.startsWith('#sec:') && r.symbol) {
        if (!secIds.has(r.symbol)) {
          secIds.set(r.symbol, addSecurity(ctx, set, r.symbol, r.name, req.classes?.[r.symbol]));
          out.securityIds.push(secIds.get(r.symbol)!);
        }
        secId = secIds.get(r.symbol)!;
      }
      const label = r.symbol ?? 'cash';
      out.ids.push(putEntry(ctx, set, { title: entryTitle(r.kind, label), date: t.date, type: t.type, secId, accountId: accountIds.get(r.account)!, qty: t.qty || null, price: t.type === 'split' ? null : t.qty ? r.price : null, amount: t.type === 'split' ? null : t.amount, fees: t.fees }));
    }
    stagedOf(ctx).delete(req.importId);
    syncLots(ctx, set);
    return out;
  },

  portfolio_import_undo: (req, ctx) => {
    const set = resolvePf(ctx, req.instanceId);
    const l = readPortfolio(ctx, set);
    const left = l.txns.filter((t) => !req.ids.includes(t.id));
    checkBook(ctx, l, left, 'ids');
    const securities = req.securityIds.filter((id) => !left.some((t) => t.secId === id) && !l.prices.some((p) => p.secId === id));
    const accounts = req.accountIds.filter((id) => !left.some((t) => t.accountId === id));
    const rows = ctx.db.table<RowRecord>('db_rows');
    for (const id of [...req.ids, ...securities, ...accounts]) if (rows.has(id)) rows.update(id, (x) => void (x.deletedAt = ctx.clock.now()));
    const api = ctx.services.get<DbApi>('db.api')!;
    const dbs = ctx.db.table<DbRecord>('db_databases');
    for (const id of [set.dbs.txns, set.dbs.securities, set.dbs.accounts]) if (dbs.has(id)) api.emitChanged(ctx, id);
    syncLots(ctx, set);
  },
};
