/** Shared context for one rendered database view (schema, view, controller and view-level actions). */
import { createContext, useContext } from 'react';
import type { CellValue, DbSchema, Id, Property, View } from '@/backend/types';
import type { ViewController } from './ViewController';
import type { ViewActions } from './view/viewActions';

/** What the header's two panels show: "Search or filter", or a page of View. */
export type PanelPage = 'find' | 'view' | 'sort' | 'group' | 'props' | 'add';

export interface DbViewCtx {
  databaseId: Id;
  schema: DbSchema;
  view: View;
  controller: ViewController;
  propsById: Map<Id, Property>;
  inline: boolean;
  readOnly: boolean;
  patchView(patch: Partial<View>): void;
  openRow(rowId: Id, mode?: 'peek' | 'page'): void;
  /** Open "Search or filter", optionally adding a rule for a property. */
  openFilter(propId?: Id): void;
  /** The panel that is open under the header keys, and the way to open one from anywhere (a menu, a key, the palette). */
  panel: PanelPage | null;
  openPanel(page: PanelPage | null): void;
  views: ViewActions;
  exportView(format: 'csv' | 'xlsx'): Promise<void>;
  addProperty(): void;
  openImport(): void;
  openTemplates(): void;
  /** `hold`: the row keeps its place while it is named (`ViewController.createRow`). */
  newRow(values?: Record<Id, CellValue>, opts?: { group?: string; afterId?: Id; open?: boolean; templateId?: Id; hold?: boolean }): Promise<Id | null>;
  /** What the view's search field holds; every layout but the chart shows only the rows that match. */
  search: string;
  setSearch(q: string): void;
}

export const DbViewContext = createContext<DbViewCtx | null>(null);

export function useDbView(): DbViewCtx {
  const c = useContext(DbViewContext);
  if (!c) throw new Error('useDbView outside a database view');
  return c;
}
