/**
 * One Browse list: Favorites, Projects, Documents, Spreadsheets, Apps, or the pages inside a page. The page used last
 * comes first. The order is read when the list opens and holds while it is open, so a row is where you left it when you
 * come back from a page.
 */
import { useCallback, useMemo, useState } from 'react';
import type { PageMeta } from '@/backend/types';
import { appIndexOf, useTree } from '@/stores/tree';
import { selectFavorites, useWorkspace } from '@/stores/workspace';
import { Empty, Screen, Section, useTypeScale, VirtualList } from '../kit';
import { LARGE } from '../kit/typeScale';
import type { FolderId } from '../nav/routes';
import { AppsScreen } from './AddAppScreen';
import { newDocument, newProject } from './create';
import { PageRow } from './PageRow';
import { folderPages, hasPagesInside, isPageSection, lastUsed, nameOf, usedAt } from './pages';
import './browse.css';

const TITLES = { favorites: 'Favorites', projects: 'Projects', documents: 'Documents', spreadsheets: 'Spreadsheets' } as const;

/** Longer lists keep only the rows near the screen in the page. */
const WINDOW_FROM = 60;

export default function FolderScreen({ folder }: { folder: FolderId }) {
  return folder === 'apps' ? <AppsScreen /> : <Pages key={folder} folder={folder} />;
}

const keyOf = (p: PageMeta) => p.id;

function Pages({ folder }: { folder: FolderId }) {
  const byId = useTree((s) => s.byId);
  const children = useTree((s) => s.children);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const favorites = useWorkspace(selectFavorites);
  const [used] = useState(() => lastUsed(useTree.getState().byId, useWorkspace.getState().recentAt));

  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const tree = useMemo(() => ({ byId, children }), [byId, children]);
  const pages = useMemo(() => folderPages(folder, tree, apps, favorites, used), [folder, tree, apps, favorites, used]);
  // In an order of the person's own, a time would only be noise.
  const timed = folder === 'projects' || folder === 'documents' || folder === 'spreadsheets';

  const row = useCallback((p: PageMeta) => <PageRow page={p} apps={apps} inside={hasPagesInside(tree, p, apps)} at={timed ? usedAt(used, p) : undefined} />, [apps, tree, timed, used]);

  const title = isPageSection(folder) ? TITLES[folder] : nameOf(byId.get(folder));
  const make = folder === 'projects' ? () => void newProject() : folder === 'documents' ? () => void newDocument() : undefined;
  const long = pages.length >= WINDOW_FROM;
  // Large text puts the time under the title.
  const large = useTypeScale() >= LARGE;

  return (
    <Screen title={title} large actions={make && pages.length ? [{ label: 'New', onPress: make }] : undefined}>
      {pages.length === 0 ? (
        <NoPages folder={folder} make={make} />
      ) : long ? (
        <VirtualList count={pages.length} at={(i) => pages[i]} keyOf={keyOf} rowHeight={large ? 64 : 50} render={row} />
      ) : (
        <Section>
          {pages.map((p) => (
            <div key={p.id}>{row(p)}</div>
          ))}
        </Section>
      )}
    </Screen>
  );
}

function NoPages({ folder, make }: { folder: FolderId; make?(): void }) {
  switch (folder) {
    case 'projects':
      return <Empty title="No projects yet" body="A project keeps the documents and lists for one thing together." action={make && { label: 'New project', onPress: make }} />;
    case 'documents':
      return <Empty title="No documents yet" body="Notes, plans and anything else you write." action={make && { label: 'New document', onPress: make }} />;
    case 'favorites':
      return <Empty title="No favorites yet" body="Open a page, choose More, then Favorite. It is then first in Browse." />;
    case 'spreadsheets':
      return <Empty title="No spreadsheets yet" body="Make one on your Mac. Here you can read it and change what is in a cell." />;
    default:
      return <Empty title="No pages inside" />;
  }
}
