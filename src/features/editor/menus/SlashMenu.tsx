/**
 * Slash menu (§5.6, §7.5, calm plan C10): one 30px line per choice with its glyph and name, the sentence and the key of
 * the highlighted one at the foot, groups in order, fuzzy matching with matched characters at weight 600, recently used
 * first, animated highlight, keyboard navigation
 * (↑/↓, Enter, Tab cycles groups, Esc leaves the text), closes after 3 keystrokes with no match or a space after them.
 * Second-level lists: Turn into…, Color…, Linked view (database picker), Move to… (page picker), Spreadsheet (a new
 * one, or one you already have, SH-31).
 */
import type { Editor } from '@tiptap/core';
import { PageGlyphWith } from '@/ui/icons/glyphCore';
import { GLYPHS } from '@/ui/icons/glyphs';
import { ArrowLeft, Database, FileText, Plus, Search, Sheet as SheetIcon } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { api } from '@/backend';
import type { Icon as PageIconT, SearchHit, TemplateInfo } from '@/backend/types';
import { useTree } from '@/stores/tree';
import { editorContext } from '../lib/context';
import { cn } from '@/lib/cn';
import { GlideHighlight } from '@/ui/GlideHighlight';
import { Kbd } from '@/ui/Kbd';
import { TURN_INTO, currentTarget } from '../lib/blockTypes';
import { currentBlock, turnInto } from '../lib/blocks';
import { insertExistingSpreadsheet, insertLinkedDatabase, insertSpreadsheet, insertTemplate, moveBlocksToPage } from '../lib/editorCommands';
import { fuzzyItem } from '../lib/fuzzy';
import { closeSuggest, consumeSuggest, registerSuggestKeys, type SuggestState } from '../extensions/suggest';
import { Floating } from './Floating';
import { useMenuA11y } from './menuA11y';
import { pushSlashRecent, SLASH_GROUPS, SLASH_ITEMS, slashRecent, takeSlashSub, type SlashItem } from './slashItems';

interface Row {
  key: string;
  title: string;
  description?: string;
  /** A word at the right for names that look alike ("Simple table", "Table"). */
  hint?: string;
  icon: ReactNode;
  group: string;
  indices: number[];
  shortcut?: string;
  active?: boolean;
  run: () => void;
}

function Highlighted({ text, indices }: { text: string; indices: number[] }) {
  if (!indices.length) return <>{text}</>;
  const set = new Set(indices);
  const parts: ReactNode[] = [];
  let buf = '';
  let on = false;
  const flush = (i: number) => {
    if (!buf) return;
    parts.push(on ? <b key={i}>{buf}</b> : <Fragment key={i}>{buf}</Fragment>);
    buf = '';
  };
  for (let i = 0; i < text.length; i++) {
    const hit = set.has(i);
    if (hit !== on) {
      flush(i);
      on = hit;
    }
    buf += text[i];
  }
  flush(text.length);
  return <>{parts}</>;
}

function Tile({ children, swatch }: { children?: ReactNode; swatch?: SlashItem['swatch'] }) {
  if (swatch) {
    const c = swatch.color;
    return (
      <span
        className="emp-slash-tile"
        data-swatch={swatch.kind}
        style={
          swatch.kind === 'text'
            ? { color: c ? `var(--block-${c}-text)` : 'var(--text-primary)' }
            : { background: c ? `var(--block-${c}-bg)` : 'var(--bg-surface-2)', color: c ? `var(--block-${c}-text)` : 'var(--text-secondary)' }
        }
      >
        A
      </span>
    );
  }
  return <span className="emp-slash-tile">{children}</span>;
}

function pageGlyph(icon: PageIconT | undefined, kind: 'page' | 'database' | 'sheet' = 'page') {
  // The kit's glyph language: lucide icons and mapped legacy emoji render as glyphs; an emoji is never drawn.
  return <PageGlyphWith icon={icon} size={16} fallback="file" kindFallback={kind === 'database' ? Database : kind === 'sheet' ? SheetIcon : FileText} lookup={(n) => GLYPHS[n]} />;
}

type Sub = null | NonNullable<SlashItem['submenu']>;
/** Second-level lists filled by a search as the person types. */
const REMOTE: Sub[] = ['linkedDb', 'moveTo', 'sheet', 'template'];

