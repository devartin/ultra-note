/**
 * Money's data on the phone: the ledger and this month's overview, read once and shared by every Money screen that is
 * mounted (the tab keeps up to three), refreshed when a finance database changes. A tab that is not in front reads
 * nothing: it catches up when it is opened. Edits go through the desktop's commands and have an Undo.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { api, errorMessage, listen } from '@/backend';
import type { FinanceOverview, FinanceTxnFilter, Id } from '@/backend/types';
import { amountStr, ledgerRead, toTxn, type Txn, type TxnPatch } from '@/features/finance/MoneyHQ/ledger';
import { noteAppCurrency } from '@/features/finance/shared/currency';
import { todayIso } from '@/features/finance/shared/format';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { useScreen } from '../nav/screenContext';

export type LedgerView = Awaited<ReturnType<ReturnType<typeof ledgerRead>['fn']>>;

export interface MoneyBook {
  ledger: LedgerView | null;
  overview: FinanceOverview | null;
  /** Why there is nothing to show. A failed refresh keeps the last figures and says nothing. */
  error: string | null;
  /** Goes up with every change of the data: what else a screen reads is asked again. */
  rev: number;
}

const EMPTY: MoneyBook = { ledger: null, overview: null, error: null, rev: 0 };
const useBooks = create<Record<Id, MoneyBook>>(() => ({}));

interface Keep {
  users: number;
  seq: number;
  /** The day the figures are for; "" when a change came while nobody looked. */
  day: string;
  timer: ReturnType<typeof setTimeout> | null;
}
const keeps = new Map<Id, Keep>();
const keepOf = (id: Id): Keep => {
  let k = keeps.get(id);
  if (!k) keeps.set(id, (k = { users: 0, seq: 0, day: '', timer: null }));
  return k;
};

const patch = (id: Id, p: Partial<MoneyBook>) => useBooks.setState((s) => ({ [id]: { ...(s[id] ?? EMPTY), ...p } }));

async function load(id: Id): Promise<void> {
  const k = keepOf(id);
  const seq = ++k.seq;
  const day = todayIso();
  try {
    const [ledger, overview] = await Promise.all([ledgerRead(id).fn(), api.finance.overview({ instanceId: id, month: day.slice(0, 7) })]);
    if (seq !== k.seq) return;
    k.day = day;
    // Figures the screens format themselves are in the currency chosen when Money was set up.
    noteAppCurrency(id, ledger.view.currency || overview.netWorth.currency);
    patch(id, { ledger, overview, error: null });
  } catch (e) {
    if (seq === k.seq) patch(id, { error: errorMessage(e) || 'Something went wrong' });
  }
}

/** A change to Money's databases, or to Investments', whose value is in net worth. */
function concerns(id: Id, databaseId: Id): boolean {
  const ledger = useBooks.getState()[id]?.ledger;
  if (ledger && Object.values(ledger.view.dbs).includes(databaseId)) return true;
  const app = useTree.getState().byId.get(databaseId)?.appInstanceId;
  return !!app && (app === id || useWorkspace.getState().lifeapps.find((a) => a.id === app)?.appId === 'portfolio');
}

let wired = false;
function wire(): void {
  if (wired) return;
  wired = true;
  listen('db:changed', (e) => {
    for (const [id, k] of keeps) {
      if (!concerns(id, e.databaseId)) continue;
      if (!k.users) {
        k.day = '';
        continue;
      }
      if (k.timer) clearTimeout(k.timer);
      k.timer = setTimeout(() => refresh(id), 120);
    }
  });
}

function refresh(id: Id): void {
  patch(id, { rev: (useBooks.getState()[id]?.rev ?? 0) + 1 });
  void load(id);
}

