/**
 * Slash menu catalogue (§7.5, calm plan C10): what you write, what you add, tables and numbers, layout. Each item has
 * aliases and keywords for fuzzy matching; recently used items float to the top (persisted in kv `ui.editor`).
 * The menu a newcomer sees on "/" lists the everyday blocks in plain words; variants (toggle headings, 3–5 columns,
 * other database layouts), block actions and colours are `searchOnly` and appear once the query names them.
 */
import type { Editor } from '@tiptap/core';
import { LayoutTemplate,
  LayoutGrid,
  BarChart3,
  Calendar,
  CalendarDays,
  ChevronRight,
  Code2,
  Columns2,
  Columns3,
  Columns4,
  Copy,
  Database,
  FileText,
  Gauge,
  GalleryVerticalEnd,
  Grid3x3,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  KanbanSquare,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Minus,
  MoveRight,
  Paintbrush,
  Paperclip,
  Quote,
  Rows3,
  Sheet,
  Sigma,
  SquareCheck,
  SquareFunction,
  Table2,
  Trash2,
  TrendingUp,
  Type,
  AtSign,
  Repeat2,
  Baseline,
  Bold,
  Italic,
  Strikethrough,
  Underline,
  type LucideIcon,
  Bell,
  ListTodo,
} from 'lucide-react';
import { api } from '@/backend';
import { navigate } from '@/app/router';
import { COLOR_CHOICES } from '@/ui/ColorPicker';
import { COLOR_LABEL, TURN_INTO } from '../lib/blockTypes';
import {
  applyTextType,
  createSubPage,
  insertAtom,
  insertColumns,
  insertDatabase,
  insertDateMention,
  insertTable,
} from '../lib/editorCommands';
import { currentBlock, deleteBlocks, duplicateBlocks } from '../lib/blocks';
import { applyColor } from '../lib/lastColor';
import { isoDay } from '@/lib/dates';
import { suggestKey } from '../extensions/suggest';
import { addToTasks, currentLine, hasTasks } from '../lib/blockTasks';
import { openOverlay } from './overlay';
import { identity } from '@/features/lifeapps/identity';

export type SlashGroup = 'Write' | 'Add' | 'Tables and numbers' | 'Layout and more' | 'In a sentence' | 'This block';
export const SLASH_GROUPS: SlashGroup[] = ['Write', 'Add', 'Tables and numbers', 'Layout and more', 'In a sentence', 'This block'];

export interface SlashItem {
  id: string;
  title: string;
  description: string;
  group: SlashGroup;
  icon: LucideIcon;
  aliases?: string[];
  keywords?: string[];
  /** Sets apart names that look alike, at the right of the line. */
  hint?: string;
  /** Colour swatch for colour items. */
  swatch?: { kind: 'text' | 'bg'; color: string | null };
  /** Opens a second-level list instead of running. */
  submenu?: 'turnInto' | 'color' | 'linkedDb' | 'moveTo' | 'sheet' | 'template';
  shortcut?: string;
  run?: (editor: Editor) => void | Promise<void>;
  /** Hidden unless the query matches (long tails such as colours). */
  searchOnly?: boolean;
  /** Only where it can do something. */
  when?: (editor: Editor) => boolean;
}

const tt = (key: string) => TURN_INTO.find((t) => t.key === key)!;

function openInlineTrigger(editor: Editor, text: string, kind: 'mention' | 'pagelink') {
  const { from } = editor.state.selection;
  const tr = editor.state.tr.insertText(text, from).setMeta(suggestKey, { open: { kind, from, triggerLen: text.length } });
  editor.view.dispatch(tr);
  editor.view.focus();
}

let next: SlashItem['submenu'];
/** The list a "/" menu opened by a command starts with. */
export function takeSlashSub(): NonNullable<SlashItem['submenu']> | null {
  const sub = next ?? null;
  next = undefined;
  return sub;
}