export function SlashMenu({ editor, state }: { editor: Editor; state: SuggestState }) {
  const view = editor.view;
  const query = state.query;
  const [sub, setSub] = useState<Sub>(takeSlashSub);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  useEffect(() => {
    if (sub !== 'template') return;
    void api.template.list({ workspaceId: editorContext(editor).workspaceId }).then(setTemplates).catch(() => setTemplates([]));
  }, [sub, editor]);
  // first 320ms after opening (or entering a sub-list): rows rise in with a 16ms stagger (S22)
  const [opening, setOpening] = useState(true);
  useEffect(() => {
    setOpening(true);
    const t = window.setTimeout(() => setOpening(false), 420);
    return () => window.clearTimeout(t);
  }, [sub]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const lastInput = useRef<'key' | 'mouse'>('key');
  // Which list the assistive tech reads while the caret stays in the text (a11y #8).
  useMenuA11y(view.dom, 'emp-slash-options', active);
  const listRef = useRef<HTMLDivElement>(null);
  const lastMatchLen = useRef(0);
  const reqId = useRef(0);

  // Remote lists (linked database / move to / an existing spreadsheet).
  useEffect(() => {
    if (!REMOTE.includes(sub) || sub === 'template') return;
    const id = ++reqId.current;
    const t = setTimeout(() => {
      void api.search
        .query({ q: query, filters: { type: sub === 'linkedDb' ? ['database'] : sub === 'sheet' ? ['sheet'] : ['page'] }, limit: 12, reqId: id })
        .then((res) => {
          if (res.reqId === reqId.current) setHits(res.hits);
        })
        .catch(() => setHits([]));
    }, 60);
    return () => clearTimeout(t);
  }, [sub, query]);

  const run = useCallback(
    (fn: () => void | Promise<void>, recentId?: string) => {
      consumeSuggest(view);
      if (recentId) pushSlashRecent(recentId);
      void Promise.resolve(fn());
    },
    [view],
  );

  const rows: Row[] = useMemo(() => {
    const q = query.trim();
    const block = currentBlock(editor.state);
    if (sub === 'turnInto') {
      const cur = block ? currentTarget(block.content) : undefined;
      return TURN_INTO.filter((t) => t.type !== '$page')
        .map((t) => ({ t, r: fuzzyItem(q, t.label) }))
        .filter((x) => x.r)
        .map(({ t, r }) => ({
          key: t.key,
          title: t.label,
          icon: <t.icon size={16} strokeWidth={1.75} />,
          group: 'Turn into',
          indices: r!.indices,
          shortcut: t.shortcut,
          active: cur?.key === t.key,
          run: () =>
            run(() => {
              const b = currentBlock(editor.state);
              if (b) turnInto(editor.state, (tr) => editor.view.dispatch(tr), [b], t);
            }),
        }));
    }
    if (sub === 'color') {
      return SLASH_ITEMS.filter((i) => i.swatch)
        .map((i) => ({ i, r: fuzzyItem(q, i.title, i.keywords) }))
        .filter((x) => x.r)
        .map(({ i, r }) => ({
          key: i.id,
          title: i.title,
          icon: <Tile swatch={i.swatch} />,
          group: i.swatch?.kind === 'text' ? 'Text color' : 'Background',
          indices: r!.indices,
          run: () => run(() => i.run?.(editor)),
        }));
    }
    if (sub === 'template') {
      const own = new Set(templates.filter((t) => !t.builtin).map((t) => t.title.trim().toLowerCase()));
      return templates
        .filter((t) => (t.kind === 'doc' || t.kind === 'dashboard') && (!t.builtin || !own.has(t.title.trim().toLowerCase())))
        .map((t) => ({ t, r: fuzzyItem(q, t.title) }))
        .filter((x) => x.r)
        .map(({ t, r }) => ({ key: t.id, title: t.title, icon: pageGlyph(t.icon), group: t.builtin ? 'Built in' : 'Your templates', indices: r!.indices, run: () => run(() => insertTemplate(editor, t.id), 'template') }));
    }
    if (sub === 'sheet') {
      // A new spreadsheet first, then the ones the person already has (SH-31).
      const made = fuzzyItem(q, 'New spreadsheet', ['create', 'blank']);
      const fresh: Row[] =
        !q || made
          ? [{ key: 'sheet:new', title: 'New spreadsheet', description: 'A new spreadsheet, shown in this page.', icon: <Plus size={16} strokeWidth={1.75} />, group: 'Create', indices: made?.indices ?? [], run: () => run(() => insertSpreadsheet(editor), 'sheet') }]
          : [];
      const byId = useTree.getState().byId;
      const have = hits.filter((h) => h.kind === 'sheet' && !byId.get(h.id)?.flags.template);
      return [
        ...fresh,
        ...have.map((h) => ({
          key: h.id,
          title: h.title || 'Untitled spreadsheet',
          description: h.path.length ? h.path.join(' / ') : undefined,
          icon: pageGlyph(h.icon, 'sheet'),
          group: 'Your spreadsheets',
          indices: [],
          run: () => run(() => insertExistingSpreadsheet(editor, h.id), 'sheet'),
        })),
      ];
    }
    if (sub === 'linkedDb' || sub === 'moveTo') {
      // "Move to" never offers this page or a template (ED-29).
      const here = editorContext(editor).ownerId;
      const byId = useTree.getState().byId;
      const list = sub === 'moveTo' ? hits.filter((h) => h.id !== here && !byId.get(h.id)?.flags.template) : hits;
      return list.map((h) => ({
        key: h.id,
        title: h.title || 'Untitled',
        description: h.path.length ? h.path.join(' / ') : undefined,
        icon: pageGlyph(h.icon, sub === 'linkedDb' ? 'database' : 'page'),
        group: sub === 'linkedDb' ? 'Databases' : 'Move to page',
        indices: [],
        run: () =>
          run(() => {
            if (sub === 'linkedDb') insertLinkedDatabase(editor, h.id);
            else {
              const b = currentBlock(editor.state);
              if (b) void moveBlocksToPage(editor, [b], h.id);
            }
          }),
      }));
    }
    const recent = slashRecent();
    const scored = SLASH_ITEMS.map((item) => {
      if ((!q && item.searchOnly) || (item.when && !item.when(editor))) return null;
      const r = fuzzyItem(q, item.title, [...(item.aliases ?? []), ...(item.keywords ?? [])]);
      return r ? { item, r } : null;
    }).filter((x): x is { item: SlashItem; r: NonNullable<ReturnType<typeof fuzzyItem>> } => !!x);
    const toRow = (item: SlashItem, indices: number[], group: string): Row => ({
      key: `${group}:${item.id}`,
      title: item.title,
      description: item.description,
      hint: item.hint,
      icon: item.swatch ? <Tile swatch={item.swatch} /> : <item.icon size={16} strokeWidth={1.75} />,
      group,
      indices,
      shortcut: item.shortcut,
      run: () => {
        if (item.submenu) {
          // Keep "/" and clear the query so the next keystrokes filter the second-level list.
          const s = state;
          if (s.to > s.from + 1) view.dispatch(view.state.tr.delete(s.from + 1, s.to));
          setSub(item.submenu);
          setActive(0);
          return;
        }
        run(() => item.run?.(editor), item.id);
      },
    });
    if (!q) {
      const rec = recent.map((id) => SLASH_ITEMS.find((i) => i.id === id)).filter((i): i is SlashItem => !!i);
      const out: Row[] = rec.map((i) => toRow(i, [], 'Recent'));
      for (const g of SLASH_GROUPS) for (const { item } of scored.filter((s) => s.item.group === g)) out.push(toRow(item, [], g));
      return out;
    }
    const recentBoost = (id: string) => (recent.includes(id) ? 12 - recent.indexOf(id) * 2 : 0);
    // An exact name beats a prefix, a prefix beats a fuzzy match; recent use only orders within a tier
    // ("/table" is Table, not a recently used Table of contents).
    const ql = q.toLowerCase();
    const tier = (item: SlashItem) => {
      const names = [item.title, ...(item.aliases ?? [])].map((n) => n.toLowerCase());
      if (names.some((n) => n === ql)) return 0;
      if (names.some((n) => n.startsWith(ql) || n.split(/\s+/).some((w) => w.startsWith(ql)))) return 1;
      return 2;
    };
    return scored
      // Search-only items (colours, layout variants, block actions) need a word that starts with the query: "/db"
      // must not list "Default background" next to the databases.
      .filter((x) => !x.item.searchOnly || tier(x.item) < 2)
      // Letters scattered over a word ("ta" in Quote) help with a typo, not next to names that really match.
      .filter((x, _i, all) => tier(x.item) < 2 || x.item.title.toLowerCase().includes(ql) || !all.some((y) => tier(y.item) < 2))
      // What fits this very line ("/task") leads its tier; then the everyday blocks come first ("/col" is Columns before Color).
      .sort((a, b) => tier(a.item) - tier(b.item) || Number(!!b.item.when) - Number(!!a.item.when) || Number(!!a.item.searchOnly) - Number(!!b.item.searchOnly) || b.r.score + recentBoost(b.item.id) - (a.r.score + recentBoost(a.item.id)))
      .slice(0, 24)
      .map(({ item, r }) => toRow(item, r.indices, 'Best matches'));
  }, [query, sub, hits, editor, run, state, view]);

  // Close after 3 keystrokes with no match, or a space after them.
  useEffect(() => {
    if (rows.length) {
      lastMatchLen.current = query.length;
      return;
    }
    if (REMOTE.includes(sub)) return;
    if (query.length - lastMatchLen.current >= 3 || (query.endsWith(' ') && query.length > lastMatchLen.current)) closeSuggest(view);
  }, [rows.length, query, view, sub]);

  useEffect(() => setActive(0), [query, sub]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (el && lastInput.current === 'key') el.scrollIntoView({ block: 'nearest' });
  }, [active]);

  useEffect(() => {
    registerSuggestKeys(view, (e) => {
      if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
        lastInput.current = 'key';
        setActive((a) => (rows.length ? (a + 1) % rows.length : 0));
        return true;
      }
      if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
        lastInput.current = 'key';
        setActive((a) => (rows.length ? (a - 1 + rows.length) % rows.length : 0));
        return true;
      }
      if (e.key === 'Enter') {
        const r = rows[active];
        if (!r) {
          closeSuggest(view);
          return false;
        }
        r.run();
        return true;
      }
      if (e.key === 'Tab') {
        const groups = Array.from(new Set(rows.map((r) => r.group)));
        if (groups.length < 2) return true;
        const cur = rows[active]?.group;
        const gi = (groups.indexOf(cur ?? groups[0]) + (e.shiftKey ? -1 : 1) + groups.length) % groups.length;
        setActive(rows.findIndex((r) => r.group === groups[gi]));
        lastInput.current = 'key';
        return true;
      }
      if (e.key === 'Backspace' && sub && !query) {
        setSub(null);
        return true;
      }
      if (e.key === 'ArrowLeft' && sub && !query) {
        setSub(null);
        return true;
      }
      return false;
    });
    return () => registerSuggestKeys(view, null);
  }, [view, rows, active, sub, query]);

  const anchor = useCallback(() => {
    try {
      const c = view.coordsAtPos(state.from);
      return { x: c.left, y: c.top, width: 1, height: c.bottom - c.top };
    } catch {
      return null;
    }
  }, [view, state.from]);

  let lastGroup = '';
  const title = sub === 'turnInto' ? 'Turn into' : sub === 'color' ? 'Color' : sub === 'linkedDb' ? 'Link a database' : sub === 'moveTo' ? 'Move to' : sub === 'sheet' ? 'Spreadsheet' : sub === 'template' ? 'Template' : null;
  return (
    <Floating open anchor={anchor} context={view.dom} passive className="emp-slash" role="presentation" ariaLabel="Insert block" maxHeight={490}>
      {title ? (
        <div className="emp-slash-sub">
          <button type="button" className="emp-slash-back" onMouseDown={(e) => e.preventDefault()} onClick={() => setSub(null)} aria-label="Back">
            <ArrowLeft size={14} />
          </button>
          <span>{title}</span>
          {REMOTE.includes(sub) ? (
            <span className="emp-slash-sub-hint">
              <Search size={12} /> {query ? `“${query}”` : 'Type to search'}
            </span>
          ) : null}
        </div>
      ) : null}
      <div id="emp-slash-options" className="emp-slash-list" role="listbox" aria-label="Insert" ref={listRef} data-opening={opening ? '' : undefined} data-sub={sub ?? undefined} key={sub ?? 'root'} onMouseMove={() => (lastInput.current = 'mouse')}>
        <GlideHighlight selector='[aria-selected="true"]' tone="ghost" attributes={['aria-selected']} />
        {rows.length === 0 ? (
          <div className="emp-slash-empty">{sub === 'linkedDb' ? 'No databases found' : sub === 'moveTo' ? 'No pages found' : sub === 'sheet' ? 'No spreadsheets found' : sub === 'template' ? 'No templates found' : 'No results'}</div>
        ) : (
          rows.map((r, i) => {
            const header = r.group !== lastGroup ? r.group : null;
            lastGroup = r.group;
            return (
              <Fragment key={r.key}>
                {header ? <div className="emp-menu-header emp-slash-header" style={{ '--i': Math.min(i, 12) } as CSSProperties}>{header}</div> : null}
                <div
                  id={`emp-slash-options-${i}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  className={cn('emp-slash-item', i === active && 'is-active')}
                  style={{ '--i': Math.min(i + 1, 12) } as CSSProperties}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => lastInput.current === 'mouse' && setActive(i)}
                  onClick={() => r.run()}
                >
                  {r.icon && (r.icon as { type?: unknown }).type === Tile ? r.icon : <span className="emp-slash-glyph">{r.icon}</span>}
                  <span className="emp-slash-title">
                    <Highlighted text={r.title} indices={r.indices} />
                  </span>
                  {r.active ? <span className="emp-slash-hint">Current</span> : r.hint ? <span className="emp-slash-hint">{r.hint}</span> : null}
                </div>
              </Fragment>
            );
          })
        )}
      </div>
      {/* What the highlighted choice is, and its key: one sentence instead of one under every row. */}
      {rows[active]?.description || rows[active]?.shortcut ? (
        <div className="emp-slash-foot">
          <span className="emp-slash-desc">{rows[active].description}</span>
          {rows[active].shortcut ? <Kbd keys={rows[active].shortcut} size="xs" className="emp-slash-kbd" /> : null}
        </div>
      ) : null}
    </Floating>
  );
}
