/**
 * Backlinks (§7.10): a pill under the title, "N backlinks"; expands to sources with ±60-char snippets.
 * DESIGN §1.6: nothing animates height. The list mounts at its full size and fades in (items rise in a CSS stagger);
 * on close it pops out of flow (`popLayout`) while it fades. The page body below glides with a `layout="position"`
 * FLIP keyed on `open` (PageView), so `open` is controlled by the page.
 */
import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, ChevronRight, Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, listen } from '@/backend';
import type { Backlink, Id } from '@/backend/types';
import { navigate } from '@/app/router';
import { cn } from '@/lib/cn';
import { spring } from '@/ui/motion/tokens';
import { PageGlyph } from '@/ui/icons/Icon';
import { readableSnippet } from '../lib/dateText';

export function Backlinks({ pageId, open, onOpenChange }: { pageId: Id; open: boolean; onOpenChange: (open: boolean) => void }) {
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
  return (
    <div className="emp-backlinks">
      <button type="button" className={cn('emp-backlinks-pill', open && 'is-open')} onClick={() => onOpenChange(!open)} aria-expanded={open}>
        <Link2 size={13} />
        <span>
          {links.length} backlink{links.length === 1 ? '' : 's'}
          {sources !== links.length ? ` · ${sources} page${sources === 1 ? '' : 's'}` : ''}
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
                <button type="button" className="emp-backlink" onClick={() => navigate(l.blockId ? { t: 'page', id: l.sourceId, blockId: l.blockId } : { t: 'page', id: l.sourceId })}>
                  <span className="emp-backlink-icon"><PageGlyph icon={l.sourceIcon?.t === 'asset' ? null : l.sourceIcon} context="inline" fallback="file" /></span>
                  <span className="emp-backlink-body">
                    <span className="emp-backlink-title">
                      {l.sourceTitle}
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