/** Opens the "/" menu at the caret, for a choice that asks which database, spreadsheet or template. */
export function openSlashSub(editor: Editor, sub?: SlashItem['submenu']): void {
  next = sub;
  const { from } = editor.state.selection;
  const tr = editor.state.tr.insertText('/', from).setMeta(suggestKey, { open: { kind: 'slash', from, triggerLen: 1 } });
  editor.view.dispatch(tr);
  editor.view.focus();
}

/** The link box at the caret; what is typed there goes into the text as a link. */
function openWebLink(editor: Editor): void {
  const { from } = editor.state.selection;
  const c = editor.view.coordsAtPos(from);
  openOverlay({ kind: 'link', editorId: editor.instanceId, pos: from, to: from, rect: { x: c.left, y: c.top, width: 1, height: c.bottom - c.top }, data: { href: '' } });
}

/** Bold, italic … from here on, for people who look for them in this menu. */
const MARKS: SlashItem[] = (
  [
    ['bold', 'Bold', Bold, 'mod+b', ['strong']],
    ['italic', 'Italic', Italic, 'mod+i', ['emphasis']],
    ['underline', 'Underline', Underline, 'mod+u', []],
    ['strike', 'Strikethrough', Strikethrough, 'mod+shift+s', ['cross out']],
  ] as const
).map(([mark, title, icon, shortcut, aliases]) => ({
  id: `mark-${mark}`,
  title,
  description: 'For the words you type next.',
  group: 'In a sentence',
  icon,
  shortcut,
  aliases: [...aliases],
  searchOnly: true,
  run: (e) => void e.chain().focus().toggleMark(mark).run(),
}));