/** Ledger and overview of a Money app, live while the screen is in front. */
export function useMoneyBook(instanceId: Id): MoneyBook & { retry: () => void } {
  const { active } = useScreen();
  useEffect(() => {
    if (!active || !instanceId) return;
    wire();
    const k = keepOf(instanceId);
    k.users += 1;
    const known = !!useBooks.getState()[instanceId]?.ledger;
    if (!known) void load(instanceId);
    else if (k.day !== todayIso()) refresh(instanceId);
    return () => {
      k.users -= 1;
    };
  }, [instanceId, active]);
  const book = useBooks((s) => s[instanceId]) ?? EMPTY;
  const retry = useCallback(() => refresh(instanceId), [instanceId]);
  return { ...book, retry };
}

// ─────────────────────────────────────────── transactions

export interface TxnQuery {
  filter: FinanceTxnFilter;
  search?: string;
  accountId?: Id;
  categoryId?: Id;
  from?: string;
  to?: string;
}

export interface TxnList {
  /** Null until the first answer. */
  rows: Txn[] | null;
  total: number;
  inflow: string;
  outflow: string;
  /** Rows not looked over yet, whatever the query. */
  review: number | null;
  error: string | null;
  more(): void;
  retry(): void;
}

const PAGE = 100;
/** Most rows one request may ask for. */
const WINDOW = 1000;

interface Loaded {
  key: string;
  rows: Txn[];
  total: number;
  inflow: string;
  outflow: string;
  review: number | null;
}
/** The list shown last: the same one opens with its rows while it is asked again. */
let seen: Loaded | null = null;

/** Rows edited or deleted here, before the backend's answer: open lists show it at once. */
const edits = new Set<(ids: Id[], p: TxnPatch | null) => void>();

