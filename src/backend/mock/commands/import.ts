/**
 * import_detect / import_markdown / import_notion / import_undo (§17.4, §17.5, §9.16) for the browser preview.
 *
 * - Detection is by name first (so CSV/XLSX/ICS grants stay unread for the importers that own them) and by content
 *   for zips: a Notion export is recognised by its 32-hex id suffixes; anything else with .md files is a folder.
 * - Markdown → EMP blocks: a port of the desktop importer (crates/emp-store/src/import/markdown.rs) over the
 *   CommonMark + GFM reader in features/editor/lib/commonmark.ts (pulldown-cmark's rules), so a file imports the same
 *   in the preview as on desktop: front matter (callout), headings, nested lists and to-dos, quotes and `> [!note]`
 *   callouts, fenced code (`emp-block` fences restore EMP blocks), `$$` math, GFM tables, images, `[[Wikilinks]]` →
 *   mentions resolved in pass 2, `#tags` read from the source (not escaped `\#`, not numbers) → a "Tags" line.
 *   markdownParity.json (written by the Rust test) checks both against the same files.
 * - Notion zips (nested Part-N.zip, limits from §9.16): HTML is preferred when present (details → toggle, aside →
 *   callout, column-list → columns, block colours, equations), databases come from CSV (preferring `_all.csv`) through
 *   the table import (`importRows`, as Rust's `import_rows`) with row bodies from the sibling folder, columns that link
 *   to rows become relations (what matches nothing is counted per column, as on desktop), attachments become assets,
 *   links between pages become mentions (unresolved ones are reported with the page they are on). The whole import is
 *   one `import_undo` unit.
 */
import { undoStatement } from './finance';
import { ESCAPED, highlightAll } from '../lib/highlight';
import { BackendError } from '../../errors';
import type { BlockColor, CellValue, Id, ImportKind, TipTapDoc, TipTapNode } from '../../types';
import type { GrantsService, MockCallCtx, MockCtx, MockHandlers } from '../ctx';
import { b, makeDoc, SCHEMA_VERSION } from '../lib/doc';
import { iconOf, lucide } from '../lib/icons';
import type { DbApi } from './db';
import { cleanTitle, eqIgnoreAsciiCase, rustTrim, splitList } from '../lib/tableImport';
import { detectDelimiter, parseCsv } from '@/features/databases/engine/csv';
import { unzip } from '@/features/sheets/engine/xlsx';
import { mdEvents, type AlertKind, type MdEvent, type MdTag } from '@/features/editor/lib/commonmark';
import { CALLOUT_COLORS, calloutIcon } from './export';

const MAX_ENTRIES = 10_000;
const MAX_TOTAL = 512 * 1024 * 1024;
const MAX_MD_BYTES = 20 * 1024 * 1024;
const NOTION_ID = /\s?([0-9a-f]{32})$/i;

// ───────────────────────────────────────────────────────────────────────────── grant bookkeeping

interface GrantMeta {
  displayName: string;
  size: number;
}

/** grantId → name/size (recorded when the grant is created) and files we had to read to detect. */
const grantMeta = new WeakMap<object, Map<Id, GrantMeta>>();
const readCache = new WeakMap<object, Map<Id, File>>();
const metaOf = (ctx: MockCtx) => {
  let m = grantMeta.get(ctx.db);
  if (!m) grantMeta.set(ctx.db, (m = new Map()));
  return m;
};
const cacheOf = (ctx: MockCtx) => {
  let m = readCache.get(ctx.db);
  if (!m) readCache.set(ctx.db, (m = new Map()));
  return m;
};

/** Read a grant once; detection may already have consumed it. */
function fileFor(ctx: MockCtx, grantId: Id): File {
  const cached = cacheOf(ctx).get(grantId);
  if (cached) {
    cacheOf(ctx).delete(grantId);
    return cached;
  }
  return ctx.grants.read(grantId);
}

const ext = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();

// ───────────────────────────────────────────────────────────────────────────── import records (undo)

interface ImportRecord {
  id: Id; // job id
  kind: 'markdown' | 'notion';
  at: number;
  workspaceId: Id;
  /** Top-level pages created by the import (purging them removes every descendant). */
  rootIds: Id[];
  pageIds: Id[];
  assetIds: Id[];
}

const imports = (ctx: MockCtx) => ctx.db.table<ImportRecord>('imports');

function jobIdOf(ctx: MockCallCtx): Id {
  for (const j of ctx.jobs.values()) if (j.controller.signal === ctx.signal) return j.jobId;
  return ctx.id();
}

// ───────────────────────────────────────────────────────────────────────────── markdown → blocks

/*
 * The desktop app reads Markdown with pulldown-cmark and builds blocks from its events
 * (`crates/emp-store/src/import/markdown.rs`, `convert`). The preview reads the same events (`mdEvents`, a CommonMark +
 * GFM reader with pulldown's extensions and rules) and builds blocks the same way, so a file imports alike in both
 * (fix round 2B, docs-2a2-r3#4): what Rust keeps, the preview keeps; what Rust drops or flattens, so does the preview.
 * `markdownParity.json` holds cases the Rust tests produce; `markdownParity.test.ts` checks the preview against them.
 */

type Mark = NonNullable<TipTapNode['marks']>[number];

export interface MdContext {
  /** Resolve `[[Title]]` or a relative link to a page id (pass 2). */
  resolvePage?: (target: string) => Id | undefined;
  /** Resolve an image path to an asset id. */
  resolveAsset?: (path: string) => Id | undefined;
  /** The title of a live (not trashed) page of the workspace with this id, for `emp://page/<id>` links (Rust
   *  `Resolve::page_by_id`, fix round 5); `undefined` when there is none. */
  resolvePageId?: (id: Id) => string | undefined;
  /** `#tags` found in the text; when given, a "Tags: …" line is added at the end (as Rust's `tags_line`). */
  tags?: Set<string>;
  unresolved?: { title: string; ref: string }[];
}

/** Nesting beyond this depth is flattened (Rust `MAX_NESTING`). */
const MAX_NESTING = 40;

function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^(https?:|mailto:)/i.test(h)) return h;
  return null;
}

/** Rust `url_allowed`: links that keep a link mark. */
const allowedHref = (u: string) => /^(?:https?:\/\/|mailto:)/i.test(u.trim());
const isRemote = (u: string) => /^https?:\/\//i.test(u);
const trimWs = (s: string) => s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
const trimStartWs = (s: string) => s.replace(/^\p{White_Space}+/u, '');
const trimEndWs = (s: string) => s.replace(/\p{White_Space}+$/u, '');
const codePoints = (s: string) => Array.from(s).length;

/** Rust `percent_decode`: `%20` → space, invalid sequences kept, the bytes read as UTF-8 (lossy). */
export function percentDecode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  const hex = (c: number | undefined) =>
    c === undefined ? -1 : c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 37) {
      const h = hex(bytes[i + 1]);
      const l = hex(bytes[i + 2]);
      if (h >= 0 && l >= 0) {
        out.push(h * 16 + l);
        i += 2;
        continue;
      }
    }
    out.push(bytes[i]);
  }
  return new TextDecoder().decode(new Uint8Array(out));
}

const unquote = (s: string) => (/^".*"$/s.test(s) && s.length >= 2 ? s.slice(1, -1) : /^'.*'$/s.test(s) && s.length >= 2 ? s.slice(1, -1) : s);

/** Rust `parse_front_matter`: `key: value`, `key: [a, b]`, `key:` followed by `- item` lines. */
export function parseFrontMatter(src: string): [string, string][] {
  const out: [string, string][] = [];
  for (const raw of src.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const t = trimEndWs(line);
    if (!trimWs(t) || trimStartWs(t).startsWith('#')) continue;
    const ts = trimStartWs(t);
    if (ts.startsWith('- ') && (line.startsWith(' ') || line.startsWith('-')) && out.length) {
      const last = out[out.length - 1];
      if (last[1]) last[1] += ', ';
      last[1] += unquote(trimWs(ts.slice(2)));
      continue;
    }
    const colon = t.indexOf(':');
    if (colon < 0) continue;
    const k = trimWs(t.slice(0, colon));
    if (!k || (k.includes(' ') && new TextEncoder().encode(k).length > 64)) continue;
    const v = trimWs(t.slice(colon + 1));
    const value =
      v.startsWith('[') && v.endsWith(']') && v.length >= 2
        ? v
            .slice(1, -1)
            .split(',')
            .map((x) => unquote(trimWs(x)))
            .filter((x) => x)
            .join(', ')
        : unquote(v);
    out.push([k, value]);
  }
  return out;
}

/** GitHub alert → callout icon (Lucide) and colour, as Rust's `alert_icon`. */
const ALERT: Record<AlertKind, [string, BlockColor]> = {
  note: ['info', 'blue'],
  tip: ['lightbulb', 'green'],
  important: ['circle-alert', 'purple'],
  warning: ['triangle-alert', 'yellow'],
  caution: ['octagon-x', 'red'],
};
/** Obsidian `[!kind]` names → the alert they read as (Rust `place`). */
const obsidianAlert = (kind: string): AlertKind => {
  switch (kind.toLowerCase()) {
    case 'tip':
    case 'hint':
    case 'success':
      return 'tip';
    case 'important':
      return 'important';
    case 'warning':
    case 'attention':
      return 'warning';
    case 'caution':
    case 'danger':
    case 'error':
    case 'failure':
      return 'caution';
    default:
      return 'note';
  }
};

/** blockContent types of the document schema (Rust `emp_store::doc::SCHEMA`): what an `emp-block` fence may hold bare. */
const BLOCK_CONTENT = new Set([
  'paragraph', 'heading', 'bulletItem', 'numberedItem', 'todoItem', 'toggle', 'quote', 'callout', 'codeBlock', 'divider', 'mathBlock', 'table',
  'columnList', 'pageRef', 'pageLink', 'image', 'file', 'toc', 'databaseView', 'chart', 'kpi', 'sheetEmbed', 'watchlist',
]);

function regenerateBlockIds(node: TipTapNode, gen: () => string): TipTapNode {
  const copy = structuredClone(node);
  const walk = (n: TipTapNode) => {
    if (n.type === 'blockContainer') n.attrs = { ...(n.attrs ?? {}), id: gen() };
    n.content?.forEach(walk);
  };
  walk(copy);
  return copy;
}

export interface ParsedMarkdown {
  title?: string;
  frontMatter?: Record<string, string>;
  blocks: TipTapNode[];
}

