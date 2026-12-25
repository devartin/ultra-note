/**
 * Route → screen. Every screen is a lazy chunk at a fixed path (IPHONE.md §7.2); lanes replace their file in place and
 * keep the props below.
 */
import { Suspense } from 'react';
import type { Id } from '@/backend/types';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { Screen, ScreenSkeleton } from '../kit/Screen';
import { ScreenBoundary } from '../kit/ScreenBoundary';
import { Empty } from '../kit/Empty';
import { lazyScreen, type LazyScreen } from './lazyScreen';
import { comingAppOf } from './coming';
import { appIdOf, phoneKey, type FolderId, type PhoneRoute } from './routes';

export const TodayScreen = lazyScreen<Record<string, never>>(() => import('../today/TodayScreen'));
export const HabitsScreen = lazyScreen<{ instanceId: Id }>(() => import('../habits/HabitsScreen'));
export const TasksScreen = lazyScreen<{ instanceId: Id; tab?: string }>(() => import('../tasks/TasksScreen'));
export const NoteScreen = lazyScreen<{ pageId: Id; blockId?: string }>(() => import('../notes/NoteScreen'));
export const ProjectScreen = lazyScreen<{ pageId: Id; blockId?: string }>(() => import('../notes/ProjectScreen'));
export const BrowseScreen = lazyScreen<Record<string, never>>(() => import('../browse/BrowseScreen'));
export const FolderScreen = lazyScreen<{ folder: FolderId }>(() => import('../browse/FolderScreen'));
export const AddAppScreen = lazyScreen<{ appId?: string }>(() => import('../browse/AddAppScreen'));
export const TrashScreen = lazyScreen<Record<string, never>>(() => import('../browse/TrashScreen'));
export const SearchScreen = lazyScreen<{ q?: string }>(() => import('../search/SearchScreen'));
export const RecordsScreen = lazyScreen<{ pageId: Id; viewId?: Id }>(() => import('../records/RecordsScreen'));
export const SheetScreen = lazyScreen<{ pageId: Id; sheetId?: Id }>(() => import('../sheets/SheetScreen'));
export const MoneyScreen = lazyScreen<{ instanceId: Id }>(() => import('../money/MoneyScreen'));
export const TransactionsScreen = lazyScreen<{ instanceId: Id }>(() => import('../money/TransactionsScreen'));
export const ReviewScreen = lazyScreen<{ instanceId: Id }>(() => import('../money/ReviewScreen'));
export const BudgetScreen = lazyScreen<{ instanceId: Id }>(() => import('../money/BudgetScreen'));
export const AccountsScreen = lazyScreen<{ instanceId: Id }>(() => import('../money/AccountsScreen'));
export const InvestScreen = lazyScreen<{ instanceId: Id }>(() => import('../invest/InvestScreen'));
export const MarketsScreen = lazyScreen<{ symbol?: string }>(() => import('../invest/MarketsScreen'));
export const TaxScreen = lazyScreen<{ instanceId: Id }>(() => import('../invest/TaxScreen'));
export const CalendarScreen = lazyScreen<Record<string, never>>(() => import('../calendar/CalendarScreen'));
export const SettingsScreen = lazyScreen<{ section: string }>(() => import('../settings/SettingsScreen'));
export const TransferScreen = lazyScreen<Record<string, never>>(() => import('../settings/TransferScreen'));
/** An app first run is still setting up. */
const ComingScreen = lazyScreen<{ appId: string }>(() => import('./ComingScreen'));
/** Loads the row once and shows it as a task, a transaction, an event or a record. */
export const RowDispatch = lazyScreen<{ rowId: Id }>(() => import('./RowDispatch'));

/** The kit on one screen, in browser previews: `#/lifeapps/kit`. */
const PREVIEW = import.meta.env.VITE_ALLOW_MOCK === '1' || import.meta.env.VITE_BRIDGE === '1';
const Demo = PREVIEW ? lazyScreen<Record<string, never>>(() => import('../dev/Demo')) : null;

const MONEY: Record<string, LazyScreen<{ instanceId: Id }>> = {
  transactions: TransactionsScreen,
  review: ReviewScreen,
  budget: BudgetScreen,
  accounts: AccountsScreen,
};