const BASE: SlashItem[] = [
  { id: 'text', title: 'Text', description: 'Just start writing with plain text.', group: 'Write', icon: Type, aliases: ['paragraph', 'plain'], run: (e) => applyTextType(e, tt('paragraph')), shortcut: 'mod+alt+0' },
  { id: 'h1', title: 'Heading 1', description: 'Big section heading.', group: 'Write', icon: Heading1, aliases: ['h1', 'title', '#'], run: (e) => applyTextType(e, tt('h1')), shortcut: 'mod+alt+1' },
  { id: 'h2', title: 'Heading 2', description: 'Medium section heading.', group: 'Write', icon: Heading2, aliases: ['h2', 'subtitle', '##'], run: (e) => applyTextType(e, tt('h2')), shortcut: 'mod+alt+2' },
  { id: 'h3', title: 'Heading 3', description: 'Small section heading.', group: 'Write', icon: Heading3, aliases: ['h3', '###'], run: (e) => applyTextType(e, tt('h3')), shortcut: 'mod+alt+3' },
  { id: 'th1', title: 'Toggle heading 1', description: 'Big heading that folds its section.', group: 'Write', icon: Heading1, aliases: ['toggle h1', 'collapsible'], run: (e) => applyTextType(e, tt('th1')), searchOnly: true },
  { id: 'th2', title: 'Toggle heading 2', description: 'Medium heading that folds its section.', group: 'Write', icon: Heading2, aliases: ['toggle h2', 'collapsible'], run: (e) => applyTextType(e, tt('th2')), searchOnly: true },
  { id: 'th3', title: 'Toggle heading 3', description: 'Small heading that folds its section.', group: 'Write', icon: Heading3, aliases: ['toggle h3', 'collapsible'], run: (e) => applyTextType(e, tt('th3')), searchOnly: true },
  { id: 'task', title: 'Add this line to Tasks', description: 'Makes a task of it, with its day and time.', group: 'This block', icon: ListTodo, aliases: ['task', 'tasks', 'to tasks', 'make a task'], searchOnly: true, when: (e) => hasTasks() && !!currentLine(e), run: (e) => {
    const b = currentLine(e);
    if (b) void addToTasks(e, [b]);
  } },
  { id: 'todo', title: 'To-do list', description: 'Track tasks with a checkbox.', group: 'Write', icon: SquareCheck, aliases: ['todo', 'task', 'checkbox', 'check', 'checklist', 'tick list', '[]'], run: (e) => applyTextType(e, tt('todo')), shortcut: 'mod+alt+4' },
  { id: 'bullet', title: 'Bulleted list', description: 'A simple bulleted list.', group: 'Write', icon: List, aliases: ['ul', 'bullet', 'unordered', '-'], run: (e) => applyTextType(e, tt('bullet')), shortcut: 'mod+alt+5' },
  { id: 'numbered', title: 'Numbered list', description: 'A list with numbering.', group: 'Write', icon: ListOrdered, aliases: ['ol', 'ordered', '1.'], run: (e) => applyTextType(e, tt('numbered')), shortcut: 'mod+alt+6' },
  { id: 'toggle', title: 'Toggle list', description: 'Hide details inside a toggle.', group: 'Write', icon: ChevronRight, aliases: ['toggle', 'collapse', 'details', '>'], run: (e) => applyTextType(e, tt('toggle')), shortcut: 'mod+alt+7' },
  { id: 'table', title: 'Simple table', description: 'A grid of plain text, for a few lines.', group: 'Tables and numbers', hint: 'text only', icon: Grid3x3, aliases: ['text table', 'grid'], run: (e) => insertTable(e) },
  { id: 'quote', title: 'Quote', description: 'Capture a quote.', group: 'Write', icon: Quote, aliases: ['blockquote', 'citation'], run: (e) => applyTextType(e, tt('quote')) },
  { id: 'callout', title: 'Callout', description: 'Make writing stand out.', group: 'Write', icon: Lightbulb, aliases: ['note', 'tip', 'warning', 'info', 'aside'], run: (e) => applyTextType(e, tt('callout')) },
  { id: 'divider', title: 'Divider', description: 'A line between sections.', group: 'Add', icon: Minus, aliases: ['hr', 'separator', 'line', '---'], run: (e) => void insertAtom(e, 'divider', null, 'after') },
  { id: 'page', title: 'Page', description: 'A new page inside this one.', group: 'Add', icon: FileText, aliases: ['subpage', 'sub-page', 'new page', 'doc', 'document'], run: (e) => void createSubPage(e), shortcut: 'mod+alt+9' },
  { id: 'linkpage', title: 'Link to page', description: 'Link to a page you already have.', group: 'Add', icon: Link2, aliases: ['link', 'reference', '[['], run: (e) => openInlineTrigger(e, '[[', 'pagelink') },

  { id: 'image', title: 'Image', description: 'Add a picture from this computer, or a link to one.', group: 'Add', icon: ImageIcon, aliases: ['picture', 'photo', 'img', 'screenshot', 'embed picture'], run: (e) => void insertAtom(e, 'image', { assetId: null, width: null, align: 'center', caption: '', pendingUrl: null }) },
  { id: 'file', title: 'File', description: 'Attach any file.', group: 'Add', icon: Paperclip, aliases: ['attachment', 'pdf', 'upload'], run: (e) => void insertAtom(e, 'file', { assetId: null }) },

  // Databases: the three everyday shapes are listed; the rest appear when you search for them.
  { id: 'db-table', title: 'Table', description: 'Rows you can sort, filter and add columns to.', group: 'Tables and numbers', hint: 'sort and filter', icon: Table2, aliases: ['database', 'db', 'database table', 'table view', 'tracker', 'inline database'], run: (e) => insertDatabase(e, 'table') },
  { id: 'db-board', title: 'Board', description: 'A database shown as cards in columns.', group: 'Tables and numbers', icon: KanbanSquare, aliases: ['kanban', 'board view', 'database', 'db'], run: (e) => insertDatabase(e, 'board') },
  { id: 'db-calendar', title: 'Calendar', description: 'A database on a month calendar.', group: 'Tables and numbers', icon: CalendarDays, aliases: ['calendar view', 'schedule', 'database', 'db'], run: (e) => insertDatabase(e, 'calendar') },
  { id: 'db-list', title: 'List view', description: 'A database shown as a simple list.', group: 'Tables and numbers', icon: Rows3, aliases: ['database', 'db'], run: (e) => insertDatabase(e, 'list'), searchOnly: true },
  { id: 'db-gallery', title: 'Gallery', description: 'A database shown as cards.', group: 'Tables and numbers', icon: GalleryVerticalEnd, aliases: ['gallery view', 'cards', 'database', 'db'], run: (e) => insertDatabase(e, 'gallery'), searchOnly: true },
  { id: 'db-chart', title: 'Chart view', description: 'A database shown as a chart.', group: 'Tables and numbers', icon: BarChart3, aliases: ['graph', 'database', 'db'], run: (e) => insertDatabase(e, 'chart'), searchOnly: true },
  { id: 'db-linked', title: 'Existing database…', description: 'Show a database you already have.', group: 'Tables and numbers', icon: Repeat2, aliases: ['linked', 'linked view', 'linked database', 'database', 'db'], submenu: 'linkedDb' },
  { id: 'db-page', title: 'Database page', description: 'A new database on its own page.', group: 'Tables and numbers', icon: Database, aliases: ['database page', 'full page database', 'database', 'db'], run: (e) => insertDatabase(e, 'table', { fullPage: true }), searchOnly: true },

  { id: 'sheet', title: 'Spreadsheet', description: 'A new spreadsheet, or one you already have.', group: 'Tables and numbers', icon: Sheet, aliases: ['excel', 'formula', 'workbook', 'sheet', 'budget', 'embed spreadsheet'], submenu: 'sheet' },
  { id: 'chart', title: 'Chart', description: 'Chart a database, a spreadsheet or an app.', group: 'Tables and numbers', hint: 'from your data', icon: TrendingUp, aliases: ['graph', 'plot', 'visualise', 'visualize'], run: (e) => void insertAtom(e, 'chart', { source: null, spec: null }) },
  { id: 'kpi', title: 'Key number', description: 'One live number, such as a total or a count.', group: 'Tables and numbers', hint: 'one live total', icon: Gauge, aliases: ['kpi', 'metric', 'number', 'stat', 'tile', 'total'], run: (e) => void insertAtom(e, 'kpi', { source: null, agg: 'sum', label: '', format: 'number' }) },
  { id: 'watchlist', title: 'Stock watchlist', description: 'Prices for the symbols you follow.', group: 'Tables and numbers', icon: TrendingUp, aliases: ['watchlist', 'stocks', 'quotes', 'tickers', 'market'], run: (e) => void insertAtom(e, 'watchlist', { watchlistId: null }), searchOnly: true },
  {
    id: 'lifeapp',
    title: 'Add an app…',
    description: `Opens the app gallery: ${['life-os', 'habits', 'money-hq'].map((id) => identity(id).name).join(', ')} and more.`,
    group: 'Tables and numbers',
    icon: LayoutGrid,
    aliases: ['app', 'apps', 'life app', ...['life-os', 'habits', 'money-hq', 'portfolio', 'tax-organizer'].map((id) => identity(id).name.toLowerCase())],
    run: () => navigate({ t: 'lifeapps' }),
    searchOnly: true,
  },

  { id: 'col2', title: 'Columns', description: 'Two side-by-side columns.', group: 'Layout and more', icon: Columns2, aliases: ['2 columns', 'two columns', 'columns', 'layout', 'side by side'], run: (e) => insertColumns(e, 2) },
  { id: 'col3', title: '3 columns', description: 'Three side-by-side columns.', group: 'Layout and more', icon: Columns3, aliases: ['columns', 'layout'], run: (e) => insertColumns(e, 3), searchOnly: true },
  { id: 'col4', title: '4 columns', description: 'Four side-by-side columns.', group: 'Layout and more', icon: Columns4, aliases: ['columns', 'layout'], run: (e) => insertColumns(e, 4), searchOnly: true },
  { id: 'col5', title: '5 columns', description: 'Five side-by-side columns.', group: 'Layout and more', icon: Columns4, aliases: ['columns', 'layout'], run: (e) => insertColumns(e, 5), searchOnly: true },
  { id: 'code', title: 'Code', description: 'Capture a code snippet.', group: 'Layout and more', icon: Code2, aliases: ['snippet', 'pre', '```'], run: (e) => applyTextType(e, tt('code')), shortcut: 'mod+alt+8' },
  { id: 'equation', title: 'Equation', description: 'A maths formula on its own line.', group: 'Layout and more', icon: Sigma, aliases: ['block equation', 'math', 'latex', 'tex', 'formula', 'katex'], run: (e) => void insertAtom(e, 'mathBlock', { latex: '' }) },
  { id: 'toc', title: 'Table of contents', description: 'An outline of this page’s headings.', group: 'Layout and more', icon: ListTree, aliases: ['toc', 'outline', 'contents'], run: (e) => void insertAtom(e, 'toc', null, 'after') },

  { id: 'weblink', title: 'Web link', description: 'Link to a website: paste its address.', group: 'In a sentence', icon: Link2, aliases: ['link', 'url', 'website', 'address', 'bookmark'], run: openWebLink, searchOnly: true },
  { id: 'mention', title: 'Mention a page', description: 'Link to a page inside a sentence (or type @).', group: 'In a sentence', icon: AtSign, aliases: ['@', 'mention', 'link'], run: (e) => openInlineTrigger(e, '@', 'mention'), searchOnly: true },
  { id: 'date', title: 'Date or reminder', description: 'Insert today’s date, then pick another.', group: 'Add', icon: Calendar, aliases: ['today', 'now', 'time', 'due', 'due date', 'deadline'], run: (e) => insertDate(e, false) },
  { id: 'reminder', title: 'Reminder', description: 'A date that reminds you. Pick when.', group: 'Add', icon: Bell, aliases: ['remind', 'remind me', 'alarm', 'alert'], run: (e) => insertDate(e, true), searchOnly: true },
  {
    id: 'inline-eq',
    title: 'Inline equation',
    description: 'Maths inside a sentence.',
    group: 'In a sentence',
    icon: SquareFunction,
    aliases: ['inline math', 'latex', '$'],
    searchOnly: true,
    run: (e) => {
      const pos = e.state.selection.from;
      e.chain().focus().insertContent({ type: 'mathInline', attrs: { latex: '' } }).run();
      requestAnimationFrame(() => {
        const dom = e.view.nodeDOM(pos) as HTMLElement | null;
        const r = dom?.getBoundingClientRect();
        if (r) openOverlay({ kind: 'mathInline', editorId: e.instanceId, pos, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, data: { latex: '' } });
      });
    },
  },

  { id: 'turninto', title: 'Turn into…', description: 'Change this block’s type.', group: 'This block', icon: Repeat2, aliases: ['convert', 'change type'], submenu: 'turnInto', searchOnly: true },
  { id: 'color', title: 'Color…', description: 'Text or background color.', group: 'This block', icon: Paintbrush, aliases: ['colour', 'highlight', 'background'], submenu: 'color', searchOnly: true },
  {
    id: 'duplicate',
    title: 'Duplicate',
    description: 'Copy this block below.',
    group: 'This block',
    icon: Copy,
    shortcut: 'mod+d',
    searchOnly: true,
    run: (e) => void duplicateBlocks(e.state, (tr) => e.view.dispatch(tr)),
  },
  {
    id: 'delete',
    title: 'Delete',
    description: 'Remove this block.',
    group: 'This block',
    icon: Trash2,
    aliases: ['remove'],
    searchOnly: true,
    run: (e) => {
      const b = currentBlock(e.state);
      if (b) deleteBlocks(e.state, (tr) => e.view.dispatch(tr), [b]);
    },
  },
  { id: 'template', title: 'Template…', description: 'Put the text of a template here.', group: 'Add', icon: LayoutTemplate, aliases: ['template', 'templates', 'insert template', 'layout', 'boilerplate', 'snippet'], submenu: 'template', searchOnly: true },
  { id: 'moveto', title: 'Move to…', description: 'Send this block to another page.', group: 'This block', icon: MoveRight, aliases: ['move', 'send'], submenu: 'moveTo', searchOnly: true },
];