type FrameKind =
  | { k: 'root' }
  | { k: 'list'; ordered: number | null }
  | { k: 'item'; ordered: number | null; checked: boolean | null }
  | { k: 'quote'; callout: [unknown, BlockColor] | null }
  | { k: 'flat' };

interface Frame {
  kind: FrameKind;
  content: TipTapNode | null;
  children: TipTapNode[];
}

/** `emptyWiki`: `[[ ]]`, a wikilink with nothing in it, is no link and stays as written, `|` and label included (Rust
 *  `EmptyWiki`). */
type LinkState =
  | { k: 'href' }
  | { k: 'page'; id: Id | undefined; target: string; heading?: string; start: number }
  | { k: 'image'; src: string }
  | { k: 'emptyWiki'; start: number; target: string; pothole: boolean }
  /** An `emp://page/<id>` link to a page of the workspace (Rust `Internal`, fix round 5). */
  | { k: 'internal'; id: Id; title: string; block: boolean; start: number };

/** Rust `parse_internal_href`: the page id and block of an `emp://page/<id>[#block]` link (an id is a record id). */
function internalTarget(href: string): { id: Id; block: boolean } | null {
  if (!href.startsWith('emp://page/')) return null;
  const rest = href.slice('emp://page/'.length);
  const at = rest.indexOf('#');
  const id = at < 0 ? rest : rest.slice(0, at);
  if (!id || id.length > 64 || !/^[0-9a-z:_-]+$/.test(id)) return null;
  return { id, block: at >= 0 && at < rest.length - 1 };
}

const isCode = (n: TipTapNode) => !!n.marks?.some((m) => m.type === 'code');

/** Text of inline nodes: text as is, a line break as `\n` (Rust `plain`). */
const plain = (nodes: readonly TipTapNode[]) => nodes.map((n) => (n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? '\n' : '')).join('');

/** Nothing but the white space Markdown itself strips around a paragraph: spaces, tabs and line ends (Rust
 *  `edge_blank` / `EDGE_SPACE`). An ideographic, no-break or em space is the text's own (fix round 2B r3). */
const edgeBlank = (s: string) => !/[^ \t\n\r]/.test(s);

/** A paragraph's text does not start or end with spaces, tabs or a line break (code keeps its spaces, and so does white
 *  space leading the text that was written as a character reference: `keepLead`, and other white space), as Rust's
 *  `trim_edges`. */
function trimEdges(nodes: TipTapNode[], keepLead: boolean): void {
  const blank = (n: TipTapNode) => n.type === 'hardBreak' || (n.type === 'text' && !isCode(n) && edgeBlank(n.text ?? ''));
  while (!keepLead && nodes.length && blank(nodes[0])) nodes.shift();
  while (nodes.length && blank(nodes[nodes.length - 1])) nodes.pop();
  const first = nodes[0];
  if (first && !keepLead && first.type === 'text' && !isCode(first) && first.text !== undefined) nodes[0] = { ...first, text: first.text.replace(/^[ \t\n\r]+/, '') };
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text' && !isCode(last) && last.text !== undefined) nodes[nodes.length - 1] = { ...last, text: last.text.replace(/[ \t\n\r]+$/, '') };
}

/** Adjacent text nodes with the same marks become one, as the editor keeps them: the parser hands an escaped character
 *  over as text of its own (`Hi\!` is “Hi” then “!”), which must not split the stored text (Rust `join_texts`, fix round 5). */
function joinTexts(nodes: TipTapNode[]): TipTapNode[] {
  const out: TipTapNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === 'text' && prev?.type === 'text' && JSON.stringify(prev.marks ?? null) === JSON.stringify(n.marks ?? null) && JSON.stringify(prev.attrs ?? null) === JSON.stringify(n.attrs ?? null)) {
      out[out.length - 1] = { ...prev, text: (prev.text ?? '') + (n.text ?? '') };
      continue;
    }
    out.push(n);
  }
  return out;
}

/** Removes the first `n` characters of leading text nodes (Rust `strip_chars`). */
function stripChars(nodes: TipTapNode[], count: number): void {
  let n = count;
  while (n > 0 && nodes.length && nodes[0].type === 'text') {
    const chars = Array.from(nodes[0].text ?? '');
    if (chars.length <= n) {
      nodes.shift();
      n -= chars.length;
    } else {
      nodes[0] = { ...nodes[0], text: chars.slice(n).join('') };
      n = 0;
    }
  }
}

const textNode = (text: string, marks: Mark[]): TipTapNode => (marks.length ? { type: 'text', text, marks: marks.map((m) => ({ ...m })) } : { type: 'text', text });
/** An item's own node; a numbered one keeps its list's number, with or without text (Rust `place` / `flush_pending`). */
const itemNode = (checked: boolean | null, ordered: number | null): TipTapNode =>
  checked !== null ? { type: 'todoItem', attrs: { checked } } : ordered !== null ? { type: 'numberedItem', attrs: { start: ordered } } : { type: 'bulletItem' };
const calloutNode = (icon: unknown, color: BlockColor): TipTapNode => ({ type: 'callout', attrs: { icon, color } as TipTapNode['attrs'] });
/** A GitHub alert's look (Rust `alert_icon`): its Lucide icon and colour. */
const alertLook = (k: AlertKind): [unknown, BlockColor] => [lucide(ALERT[k][0]), ALERT[k][1]];

