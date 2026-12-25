/**
 * Pages that link here (§7.10): one quiet line at the foot of the text, "Linked from 3 pages", that opens in place to the
 * sources with a few words around each link. Nothing links here: nothing is drawn.
 */
import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, listen } from '@/backend';
import type { Backlink, Id } from '@/backend/types';
import { navigate } from '@/app/router';
import { cn } from '@/lib/cn';
import { spring } from '@/ui/motion/tokens';
import { PageGlyph } from '@/ui/icons/Icon';
import { readableSnippet } from '../lib/dateText';

export function Backlinks({ pageId }: { pageId: Id }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pageId]);
  const [links, setLinks] = useState<Backlink[] | null>(null);
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const load = () =>
      api.page
        .backlinks({ id: pageId })
        .then((l) => live && setLinks(l))
        .catch(() => live && setLinks([]));
    void load();
    const off = listen('page:changed', (e) => {
      if (e.id === pageId || e.docRev === undefined) return;
      if (t) clearTimeout(t);
      t = setTimeout(load, 600);
    });
    return () => {
      live = false;
      if (t) clearTimeout(t);
      off();
    };
  }, [pageId]);
  if (!links || !links.length) return null;
  const sources = new Set(links.map((l) => l.sourceId)).size;
  const rows = new Set(links.filter((l) => l.sourceKind === 'row').map((l) => l.sourceId)).size;
  return (
    <div className="emp-backlinks">
      <button type="button" className={cn('emp-backlinks-pill', open && 'is-open')} onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>
          Linked from {sources} {rows === sources ? (sources === 1 ? 'item' : 'items') : rows ? 'pages and items' : sources === 1 ? 'page' : 'pages'}
        </span>
        <ChevronRight size={13} className="emp-backlinks-chev" />
      </button>
      <AnimatePresence initial={false} mode="popLayout">
        {open ? (
          <m.ul
            key="list"
            className="emp-backlinks-list"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0, transition: { opacity: { duration: 0.16 }, y: spring.settle } }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
          >
            {links.map((l, i) => (
              <li key={`${l.sourceId}:${l.blockId ?? i}`}>
                <button type="button" className="emp-backlink" onClick={() => navigate(l.sourceKind === 'row' ? { t: 'row', id: l.sourceId } : l.blockId ? { t: 'page', id: l.sourceId, blockId: l.blockId } : { t: 'page', id: l.sourceId })}>
                  <span className="emp-backlink-icon"><PageGlyph icon={l.sourceIcon?.t === 'asset' ? null : l.sourceIcon} context="inline" fallback="file" /></span>
                  <span className="emp-backlink-body">
                    <span className="emp-backlink-title">
                      {l.sourceTitle || 'Untitled'}
                      {l.sourcePath?.length ? <span className="emp-backlink-where">{l.sourcePath[l.sourcePath.length - 1]}</span> : null}
                      <ArrowUpRight size={12} className="emp-backlink-arrow" />
                    </span>
                    <span className="emp-backlink-snippet">{readableSnippet(l.snippet)}</span>
                  </span>
                </button>
              </li>
            ))}
          </m.ul>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