/** Names people still type for a colour that now stands for several. */
const OLD_NAMES: Partial<Record<string, string[]>> = { yellow: ['orange', 'brown'] };

function colorItems(): SlashItem[] {
  const out: SlashItem[] = [];
  for (const c of [null, ...COLOR_CHOICES]) {
    const name = c ? COLOR_LABEL[c] : 'Default';
    out.push({
      id: `color-${c ?? 'default'}`,
      title: c ? name : 'Default text',
      description: c ? `${name} text` : 'Remove text color',
      group: 'This block',
      icon: Baseline,
      swatch: { kind: 'text', color: c },
      keywords: c ? [c, `${c} text`, ...(OLD_NAMES[c] ?? [])] : ['default', 'clear color', 'clear colour'],
      searchOnly: true,
      run: (e) => applyColor(e, { kind: 'text', color: c }, { blocks: true }),
    });
    out.push({
      id: `bg-${c ?? 'default'}`,
      title: c ? `${name} background` : 'Default background',
      description: c ? `Highlight the block in ${name.toLowerCase()}` : 'Remove background',
      group: 'This block',
      icon: Paintbrush,
      swatch: { kind: 'bg', color: c },
      keywords: c ? [`${c} background`, `${c} bg`, `${c} highlight`, ...(OLD_NAMES[c] ?? []).map((n) => `${n} background`)] : ['default background', 'no background'],
      searchOnly: true,
      run: (e) => applyColor(e, { kind: 'bg', color: c }, { blocks: true }),
    });
  }
  return out;
}