/** A list of transactions, newest first, growing as it is scrolled; read again when the data changes. */
export function useTxnList(instanceId: Id, query: TxnQuery, rev: number): TxnList {
  const key = JSON.stringify([instanceId, query]);
  const [data, setData] = useState<Loaded | null>(() => (seen?.key === key ? seen : null));
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const st = useRef({ key, rows: data?.rows.length ?? 0, total: data?.total ?? 0, busy: false });
  if (data) seen = data;
  if (st.current.key !== key) st.current = { key, rows: 0, total: 0, busy: false };

  const read = useCallback(
    async (from: number, until: number) => {
      const id = ++seq.current;
      st.current.busy = true;
      try {
        const rows: Txn[] = [];
        let last: { total: number; inflow: string; outflow: string; counts: { review: number | null } } | null = null;
        for (let at = from; at < until; at += WINDOW) {
          const page = await api.finance.txnsQuery({ instanceId, ...query, offset: at, limit: Math.min(WINDOW, until - at) });
          if (id !== seq.current) return;
          rows.push(...page.rows.map(toTxn));
          last = page;
          if (at + WINDOW >= page.total) break;
        }
        if (!last) return;
        const got = last;
        setData((d) => {
          const all = from && d?.key === key ? [...d.rows, ...rows] : rows;
          st.current = { key, rows: all.length, total: got.total, busy: false };
          return { key, rows: all, total: got.total, inflow: got.inflow, outflow: got.outflow, review: got.counts.review };
        });
        setError(null);
      } catch (e) {
        if (id !== seq.current) return;
        st.current.busy = false;
        setError(errorMessage(e) || 'Something went wrong');
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const again = useCallback(() => void read(0, Math.max(PAGE, st.current.rows)), [read]);
  useEffect(again, [again, rev]);

  useEffect(() => {
    const apply = (ids: Id[], p: TxnPatch | null) =>
      setData((d) => {
        if (!d || !d.rows.some((t) => ids.includes(t.id))) return d;
        const rows = p ? d.rows.map((t) => (ids.includes(t.id) ? { ...t, ...p } : t)) : d.rows.filter((t) => !ids.includes(t.id));
        return { ...d, rows, total: d.total - (d.rows.length - rows.length) };
      });
    edits.add(apply);
    return () => void edits.delete(apply);
  }, []);

  const more = useCallback(() => {
    const s = st.current;
    if (!s.busy && s.rows && s.rows < s.total) void read(s.rows, s.rows + PAGE);
  }, [read]);
  // While another question is on its way the last answer stays, so typing does not blink.
  return { rows: data?.rows ?? null, total: data?.total ?? 0, inflow: data?.inflow ?? '0', outflow: data?.outflow ?? '0', review: data?.review ?? null, error, more, retry: again };
}

/** One transaction by its id and day, as Money reads it (its transfer, its split parts); null when it is gone. */
export async function findTxn(instanceId: Id, id: Id, date: string): Promise<Txn | null> {
  const page = await api.finance.txnsQuery({ instanceId, filter: 'all', from: date, to: date, offset: 0, limit: WINDOW });
  const hit = page.rows.find((t) => t.id === id || t.splits.some((s) => s.id === id));
  return hit ? toTxn(hit) : null;
}

const wire1 = (id: Id, p: TxnPatch) => ({
  id,
  ...('categoryId' in p ? { categoryId: p.categoryId ?? null } : {}),
  ...(p.payee !== undefined ? { payee: p.payee } : {}),
  ...(p.memo !== undefined ? { memo: p.memo } : {}),
  ...(p.date !== undefined ? { date: p.date } : {}),
  ...(p.accountId !== undefined ? { accountId: p.accountId } : {}),
  ...(p.amount !== undefined ? { amount: amountStr(p.amount) } : {}),
  ...(p.reviewed !== undefined && p.reviewed !== null ? { reviewed: p.reviewed } : {}),
});

/** Writes one change. Resolves to whether it was saved; a refusal is said and the lists are put right. */
export async function writeTxn(instanceId: Id, t: Txn, p: TxnPatch): Promise<boolean> {
  for (const fn of edits) fn([t.id], p);
  try {
    await api.finance.txnsUpdate({ instanceId, updates: [wire1(t.id, p)] });
    return true;
  } catch (e) {
    notify.fromError(e, 'Couldn’t change the transaction');
    refresh(instanceId);
    return false;
  }
}

/** What puts a transaction back to how it was before `p`. */
export function undoOf(t: Txn, p: TxnPatch): TxnPatch {
  const back: TxnPatch = {};
  if ('categoryId' in p) back.categoryId = t.categoryId;
  if (p.payee !== undefined && t.payee.trim()) back.payee = t.payee;
  if (p.memo !== undefined) back.memo = t.memo;
  if (p.date !== undefined) back.date = t.date;
  if (p.amount !== undefined) back.amount = t.amount;
  if (p.accountId !== undefined && t.accountId) back.accountId = t.accountId;
  if (p.reviewed !== undefined && t.reviewed !== null) back.reviewed = t.reviewed;
  return back;
}

/** Saves a change and offers to take it back. */
export async function saveTxn(instanceId: Id, t: Txn, p: TxnPatch, said: string): Promise<boolean> {
  const back = undoOf(t, p);
  if (!(await writeTxn(instanceId, t, p))) return false;
  notify.undo(said, async () => void (await writeTxn(instanceId, t, back)));
  return true;
}

/** Choosing a category is looking the transaction over (as on the desktop). Taking it away reviews nothing. */
export const categoryPatch = (t: Txn, categoryId: Id | null): TxnPatch => ({ categoryId, ...(categoryId && t.reviewed !== null ? { reviewed: true } : {}) });

/** Deletes a transaction with its split parts, with an Undo. */
export async function deleteTxn(instanceId: Id, t: Txn): Promise<boolean> {
  try {
    const { ids } = await api.finance.txnsDelete({ instanceId, ids: [t.id] });
    for (const fn of edits) fn([t.id], null);
    notify.undo('Transaction deleted', async () => {
      await api.db.rowsRestore({ ids });
      refresh(instanceId);
    });
    return true;
  } catch (e) {
    notify.fromError(e, 'Couldn’t delete the transaction');
    return false;
  }
}

/** The Money app a database belongs to. */
export function moneyOf(databaseId?: Id): Id | undefined {
  const apps = useWorkspace.getState().lifeapps;
  const own = databaseId ? useTree.getState().byId.get(databaseId)?.appInstanceId : undefined;
  return (own && apps.find((a) => a.id === own && a.appId === 'money-hq')?.id) || apps.find((a) => a.appId === 'money-hq' && !a.detached)?.id;
}
