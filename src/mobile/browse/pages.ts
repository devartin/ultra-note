/**
 * Which pages a Browse list shows, in what order, and where a page opens. Pure: the screens hand over the page tree.
 *
 * "Last used" is when a page, or a page inside it, was opened or edited, whichever came later, so the order and the
 * time beside a title always agree.
 */
import type { AppRoute } from '@/app/router';
import type { Id, LifeAppInstance, PageMeta } from '@/backend/types';
import { isAppOwned, isProject, isTreeVisible, rootSectionOf, selectProjects, type AppIndex } from '@/stores/tree';
import type { FolderId } from '../nav/routes';

export interface Tree {
  byId: ReadonlyMap<Id, PageMeta>;
  children: ReadonlyMap<Id | null, readonly Id[]>;
}

export const nameOf = (m: Pick<PageMeta, 'title'> | undefined): string => m?.title.trim() || 'Untitled';

/** The sections of Browse that are lists of pages. */
export type PageSection = 'favorites' | 'projects' | 'documents' | 'spreadsheets';
const SECTIONS: ReadonlySet<string> = new Set<PageSection>(['favorites', 'projects', 'documents', 'spreadsheets']);
export const isPageSection = (id: FolderId): id is PageSection => SECTIONS.has(id);

/** A page people can open by itself: templates and tables that live inside a page are left out. */
export const isListed = (m: PageMeta): boolean => isTreeVisible(m) && !m.flags.inline;

/** Where a page opens. An app's front page is the app. */
export function routeOf(m: Pick<PageMeta, 'id'>, apps?: AppIndex): AppRoute {
  const hub = apps?.hubs.get(m.id);
  if (hub) return { t: 'app', instanceId: hub.instanceId };
  return { t: 'page', id: m.id };
}

/** The pages inside a page, in the order they have there. */
export function pagesIn(tree: Tree, parent: Id, apps: AppIndex): PageMeta[] {
  return (tree.children.get(parent) ?? []).map((id) => tree.byId.get(id)).filter((m): m is PageMeta => !!m && isListed(m) && !isAppOwned(m, apps));
}

/** Its pages are worth a list of their own. A project shows them itself, and an app is one place. */
export function hasPagesInside(tree: Tree, m: PageMeta, apps: AppIndex): boolean {
  return m.hasChildren && !isProject(m) && !apps.hubs.has(m.id) && pagesIn(tree, m.id, apps).length > 0;
}

export type Used = ReadonlyMap<Id, number>;

/** When each page, or a page inside it, was last opened or edited. */
export function lastUsed(byId: ReadonlyMap<Id, PageMeta>, openedAt: Readonly<Record<Id, number>>): Used {
  const out = new Map<Id, number>();
  for (const m of byId.values()) out.set(m.id, m.updatedAt);
  const lift = (from: PageMeta | undefined, at: number) => {
    const seen = new Set<Id>();
    for (let m = from; m && !seen.has(m.id); m = m.parentId ? byId.get(m.parentId) : undefined) {
      seen.add(m.id);
      if ((out.get(m.id) ?? 0) < at) out.set(m.id, at);
    }
  };
  for (const m of byId.values()) if (m.parentId) lift(byId.get(m.parentId), m.updatedAt);
  for (const id of Object.keys(openedAt)) lift(byId.get(id), openedAt[id]);
  return out;
}

export const usedAt = (used: Used, m: PageMeta): number => used.get(m.id) ?? m.updatedAt;

function lastUsedFirst(list: PageMeta[], used: Used): PageMeta[] {
  return list
    .map((m, i) => ({ m, i, at: usedAt(used, m) }))
    .sort((a, b) => b.at - a.at || a.i - b.i)
    .map((x) => x.m);
}

/** The pages of a Browse list. Favorites keep the person's own order, a page's pages the order they have in it. */
export function folderPages(folder: FolderId, tree: Tree, apps: AppIndex, favorites: readonly Id[], used: Used): PageMeta[] {
  if (folder === 'favorites') return favorites.map((id) => tree.byId.get(id)).filter((m): m is PageMeta => !!m && isTreeVisible(m));
  if (folder === 'projects') return lastUsedFirst(selectProjects({ byId: tree.byId as Map<Id, PageMeta>, children: tree.children as Map<Id | null, Id[]> }), used);
  if (folder === 'spreadsheets') return lastUsedFirst([...tree.byId.values()].filter((m) => m.kind === 'sheet' && isListed(m) && !apps.hubs.has(m.id)), used);
  if (folder === 'documents') return lastUsedFirst(pagesAtTop(tree, apps), used);
  return pagesIn(tree, folder, apps);
}

function pagesAtTop(tree: Tree, apps: AppIndex): PageMeta[] {
  return (tree.children.get(null) ?? []).map((id) => tree.byId.get(id)).filter((m): m is PageMeta => !!m && isListed(m) && rootSectionOf(m, apps) === 'documents');
}

export const hasSpreadsheets = (byId: ReadonlyMap<Id, PageMeta>): boolean => {
  for (const m of byId.values()) if (m.kind === 'sheet' && isListed(m)) return true;
  return false;
};

/** One order for the apps, whichever was added first. */
const APP_ORDER = ['life-os', 'habits', 'money-hq', 'portfolio', 'markets', 'tax-organizer', 'spreadsheet-studio'];
export const byAppOrder = (a: string, b: string): number => (APP_ORDER.indexOf(a) + 1 || 99) - (APP_ORDER.indexOf(b) + 1 || 99);

export interface AppPlace {
  appId: string;
  route: AppRoute;
}

/**
 * The apps that are set up, and Markets beside Investments (it needs no setup; everybody else finds it under Add). Spreadsheet Studio opens the same list as
 * Spreadsheets, and one room needs one name: it is not here.
 */
export function appPlaces(lifeapps: readonly LifeAppInstance[]): AppPlace[] {
  const out: AppPlace[] = lifeapps.filter((a) => !a.detached && a.appId !== 'spreadsheet-studio').map((a) => ({ appId: a.appId, route: { t: 'app', instanceId: a.id } }));
  if (out.some((a) => a.appId === 'portfolio')) out.push({ appId: 'markets', route: { t: 'markets' } });
  return out.sort((a, b) => byAppOrder(a.appId, b.appId));
}
