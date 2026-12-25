/** A project: its documents and lists first, then its notes, which are an ordinary document. */
import { FileText, FolderInput } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Id, PageMeta } from '@/backend/types';
import { movePage } from '@/features/projects/actions';
import { appIndexOf, isTreeVisible, rootSectionOf, useTree, type AppIndex } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, Empty, MoreRow, openSheet, PhoneSheet, Row, Section } from '../kit';
import { newDocument } from '../browse/create';
import { PageGlyph } from '../browse/glyphs';
import { PageRow } from '../browse/PageRow';
import { nameOf } from '../browse/pages';
import { DocScreen } from './DocScreen';

/** Rows of Contents at rest. */
const FIRST = 7;

export default function ProjectScreen({ pageId, blockId }: { pageId: Id; blockId?: string }) {
  return <DocScreen key={pageId} pageId={pageId} blockId={blockId} contents={<Contents projectId={pageId} />} placeholder="Notes for this project" />;
}

function Contents({ projectId }: { projectId: Id }) {
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const kids = useTree(useShallow((s) => (s.children.get(projectId) ?? []).map((id) => s.byId.get(id)).filter((m): m is PageMeta => !!m && isTreeVisible(m) && !m.flags.inline)));
  const [all, setAll] = useState(false);
  const gone = useTree((s) => !!s.byId.get(projectId)?.deletedAt || !s.byId.has(projectId));
  const add = () =>
    actionSheet({
      title: 'Add to this project',
      actions: [
        { label: 'New document', icon: FileText, types: true, onPress: () => void newDocument('', projectId) },
        { label: 'Move a page here', icon: FolderInput, onPress: () => openSheet((close) => <MoveHere projectId={projectId} apps={apps} onClose={close} />) },
      ],
      note: 'On your Mac: spreadsheets, databases, apps',
    });
  if (gone) return null;
  // Never "1 more": that one takes no more room than the words.
  const shown = all || kids.length <= FIRST + 1 ? kids : kids.slice(0, FIRST);
  return (
    <Section title="Contents" action={{ label: 'Add', onPress: add }}>
      {shown.map((p) => (
        <PageRow key={p.id} page={p} apps={apps} />
      ))}
      {kids.length ? null : <p className="ph-note-none">Nothing in it yet.</p>}
      {shown.length < kids.length ? <MoreRow onPress={() => setAll(true)}>{kids.length - shown.length} more</MoreRow> : null}
    </Section>
  );
}

/** Pages that are not in a project yet, the ones used last first. */
function MoveHere({ projectId, apps, onClose }: { projectId: Id; apps: AppIndex; onClose(): void }) {
  const byId = useTree((s) => s.byId);
  const recentAt = useWorkspace((s) => s.recentAt);
  const pages = useMemo(() => {
    const at = (m: PageMeta) => Math.max(m.updatedAt, recentAt[m.id] ?? 0);
    return [...byId.values()].filter((m) => !m.parentId && m.id !== projectId && isTreeVisible(m) && !m.flags.project && !apps.hubs.has(m.id) && rootSectionOf(m, apps) === 'documents').sort((a, b) => at(b) - at(a));
  }, [byId, recentAt, projectId, apps]);
  return (
    <PhoneSheet open onClose={onClose} title="Move a page here" detents={['medium', 'large']}>
      {pages.length ? (
        <Section>
          {pages.map((p) => (
            <Row
              key={p.id}
              leading={<PageGlyph page={p} />}
              title={nameOf(p)}
              onPress={() => {
                onClose();
                void movePage(p.id, projectId);
              }}
            />
          ))}
        </Section>
      ) : (
        <Empty title="Every page has its place" body="Pages that are not in a project would be here." />
      )}
    </PhoneSheet>
  );
}
