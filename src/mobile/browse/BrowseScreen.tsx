/**
 * Browse: where is it? One field that finds everything, then doors by name: favorites, the kinds of pages, the apps that
 * have no tab, Settings and Trash. Doors, not contents: each opens its own list.
 */
import { CalendarDays, ChevronRight, Plus, Search, Settings, Trash2, FileText, FolderKanban } from 'lucide-react';
import { useMemo, useState } from 'react';
import { appName } from '@/features/lifeapps/identity';
import { appIndexOf, useTree } from '@/stores/tree';
import { selectFavorites, useWorkspace } from '@/stores/workspace';
import { actionSheet, MoreRow, primeKeyboard, Row, Screen, Section } from '../kit';
import { sameScreen, type FolderId, type PhoneRoute } from '../nav/routes';
import { usePhoneNav } from '../nav/store';
import { newDocument, newProject } from './create';
import { appIcon, Glyph, SECTION_ICONS } from './glyphs';
import { PageRow } from './PageRow';
import { appPlaces, folderPages, hasSpreadsheets, hasPagesInside } from './pages';
import './browse.css';

/** Favorites at rest; the rest opens in place and stays open until the app restarts. */
const FAVORITES = 4;
let allFavorites = false;

const go = usePhoneNav.getState;
const openSearch = () => {
  primeKeyboard();
  go().open({ t: 'search' });
};
const NOBODY: ReadonlyMap<string, number> = new Map();

function add(): void {
  actionSheet({
    title: 'New',
    actions: [
      { label: 'Document', icon: FileText, types: true, onPress: () => void newDocument() },
      { label: 'Project', icon: FolderKanban, types: true, onPress: () => void newProject() },
    ],
  });
}

export default function BrowseScreen() {
  const byId = useTree((s) => s.byId);
  const children = useTree((s) => s.children);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const favorites = useWorkspace(selectFavorites);
  const roots = usePhoneNav((s) => s.stacks);
  const tabs = usePhoneNav((s) => s.tabs);
  const [all, setAll] = useState(allFavorites);

  const tree = useMemo(() => ({ byId, children }), [byId, children]);
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const stars = useMemo(() => folderPages('favorites', tree, apps, favorites, NOBODY), [tree, apps, favorites]);
  const hasTab = (r: PhoneRoute) => tabs.some((t) => sameScreen(roots[t][0], r));
  const places = appPlaces(lifeapps).filter((p) => !hasTab(p.route));
  // Never "1 more": that one takes no more room than the words.
  const shown = all || stars.length <= FAVORITES + 1 ? stars : stars.slice(0, FAVORITES);

  const door = (id: FolderId & keyof typeof SECTION_ICONS, title: string) => <Row leading={<Glyph icon={SECTION_ICONS[id]} />} title={title} onPress={() => go().open({ t: 'folder', id })} />;

  return (
    <Screen title="Browse" actions={[{ label: 'New', onPress: add }]} onPullSearch={openSearch}>
      <button type="button" className="ph-browse-find" onClick={openSearch}>
        <Search size={18} strokeWidth={2} aria-hidden />
        <span>Search everything</span>
      </button>
      {shown.length ? (
        <Section title="Favorites">
          {shown.map((p) => (
            <PageRow key={p.id} page={p} apps={apps} inside={hasPagesInside(tree, p, apps)} />
          ))}
          {shown.length < stars.length ? (
            <MoreRow
              onPress={() => {
                allFavorites = true;
                setAll(true);
              }}
            >
              {stars.length - shown.length} more
            </MoreRow>
          ) : null}
        </Section>
      ) : null}
      <Section>
        {door('projects', 'Projects')}
        {door('documents', 'Documents')}
        {hasSpreadsheets(byId) ? door('spreadsheets', 'Spreadsheets') : null}
        {hasTab({ t: 'calendar' }) ? null : <Row leading={<Glyph icon={CalendarDays} />} title="Calendar" onPress={() => go().open({ t: 'calendar' })} />}
      </Section>
      <section className="ph-section">
        <header className="ph-section-head">
          <h2>
            <button type="button" className="ph-browse-head" onClick={() => go().open({ t: 'folder', id: 'apps' })}>
              Apps
              <ChevronRight size={16} strokeWidth={2} aria-hidden />
            </button>
          </h2>
          {lifeapps.length ? (
            <button type="button" className="ph-link" aria-label="Add an app" onClick={() => go().open({ t: 'lifeapps' })}>
              Add
            </button>
          ) : null}
        </header>
        {lifeapps.length ? null : <Row leading={<Glyph icon={Plus} />} title="Add an app" onPress={() => go().open({ t: 'lifeapps' })} />}
        {places.map((p) => (
          <Row key={p.appId} leading={<Glyph icon={appIcon(p.appId)} />} title={p.appId === 'markets' ? 'Markets' : appName(p.appId)} onPress={() => go().open(p.route)} />
        ))}
      </section>
      <Section>
        <Row leading={<Glyph icon={Settings} />} title="Settings" onPress={() => go().open({ t: 'settings', section: '' })} />
        <Row leading={<Glyph icon={Trash2} />} title="Trash" onPress={() => go().open({ t: 'trash' })} />
      </Section>
    </Screen>
  );
}
