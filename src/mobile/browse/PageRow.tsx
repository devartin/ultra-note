/**
 * One page in a list: press it to open it, and the key at its end for the pages inside it. Slide it left for Favorite
 * and More; press and hold has the same choices, and so has the page's own More.
 */
import { ChevronRight, Ellipsis, FolderInput, Star, StarOff, Trash2 } from 'lucide-react';
import { memo } from 'react';
import type { Id, PageMeta } from '@/backend/types';
import { appName } from '@/features/lifeapps/identity';
import { formatRelative } from '@/lib/dates';
import { useTree, type AppIndex } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, haptic, Row, SwipeRow, type MenuAction } from '../kit';
import { usePhoneNav } from '../nav/store';
import { PageGlyph } from './glyphs';
import { openMove } from './MoveSheet';
import { nameOf, routeOf } from './pages';

export function trashPage(id: Id): void {
  haptic('warning');
  void useTree.getState().trash([id]);
}

const go = usePhoneNav.getState;

export interface PageRowProps {
  page: PageMeta;
  apps: AppIndex;
  /** It has pages of its own to list. */
  inside?: boolean;
  /** When it was last used (ms). */
  at?: number;
}

export const PageRow = memo(function PageRow({ page, apps, inside, at }: PageRowProps) {
  const favorite = useWorkspace((s) => !!s.workspace?.favorites.includes(page.id));
  const leaving = useTree((s) => s.leaving.has(page.id));
  const hub = apps.hubs.get(page.id);
  const title = hub ? appName(hub.appId) : nameOf(page);
  const when = at === undefined ? undefined : formatRelative(at);

  const star: MenuAction = {
    label: favorite ? 'Remove from Favorites' : 'Favorite',
    icon: favorite ? StarOff : Star,
    onPress: () => void useWorkspace.getState().toggleFavorite(page.id),
  };
  // An app stays where it is: it is one place, not a page to file away.
  const rest: MenuAction[] = hub
    ? []
    : [
        { label: 'Move to', icon: FolderInput, onPress: () => openMove(page.id) },
        { label: 'Delete', icon: Trash2, destructive: true, onPress: () => trashPage(page.id) },
      ];

  return (
    <div className="ph-browse-row" data-leaving={leaving ? '' : undefined}>
      <SwipeRow
        trailing={[
          { label: favorite ? 'Unfavorite' : 'Favorite', icon: favorite ? StarOff : Star, onAction: star.onPress },
          ...(rest.length ? [{ label: 'More', icon: Ellipsis, onAction: () => actionSheet({ title, actions: rest }) }] : []),
        ]}
      >
        <Row
          leading={<PageGlyph page={page} />}
          title={title}
          detail={when}
          label={when ? `${title}, last used ${when}` : undefined}
          menu={[star, ...rest]}
          onPress={() => go().open(routeOf(page, apps))}
          trailing={
            inside ? (
              <button type="button" className="ph-browse-inside" aria-label={`Pages in ${title}`} onClick={() => go().open({ t: 'folder', id: page.id })}>
                <ChevronRight size={20} strokeWidth={1.75} aria-hidden />
              </button>
            ) : undefined
          }
        />
      </SwipeRow>
    </div>
  );
});
