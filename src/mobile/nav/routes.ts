/**
 * Routes on the phone: the app's own routes plus three that exist only here (Search, Browse and a Browse folder), the
 * tabs, and what counts as "the same screen". Pure, except that an app route needs the installed apps to know which app
 * it opens.
 */
import type { AppRoute } from '@/app/router';
import type { Id, LifeAppInstance } from '@/backend/types';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { comingApps, comingAppOf, comingId } from './coming';

export type TabId = 'today' | 'tasks' | 'calendar' | 'money' | 'habits' | 'search' | 'browse';

/** A Browse section, or the id of a page whose pages are listed. */
export type FolderId = 'favorites' | 'projects' | 'documents' | 'spreadsheets' | 'apps' | (Id & {});

export type PhoneRoute = AppRoute | { t: 'search'; q?: string } | { t: 'browse' } | { t: 'folder'; id: FolderId };

/** Routes the desktop router has no name for: never mirrored into `useNav`. */
export function isPhoneOnly(r: PhoneRoute): r is Exclude<PhoneRoute, AppRoute> {
  // An app that is still being set up has a place here and none on the desktop.
  return r.t === 'search' || r.t === 'browse' || r.t === 'folder' || (r.t === 'app' && comingAppOf(r.instanceId) !== null);
}

type Apps = readonly Pick<LifeAppInstance, 'id' | 'appId' | 'detached'>[];
const apps = (): Apps => useWorkspace.getState().lifeapps;
const instance = (list: Apps, appId: string): Id | undefined => list.find((a) => a.appId === appId && !a.detached)?.id;

/** The app an app route opens (`money-hq`, `life-os`, …), if it is installed. */
export function appIdOf(instanceId: Id, list: Apps = apps()): string | undefined {
  return list.find((a) => a.id === instanceId)?.appId;
}

/**
 * The four tabs (IPHONE.md §2.1). Today and Browse are always there; the two in between are the first installed of a
 * fixed order, so the bar never has a hole and never moves by itself. An app that is being set up (`coming`) has its tab
 * already.
 */
export function tabsFor(list: Apps, coming: readonly string[] = comingApps(list)): TabId[] {
  const has = (appId: string) => !!instance(list, appId) || coming.includes(appId);
  const second: TabId = has('life-os') ? 'tasks' : 'calendar';
  const fourth: TabId = has('money-hq') ? 'money' : has('habits') ? 'habits' : second === 'calendar' ? 'search' : 'calendar';
  return ['today', second, fourth, 'browse'];
}

export function rootOf(tab: TabId, list: Apps = apps()): PhoneRoute {
  const app = (appId: string): PhoneRoute => {
    const id = instance(list, appId);
    return id ? { t: 'app', instanceId: id } : comingApps(list).includes(appId) ? { t: 'app', instanceId: comingId(appId) } : { t: 'home' };
  };
  switch (tab) {
    case 'tasks':
      return app('life-os');
    case 'money':
      return app('money-hq');
    case 'habits':
      return app('habits');
    case 'calendar':
      return { t: 'calendar' };
    case 'search':
      return { t: 'search' };
    case 'browse':
      return { t: 'browse' };
    default:
      return { t: 'home' };
  }
}

/** The Money tabs of the desktop app that are screens of their own here. */
const MONEY_SCREENS = new Set(['transactions', 'review', 'budget', 'accounts']);

/** One spelling per place: `today` is Home, an app's first tab is the app. */
export function normalise(r: PhoneRoute, list: Apps = apps()): PhoneRoute {
  if (r.t === 'today') return { t: 'home' };
  if (r.t === 'app' && r.tab && appIdOf(r.instanceId, list) === 'money-hq' && !MONEY_SCREENS.has(r.tab)) return { t: 'app', instanceId: r.instanceId };
  return r;
}

/** Identity of a screen. Two routes with one key are one screen (it gets the new route as props). */
export function phoneKey(r: PhoneRoute): string {
  switch (r.t) {
    case 'page':
    case 'row':
    case 'db':
    case 'sheet':
      return `${r.t}:${r.id}`;
    case 'folder':
      return `folder:${r.id}`;
    case 'app':
      return `app:${r.instanceId}${r.tab && MONEY_SCREENS.has(r.tab) ? `:${r.tab}` : ''}`;
    case 'settings':
      // Without a section it is the list of them, a screen of its own.
      return `settings:${r.section.split(':')[0]}`;
    case 'markets':
      return `markets:${r.symbol ?? ''}`;
    case 'lifeapps':
      return `lifeapps:${r.appId ?? ''}`;
    default:
      return r.t;
  }
}

export const sameScreen = (a: PhoneRoute | undefined, b: PhoneRoute | undefined): boolean => !!a && !!b && phoneKey(a) === phoneKey(b);
export const sameRoute = (a: PhoneRoute | undefined, b: PhoneRoute | undefined): boolean => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/**
 * Notes, records and spreadsheets use the bottom of the screen for their own tools, so they slide over the tab bar
 * (IPHONE.md §2.1).
 */
export function coversTabBar(r: PhoneRoute): boolean {
  if (r.t === 'row' || r.t === 'sheet') return true;
  if (r.t !== 'page') return false;
  const kind = useTree.getState().byId.get(r.id)?.kind;
  return kind === undefined || kind === 'doc' || kind === 'sheet';
}