/** Warm a route's chunk: on press, and at idle for the tabs (MobileRoot). */
export function preloadScreen(r: PhoneRoute): void {
  const e = pick(r)?.screen;
  if (e) void e.load().catch(() => undefined);
}

interface Picked {
  screen: LazyScreen<never>;
  props: object;
}
const at = <P extends object>(screen: LazyScreen<P>, props: P): Picked => ({ screen: screen as unknown as LazyScreen<never>, props });

/** The screen of a route; null for a page that is not in the workspace. */
function pick(r: PhoneRoute): Picked | null {
  switch (r.t) {
    case 'page': {
      const meta = useTree.getState().byId.get(r.id);
      if (meta?.kind === 'database') return at(RecordsScreen, { pageId: r.id });
      if (meta?.kind === 'sheet') return at(SheetScreen, { pageId: r.id });
      if (meta?.kind === 'app' || meta?.kind === 'dashboard') return pick({ t: 'app', instanceId: meta.appInstanceId ?? r.id });
      if (meta?.flags.project) return at(ProjectScreen, { pageId: r.id, blockId: r.blockId });
      // Not in the tree: a page in Trash, or one that is gone. NoteScreen loads it and says which.
      return at(NoteScreen, { pageId: r.id, blockId: r.blockId });
    }
    case 'db':
      return at(RecordsScreen, { pageId: r.id, viewId: r.viewId });
    case 'row':
      return at(RowDispatch, { rowId: r.id });
    case 'sheet':
      return at(SheetScreen, { pageId: r.id, sheetId: r.sheetId });
    case 'app': {
      const coming = comingAppOf(r.instanceId);
      if (coming) return at(ComingScreen, { appId: coming });
      switch (appIdOf(r.instanceId)) {
        case 'life-os':
          return at(TasksScreen, { instanceId: r.instanceId, tab: r.tab });
        case 'habits':
          return at(HabitsScreen, { instanceId: r.instanceId });
        case 'money-hq':
          return at(MONEY[r.tab ?? ''] ?? MoneyScreen, { instanceId: r.instanceId });
        case 'portfolio':
          return at(InvestScreen, { instanceId: r.instanceId });
        case 'tax-organizer':
          return at(TaxScreen, { instanceId: r.instanceId });
        case 'spreadsheet-studio':
          return at(FolderScreen, { folder: 'spreadsheets' });
        default:
          return null;
      }
    }
    case 'markets':
      return at(MarketsScreen, { symbol: r.symbol });
    case 'calendar':
      return at(CalendarScreen, {});
    case 'lifeapps':
      if (PREVIEW && Demo && r.appId === 'kit') return at(Demo, {});
      return at(AddAppScreen, { appId: r.appId });
    case 'trash':
      return at(TrashScreen, {});
    case 'settings':
      return r.section === 'transfer' ? at(TransferScreen, {}) : at(SettingsScreen, { section: r.section });
    case 'search':
      return at(SearchScreen, { q: r.q });
    case 'browse':
      return at(BrowseScreen, {});
    case 'folder':
      return at(FolderScreen, { folder: r.id });
    default:
      return at(TodayScreen, {});
  }
}

export function RouteScreen({ route }: { route: PhoneRoute }) {
  // A page's kind and the installed apps decide the screen; both can arrive after the route does.
  useTree((s) => (route.t === 'page' ? s.byId.get(route.id)?.kind : undefined));
  useWorkspace((s) => (route.t === 'app' ? s.lifeapps.length : 0));
  const p = pick(route);
  if (!p)
    return (
      <Screen title="Not here">
        <Empty title="This app isn’t in your workspace" body="It may have been removed. Your other apps are in Browse." />
      </Screen>
    );
  const C = p.screen.C as React.ComponentType<object>;
  return (
    <ScreenBoundary resetKey={phoneKey(route)}>
      <Suspense fallback={<ScreenSkeleton title={titleOf(route)} />}>
        <C {...p.props} />
      </Suspense>
    </ScreenBoundary>
  );
}

/** What is known of a screen's title before its chunk is in. */
function titleOf(r: PhoneRoute): string {
  if (r.t === 'page' || r.t === 'db' || r.t === 'sheet') return useTree.getState().byId.get(r.id)?.title ?? '';
  return '';
}
