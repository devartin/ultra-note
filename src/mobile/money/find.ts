/**
 * What Transactions is looking for: the words in its field and the choices beside it. It lives outside the screen so
 * Search ("Northline Fuel, in Transactions"), Budget and Accounts can open Transactions on what they were showing.
 */
import { create } from 'zustand';
import type { FinanceTxnFilter, Id } from '@/backend/types';
import { usePhoneNav } from '../nav/store';
import { moneyOf } from './data';

export type FindFilter = Extract<FinanceTxnFilter, 'all' | 'income' | 'transfers'>;

export interface Find {
  /** The field is showing. */
  open: boolean;
  /** Put the keyboard up when it opens (the person opened it to type). */
  typing: boolean;
  q: string;
  filter: FindFilter;
  accountId: Id | null;
  categoryId: Id | null;
  /** `YYYY-MM` */
  month: string | null;
}

export const NOTHING: Find = { open: false, typing: false, q: '', filter: 'all', accountId: null, categoryId: null, month: null };
export const useFind = create<Find>(() => NOTHING);
export const clearFind = (): void => useFind.setState(NOTHING);

/** Opens Transactions on these. */
export function showTransactions(find: Partial<Omit<Find, 'open'>>, instanceId = moneyOf()): void {
  if (!instanceId) return;
  useFind.setState({ ...NOTHING, ...find, open: true });
  usePhoneNav.getState().open({ t: 'app', instanceId, tab: 'transactions' });
}

/** Opens Transactions with these words in the field: a payee, an amount, a category or a note. */
export function findTransactions(q: string): void {
  showTransactions({ q });
}
