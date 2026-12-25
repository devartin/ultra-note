/** What a screen knows about its place in the stack (`useScreen`), and the titles its successors show on Back. */
import { createContext, useContext } from 'react';
import type { TabId } from './routes';

export interface ScreenInfo {
  /** This screen is the one in front (its tab is selected and nothing is on top of it). */
  active: boolean;
  /** The first screen of its tab: large title, no Back. */
  root: boolean;
  /** 0 for the root. */
  depth: number;
  tab: TabId;
  /** Key of this screen's scroll offset and title. */
  id: string;
  /** Key of the screen below. */
  below: string | null;
  /** The tab bar is visible under this screen (notes, records and spreadsheets cover it). */
  bar: boolean;
}

export const ScreenContext = createContext<ScreenInfo>({ active: true, root: true, depth: 0, tab: 'today', id: '', below: null, bar: true });

export function useScreen(): ScreenInfo {
  return useContext(ScreenContext);
}

const titles = new Map<string, string>();
export const setScreenTitle = (id: string, title: string): void => void titles.set(id, title);
export const screenTitle = (id: string | null): string => (id ? (titles.get(id) ?? '') : '');