/** Rust `callout_comment`: the icon and colour of an `<!-- emp-callout {…} -->` comment, or null. */
function calloutComment(html: string): [unknown, BlockColor] | [null, BlockColor] | null {
  const m = /^<!--([\s\S]*)-->$/.exec(html.trim());
  if (!m) return null;
  const body = m[1].trim();
  if (!body.startsWith('emp-callout')) return null;
  let v: unknown;
  try {
    v = JSON.parse(body.slice('emp-callout'.length).trim());
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const color = (v as { color?: unknown }).color;
  if (typeof color !== 'string' || !CALLOUT_COLORS.includes(color)) return null;
  const icon = calloutIcon((v as { icon?: unknown }).icon);
  return [icon ? { t: icon[0], v: icon[1] } : null, color as BlockColor];
}

/** Rust `is_br`: inline `<br>`, `<br/>`, `<BR />`. */
function isBr(html: string): boolean {
  const l = html.trim().toLowerCase();
  if (!l.startsWith('<br') || !l.endsWith('>') || l.length < 4) return false;
  const r = l.slice(3, -1);
  return /^[ \t\n/]*$/.test(r) && (r.match(/\//g) ?? []).length <= 1;
}

/** Markdown → blocks, event for event as Rust's `convert` builds them. */
class MdBuilder {
  frames: Frame[] = [{ kind: { k: 'root' }, content: null, children: [] }];
  inline: TipTapNode[] = [];
  marks: Mark[] = [];
  links: LinkState[] = [];
  code: { lang: string; body: string } | null = null;
  heading: number | null = null;
  table: TipTapNode[][][] | null = null;
  displayMath: string[] = [];
  htmlLines = false;
  htmlComment = false;
  /** The text being read starts with white space written as a character reference (`&#32;`): it is the text's own (Rust `ref_lead`). */
  refLead = false;
  pending: TipTapNode[] = [];
  front: string | null = null;
  frontDone: string | null = null;
  title: string | null = null;
  titleDropped = false;
  firstBlock = true;
  tags: string[] = [];

  constructor(
    private readonly cx: MdContext,
    private readonly dropFirstH1: boolean,
    private readonly blockId: (() => string) | undefined,
  ) {}

  wrap(content: TipTapNode, children: TipTapNode[] = []): TipTapNode {
    const c = b.divider(this.blockId ? { id: this.blockId() } : undefined);
    c.content = children.length ? [content, { type: 'blockGroup', content: children }] : [content];
    return c;
  }

  listOrTop(): Frame {
    for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i].kind.k !== 'flat') return this.frames[i];
    return this.frames[0];
  }

  pushContainer(c: TipTapNode) {
    this.listOrTop().children.push(c);
  }

  /** Places a block: the first paragraph of an item or a quote becomes its content when it is the first block in it;
   *  a paragraph after another block stays a nested block, in its place (Rust `place`, fix round 3 r2). */
  place(block: TipTapNode) {
    this.firstBlock = false;
    const top = this.listOrTop();
    if (!top.content && !top.children.length && block.type === 'paragraph') {
      const kind = top.kind;
      if (kind.k === 'item') {
        top.content = { ...itemNode(kind.checked, kind.ordered), content: block.content ?? [] };
        return;
      }
      if (kind.k === 'quote') {
        const content = [...(block.content ?? [])];
        let callout = kind.callout;
        // Obsidian `> [!note] Title` (the marker may span several text nodes).
        const head = plain(content);
        const close = head.indexOf(']');
        if (!callout && head.startsWith('[!') && close >= 2 && new TextEncoder().encode(head.slice(2, close)).length <= 20) {
          callout = alertLook(obsidianAlert(head.slice(2, close)));
          const afterTrim = trimStartWs(head.slice(close + 1).replace(/^[-+]+/, ''));
          stripChars(content, codePoints(head) - codePoints(afterTrim));
          if (content[0]?.type === 'hardBreak') content.shift();
        }
        top.content = { ...(callout ? calloutNode(callout[0], callout[1]) : { type: 'quote' }), content };
        return;
      }
    }
    this.pushContainer(this.wrap(block));
  }

  /** Rust `pop_mark`: the innermost mark of a kind. */
  popMark(kind: string) {
    for (let i = this.marks.length - 1; i >= 0; i--)
      if (this.marks[i].type === kind) {
        this.marks.splice(i, 1);
        return;
      }
  }

  /** Rust `end_underline`: an `<u>` left open ends with its block. */
  endUnderline() {
    this.marks = this.marks.filter((m) => m.type !== 'underline');
  }

  /** Rust `callout_look`: an `emp-callout` comment right under a callout's alert line sets its icon and colour. */
  calloutLook(html: string) {
    const look = calloutComment(html);
    const top = this.frames[this.frames.length - 1];
    if (!look || top?.kind.k !== 'quote' || !top.kind.callout || top.content || top.children.length) return;
    top.kind.callout = [look[0] ?? top.kind.callout[0], look[1]];
  }

  flushInline() {
    this.endUnderline();
    const keepLead = this.refLead;
    this.refLead = false;
    if (this.inline.every((n) => n.type === 'text' && edgeBlank(n.text ?? ''))) {
      this.inline = [];
      this.flushPending();
      return;
    }
    const nodes = joinTexts(this.inline);
    this.inline = [];
    trimEdges(nodes, keepLead);
    this.place({ type: 'paragraph', content: nodes });
    this.flushPending();
  }

  flushPending() {
    const p = this.pending;
    this.pending = [];
    for (const blk of p) this.pushContainer(this.wrap(blk));
  }

  /** The text event being read follows a backslash in the source. */
  escaped = false;

  text(t: string) {
    if (!t || this.links[this.links.length - 1]?.k === 'image') return;
    this.inline.push(textNode(t, this.marks));
  }

  readsText() {
    return !this.code && this.front === null && this.links[this.links.length - 1]?.k !== 'image';
  }

  /** `#tags` in text written as is at `at` in the source: a `#` that starts a word there, then a letter (Rust `collect_tags`). */
  collectTags(md: string, at: number, text: string) {
    let i = 0;
    for (const c of text) {
      const pos = at + i;
      i += c.length;
      if (c !== '#') continue;
      const prev = pos > 0 ? Array.from(md.slice(Math.max(0, pos - 2), pos)).pop() : undefined;
      if (prev !== undefined && !/\p{White_Space}/u.test(prev)) continue;
      const tag = /^[\p{Alphabetic}\p{N}_/-]*/u.exec(md.slice(pos + 1))?.[0] ?? '';
      const first = Array.from(tag)[0];
      if (first && /\p{Alphabetic}/u.test(first) && !this.tags.includes(tag) && this.tags.length < 200) this.tags.push(tag);
    }
  }

  pushFrame(kind: FrameKind) {
    this.frames.push({ kind: this.frames.length >= MAX_NESTING && kind.k !== 'list' ? { k: 'flat' } : kind, content: null, children: [] });
  }

  popFrame() {
    const f = this.frames.pop();
    if (!f) return;
    const kind = f.kind;
    switch (kind.k) {
      case 'root':
        return;
      case 'flat':
        if (f.content) this.pushContainer(this.wrap(f.content));
        for (const c of f.children) this.pushContainer(c);
        return;
      case 'list':
        for (const c of f.children) this.pushContainer(c);
        return;
      case 'item':
        this.pushContainer(this.wrap(f.content ?? itemNode(kind.checked, kind.ordered), f.children));
        return;
      case 'quote':
        this.pushContainer(this.wrap(f.content ?? (kind.callout ? calloutNode(kind.callout[0], kind.callout[1]) : { type: 'quote' }), f.children));
        return;
    }
  }

  event(ev: MdEvent) {
    if (this.code) {
      if (ev.t === 'text') {
        this.code.body += ev.text;
        return;
      }
      if (!(ev.t === 'end' && ev.tag.k === 'codeBlock')) return;
    }
    if (this.front !== null) {
      if (ev.t === 'text') this.front += ev.text;
      else if (ev.t === 'end' && ev.tag.k === 'metadata') {
        this.frontDone = this.front;
        this.front = null;
      }
      return;
    }
    switch (ev.t) {
      case 'start':
        return this.start(ev.tag);
      case 'end':
        return this.end(ev.tag);
      case 'text':
        return this.text(this.escaped && ev.text.startsWith('=') ? ESCAPED + ev.text : ev.text);
      case 'code':
        this.inline.push({ type: 'text', text: ev.text, marks: [...this.marks.map((m) => ({ ...m })), { type: 'code' }] });
        return;
      case 'inlineMath':
        this.inline.push({ type: 'mathInline', attrs: { latex: ev.text } });
        return;
      case 'displayMath':
        if (this.heading === null && this.table === null) this.displayMath.push(ev.text);
        else this.inline.push({ type: 'mathInline', attrs: { latex: ev.text } });
        return;
      case 'html': {
        // One event per line of an HTML block: its lines are one paragraph, broken where the source breaks them.
        const first = !this.htmlLines;
        this.htmlLines = true;
        if ((first && ev.text.trimStart().startsWith('<!--')) || this.htmlComment) {
          if (first) this.calloutLook(ev.text);
          this.htmlComment = true;
          return;
        }
        if (!first) this.inline.push({ type: 'hardBreak' });
        // A line of only `<br>` is a line break, as inline (the export writes an empty paragraph so; Rust, fix round 5).
        const line = ev.text.replace(/[\r\n]+$/, '');
        if (isBr(line)) this.inline.push({ type: 'hardBreak' });
        else this.text(line);
        return;
      }
      case 'inlineHtml':
        // `<br>` is a line break and `<u>…</u>` underlines, as the export writes them; other HTML stays as written.
        if (ev.text.trimStart().startsWith('<!--')) return;
        if (isBr(ev.text)) this.inline.push({ type: 'hardBreak' });
        else if (ev.text.toLowerCase() === '<u>') this.marks.push({ type: 'underline' });
        else if (ev.text.toLowerCase() === '</u>') this.popMark('underline');
        else this.text(ev.text);
        return;
      case 'footnoteRef':
        return this.text(`[^${ev.label}]`);
      case 'softBreak':
        return this.text(' ');
      case 'hardBreak':
        this.inline.push({ type: 'hardBreak' });
        return;
      case 'rule':
        this.flushInline();
        this.place({ type: 'divider' });
        return;
      case 'taskListMarker': {
        const top = this.frames[this.frames.length - 1];
        if (top?.kind.k === 'item') top.kind.checked = ev.checked;
        return;
      }
    }
  }

  start(tag: MdTag) {
    switch (tag.k) {
      case 'paragraph':
        return this.flushInline();
      case 'heading':
        this.flushInline();
        this.heading = tag.level === 1 ? 1 : tag.level === 2 ? 2 : 3;
        return;
      case 'blockquote':
        this.flushInline();
        this.pushFrame({ k: 'quote', callout: tag.alert ? alertLook(tag.alert) : null });
        return;
      case 'codeBlock':
        this.flushInline();
        this.code = { lang: tag.info === null ? '' : (tag.info.split(/\p{White_Space}+/u).find((w) => w) ?? ''), body: '' };
        return;
      case 'htmlBlock':
        this.flushInline();
        this.htmlLines = false;
        this.htmlComment = false;
        return;
      case 'list':
        this.flushInline();
        this.pushFrame({ k: 'list', ordered: tag.start });
        return;
      case 'item': {
        this.flushInline();
        const top = this.frames[this.frames.length - 1];
        this.pushFrame({ k: 'item', ordered: top?.kind.k === 'list' ? top.kind.ordered : null, checked: null });
        return;
      }
      case 'footnoteDef':
        return this.flushInline();
      case 'table':
        this.flushInline();
        this.table = [];
        return;
      case 'tableHead':
      case 'tableRow':
        this.table?.push([]);
        return;
      case 'tableCell':
        this.inline = [];
        return;
      case 'emphasis':
        this.marks.push({ type: 'italic' });
        return;
      case 'strong':
        this.marks.push({ type: 'bold' });
        return;
      case 'strike':
        this.marks.push({ type: 'strike' });
        return;
      case 'link': {
        const dest = tag.dest;
        const decoded = percentDecode(dest);
        const local = !tag.wiki && !allowedHref(dest) && !dest.includes('://') && !dest.startsWith('#');
        const internal = tag.wiki || local || allowedHref(dest) ? null : internalTarget(dest);
        const internalTitle = internal ? this.cx.resolvePageId?.(internal.id) : undefined;
        if (tag.wiki && !trimWs(decoded)) this.links.push({ k: 'emptyWiki', start: this.inline.length, target: dest, pothole: !!tag.pothole });
        else if (tag.wiki || local) {
          const target = decoded.split('#')[0];
          // `[[Page#Heading]]`: the page opens there; a block reference (`#^id`) names no heading (Rust `heading`).
          const heading = tag.wiki && decoded.includes('#') ? decoded.slice(decoded.lastIndexOf('#') + 1).trim() : '';
          this.links.push({ k: 'page', id: target ? this.cx.resolvePage?.(target) : undefined, target, ...(heading && !heading.startsWith('^') ? { heading } : {}), start: this.inline.length });
        } else if (allowedHref(dest)) {
          this.marks.push({ type: 'link', attrs: { href: dest } });
          this.links.push({ k: 'href' });
        } else if (internal && internalTitle !== undefined) {
          // A link to a page of this workspace (as the export writes pages outside it): kept as a link to the page, or
          // a mention of it (Rust, fix round 5). One to a page that isn't there keeps its text only.
          this.marks.push({ type: 'link', attrs: { href: dest } });
          this.links.push({ k: 'internal', id: internal.id, title: internalTitle, block: internal.block, start: this.inline.length });
        } else {
          // Disallowed schemes (javascript:, data:, …) and in-page anchors become plain text.
          this.links.push({ k: 'page', id: undefined, target: '', start: this.inline.length });
        }
        return;
      }
      case 'image':
        this.links.push({ k: 'image', src: percentDecode(tag.dest) });
        return;
      case 'metadata':
        this.front = '';
        return;
    }
  }

  end(tag: MdTag) {
    switch (tag.k) {
      case 'paragraph': {
        if (this.displayMath.length && !trimWs(plain(this.inline))) {
          this.inline = [];
          this.refLead = false;
          const maths = this.displayMath;
          this.displayMath = [];
          for (const m of maths) this.place({ type: 'mathBlock', attrs: { latex: trimWs(m) } });
          return this.flushPending();
        }
        for (const m of this.displayMath) this.inline.push({ type: 'mathInline', attrs: { latex: m } });
        this.displayMath = [];
        return this.flushInline();
      }
      case 'heading': {
        const level = this.heading ?? 1;
        this.heading = null;
        this.refLead = false;
        this.endUnderline();
        const nodes = joinTexts(this.inline);
        this.inline = [];
        const text = trimWs(plain(nodes));
        if (level === 1 && this.title === null) {
          this.title = text;
          // A `title:` in the front matter names the page; a heading that says something else then stays in the text.
          const titled = this.frontDone !== null && parseFrontMatter(this.frontDone).some(([k, v]) => k.toLowerCase() === 'title' && trimWs(v) && trimWs(v).toLowerCase() !== text.toLowerCase());
          if (this.dropFirstH1 && !titled && this.firstBlock && this.frames.length === 1) {
            this.firstBlock = false;
            this.titleDropped = true;
            return this.flushPending();
          }
        }
        this.place({ type: 'heading', attrs: { level, toggle: false, collapsed: false }, content: nodes });
        return this.flushPending();
      }
      case 'blockquote':
      case 'list':
      case 'item':
        this.flushInline();
        return this.popFrame();
      case 'codeBlock': {
        const code = this.code ?? { lang: '', body: '' };
        this.code = null;
        const body = code.body.endsWith('\n') ? code.body.slice(0, -1) : code.body;
        if (code.lang === 'emp-block') {
          let node: TipTapNode | null = null;
          try {
            node = JSON.parse(body) as TipTapNode;
          } catch {
            node = null;
          }
          if (node && typeof node === 'object' && (node.type === 'blockContainer' || BLOCK_CONTENT.has(node.type))) {
            // The whole block (its container, nested blocks inside), or a bare block as earlier builds wrote it.
            const block = node.type === 'blockContainer' ? (this.blockId ? regenerateBlockIds(node, this.blockId) : node) : this.wrap(node);
            this.firstBlock = false;
            this.pushContainer(block);
            return;
          }
        }
        const n: TipTapNode = { type: 'codeBlock', attrs: { language: code.lang || null, wrap: false, caption: '' } };
        if (body) n.content = [{ type: 'text', text: body }];
        return this.place(n);
      }
      case 'htmlBlock':
        this.flushInline();
        this.htmlLines = false;
        this.htmlComment = false;
        return;
      case 'footnoteDef':
        return this.flushInline();
      case 'tableCell': {
        this.refLead = false;
        this.endUnderline();
        const cell = joinTexts(this.inline);
        this.inline = [];
        const rows = this.table;
        if (rows && rows.length) rows[rows.length - 1].push(cell);
        return;
      }
      case 'tableHead':
      case 'tableRow':
        return;
      case 'table': {
        const rows = (this.table ?? []).filter((r) => r.length);
        this.table = null;
        const width = Math.max(1, ...rows.map((r) => r.length));
        if (rows.length)
          this.place({
            type: 'table',
            attrs: { headerRow: true, headerCol: false, colWidths: [], cellColors: {} },
            content: rows.map((r) => ({
              type: 'tableRow',
              content: Array.from({ length: width }, (_, c) => ({ type: 'tableCell', content: r[c] ?? [] })),
            })),
          });
        return;
      }
      case 'emphasis':
        return this.popMark('italic');
      case 'strong':
        return this.popMark('bold');
      case 'strike':
        return this.popMark('strike');
      case 'link': {
        const l = this.links.pop();
        if (l?.k === 'href') {
          for (let i = this.marks.length - 1; i >= 0; i--)
            if (this.marks[i].type === 'link') {
              this.marks.splice(i, 1);
              break;
            }
        } else if (l?.k === 'internal') {
          for (let i = this.marks.length - 1; i >= 0; i--)
            if (this.marks[i].type === 'link') {
              this.marks.splice(i, 1);
              break;
            }
          const start = Math.min(l.start, this.inline.length);
          const label = trimWs(plain(this.inline.slice(start)));
          // The export writes a mention as the page's name (`Untitled` for a page with none, `Linked page` when the name
          // was not known): that text is the mention again.
          const title = trimWs(l.title);
          const named = label === title || (title === '' && label === 'Untitled') || label === 'Linked page';
          if (!l.block && named) {
            this.inline.length = start;
            this.inline.push({ type: 'mention', attrs: { kind: 'page', pageId: l.id } });
          }
        } else if (l?.k === 'emptyWiki') {
          const label = plain(this.inline.splice(Math.min(l.start, this.inline.length)));
          this.text(l.pothole ? `[[${l.target}|${label}]]` : `[[${label}]]`);
        } else if (l?.k === 'page') {
          const label = plain(this.inline.splice(Math.min(l.start, this.inline.length)));
          if (l.id) this.inline.push({ type: 'mention', attrs: { kind: 'page', pageId: l.id, ...(l.heading ? { heading: l.heading } : {}) } });
          else {
            if (l.target) this.cx.unresolved?.push({ title: label || l.target, ref: l.target });
            this.text(label || l.target);
          }
        }
        return;
      }
      case 'image': {
        const l = this.links.pop();
        if (l?.k !== 'image') return;
        const src = l.src;
        const asset = isRemote(src) ? undefined : this.cx.resolveAsset?.(src);
        if (isRemote(src)) this.pending.push({ type: 'image', attrs: { assetId: null, pendingUrl: src, width: null, align: 'center', caption: '' } });
        else if (asset) this.pending.push({ type: 'image', attrs: { assetId: asset, width: null, align: 'center', caption: '' } });
        else {
          const page = this.cx.resolvePage?.(src);
          if (page) this.pending.push({ type: 'pageLink', attrs: { pageId: page } });
          else {
            this.cx.unresolved?.push({ title: src, ref: src });
            this.text(`[${src}]`);
          }
        }
        return;
      }
      case 'metadata':
        return;
    }
  }
}

/** Block types that may own child blocks (Rust's `CHILD_CAPABLE`; a heading only when it is a toggle). */
const CHILD_CAPABLE = new Set(['paragraph', 'heading', 'bulletItem', 'numberedItem', 'todoItem', 'toggle', 'quote', 'callout']);

/** As Rust's `normalize` after an import: children of a block that cannot have any (a chart in an `emp-block` fence) follow it instead. */
function hoistLeafChildren(blocks: TipTapNode[]): TipTapNode[] {
  const out: TipTapNode[] = [];
  for (const b of blocks) {
    const [content, ...rest] = b.content ?? [];
    const kids = hoistLeafChildren(rest.filter((r) => r.type === 'blockGroup').flatMap((g) => g.content ?? []));
    if (!content) continue;
    const capable = content.type === 'heading' ? (content.attrs as { toggle?: unknown } | undefined)?.toggle === true : CHILD_CAPABLE.has(content.type);
    if (!kids.length) out.push({ ...b, content: [content] });
    else if (!capable) out.push({ ...b, content: [content] }, ...kids);
    else out.push({ ...b, content: [content, { type: 'blockGroup', content: kids }] });
  }
  return out;
}

/** Markdown → blockContainers, as Rust's `convert` (front matter callout on; the first `# Heading` names the page when `takeTitle`). */
export function parseMarkdown(md: string, cx: MdContext = {}, opts: { takeTitle?: boolean; blockId?: () => string } = {}): ParsedMarkdown {
  const src = md.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const bld = new MdBuilder(cx, !!opts.takeTitle, opts.blockId);
  for (const ev of mdEvents(src)) {
    if (ev.t === 'text' && bld.readsText()) {
      if (ev.at !== null) bld.collectTags(src, ev.at, ev.text);
      bld.escaped = ev.at !== null && src[ev.at - 1] === '\\';
      if (!bld.inline.length) bld.refLead = ev.at === null && /^\p{White_Space}/u.test(ev.text);
    }
    bld.event(ev);
  }
  const frontSrc = bld.frontDone ?? bld.front;
  bld.flushInline();
  while (bld.frames.length > 1) bld.popFrame();
  const pairs = frontSrc !== null ? parseFrontMatter(frontSrc) : [];
  const blocks = highlightAll(bld.frames[0].children);
  // The page's own metadata (an Ultranote / Obsidian export's title, id and dates) is not shown again.
  const shown = pairs.filter(([k]) => !['title', 'id', 'emp_id', 'created', 'updated', 'aliases'].includes(k.toLowerCase()));
  if (shown.length) {
    const inl = shown.flatMap(([k, v], n): TipTapNode[] => [...(n ? [{ type: 'hardBreak' }] : []), { type: 'text', text: `${k}: ${v}` }]);
    blocks.unshift(bld.wrap({ ...calloutNode(lucide('clipboard-list'), 'gray'), content: inl }));
  }
  if (cx.tags) {
    for (const t of bld.tags) cx.tags.add(t);
    if (bld.tags.length) blocks.push(bld.wrap({ type: 'paragraph', content: [{ type: 'text', text: `Tags: ${bld.tags.map((t) => `#${t}`).join(' ')}` }] }));
  }
  const out: ParsedMarkdown = { blocks: hoistLeafChildren(blocks) };
  if (pairs.length) out.frontMatter = Object.fromEntries(pairs);
  // The page is named by the file's `title:`, else by the heading it opens with (taken out of the text).
  const named = pairs.find(([k, v]) => k.toLowerCase() === 'title' && trimWs(v))?.[1] ?? (bld.titleDropped ? (bld.title ?? undefined) : undefined);
  if (named !== undefined) out.title = named.replaceAll(ESCAPED, '');
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── Notion HTML

const NOTION_COLORS: Record<string, BlockColor> = {
  gray: 'gray', brown: 'brown', orange: 'orange', yellow: 'yellow', teal: 'green', green: 'green', blue: 'blue',
  purple: 'purple', pink: 'pink', red: 'red',
};

function colorFromClass(cls: string): { color?: BlockColor; bg?: BlockColor } {
  const m = /(?:block-color|highlight)-(\w+?)(_background)?(?:\s|$)/.exec(cls);
  if (!m) return {};
  const c = NOTION_COLORS[m[1]];
  if (!c) return {};
  return m[2] ? { bg: c } : { color: c };
}

interface HtmlCx extends MdContext {
  baseDir: string;
  /** href → page id */
  linkTarget: (href: string) => Id | undefined;
  assetFor: (src: string) => Id | undefined;
  unsupported: Map<string, number>;
}

function htmlInline(node: Node, cx: HtmlCx, marks: Mark[] = []): TipTapNode[] {
  const out: TipTapNode[] = [];
  node.childNodes.forEach((ch) => {
    if (ch.nodeType === 3) {
      const t = (ch.textContent ?? '').replace(/\s+/g, ' ');
      if (t) out.push(marks.length ? { type: 'text', text: t, marks: [...marks] } : { type: 'text', text: t });
      return;
    }
    if (ch.nodeType !== 1) return;
    const el = ch as Element;
    const tag = el.tagName.toLowerCase();
    const cls = el.getAttribute('class') ?? '';
    if (tag === 'br') return void out.push({ type: 'hardBreak' });
    if (cls.includes('notion-text-equation-token') || tag === 'math') {
      const tex = el.querySelector('annotation')?.textContent ?? el.textContent ?? '';
      return void out.push({ type: 'mathInline', attrs: { latex: tex.trim() } });
    }
    if (tag === 'img') {
      const alt = el.getAttribute('alt') ?? '';
      if (alt) out.push({ type: 'text', text: alt });
      return;
    }
    if (tag === 'style' || tag === 'script') return;
    let next = marks;
    if (tag === 'strong' || tag === 'b') next = [...next, { type: 'bold' }];
    else if (tag === 'em' || tag === 'i') next = [...next, { type: 'italic' }];
    else if (tag === 'u') next = [...next, { type: 'underline' }];
    else if (tag === 's' || tag === 'del' || tag === 'strike') next = [...next, { type: 'strike' }];
    else if (tag === 'code') next = [...next, { type: 'code' }];
    else if (tag === 'mark') next = [...next, { type: 'highlight', attrs: { color: 'yellow' } }];
    else if (tag === 'a') {
      const href = el.getAttribute('href') ?? '';
      const target = cx.linkTarget(href);
      if (target) return void out.push({ type: 'mention', attrs: { kind: 'page', pageId: target } });
      const safe = safeHref(href);
      if (safe) next = [...next, { type: 'link', attrs: { href: safe } }];
      // Rust lists the target as written, %-decoded and without its #fragment.
      else if (/\.(md|html)(#.*)?$/i.test(href)) cx.unresolved?.push({ title: (el.textContent ?? '').trim() || href, ref: pctDecode(href).split('#')[0] });
    }
    if (tag === 'span' && cls) {
      const c = colorFromClass(cls);
      if (c.color) next = [...next, { type: 'textColor', attrs: { color: c.color } }];
      if (c.bg) next = [...next, { type: 'highlight', attrs: { color: c.bg } }];
    }
    out.push(...htmlInline(el, cx, next));
  });
  return out;
}

function trimInline(nodes: TipTapNode[]): TipTapNode[] {
  const out = nodes.slice();
  while (out[0]?.type === 'text' && !out[0].text?.trim()) out.shift();
  while (out.length && out[out.length - 1].type === 'text' && !out[out.length - 1].text?.trim()) out.pop();
  if (out[0]?.type === 'text') out[0] = { ...out[0], text: out[0].text?.replace(/^\s+/, '') };
  const last = out[out.length - 1];
  if (last?.type === 'text') out[out.length - 1] = { ...last, text: last.text?.replace(/\s+$/, '') };
  return out;
}

/** Inline content of an element, excluding nested block children (lists, details). */
function ownInline(el: Element, cx: HtmlCx): TipTapNode[] {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(':scope > ul, :scope > ol, :scope > details, :scope > div, :scope > figure').forEach((n) => n.remove());
  return trimInline(htmlInline(clone, cx));
}

function nestedBlocks(el: Element, cx: HtmlCx): TipTapNode[] {
  const out: TipTapNode[] = [];
  el.querySelectorAll(':scope > ul, :scope > ol, :scope > div, :scope > figure, :scope > details').forEach((c) => out.push(...htmlBlocks(c, cx)));
  return out;
}

function htmlBlocks(el: Element, cx: HtmlCx): TipTapNode[] {
  const tag = el.tagName.toLowerCase();
  const cls = el.getAttribute('class') ?? '';
  const colors = colorFromClass(cls);
  const opts = { color: colors.color ?? null, bg: colors.bg ?? null };
  const kids = (): TipTapNode[] => Array.from(el.children).flatMap((c) => htmlBlocks(c, cx));
  switch (tag) {
    case 'h1':
      return [b.h1(trimInline(htmlInline(el, cx)), opts)];
    case 'h2':
      return [b.h2(trimInline(htmlInline(el, cx)), opts)];
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return [b.h3(trimInline(htmlInline(el, cx)), opts)];
    case 'p': {
      const inl = trimInline(htmlInline(el, cx));
      return inl.length ? [b.p(inl, opts)] : [];
    }
    case 'hr':
      return [b.divider()];
    case 'blockquote':
      return [b.quote(trimInline(htmlInline(el, cx)), opts)];
    case 'pre': {
      const code = el.querySelector('code') ?? el;
      const lang = /language-([\w+#-]+)/.exec(code.getAttribute('class') ?? '')?.[1] ?? 'plain';
      return [b.code(code.textContent ?? '', lang.toLowerCase())];
    }
    case 'ul':
    case 'ol': {
      const todo = cls.includes('to-do-list');
      const toggle = cls.includes('toggle');
      return Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li) => {
          const details = li.querySelector(':scope > details');
          if (toggle && details) return htmlBlocks(details, cx)[0];
          const children = nestedBlocks(li, cx);
          const liColors = colorFromClass(li.getAttribute('class') ?? '');
          const o = { color: liColors.color ?? opts.color, bg: liColors.bg ?? opts.bg, children };
          const inl = ownInline(li, cx);
          if (todo) {
            const checked = !!li.querySelector('.checkbox-on, input[checked]');
            return b.todo(inl, checked, o);
          }
          return tag === 'ol' ? b.numbered(inl, o) : b.bullet(inl, o);
        })
        .filter(Boolean) as TipTapNode[];
    }
    case 'details': {
      const summary = el.querySelector(':scope > summary');
      const children = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() !== 'summary')
        .flatMap((c) => htmlBlocks(c, cx));
      return [b.toggle(summary ? trimInline(htmlInline(summary, cx)) : [], { ...opts, children, collapsed: true })];
    }
    case 'aside': {
      const iconEl = el.querySelector('.icon');
      // Notion's callout emoji → its Lucide icon (unmapped: the default lightbulb).
      const icon = iconOf(iconEl?.textContent) ?? lucide('lightbulb');
      iconEl?.closest('div,span')?.remove();
      const body = el.querySelector(':scope > div:last-child') ?? el;
      return [b.callout(trimInline(htmlInline(body, cx)), { icon, tone: colors.bg ?? colors.color ?? 'gray' })];
    }
    case 'figure': {
      if (cls.includes('callout')) {
        const iconEl = el.querySelector('.icon');
        const icon = iconOf(iconEl?.textContent) ?? lucide('lightbulb');
        const parts = Array.from(el.children);
        const body = parts.find((c) => !c.querySelector('.icon') && !c.classList.contains('icon')) ?? parts[parts.length - 1] ?? el;
        return [b.callout(trimInline(htmlInline(body, cx)), { icon, tone: colors.bg ?? colors.color ?? 'gray' })];
      }
      if (cls.includes('equation')) {
        const tex = el.querySelector('annotation')?.textContent ?? el.textContent ?? '';
        return [b.math(tex.trim())];
      }
      if (cls.includes('link-to-page')) {
        const a = el.querySelector('a');
        const target = a ? cx.linkTarget(a.getAttribute('href') ?? '') : undefined;
        if (target) return [b.pageLink(target)];
        if (a) cx.unresolved?.push({ title: (a.textContent ?? '').trim(), ref: pctDecode(a.getAttribute('href') ?? '').split('#')[0] });
        return a ? [b.p(trimInline(htmlInline(a, cx)))] : [];
      }
      const img = el.querySelector('img');
      if (img) {
        const caption = (el.querySelector('figcaption')?.textContent ?? '').trim();
        const src = img.getAttribute('src') ?? '';
        const assetId = cx.assetFor(src);
        if (assetId) return [b.image(assetId, { caption })];
        const href = safeHref(src);
        return [b.p(href ? [{ type: 'text', text: caption || href, marks: [{ type: 'link', attrs: { href } }] }] : [{ type: 'text', text: `Image: ${caption || decodeURIComponent(src)}` }])];
      }
      const a = el.querySelector('a');
      if (a) {
        if (cls.includes('bookmark') || cls.includes('embed')) cx.unsupported.set('Embeds (kept as links)', (cx.unsupported.get('Embeds (kept as links)') ?? 0) + (cls.includes('embed') ? 1 : 0));
        const href = safeHref(a.getAttribute('href') ?? '');
        const text = (a.querySelector('.bookmark-title')?.textContent ?? a.textContent ?? '').trim();
        return href ? [b.p([{ type: 'text', text: text || href, marks: [{ type: 'link', attrs: { href } }] }])] : [];
      }
      return kids();
    }
    case 'img': {
      const assetId = cx.assetFor(el.getAttribute('src') ?? '');
      return assetId ? [b.image(assetId)] : [];
    }
    case 'table': {
      const rows = Array.from(el.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((td) => trimInline(htmlInline(td, cx))));
      if (!rows.length) return [];
      const width = Math.max(...rows.map((r) => r.length));
      return [b.table(rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? [])), { headerRow: !!el.querySelector('thead') || cls.includes('simple-table-header') })];
    }
    case 'iframe':
    case 'video':
    case 'audio':
    case 'embed':
    case 'object': {
      cx.unsupported.set('Embeds (kept as links)', (cx.unsupported.get('Embeds (kept as links)') ?? 0) + 1);
      const href = safeHref(el.getAttribute('src') ?? '');
      return href ? [b.p([{ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }])] : [];
    }
    case 'div': {
      if (cls.includes('column-list')) {
        const cols = Array.from(el.children)
          .filter((c) => (c.getAttribute('class') ?? '').includes('column'))
          .map((c) => Array.from(c.children).flatMap((x) => htmlBlocks(x, cx)));
        if (cols.length >= 2) return [b.columns(cols.map((c) => (c.length ? c : [b.p()])))];
        return cols.flat();
      }
      if (cls.includes('table_of_contents') || cls.includes('table-of-contents')) return [b.toc()];
      return kids();
    }
    case 'header':
    case 'style':
    case 'script':
    case 'nav':
      return [];
    default: {
      if (el.children.length) return kids();
      const inl = trimInline(htmlInline(el, cx));
      return inl.length ? [b.p(inl, opts)] : [];
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────── zip helpers

type Files = Map<string, Uint8Array>;

async function readZip(bytes: Uint8Array, depth = 0, acc: Files = new Map(), prefix = ''): Promise<Files> {
  let entries: Files;
  try {
    entries = await unzip(bytes, MAX_TOTAL);
  } catch (e) {
    throw new BackendError('INVALID', e instanceof Error ? e.message : 'This zip file can’t be read');
  }
  if (entries.size + acc.size > MAX_ENTRIES) throw new BackendError('TOO_LARGE', 'This archive has more than 10,000 files');
  for (const [name, data] of entries) {
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name)) continue;
    if (/\.zip$/i.test(name) && depth < 3) {
      await readZip(data, depth + 1, acc, prefix);
      continue;
    }
    acc.set(prefix + name, data);
  }
  return acc;
}

const stripId = (seg: string) => {
  const base = seg.replace(/\.[a-z0-9]+$/i, '');
  const m = NOTION_ID.exec(base);
  return { title: (m ? base.slice(0, m.index) : base).trim(), id: m?.[1]?.toLowerCase() };
};

/** Rust `percent_decode`: a link target with its %-escapes decoded (kept as written when they are malformed). */
const pctDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function isNotion(files: Files): boolean {
  let hits = 0;
  for (const name of files.keys()) {
    const last = name.split('/').pop() ?? '';
    if (/\.(md|html|csv)$/i.test(last) && NOTION_ID.test(last.replace(/(_all)?\.[a-z]+$/i, ''))) hits++;
    if (hits >= 1) return true;
  }
  return false;
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

function joinPath(base: string, rel: string): string {
  const parts = (base ? base.split('/') : []).concat(rel.split('/'));
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' };

// ───────────────────────────────────────────────────────────────────────────── importers

interface Created {
  rootIds: Id[];
  pageIds: Id[];
  assetIds: Id[];
}

function record(ctx: MockCallCtx, kind: ImportRecord['kind'], workspaceId: Id, c: Created): void {
  imports(ctx).put({ id: jobIdOf(ctx), kind, at: ctx.clock.now(), workspaceId, ...c });
}

function assetFromBytes(ctx: MockCtx, workspaceId: Id, path: string, data: Uint8Array, created: Created): Id | undefined {
  const e = ext(path);
  const mime = MIME[e];
  if (!mime || data.length > 20 * 1024 * 1024) return undefined;
  const dto = ctx.assets.create({ workspaceId, name: path.split('/').pop() ?? path, mime, blob: new Blob([data.slice()], { type: mime }), source: 'import' });
  created.assetIds.push(dto.id);
  return dto.id;
}

/** `[[Wikilinks]]` may point at pages that already exist in the workspace. */
function existingByTitle(ctx: MockCtx, workspaceId: Id, title: string): Id | undefined {
  if (!title) return undefined;
  return ctx.pages.table().find((p) => !p.deletedAt && p.workspaceId === workspaceId && !p.flags.template && (p.title || '').toLowerCase() === title)?.id;
}

async function importMarkdownFiles(ctx: MockCallCtx, files: Files, workspaceId: Id, parentId: Id | null): Promise<{ pages: number; warnings: string[]; created: Created }> {
  const created: Created = { rootIds: [], pageIds: [], assetIds: [] };
  const warnings: string[] = [];
  const md = Array.from(files.keys()).filter((n) => /\.(md|markdown)$/i.test(n)).sort();
  if (!md.length) throw new BackendError('INVALID', 'There are no Markdown files in this archive');
  // Folder pages first (the hierarchy becomes the page tree).
  const folderPage = new Map<string, Id>();
  const pageByTitle = new Map<string, Id>();
  const pageByPath = new Map<string, Id>();
  const ensureFolder = (dir: string): Id | null => {
    if (!dir) return parentId;
    const found = folderPage.get(dir);
    if (found) return found;
    // A file "X.md" next to folder "X/" acts as the folder's page.
    const sibling = md.find((p) => p.replace(/\.(md|markdown)$/i, '') === dir);
    const parent = ensureFolder(dirOf(dir));
    const title = dir.split('/').pop() ?? dir;
    const rec = ctx.pages.create({ workspaceId, parentId: parent, kind: 'doc', title, icon: sibling ? undefined : lucide('folder'), silent: true });
    if (parent === parentId) created.rootIds.push(rec.id);
    created.pageIds.push(rec.id);
    folderPage.set(dir, rec.id);
    pageByTitle.set(title.toLowerCase(), rec.id);
    if (sibling) pageByPath.set(sibling, rec.id);
    return rec.id;
  };
  // pass 1: create every page
  for (const path of md) {
    if (pageByPath.has(path)) continue;
    const dir = dirOf(path);
    const parent = ensureFolder(dir);
    const title = (path.split('/').pop() ?? path).replace(/\.(md|markdown)$/i, '');
    const asFolder = folderPage.get(path.replace(/\.(md|markdown)$/i, ''));
    if (asFolder) {
      pageByPath.set(path, asFolder);
      continue;
    }
    const rec = ctx.pages.create({ workspaceId, parentId: parent, kind: 'doc', title, silent: true });
    if (parent === parentId) created.rootIds.push(rec.id);
    created.pageIds.push(rec.id);
    pageByPath.set(path, rec.id);
    pageByTitle.set(title.toLowerCase(), rec.id);
  }
  // pass 2: content, wikilinks, assets
  const decoder = new TextDecoder();
  let n = 0;
  for (const path of md) {
    ctx.checkCancelled();
    const id = pageByPath.get(path);
    if (!id) continue;
    const data = files.get(path) as Uint8Array;
    if (data.length > MAX_MD_BYTES) {
      warnings.push(`${path} is larger than 20 MB and was skipped`);
      continue;
    }
    const tags = new Set<string>();
    const unresolved: { title: string; ref: string }[] = [];
    const cx: MdContext = {
      tags,
      unresolved,
      resolvePage: (target) => {
        const clean = target.split('#')[0].trim().replace(/\.(md|markdown)$/i, '');
        // An empty target is no link; a relative path finds a folder's own page too (`.`, `../Notes`), as on desktop.
        if (!clean) return undefined;
        const key = clean.split('/').pop()?.toLowerCase() ?? '';
        return folderPage.get(joinPath(dirOf(path), clean)) ?? pageByTitle.get(key) ?? pageByPath.get(joinPath(dirOf(path), `${clean}.md`)) ?? existingByTitle(ctx, workspaceId, key);
      },
      // `emp://page/<id>`: a live page of this workspace (Rust `FolderResolver::page_by_id`, fix round 5).
      resolvePageId: (pid) => {
        const page = ctx.pages.get(pid);
        return page && !page.deletedAt && page.workspaceId === workspaceId ? page.title : undefined;
      },
      resolveAsset: (p) => {
        const full = files.has(p) ? p : joinPath(dirOf(path), p);
        const hit = files.get(full) ?? Array.from(files.entries()).find(([k]) => k.endsWith(`/${p}`) || k === p)?.[1];
        return hit ? assetFromBytes(ctx, workspaceId, full, hit, created) : undefined;
      },
    };
    const parsed = parseMarkdown(decoder.decode(data), cx, { takeTitle: true, blockId: () => ctx.blockId() });
    if (parsed.title) ctx.pages.update(id, { title: parsed.title.slice(0, 1024) });
    ctx.docs.save(id, 'page', makeDoc(parsed.blocks));
    for (const u of unresolved) warnings.push(`“${u.title}” in ${path.split('/').pop()} doesn’t match a page`);
    n++;
    if (n % 5 === 0 || n === md.length) {
      ctx.progress(n, md.length, `Converting ${path.split('/').pop()}`);
      await ctx.sleep(0, ctx.signal);
    }
  }
  return { pages: created.pageIds.length, warnings: warnings.slice(0, 50), created };
}

interface NotionItem {
  nid: string;
  title: string;
  path: string;
  kind: 'page' | 'database';
  format: 'html' | 'md' | 'csv';
  parentNid: string | null;
  icon?: string;
  newId?: Id;
}

function parseHtml(text: string): Document | null {
  if (typeof DOMParser === 'undefined') return null;
  // DOMParser never executes scripts or loads resources.
  return new DOMParser().parseFromString(text, 'text/html');
}

/** Rust `relation_refs` (import/notion.rs): a Notion relation cell, `Title (Title%20id.md), Other (…)` or plain titles
 *  separated by commas, as (title, lower-case Notion id) pairs. */
function relationRefs(cell: string): [string, string | undefined][] {
  const out: [string, string | undefined][] = [];
  let rest = cell;
  while (rustTrim(rest)) {
    const open = rest.indexOf(' (');
    const close = open >= 0 ? rest.indexOf(')', open) : -1;
    if (close >= 0) {
      const title = rustTrim(rustTrim(rest.slice(0, open)).replace(/^,+/, ''));
      const target = pctDecode(rest.slice(open + 2, close));
      out.push([title, stripId(target.split('/').pop() ?? '').id]);
      rest = rest.slice(close + 1);
      continue;
    }
    for (const t of splitList(rest)) out.push([t, undefined]);
    break;
  }
  return out;
}

/** Rust `looks_relation`: at least half of a column's non-empty values link to a page (`….md)` or `….html)`). */
function looksRelation(values: string[]): boolean {
  const non = values.filter((v) => rustTrim(v));
  return non.length > 0 && non.filter((v) => v.includes('.md)') || v.includes('.html)')).length * 2 >= non.length;
}

/** Rust `strip_row_header`: a row page's leading `# Title` and Notion's `Key: value` lines for the database's columns. */
function stripRowHeader(md: string, columns: string[]): string {
  // `str::lines`: split at \n, a trailing \r dropped, no empty last line after a final newline.
  const lines = md.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (md.endsWith('\n')) lines.pop();
  let i = 0;
  const skipBlank = () => {
    while (i < lines.length && !rustTrim(lines[i])) i++;
  };
  skipBlank();
  if (i < lines.length && lines[i].startsWith('# ')) i++;
  skipBlank();
  while (i < lines.length) {
    const colon = lines[i].indexOf(':');
    if (colon < 0 || !columns.some((c) => eqIgnoreAsciiCase(c, rustTrim(lines[i].slice(0, colon))))) break;
    i++;
  }
  return lines.slice(i).join('\n');
}

/** Rust `title_id`: a path component's cleaned title and lower-case Notion id. */
const titleId = (component: string) => {
  const { title, id } = stripId(component);
  return { title: cleanTitle(title), id };
};

/** Rust's order of the export's entries: by path without the extension (and a CSV's `_all`), so parents come first. */
const notionKey = (it: NotionItem) => {
  const s = it.path.replace(/\.[a-z0-9]+$/i, '');
  return it.format === 'csv' ? s.replace(/_all$/, '') : s;
};
const byKey = (a: NotionItem, z: NotionItem) => {
  const x = notionKey(a);
  const y = notionKey(z);
  return x < y ? -1 : x > y ? 1 : 0;
};

const richPlain = (v: CellValue | undefined) => (v && v.t === 'text' ? v.v.map((r) => r.text).join('') : '');

/**
 * A Notion export, as Rust `import_notion` does it (r5-notion-links): pages first, then each database through the table
 * import (`importRows`: typed columns, values that don't fit counted in one warning) without the columns that link to
 * rows; then row pages are matched to rows by title (one warning per row page that matches none); then each linking
 * column becomes a relation to the database holding most of the rows it names, with one "N links in Column couldn’t be
 * matched." warning for the rest, or stays text when none match ("The links in Column couldn’t be matched and were
 * kept as text."); last, the documents, whose links resolve by Notion id and then by title, unresolved ones listed with
 * the page they are on. notion_links.json (written by crates/emp-store/tests/notion_links.rs) pins both sides.
 */
async function importNotionFiles(ctx: MockCallCtx, files: Files, workspaceId: Id, parentId: Id | null) {
  const created: Created = { rootIds: [], pageIds: [], assetIds: [] };
  const warnings: string[] = [];
  const unresolved: { title: string; ref: string }[] = [];
  const unsupported = new Map<string, number>();
  const decoder = new TextDecoder();
  const db = ctx.services.get<DbApi>('db.api');

  // Catalogue items by Notion id. HTML wins over Markdown; `_all.csv` wins over the filtered CSV.
  const items = new Map<string, NotionItem>();
  const folderNid = (dir: string): string | null => {
    const seg = dir.split('/').pop() ?? '';
    return stripId(seg).id ?? null;
  };
  for (const path of files.keys()) {
    const file = path.split('/').pop() ?? '';
    const e = ext(file);
    if (e !== 'md' && e !== 'html' && e !== 'csv') continue;
    const all = /_all\.csv$/i.test(file);
    const { title, id } = stripId(file.replace(/_all\.csv$/i, '.csv'));
    if (!id) continue;
    const parentNid = (() => {
      let d = dirOf(path);
      while (d) {
        const nid = folderNid(d);
        if (nid) return nid;
        d = dirOf(d);
      }
      return null;
    })();
    const prev = items.get(id);
    const kind = e === 'csv' ? 'database' : 'page';
    const rank = (it: { format: string; path: string }) => (it.format === 'csv' ? (/_all\.csv$/i.test(it.path) ? 4 : 3) : it.format === 'html' ? 2 : 1);
    const cand: NotionItem = { nid: id, title, path, kind, format: e as NotionItem['format'], parentNid };
    if (!prev || rank(cand) > rank(prev) || (all && prev.format === 'csv')) items.set(id, cand);
  }
  if (!items.size) throw new BackendError('INVALID', 'This doesn’t look like a Notion export');

  // Row pages live in the database's folder; they become row bodies instead of pages.
  const dbIds = new Set(Array.from(items.values()).filter((i) => i.kind === 'database').map((i) => i.nid));
  const rowPages = new Map<string, NotionItem[]>();
  for (const it of items.values()) {
    if (it.kind === 'page' && it.parentNid && dbIds.has(it.parentNid)) {
      const list = rowPages.get(it.parentNid) ?? [];
      list.push(it);
      rowPages.set(it.parentNid, list);
    }
  }

  // Rust's order (by path): a folder's page comes before what is inside it.
  const ordered = Array.from(items.values())
    .filter((it) => !(it.kind === 'page' && it.parentNid && dbIds.has(it.parentNid)))
    .sort(byKey);
  const parentOf = (it: NotionItem): Id | null => (it.parentNid && items.get(it.parentNid)?.newId ? (items.get(it.parentNid)?.newId as Id) : parentId);

  const total = ordered.length + 1;
  let done = 0;
  ctx.progress(0, total, 'Reading the export');

  // pass 1: pages (empty) so links can resolve
  const docsHtml = new Map<string, Document>();
  for (const it of ordered) {
    if (it.kind !== 'page') continue;
    const parent = parentOf(it);
    let icon: string | undefined;
    let title = it.title;
    if (it.format === 'html') {
      const doc = parseHtml(decoder.decode(files.get(it.path)));
      if (doc) {
        docsHtml.set(it.nid, doc);
        icon = (doc.querySelector('.page-header-icon .icon')?.textContent ?? doc.querySelector('.page-header-icon')?.textContent ?? '').trim() || undefined;
        title = (doc.querySelector('.page-title')?.textContent ?? '').trim() || title;
      }
    }
    const rec = ctx.pages.create({ workspaceId, parentId: parent, kind: 'doc', title: title || 'Untitled', icon: iconOf(icon), silent: true });
    it.newId = rec.id;
    created.pageIds.push(rec.id);
    if (parent === parentId) created.rootIds.push(rec.id);
  }

  // pass 1 (databases): the table import without the columns that link to rows, which wait until every row exists.
  interface PendingDb {
    it: NotionItem;
    dbId: Id;
    header: string[];
    rows: string[][];
    rowIds: Id[];
    rowTitles: string[];
    relations: number[];
  }
  const pending: PendingDb[] = [];
  let dbCount = 0;
  let rowCount = 0;
  for (const it of ordered) {
    if (it.kind !== 'database') continue;
    ctx.checkCancelled();
    done++;
    if (!db) {
      warnings.push(`Database “${it.title}” was skipped`);
      continue;
    }
    ctx.progress(done, total, `Rebuilding database “${it.title}”`);
    const text = decoder.decode(files.get(it.path)).replace(/^﻿/, '');
    const table = parseCsv(text, detectDelimiter(text), undefined, 16_384);
    const header = table[0]?.length ? table[0] : ['Name'];
    const body = table.slice(1);
    const relations = header.map((_, c) => c).filter((c) => c > 0 && looksRelation(body.slice(0, 200).map((r) => r[c] ?? '')));
    const keep = header.map((_, c) => c).filter((c) => !relations.includes(c));
    const parent = parentOf(it);
    const res = await db.importRows(ctx, keep.map((c) => header[c]), body.map((r) => keep.map((c) => r[c] ?? '')), {
      workspaceId,
      parentId: parent,
      title: cleanTitle(it.title),
      icon: lucide('folder-open'),
      silent: true,
    }, true); // Notion writes numbers with a decimal point wherever it runs
    warnings.push(...res.warnings);
    it.newId = res.databaseId;
    created.pageIds.push(res.databaseId);
    if (parent === parentId) created.rootIds.push(res.databaseId);
    dbCount++;
    rowCount += res.inserted;
    const primary = db.schema(ctx, res.databaseId).database.primaryPropId;
    const live = db.rows(ctx, res.databaseId);
    pending.push({ it, dbId: res.databaseId, header, rows: body, rowIds: live.map((r) => r.id), rowTitles: live.map((r) => richPlain(r.values[primary])), relations });
    if (done % 4 === 0) await ctx.sleep(0, ctx.signal);
  }

  // Links resolve by Notion id, then by title (first come: a database's row titles, then its own title, in path order).
  const ids = new Map<string, Id>();
  const titles = new Map<string, Id>();
  const titled = (t: string, id: Id) => void (titles.has(t) || titles.set(t, id));
  const pendingOf = new Map(pending.map((p) => [p.it.nid, p] as const));
  for (const it of ordered) {
    if (!it.newId) continue;
    const p = pendingOf.get(it.nid);
    p?.rowTitles.forEach((t, i) => titled(cleanTitle(t).toLowerCase(), p.rowIds[i]));
    ids.set(it.nid, it.newId);
    titled(cleanTitle(it.title).toLowerCase(), it.newId);
  }

  // Row pages: matched to rows by title, in order; a row page's Notion id then names its row.
  const rowDocs: { it: NotionItem; rowId: Id; header: string[] }[] = [];
  for (const p of pending) {
    const used = p.rowIds.map(() => false);
    for (const rp of (rowPages.get(p.it.nid) ?? []).sort(byKey)) {
      const t = cleanTitle(rp.title);
      const i = p.rowTitles.findIndex((rt, k) => !used[k] && cleanTitle(rt) === t);
      if (i < 0) {
        warnings.push(`Row page ${t} has no matching row and was skipped.`);
        continue;
      }
      used[i] = true;
      ids.set(rp.nid, p.rowIds[i]);
      rowDocs.push({ it: rp, rowId: p.rowIds[i], header: p.header });
    }
  }

  // pass 2a: the linking columns. A relation to the database owning most of the rows they name, the rest counted in one
  // warning per column; text when no link matches.
  const rowDb = new Map<Id, Id>();
  for (const p of pending) for (const r of p.rowIds) rowDb.set(r, p.dbId);
  for (const p of pending) {
    if (!db || !p.relations.length) continue;
    for (const c of p.relations) {
      const name = p.header[c];
      let misses = 0;
      const resolved = p.rows.map((r) => {
        const v: Id[] = [];
        for (const [title, nid] of relationRefs(r[c] ?? '')) {
          const hit = (nid !== undefined ? ids.get(nid) : undefined) ?? titles.get(title.toLowerCase());
          if (hit) v.push(hit);
          else misses++;
        }
        return v;
      });
      const votes = new Map<Id, number>();
      for (const v of resolved) for (const id of v) {
        const d = rowDb.get(id);
        if (d) votes.set(d, (votes.get(d) ?? 0) + 1);
      }
      let target: Id | undefined;
      let best = 0;
      for (const [d, n] of votes) if (n > best) [target, best] = [d, n];
      if (target) {
        const prop = db.createProperty(ctx, p.dbId, { name, type: 'relation', config: { targetDatabaseId: target } }, undefined, { silent: true });
        const updates = resolved.flatMap((v, i) => (v.length && p.rowIds[i] ? [{ id: p.rowIds[i], values: { [prop.id]: { t: 'relation', v } as CellValue } }] : []));
        if (updates.length) db.updateRows(ctx, updates);
        // "1 link", "3 links" (fv-ee#11), as on desktop.
        if (misses) warnings.push(`${misses} ${misses === 1 ? 'link' : 'links'} in ${name} couldn’t be matched.`);
      } else {
        const prop = db.createProperty(ctx, p.dbId, { name, type: 'text' }, undefined, { silent: true });
        const updates = p.rows.flatMap((r, i) => {
          const text = relationRefs(r[c] ?? '').map((x) => x[0]);
          return text.length && p.rowIds[i] ? [{ id: p.rowIds[i], values: { [prop.id]: { t: 'text', v: [{ text: text.join(', ') }] } as CellValue } }] : [];
        });
        if (updates.length) db.updateRows(ctx, updates);
        warnings.push(`The links in ${name} couldn’t be matched and were kept as text.`);
      }
    }
    db.emitChanged(ctx, p.dbId);
  }

  // pass 2b: documents (pages, then row bodies).
  const resolveNotion = (target: string): Id | undefined => {
    const { title, id } = titleId(target.split('/').pop() ?? '');
    return (id !== undefined ? ids.get(id) : undefined) ?? titles.get(title.toLowerCase());
  };
  const linkTarget = (href: string): Id | undefined => {
    if (/^[a-z]+:/i.test(href)) {
      const m = /notion\.so\/.*?([0-9a-f]{32})/i.exec(href);
      return m ? ids.get(m[1].toLowerCase()) : undefined;
    }
    const target = pctDecode(href).split('#')[0];
    return target ? resolveNotion(target) : undefined;
  };
  const assetCache = new Map<string, Id | undefined>();
  const assetFor = (base: string) => (src: string): Id | undefined => {
    const s = pctDecode(src);
    if (/^[a-z]+:/i.test(s)) return undefined;
    const full = joinPath(base, s);
    if (assetCache.has(full)) return assetCache.get(full);
    const data = files.get(full);
    const id = data ? assetFromBytes(ctx, workspaceId, full, data, created) : undefined;
    assetCache.set(full, id);
    return id;
  };

  /** A document's blocks; the links it can't resolve are listed under `title` (the page they are on), as on desktop. */
  const contentOf = (it: NotionItem, title: string, row?: { header: string[] }, html?: Document): TipTapNode[] => {
    const base = dirOf(it.path);
    const missed: { title: string; ref: string }[] = [];
    let blocks: TipTapNode[] | undefined;
    if (it.format === 'html') {
      const doc = html ?? parseHtml(decoder.decode(files.get(it.path)));
      if (doc) {
        const body = doc.querySelector('.page-body') ?? doc.body;
        const cx: HtmlCx = { baseDir: base, linkTarget, assetFor: assetFor(base), unsupported, unresolved: missed };
        blocks = Array.from(body.children).flatMap((c) => htmlBlocks(c, cx));
      }
    }
    if (!blocks) {
      const text = decoder.decode(files.get(it.path));
      blocks = parseMarkdown(row ? stripRowHeader(text, row.header) : text, { unresolved: missed, resolvePage: resolveNotion, resolveAsset: assetFor(base) }, { takeTitle: !row, blockId: () => ctx.blockId() }).blocks;
    }
    for (const u of missed) unresolved.push({ title, ref: u.ref });
    return blocks;
  };

  for (const it of ordered) {
    if (it.kind !== 'page' || !it.newId) continue;
    ctx.checkCancelled();
    done++;
    ctx.docs.save(it.newId, 'page', makeDoc(contentOf(it, cleanTitle(it.title), undefined, docsHtml.get(it.nid))));
    ctx.progress(done, total, `Converting “${it.title}”`);
    if (done % 4 === 0) await ctx.sleep(0, ctx.signal);
  }
  for (const r of rowDocs) {
    ctx.checkCancelled();
    const rowDoc: TipTapDoc = makeDoc(contentOf(r.it, cleanTitle(r.it.title), { header: r.header }));
    if (rowDoc.content[0]?.content?.length) ctx.docs.save(r.rowId, 'row', rowDoc);
  }

  for (const [, count] of unsupported) if (count) warnings.push(`${count} ${count === 1 ? 'embed was' : 'embeds were'} kept as links`);
  ctx.progress(total, total, 'Linking pages');
  return {
    result: {
      pages: created.pageIds.length - dbCount,
      databases: dbCount,
      rows: rowCount,
      assets: created.assetIds.length,
      unresolved,
      warnings,
    },
    created,
  };
}

function finish(ctx: MockCallCtx, workspaceId: Id, created: Created): void {
  const parents = new Set<Id>();
  for (const id of created.rootIds) {
    const p = ctx.pages.get(id);
    if (p?.parentId) parents.add(p.parentId);
  }
  ctx.pages.emitTree(workspaceId, [...created.pageIds, ...parents]);
}

// ───────────────────────────────────────────────────────────────────────────── detect

async function detectZip(file: File): Promise<{ kind: ImportKind; details: Record<string, unknown> }> {
  const files = await readZip(new Uint8Array(await file.arrayBuffer()));
  const names = Array.from(files.keys());
  const md = names.filter((n) => /\.(md|markdown)$/i.test(n)).length;
  const html = names.filter((n) => /\.html$/i.test(n)).length;
  const csv = names.filter((n) => /\.csv$/i.test(n) && !/_all\.csv$/i.test(n)).length;
  const attachments = names.filter((n) => MIME[ext(n)]).length;
  const name = file.name;
  if (isNotion(files)) return { kind: 'notion_zip', details: { name, size: file.size, pages: Math.max(md, html), databases: csv, attachments, files: names.length } };
  // Rust's shape: `zip: true` with the entry and Markdown counts (`markdownFiles: 0` → the dialog says it has none).
  if (md) {
    const folders = new Set(names.filter((n) => /\.(md|markdown)$/i.test(n)).map(dirOf).filter(Boolean)).size;
    return { kind: 'markdown_folder', details: { name, size: file.size, zip: true, files: names.length, markdownFiles: md, folders, attachments } };
  }
  return { kind: 'unknown', details: { name, size: file.size, zip: true, files: names.length, markdownFiles: 0 } };
}

const BY_EXT: Record<string, ImportKind> = {
  md: 'markdown', markdown: 'markdown', mdown: 'markdown', txt: 'markdown',
  csv: 'csv', tsv: 'csv', xlsx: 'xlsx', xlsm: 'xlsx', xls: 'xlsx', ods: 'xlsx',
  ofx: 'ofx', qfx: 'qfx', qif: 'qif', ics: 'ics', ical: 'ics',
  empbackup: 'empbackup', empsnap: 'empbackup',
};

export const handlers: MockHandlers = {
  import_detect: async (req, ctx) => {
    const meta = metaOf(ctx).get(req.grantId);
    if (!meta) {
      // Unknown to us (e.g. a desktop drop): read it once and sniff the content.
      const file = ctx.grants.read(req.grantId);
      cacheOf(ctx).set(req.grantId, file);
      const head = await file.slice(0, 64).text();
      if (head.startsWith('PK')) return detectZip(file);
      if (head.startsWith('EMPBACKUP') || head.startsWith('EMPSNAP')) return { kind: 'empbackup', details: { name: file.name, size: file.size } };
      if (/^BEGIN:VCALENDAR/i.test(head)) return { kind: 'ics', details: { name: file.name, size: file.size } };
      if (/OFXHEADER|<OFX>/i.test(head)) return { kind: 'ofx', details: { name: file.name, size: file.size } };
      return { kind: BY_EXT[ext(file.name)] ?? 'unknown', details: { name: file.name, size: file.size } };
    }
    const e = ext(meta.displayName);
    if (e === 'zip') {
      const file = ctx.grants.read(req.grantId);
      cacheOf(ctx).set(req.grantId, file);
      return detectZip(file);
    }
    const kind = BY_EXT[e] ?? 'unknown';
    const details: Record<string, unknown> = { name: meta.displayName, size: meta.size };
    if (kind === 'markdown') {
      const file = ctx.grants.read(req.grantId);
      cacheOf(ctx).set(req.grantId, file);
      const text = await file.slice(0, 2 * 1024 * 1024).text();
      const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? meta.displayName.replace(/\.[^.]+$/, '');
      details.title = title;
      details.words = text.split(/\s+/).filter(Boolean).length;
      details.headings = (text.match(/^#{1,6}\s/gm) ?? []).length;
    }
    if (kind === 'unknown') details.reason = 'Ultranote can’t import this kind of file';
    return { kind, details };
  },

  import_markdown: async (req, ctx) => {
    const file = fileFor(ctx, req.grantId);
    ctx.progress(0, 1, 'Reading');
    if (req.parentId) ctx.pages.require(req.parentId);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let files: Files;
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) files = await readZip(bytes);
    else {
      if (bytes.length > MAX_MD_BYTES) throw new BackendError('TOO_LARGE', 'Markdown files up to 20 MB can be imported');
      const base = file.name.replace(/\.(md|markdown|mdown|txt)$/i, '') || 'Imported';
      files = new Map([[`${base}.md`, bytes]]);
    }
    const { pages, warnings, created } = await importMarkdownFiles(ctx, files, req.workspaceId, req.parentId);
    finish(ctx, req.workspaceId, created);
    record(ctx, 'markdown', req.workspaceId, created);
    ctx.progress(1, 1, 'Done');
    return { pages, warnings, rootIds: [...created.rootIds] };
  },

  import_notion: async (req, ctx) => {
    const file = fileFor(ctx, req.grantId);
    if (req.parentId) ctx.pages.require(req.parentId);
    ctx.progress(0, 1, 'Unpacking the export');
    const files = await readZip(new Uint8Array(await file.arrayBuffer()));
    if (!isNotion(files)) throw new BackendError('INVALID', 'This doesn’t look like a Notion export. Export from Notion with “Markdown & CSV” or “HTML”.');
    const { result, created } = await importNotionFiles(ctx, files, req.workspaceId, req.parentId);
    finish(ctx, req.workspaceId, created);
    record(ctx, 'notion', req.workspaceId, created);
    return result;
  },

  import_undo: (req, ctx) => {
    const rows = undoStatement(ctx, req.importJobId);
    if (rows !== null) return { removed: rows };
    const rec = imports(ctx).get(req.importJobId);
    const taken = rec ? null : (ctx.services.get<(id: Id) => number | null>('db.undoImport')?.(req.importJobId) ?? null);
    if (taken !== null) return { removed: taken };
    if (!rec) throw new BackendError('NOT_FOUND', 'That import can no longer be undone');
    const live = rec.pageIds.filter((id) => ctx.pages.table().has(id));
    const roots = rec.rootIds.filter((id) => ctx.pages.table().has(id));
    ctx.pages.purge(roots);
    // Pages moved out of the imported subtree are purged too (the import is one unit).
    const rest = live.filter((id) => ctx.pages.table().has(id));
    if (rest.length) ctx.pages.purge(rest);
    for (const a of rec.assetIds) {
      ctx.db.table('assets').delete(a);
      ctx.db.table('asset_blobs').delete(a);
    }
    ctx.pages.emitTree(rec.workspaceId, [], live);
    imports(ctx).delete(rec.id);
    return { removed: live.length + rec.assetIds.length };
  },
};

export function setup(ctx: MockCtx): void {
  // Remember each grant's name and size so detection never has to consume grants other importers will read.
  const grants = ctx.grants as GrantsService;
  const pick = grants.pick.bind(grants);
  const register = grants.register.bind(grants);
  grants.pick = async (purpose, accept, multiple) => {
    const list = await pick(purpose, accept, multiple);
    for (const g of list) metaOf(ctx).set(g.grantId, { displayName: g.displayName, size: g.size });
    return list;
  };
  grants.register = (file, purpose) => {
    const g = register(file, purpose);
    metaOf(ctx).set(g.grantId, { displayName: g.displayName, size: g.size });
    return g;
  };
}

/** For tests: parse Markdown into a TipTap doc. */
export function markdownToDoc(md: string, cx: MdContext = {}): TipTapDoc {
  const parsed = parseMarkdown(md, cx);
  return { type: 'doc', attrs: { schemaVersion: SCHEMA_VERSION }, content: [{ type: 'blockGroup', content: parsed.blocks.length ? parsed.blocks : [b.p()] }] };
}