/** The order inside each group is the order people reach for things, not the order they are written down above. */
const FIRST = ['image', 'file', 'page', 'linkpage', 'date', 'divider', 'db-table', 'table', 'db-board', 'db-calendar', 'db-linked', 'sheet', 'chart', 'kpi', 'col2', 'toc', 'code', 'equation'];
const place = (i: SlashItem) => (FIRST.includes(i.id) ? FIRST.indexOf(i.id) : -1);

/** Today's date in the text, with its popover open; `remind` turns its reminder on. */
function insertDate(e: Editor, remind: boolean): void {
  const date = { start: isoDay(), time: false };
  insertDateMention(e, date);
  const pos = e.state.selection.from - 2;
  requestAnimationFrame(() => {
    const r = (e.view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect();
    if (r) openOverlay({ kind: 'date', editorId: e.instanceId, pos, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, data: { date, remind } });
  });
}

export const SLASH_ITEMS: SlashItem[] = [...BASE.map((i, n) => ({ i, n })).sort((a, b) => place(a.i) - place(b.i) || a.n - b.n).map((x) => x.i), ...MARKS, ...colorItems()];

// ───────────────────────────────────────────────────────────────────────────── recents

let recent: string[] = [];
let recentLoaded = false;

export function slashRecent(): string[] {
  if (!recentLoaded) {
    recentLoaded = true;
    void api.kv
      .get({ ns: 'ui.editor', key: 'slashRecent' })
      .then((v) => {
        if (Array.isArray(v)) recent = v.filter((x): x is string => typeof x === 'string').slice(0, 5);
      })
      .catch(() => undefined);
  }
  return recent;
}

export function pushSlashRecent(id: string): void {
  if (id.startsWith('color-') || id.startsWith('bg-')) return;
  recent = [id, ...recent.filter((r) => r !== id)].slice(0, 5);
  void api.kv.set({ ns: 'ui.editor', key: 'slashRecent', value: recent }).catch(() => undefined);
}
