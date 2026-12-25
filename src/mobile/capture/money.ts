/** What the expense form needs from Money: its accounts, the account used last, and the categories used most. */
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import type { Id, RowDTO } from '@/backend/types';
import { isIncomeGroup } from '@/backend/figures';
import type { MoneyTarget } from '@/features/search/capture';
import type { Grammar } from './grammar';

export interface MoneySetup {
  target: MoneyTarget;
  /** Null when Money has no open account yet. */
  account: { id: Id; name: string } | null;
  /** Category ids, the most used first, for money out and money in. */
  out: Id[];
  in: Id[];
}

/** How many of the latest transactions say what is used most. */
const LOOK_BACK = 250;

/** What people write down first, before there is a history to go by. */
const EVERYDAY = ['groceries', 'dining out', 'coffee', 'transportation', 'shopping'];

/** Category ids by how often they were used, for each direction; those never used follow in their own order. Pure. */
export function mostUsed(rows: readonly RowDTO[], amount: Id, category: Id | undefined, all: readonly { id: Id; name?: string; group?: string }[]): { out: Id[]; in: Id[] } {
  const seen = { out: new Map<Id, number>(), in: new Map<Id, number>() };
  for (const r of rows) {
    const a = r.values[amount];
    const c = category ? r.values[category] : undefined;
    if (a?.t !== 'money' || !a.v || c?.t !== 'relation' || !c.v[0]) continue;
    const into = Number(a.v) < 0 ? seen.out : seen.in;
    into.set(c.v[0], (into.get(c.v[0]) ?? 0) + 1);
  }
  const known = new Set(all.map((c) => c.id));
  const income = new Set(all.filter((c) => c.group && isIncomeGroup(c.group)).map((c) => c.id));
  const everyday = (c: { name?: string }) => {
    const i = EVERYDAY.indexOf((c.name ?? '').trim().toLowerCase());
    return i < 0 ? EVERYDAY.length : i;
  };
  const list = [...all].sort((a, b) => everyday(a) - everyday(b));
  const order = (m: Map<Id, number>, other: Map<Id, number>, into: boolean) => {
    const used = [...m].filter(([id]) => known.has(id)).sort((x, y) => y[1] - x[1]).map(([id]) => id);
    const mine = new Set(used);
    // One that is only used the other way comes last ("Salary" is not where lunch goes).
    const rest = (into ? all : list).map((c) => c.id).filter((id) => !mine.has(id));
    // A paycheck is never what lunch was: for money out the income categories are left to "All".
    if (!into) return [...used, ...rest.filter((id) => !income.has(id) && !other.has(id)), ...rest.filter((id) => !income.has(id) && other.has(id))];
    return [...used, ...rest.filter((id) => income.has(id)), ...rest.filter((id) => !income.has(id) && !other.has(id)), ...rest.filter((id) => !income.has(id) && other.has(id))];
  };
  return { out: order(seen.out, seen.in, false), in: order(seen.in, seen.out, true) };
}

async function load(g: Grammar): Promise<MoneySetup | null> {
  const target = await g.loadMoneyTarget();
  if (!target) return null;
  const roles = target.txns.database.roles;
  const [account, res] = await Promise.all([
    g.captureAccount(target),
    api.db
      .query({ databaseId: target.txns.database.id, override: { sorts: [{ prop: roles['txn.date'], dir: 'desc' }] }, window: { offset: 0, limit: LOOK_BACK }, reqId: 0 })
      .catch(() => null),
  ]);
  const rows = res && !('notModified' in res) ? res.rows : [];
  return { target, account, ...mostUsed(rows, roles['txn.amount'], roles['txn.category'], target.categories) };
}

/** Null while it loads, `false` when Money could not be read. Asked once, the first time an expense is meant. */
export function useMoneySetup(g: Grammar | null, wanted: boolean): MoneySetup | null | false {
  const [setup, setSetup] = useState<MoneySetup | null | false>(null);
  const ask = wanted && !!g && setup === null;
  useEffect(() => {
    if (!ask || !g) return;
    let live = true;
    load(g).then(
      (s) => live && setSetup(s ?? false),
      () => live && setSetup(false),
    );
    return () => {
      live = false;
    };
  }, [ask, g]);
  return setup;
}
