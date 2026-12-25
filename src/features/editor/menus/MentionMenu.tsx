/**
 * `@` mentions and `[[` page links (§7.2): pages from search (recents first when empty), a page's headings after "#"
 * ("Lisbon#bud"; nothing before the "#" is this page), tasks and other rows from two letters on, natural-language dates
 * ("today", "next fri", "Dec 3 3pm", "in 2 weeks"), and "Create page 'x'" for `[[`.
 */
import type { Editor } from '@tiptap/core';
import { PageGlyphWith } from '@/ui/icons/glyphCore';
import { GLYPHS } from '@/ui/icons/glyphs';
import { Calendar, Database, FileText, FolderKanban, Hash, Plus, Sheet as SheetIcon } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '@/backend';
import type { DateValue, Icon, OutlineItem, SearchHit } from '@/backend/types';
import { cn } from '@/lib/cn';
import { formatDateValue, isoDay } from '@/lib/dates';
import { parseNatural } from '@/lib/nlp';
import { regionDayFirst } from '@/features/search/dayOrder';
import { isProject, useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { currentBlock, isEmptyParagraph } from '../lib/blocks';
import { editorContext } from '../lib/context';
import { createSubPage, insertAtom, insertDateMention, insertPageMention, insertRowMention } from '../lib/editorCommands';
import { splitHeading } from '../lib/rowInfo';
import { fold } from '@/features/search/fuzzy';
import { closeSuggest, consumeSuggest, registerSuggestKeys, type SuggestState } from '../extensions/suggest';
import { GlideHighlight } from '@/ui/GlideHighlight';
import { Floating } from './Floating';
import { useMenuA11y } from './menuA11y';

interface Row {
  key: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: ReactNode;
  run: () => void;
}

/** A page without its own icon shows its kind: a database, a spreadsheet, a project or a document (r1-shell-x-mention). */
function glyph(icon: Icon | undefined, hit?: Pick<SearchHit, 'id' | 'kind'>): ReactNode {
  const meta = hit ? useTree.getState().byId.get(hit.id) : undefined;
  const kind = meta?.kind ?? (hit?.kind === 'database' || hit?.kind === 'sheet' ? hit.kind : 'doc');
  const Fallback = meta && isProject(meta) ? FolderKanban : kind === 'database' ? Database : kind === 'sheet' ? SheetIcon : FileText;
  return <PageGlyphWith icon={icon} size={16} fallback="file" kindFallback={Fallback} lookup={(n) => GLYPHS[n]} />;
}

function toDateValue(d: Date, time: boolean): DateValue {
  return time ? { start: d.toISOString(), time: true } : { start: isoDay(d), time: false };
}

export function MentionMenu({ editor, state }: { editor: Editor; state: SuggestState }) {
  const view = editor.view;
  const pagelink = state.kind === 'pagelink';
  const query = state.query;
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  /** After "#": the headings of the best page for the words before it. */
  const [headings, setHeadings] = useState<{ id: string; title: string; items: OutlineItem[] } | null>(null);
  const [active, setActive] = useState(0);
  const req = useRef(0);
  const misses = useRef(0);
  const lastInput = useRef<'key' | 'mouse'>('key');
  useMenuA11y(view.dom, 'emp-mention-options', active);

  useEffect(() => {
    const id = ++req.current;
    const t = setTimeout(
      () => {
        if (!query.trim()) {
          // Six recents other than this page (it is left out before counting, so six rows show).
          const recents = useWorkspace.getState().recents;
          const byId = useTree.getState().byId;
          const self = editorContext(editor).ownerId;
          setHits(
            recents
              .map((rid) => byId.get(rid))
              .filter((p): p is NonNullable<typeof p> => !!p && p.id !== useWorkspace.getState().workspace?.id && p.id !== self)
              .slice(0, 6)
              .map((p) => ({ id: p.id, kind: p.kind === 'database' || p.kind === 'sheet' ? p.kind : 'page', title: p.title, icon: p.icon, path: [], score: 1, updatedAt: p.updatedAt })),
          );
          return;
        }
        const self = editorContext(editor).ownerId;
        const place = splitHeading(query);
        if (place) {
          void (async () => {
            const byId = useTree.getState().byId;
            const hit = place.page ? (await api.search.query({ q: place.page, filters: { type: ['page'] }, limit: 5, reqId: id })).hits[0] : undefined;
            const page = place.page ? hit?.id : self;
            const items = page ? await api.page.outline({ id: page }) : [];
            if (id !== req.current) return;
            setHeadings(page ? { id: page, title: hit?.title ?? byId.get(page)?.title ?? '', items } : null);
            setHits([]);
          })().catch(() => id === req.current && (setHeadings(null), setHits([])));
          return;
        }
        setHeadings(null);
        const q = query.trim();
        void Promise.all([
          api.search.query({ q, filters: { type: ['page', 'database', 'sheet'] }, limit: 8, reqId: id }),
          q.length >= 2 ? api.search.query({ q, filters: { type: ['row'] }, limit: 6, reqId: id }) : null,
        ])
          .then(([pages, found]) => {
            if (id === req.current) setHits([...pages.hits, ...(found?.hits ?? [])]);
          })
          .catch(() => id === req.current && setHits([]));
      },
      query ? 70 : 0,
    );
    return () => clearTimeout(t);
  }, [query, editor]);

  const finish = useCallback(
    (fn: () => void) => {
      consumeSuggest(view);
      fn();
    },
    [view],
  );

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    const q = query.trim();
    const insertPage = (id: string) => {
      const b = currentBlock(editor.state);
      if (pagelink && b && isEmptyParagraph(b)) insertAtom(editor, 'pageLink', { pageId: id }, 'after');
      else insertPageMention(editor, id);
    };
    const self = editorContext(editor).ownerId;
    const place = splitHeading(query);
    if (place) {
      const want = fold(place.heading);
      for (const h of headings?.items ?? []) {
        if (want && !fold(h.text).includes(want)) continue;
        out.push({
          key: `h:${h.blockId}`,
          group: headings!.id === self ? 'Headings of this page' : `Headings of “${headings!.title || 'Untitled'}”`,
          title: h.text || 'Untitled',
          icon: <Hash size={16} strokeWidth={1.75} />,
          run: () => finish(() => insertPageMention(editor, headings!.id, h)),
        });
      }
      return out;
    }
    const all = (hits ?? []).filter((x) => x.id !== self);
    const pageHits = all.filter((x) => x.kind !== 'row');
    for (const h of pageHits) {
      out.push({
        key: `p:${h.id}`,
        group: q ? 'Pages' : 'Recent pages',
        title: h.title || 'Untitled',
        subtitle: h.path.length ? h.path.join(' / ') : undefined,
        icon: glyph(h.icon, h),
        run: () => finish(() => insertPage(h.id)),
      });
    }
    for (const h of all) {
      if (h.kind !== 'row') continue;
      out.push({
        key: `r:${h.id}`,
        group: 'Tasks and rows',
        title: h.title || 'Untitled',
        subtitle: h.path[h.path.length - 1],
        icon: glyph(h.icon, { id: '', kind: 'database' }),
        run: () => finish(() => insertRowMention(editor, h.id, h.title)),
      });
    }
    if (!pagelink) {
      const dates: { label: string; value: DateValue }[] = [];
      const now = new Date();
      const inDays = (n: number) => {
        const d = new Date(now);
        d.setDate(now.getDate() + n);
        return d;
      };
      const quick = [
        { label: 'Today', value: toDateValue(now, false), typedOnly: false },
        { label: 'Tomorrow', value: toDateValue(inDays(1), false), typedOnly: false },
        { label: 'Next Monday', value: toDateValue(inDays((8 - now.getDay()) % 7 || 7), false), typedOnly: false },
        { label: 'Yesterday', value: toDateValue(inDays(-1), false), typedOnly: true },
      ];
      if (q) {
        // Day/month order as the date format setting (else the region) says: "@3/12" is 3 December day-first.
        const parsed = parseNatural(q, new Date(), { dayFirst: regionDayFirst() });
        if (parsed.start) dates.push({ label: q, value: toDateValue(parsed.start, parsed.hasTime) });
        // A word still being typed ("@tom") already offers the date it is on its way to.
        const lq = q.toLowerCase();
        for (const d of quick) {
          if (d.label.toLowerCase().startsWith(lq) && !dates.some((x) => x.value.start === d.value.start)) dates.push({ label: d.label, value: d.value });
        }
      } else {
        for (const d of quick) if (!d.typedOnly) dates.push({ label: d.label, value: d.value });
      }
      // "@tomorrow" means the date unless a page is called that: dates go first when they are what was typed.
      const dateFirst = !!q && dates.length > 0 && !all.some((h) => (h.title || '').toLowerCase().startsWith(q.toLowerCase()));
      const at = dateFirst ? 0 : out.length;
      dates.forEach((d, i) => {
        out.splice(at + i, 0, {
          key: `d:${d.value.start}`,
          group: 'Dates',
          title: formatDateValue(d.value),
          subtitle: d.label.toLowerCase() === formatDateValue(d.value).toLowerCase() ? undefined : d.label,
          icon: <Calendar size={16} strokeWidth={1.75} />,
          run: () => finish(() => insertDateMention(editor, d.value)),
        });
      });
    }
    if (pagelink && q) {
      out.push({
        key: 'create',
        group: 'New',
        title: `Create page “${q}”`,
        subtitle: 'As a sub-page of this page',
        icon: <Plus size={16} strokeWidth={2} />,
        run: () =>
          finish(() => {
            const b = currentBlock(editor.state);
            void createSubPage(editor, { title: q, open: false, link: b && isEmptyParagraph(b) ? 'pageLink' : 'mention' });
          }),
      });
    }
    return out;
  }, [hits, headings, query, pagelink, editor, finish]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (hits === null) return;
    if (rows.length) misses.current = 0;
    // After "#" the headings are still on their way, or the menu says that there are none.
    else if (splitHeading(query) ? query.length > 48 : ++misses.current >= 3 || query.length > 48) closeSuggest(view);
  }, [rows.length, hits, query, view]);

  useEffect(() => {
    registerSuggestKeys(view, (e) => {
      if (e.key === 'ArrowDown') {
        lastInput.current = 'key';
        setActive((a) => (rows.length ? (a + 1) % rows.length : 0));
        return true;
      }
      if (e.key === 'ArrowUp') {
        lastInput.current = 'key';
        setActive((a) => (rows.length ? (a - 1 + rows.length) % rows.length : 0));
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const r = rows[active];
        if (!r) return false;
        r.run();
        return true;
      }
      return false;
    });
    return () => registerSuggestKeys(view, null);
  }, [view, rows, active]);

  const anchor = useCallback(() => {
    try {
      const c = view.coordsAtPos(state.from);
      return { x: c.left, y: c.top, width: 1, height: c.bottom - c.top };
    } catch {
      return null;
    }
  }, [view, state.from]);

  let last = '';
  return (
    <Floating open anchor={anchor} context={view.dom} passive className="emp-slash emp-mention-menu" role="presentation" ariaLabel={pagelink ? 'Link to page' : 'Mention'} maxHeight={360}>
      <div id="emp-mention-options" className="emp-slash-list" role="listbox" aria-label={pagelink ? 'Link to page' : 'Mention'} onMouseMove={() => (lastInput.current = 'mouse')}>
        <GlideHighlight selector='[aria-selected="true"]' tone="ghost" attributes={['aria-selected']} />
        {hits === null ? <div className="emp-slash-empty">Searching…</div> : null}
        {hits !== null && !rows.length ? <div className="emp-slash-empty">{!splitHeading(query) ? 'No matches' : headings ? (headings.items.length ? 'No heading like that' : 'That page has no headings') : 'No page like that'}</div> : null}
        {rows.map((r, i) => {
          const header = r.group !== last ? r.group : null;
          last = r.group;
          return (
            <Fragment key={r.key}>
              {header ? <div className="emp-menu-header emp-slash-header">{header}</div> : null}
              <div
                id={`emp-mention-options-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn('emp-mention-item', i === active && 'is-active')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => lastInput.current === 'mouse' && setActive(i)}
                onClick={() => r.run()}
              >
                <span className="emp-mention-item-icon">{r.icon}</span>
                <span className="emp-mention-item-text">
                  <span className="emp-mention-item-title">{r.title}</span>
                  {r.subtitle && (i === active || r.group === 'Dates' || r.group === 'Tasks and rows' || rows.some((x) => x !== r && x.title === r.title)) ? <span className="emp-mention-item-sub">{r.subtitle}</span> : null}
                </span>
              </div>
            </Fragment>
          );
        })}
      </div>
      {rows[active]?.key.startsWith('p:') && query.trim() ? <div className="emp-mention-foot">Type # for a heading</div> : null}
    </Floating>
  );
}
