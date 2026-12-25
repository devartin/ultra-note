/**
 * "Move to": where a page can go. The top level when it is inside something, then projects, then documents. A page's own
 * More uses it too: `openMove(pageId)`.
 */
import { Search, Layers } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Id, PageMeta } from '@/backend/types';
import { movePage } from '@/features/projects/actions';
import { moveTargets } from '@/features/projects/targets';
import { searchNames } from '@/features/search/names';
import { appIndexOf, useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { Empty, openSheet, PhoneSheet, Row, Section } from '../kit';
import { Glyph, PageGlyph } from './glyphs';
import { nameOf } from './pages';
import './browse.css';

/** From this many places on, a field to find one. */
const FIND_FROM = 9;

export function openMove(pageId: Id): void {
  openSheet((close) => <MoveSheet pageId={pageId} onClose={close} />);
}

function MoveSheet({ pageId, onClose }: { pageId: Id; onClose(): void }) {
  const byId = useTree((s) => s.byId);
  const children = useTree((s) => s.children);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const [q, setQ] = useState('');
  const page = byId.get(pageId);
  const to = useMemo(() => moveTargets({ byId, children }, pageId, appIndexOf(lifeapps)), [byId, children, pageId, lifeapps]);
  const where = (m: PageMeta) => (m.parentId ? nameOf(byId.get(m.parentId)) : undefined);
  const pick = (list: PageMeta[]) => (q.trim() ? searchNames(q, list.map((m) => ({ title: nameOf(m), m }))).map((h) => h.item.m) : list);
  const projects = pick(to.projects.filter((m) => m.id !== page?.parentId));
  const documents = pick(to.documents.filter((m) => m.id !== page?.parentId));
  const many = to.projects.length + to.documents.length >= FIND_FROM;

  const move = (parentId: Id | null) => {
    onClose();
    void movePage(pageId, parentId);
  };
  const row = (m: PageMeta) => <Row key={m.id} leading={<PageGlyph page={m} />} title={nameOf(m)} detail={where(m)} onPress={() => move(m.id)} />;

  return (
    <PhoneSheet open onClose={onClose} title="Move to" detents={many ? ['large'] : ['medium', 'large']}>
      {many ? (
        <label className="ph-browse-field">
          <Search size={18} strokeWidth={2} aria-hidden />
          <input type="search" value={q} placeholder="Project or document" aria-label="Find a project or document" autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" onChange={(e) => setQ(e.target.value)} />
        </label>
      ) : null}
      {to.top && !q.trim() ? (
        <Section>
          <Row leading={<Glyph icon={Layers} />} title="Out, to the top level" onPress={() => move(null)} />
        </Section>
      ) : null}
      {projects.length ? <Section title="Projects">{projects.map(row)}</Section> : null}
      {documents.length ? <Section title="Documents">{documents.map(row)}</Section> : null}
      {!projects.length && !documents.length ? (
        q.trim() ? <Empty title={`Nothing called “${q.trim()}”`} /> : <Empty title="Nowhere to move it yet" body="Make a project or another document first." />
      ) : null}
    </PhoneSheet>
  );
}
