/**
 * export_pages / export_everything (§11.3, §17.5, §9.21 "Export") for the browser preview.
 *
 * - Markdown: each page becomes `<Title>.md` with front matter; duplicates get ` (2)`; mentions become relative
 *   links; EMP-only blocks export as fenced `emp-block` JSON so a re-import is lossless; databases export as CSV plus
 *   a folder of row `.md` files. A grant named `*.zip` receives the folder layout (with `assets/`); otherwise the
 *   page and its sub-pages are written as one Markdown document.
 * - JSON: a lossless `{ format: 'emp-pages', pages: [{ meta, doc }] }` file.
 * - PDF is printed by the frontend (`UNSUPPORTED` here, as in v1).
 * - Export everything: a zip with pages/**, databases/*.csv + *.schema.json, sheets/*.xlsx, attachments/,
 *   calendar/*.ics, emp-full.json (lossless, no secrets) and manifest.json with SHA-256 sums.
 * Exports from an encrypted vault leave the vault unencrypted, so they require re-auth.
 */
import { BackendError } from '../../errors';
import type { Id, PageMeta, TipTapDoc, TipTapNode } from '../../types';
import type { GrantsService, MockCallCtx, MockCtx, MockHandlers, PageRecord } from '../ctx';
import { dumpDb, sha256Hex } from './backup';
import { eventsBetween } from './calendar';
import { handlers as dbHandlers, type DbApi } from './db';
import { handlers as sheetHandlers } from './sheet';
import { writeIcs } from '@/features/calendar/engine/ics';
import { zipStore } from '@/features/sheets/engine/xlsx';

const enc = new TextEncoder();

// ───────────────────────────────────────────────────────────────────────────── markdown serializer

/*
 * A port of Rust's `emp_store::doc::markdown::to_markdown` (fix round 2B, docs-2a2-r3#1/#4): the preview writes the
 * same Markdown as the desktop app, character for character, so a file exported from either imports alike in both.
 * `markdownParity.json` holds documents and the Markdown Rust writes for them; `markdownParity.test.ts` checks this
 * port against it.
 */

/** What the export knows about other pages and assets (Rust `PageResolver`). */
export interface MdOut {
  /** Title of a page the export knows: exported, or linked from it and not in the trash; null otherwise. */
  title?: (pageId: Id) => string | null;
  /** Relative link to a page's file in the export; null when the page is not part of it. */
  pageHref?: (pageId: Id) => string | null;
  /** Relative path for an asset (and records it for packaging); null → `assets/<id>`. */
  assetHref?: (assetId: Id) => string | null;
}

const kids = (n: TipTapNode | undefined) => n?.content ?? [];
const attrStr = (n: TipTapNode, k: string): string | null => {
  const v = (n.attrs as Record<string, unknown> | undefined)?.[k];
  return typeof v === 'string' ? v : null;
};
const isListItem = (kind: string) => kind === 'bulletItem' || kind === 'numberedItem' || kind === 'todoItem' || kind === 'toggle';

/** Escapes Markdown punctuation in plain text, and a `&` that would start a character reference (Rust `escape`). */
export const escapeMd = (s: string) =>
  s.replace(/[\\`*_[\]<>#|~$]|&(?=#[xX][0-9a-fA-F]{1,32};|#[0-9]{1,32};|[A-Za-z][A-Za-z0-9]{0,31};)/g, '\\$&');

/** Rust `url`: spaces and parentheses percent-encoded. */
const mdUrl = (href: string) => href.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

/** Rust `push_inline_text`: the text of a node's children (a mention as `@label` or `@date`). */
function plainText(node: TipTapNode): string {
  let s = '';
  const push = (n: TipTapNode) => {
    if (n.type === 'text') s += n.text ?? '';
    else if (n.type === 'hardBreak') s += '\n';
    else if (n.type === 'mention') {
      const label = attrStr(n, 'label');
      const date = (n.attrs as { date?: { start?: unknown; end?: unknown } } | undefined)?.date;
      if (label !== null) s += `@${label}`;
      else if (attrStr(n, 'kind') === 'date' && typeof date?.start === 'string') s += `@${date.start}${typeof date.end === 'string' && date.end ? `→${date.end}` : ''}`;
    } else if (n.type === 'emoji') s += attrStr(n, 'native') ?? '';
    else if (n.type === 'mathInline') s += attrStr(n, 'latex') ?? '';
    else kids(n).forEach(push);
  };
  kids(node).forEach(push);
  return s;
}

/** Rust `parse_internal_href`: the page id of an `emp://page/<id>[#block]` link. */
function internalId(href: string): string | null {
  if (!href.startsWith('emp://page/')) return null;
  const id = href.slice('emp://page/'.length).split('#')[0];
  return id && id.length <= 64 && /^[0-9a-z:_-]+$/.test(id) ? id : null;
}

function pageLink(id: string, r: MdOut): string {
  const title = r.title?.(id) ?? null;
  const href = r.pageHref?.(id) ?? null;
  if (title !== null && href !== null) return `[${escapeMd(title)}](${mdUrl(href)})`;
  // A page outside the export whose title is known: its name, linked the way Ultranote resolves on import.
  if (title !== null && id) return `[${escapeMd(title.trim() ? title : 'Untitled')}](emp://page/${id})`;
  if (title !== null) return escapeMd(title);
  // A page outside the export: keep a link Ultranote can resolve when the file is imported again.
  return id ? `[Linked page](emp://page/${id})` : '';
}

const markKey = (n: TipTapNode) => JSON.stringify((n.marks ?? []).map((m) => [m.type, m.attrs ?? null]));
const sameMarks = (a: TipTapNode, b: TipTapNode) => markKey(a) === markKey(b);

/** Runs of text with the same marks as one text, escaped and marked once (Rust `merged_text`). */
function mergedText(nodes: readonly TipTapNode[]): TipTapNode[] {
  const out: TipTapNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === 'text' && prev?.type === 'text' && sameMarks(prev, n)) out[out.length - 1] = { ...prev, text: (prev.text ?? '') + (n.text ?? '') };
    else out.push(n);
  }
  return out;
}

/** Rust `render_inline`: a hard break is a backslash at the end of its line; breaks with nothing before or after them are left out. */
function renderInline(node: TipTapNode, r: MdOut): string {
  let s = '';
  let breaks = 0;
  for (const c of mergedText(kids(node))) {
    let piece = '';
    if (c.type === 'text') {
      const raw = c.text ?? '';
      let t: string;
      if (c.marks?.some((m) => m.type === 'code')) {
        const f = raw.includes('`') ? '``' : '`';
        t = `${f}${raw}${f}`;
      } else t = escapeMd(raw);
      for (const m of c.marks ?? []) {
        if (m.type === 'bold') t = `**${t}**`;
        else if (m.type === 'italic') t = `*${t}*`;
        else if (m.type === 'strike') t = `~~${t}~~`;
        else if (m.type === 'underline') t = `<u>${t}</u>`;
        else if (m.type === 'link') {
          const raw = (m.attrs as { href?: unknown } | undefined)?.href;
          const href = typeof raw === 'string' ? raw : '';
          const id = internalId(href);
          t = `[${t}](${mdUrl(id !== null ? (r.pageHref?.(id) ?? href) : href)})`;
        }
      }
      piece = t;
    } else if (c.type === 'hardBreak') {
      breaks++;
      continue;
    } else if (c.type === 'mention') {
      if (attrStr(c, 'kind') === 'date') {
        const start = (c.attrs as { date?: { start?: unknown } } | undefined)?.date?.start;
        piece = `@${typeof start === 'string' ? start : ''}`;
      } else piece = pageLink(attrStr(c, 'pageId') ?? '', r);
    } else if (c.type === 'emoji') piece = attrStr(c, 'native') ?? '';
    else if (c.type === 'mathInline') piece = `$${attrStr(c, 'latex') ?? ''}$`;
    if (!piece) continue;
    s += (s ? '\\\n'.repeat(breaks) : '') + piece;
    breaks = 0;
  }
  return s;
}

/**
 * Escapes what would start a block at the start of each line of rendered text (Rust `escape_line_starts`): a bullet
 * (`- `, `+ `, a lone `-`), an ordered item (`1. `, `2) `), a thematic break or a setext underline. Spaces or a tab
 * leading a line: the first as a character reference (`&#32;`, `&#9;`), which keeps them all.
 */
export function escapeLineStarts(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const rest = line.replace(/^[ \t]+/, '');
      const lead = line.slice(0, line.length - rest.length);
      if (lead) return (lead[0] === '\t' ? '&#9;' : '&#32;') + lead.slice(1) + rest;
      const endsMarker = (at: number) => at >= rest.length || rest[at] === ' ' || rest[at] === '\t';
      const digits = /^[0-9]*/.exec(rest)?.[0].length ?? 0;
      let at: number | null = null;
      if ((rest[0] === '-' || rest[0] === '+') && endsMarker(1)) at = 0;
      else if (rest[0] === '-' && /^[- \t]*$/.test(rest)) at = 0;
      else if (rest[0] === '=' && /^=+$/.test(rest.replace(/\p{White_Space}+$/u, ''))) at = 0;
      else if (digits > 0 && (rest[digits] === '.' || rest[digits] === ')') && endsMarker(digits + 1)) at = digits;
      return at === null ? line : `${lead}${rest.slice(0, at)}\\${rest.slice(at)}`;
    })
    .join('\n');
}

function pushLines(out: string[], indent: string, prefix: string, text: string) {
  text.split('\n').forEach((line, k) => {
    out.push(indent + (k ? ' '.repeat(Array.from(prefix).length) : prefix) + line + '\n');
  });
}

/** Backslashes before `|` that `escapeMd` did not already escape (code spans, link targets) inside a table cell. */
function escapePipes(s: string): string {
  let out = '';
  let backslashes = 0;
  for (const ch of s) {
    if (ch === '|' && backslashes % 2 === 0) out += '\\';
    backslashes = ch === '\\' ? backslashes + 1 : 0;
    out += ch;
  }
  return out;
}

function fenceFor(code: string): string {
  let n = 3;
  while (code.includes('`'.repeat(n))) n++;
  return '`'.repeat(n);
}

/** A JSON value with its object keys sorted, as serde_json (a `BTreeMap` without `preserve_order`) writes it. */
function sortedValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortedValue);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) o[k] = sortedValue((v as Record<string, unknown>)[k]);
    return o;
  }
  return v;
}

/** Rust `serde_json::to_string` of a node: `type`, `attrs`, `content`, `marks`, `text`, attribute keys sorted. */
function nodeValue(n: TipTapNode): Record<string, unknown> {
  const o: Record<string, unknown> = { type: n.type };
  if (n.attrs !== undefined && n.attrs !== null) o.attrs = sortedValue(n.attrs);
  if (n.content !== undefined && n.content !== null) o.content = n.content.map(nodeValue);
  if (n.marks !== undefined && n.marks !== null) o.marks = n.marks.map((m) => (m.attrs !== undefined && m.attrs !== null ? { type: m.type, attrs: sortedValue(m.attrs) } : { type: m.type }));
  if (n.text !== undefined && n.text !== null) o.text = n.text;
  return o;
}

/** Renders one block's content; true when the whole block was written as an `emp-block` fence. */
function renderBlock(block: TipTapNode, content: TipTapNode, r: MdOut, indent: string, nIndex: number, out: string[]): boolean {
  const inline = () => escapeLineStarts(renderInline(content, r));
  const linkOf = () => attrStr(content, 'databaseId') ?? attrStr(content, 'workbookId') ?? '';
  switch (content.type) {
    case 'paragraph':
      pushLines(out, indent, '', inline());
      out.push('\n');
      return false;
    case 'heading': {
      const raw = (content.attrs as { level?: unknown } | undefined)?.level;
      const level = Math.min(3, Math.max(1, typeof raw === 'number' && raw >= 0 ? Math.floor(raw) : 1));
      pushLines(out, indent, `${'#'.repeat(level)} `, inline());
      out.push('\n');
      return false;
    }
    case 'bulletItem':
    case 'toggle':
      pushLines(out, indent, '- ', inline());
      return false;
    case 'numberedItem':
      pushLines(out, indent, `${Math.max(1, nIndex)}. `, inline());
      return false;
    case 'todoItem':
      pushLines(out, indent, (content.attrs as { checked?: unknown } | undefined)?.checked === true ? '- [x] ' : '- [ ] ', inline());
      return false;
    case 'quote':
      pushLines(out, indent, '> ', inline().replace(/\n/g, '\n> '));
      out.push('\n');
      return false;
    case 'callout':
      out.push(indent, '> [!note]\n');
      pushLines(out, indent, '> ', inline().replace(/\n/g, '\n> '));
      out.push('\n');
      return false;
    case 'codeBlock': {
      const lang = attrStr(content, 'language');
      const code = plainText(content);
      const fence = fenceFor(code);
      pushLines(out, indent, '', `${fence}${lang !== null && lang !== 'plain' ? lang : ''}\n${code}\n${fence}`);
      out.push('\n');
      return false;
    }
    case 'divider':
      pushLines(out, indent, '', '---');
      out.push('\n');
      return false;
    case 'mathBlock':
      pushLines(out, indent, '', `$$\n${attrStr(content, 'latex') ?? ''}\n$$`);
      out.push('\n');
      return false;
    case 'image': {
      const id = attrStr(content, 'assetId') ?? '';
      const href = r.assetHref?.(id) ?? `assets/${id}`;
      pushLines(out, indent, '', `![${escapeMd(attrStr(content, 'caption') ?? '')}](${mdUrl(href)})`);
      out.push('\n');
      return false;
    }
    case 'file': {
      const id = attrStr(content, 'assetId') ?? '';
      const href = r.assetHref?.(id) ?? `assets/${id}`;
      pushLines(out, indent, '', `[${escapeMd(href.split('/').pop() ?? 'file')}](${mdUrl(href)})`);
      out.push('\n');
      return false;
    }
    case 'pageRef':
    case 'pageLink':
      pushLines(out, indent, '', pageLink(attrStr(content, 'pageId') ?? '', r));
      out.push('\n');
      return false;
    case 'table':
      renderTable(content, r, indent, out);
      out.push('\n');
      return false;
    case 'columnList':
      for (const col of kids(content))
        for (const g of kids(col))
          if (renderGroup(g, r, indent, false, out)) out.push('\n');
      return false;
    default:
      break;
  }
  if (content.type === 'databaseView' || content.type === 'sheetEmbed') {
    const id = linkOf();
    const title = r.title?.(id) ?? null;
    const href = r.pageHref?.(id) ?? null;
    if (title !== null && href !== null) {
      // An inline database or embedded spreadsheet that is part of the export: a link to its file.
      const name = title.trim() ? title : content.type === 'databaseView' ? 'Database' : 'Spreadsheet';
      pushLines(out, indent, '', `[${escapeMd(name)}](${mdUrl(href)})`);
      out.push('\n');
      return false;
    }
    if (id && title !== null) {
      // A database or spreadsheet that is not part of the export: a readable link to it, not JSON.
      pushLines(out, indent, '', pageLink(id, r));
      out.push('\n');
      return false;
    }
  }
  // Blocks only Ultranote has: the whole block as lossless fenced JSON (the importer reads a `blockContainer`).
  pushLines(out, indent, '', '```emp-block\n' + JSON.stringify(nodeValue(block)) + '\n```');
  out.push('\n');
  return true;
}

function renderTable(t: TipTapNode, r: MdOut, indent: string, out: string[]) {
  const rows = kids(t).map((row) => kids(row).map((cell) => escapePipes(renderInline(cell, r)).replace(/\\\n/g, '<br>').replace(/\n/g, '<br>')));
  const cols = Math.max(0, ...rows.map((row) => row.length));
  if (!cols) return;
  rows.forEach((row, i) => {
    const cells = Array.from({ length: cols }, (_, k) => row[k] ?? '');
    pushLines(out, indent, '', `| ${cells.join(' | ')} |`);
    if (i === 0) pushLines(out, indent, '', `|${' --- |'.repeat(cols)}`);
  });
}

/** Renders a group's blocks; true when the last line written belongs to a list item (Rust `render_group`). */
function renderGroup(group: TipTapNode, r: MdOut, indent: string, underItem: boolean, out: string[]): boolean {
  let nIndex = 0;
  // A paragraph straight under an item's line would be read as more of the item's text: it needs the blank line too.
  let afterList = underItem;
  const ends2 = () => {
    const s = out.join('');
    return s.endsWith('\n\n');
  };
  for (const c of kids(group)) {
    if (c.type !== 'blockContainer') continue;
    const [content, ...parts] = kids(c);
    if (!content) continue;
    nIndex = content.type === 'numberedItem' ? nIndex + 1 : 0;
    const list = isListItem(content.type);
    // Anything but another item straight after a list would be read as part of its last item (lazy continuation).
    if (afterList && !list && out.length && !ends2()) out.push('\n');
    const fenced = renderBlock(c, content, r, indent, nIndex, out);
    afterList = list;
    if (fenced) continue;
    // Nested blocks start where the item's text does: two spaces under "- ", the marker's width under "1. ".
    const width = content.type === 'numberedItem' ? `${Math.max(1, nIndex)}. `.length : 2;
    const childIndent = indent + ' '.repeat(width);
    for (const g of parts.filter((p) => p.type === 'blockGroup')) afterList = renderGroup(g, r, childIndent, list, out) || afterList;
  }
  return afterList;
}

/** A document as Markdown, as Rust's `to_markdown` writes it. */
export function docToMarkdown(doc: TipTapDoc | null | undefined, out: MdOut = {}): string {
  const parts: string[] = [];
  for (const g of doc?.content ?? []) renderGroup(g, out, '', false, parts);
  let s = parts.join('');
  while (s.endsWith('\n\n')) s = s.slice(0, -1);
  return s;
}

/** chrono's `to_rfc3339` of a UTC time: `2026-12-02T13:55:48+00:00`, milliseconds when there are any. */
const rfc3339 = (ms: number) => new Date(ms).toISOString().replace(/\.000Z$/, 'Z').replace(/Z$/, '+00:00');

/** A page's title when the export knows it (it exists and is not in the trash), as Rust's export resolver. */
const knownTitle = (ctx: MockCtx, id: Id): string | null => {
  const p = ctx.pages.get(id);
  return p && !p.deletedAt ? p.title : null;
};

/** A page file as Rust writes it: front matter (title, id, dates), the title as a heading, then the document. */
function pageMarkdown(p: PageRecord | PageMeta, doc: TipTapDoc | null | undefined, out: MdOut): string {
  const head = `---\ntitle: ${JSON.stringify(p.title)}\nid: ${p.id}\ncreated: ${rfc3339(p.createdAt)}\nupdated: ${rfc3339(p.updatedAt)}\n---\n\n# ${escapeMd(p.title)}\n\n`;
  return head + (doc ? docToMarkdown(doc, out) + '\n' : '');
}

// ───────────────────────────────────────────────────────────────────────────── packaging

const safeName = (s: string) => (s || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';

class Pack {
  files = new Map<string, Uint8Array>();
  private used = new Set<string>();
  unique(dir: string, base: string, extName: string): string {
    let name = `${dir}${base}${extName}`;
    for (let k = 2; this.used.has(name.toLowerCase()); k++) name = `${dir}${base} (${k})${extName}`;
    this.used.add(name.toLowerCase());
    return name;
  }
  add(path: string, data: string | Uint8Array): void {
    this.files.set(path, typeof data === 'string' ? enc.encode(data) : data);
  }
}

function relative(from: string, to: string): string {
  const a = from.split('/').slice(0, -1);
  const b2 = to.split('/');
  let i = 0;
  while (i < a.length && i < b2.length - 1 && a[i] === b2[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b2.slice(i)].join('/') || to;
}

/** Captures what another handler writes to its grant (reuse db_export / sheet_export inside a zip). */
async function capture(ctx: MockCallCtx, run: (c: MockCallCtx, grantId: Id) => unknown): Promise<Uint8Array | null> {
  let text: string | null = null;
  let blob: Blob | null = null;
  const grants: GrantsService = {
    ...ctx.grants,
    write: (_id, d) => {
      if (typeof d === 'string') text = d;
      else blob = d;
      return typeof d === 'string' ? d.length : d.size;
    },
  };
  const c = Object.create(ctx) as MockCallCtx;
  Object.defineProperty(c, 'grants', { value: grants });
  Object.defineProperty(c, 'progress', { value: () => undefined });
  await run(c, 'grant:capture');
  if (text !== null) return enc.encode(text);
  if (blob) return new Uint8Array(await (blob as Blob).arrayBuffer());
  return null;
}

interface PageWriter {
  pathOf: Map<Id, string>;
  assets: Map<Id, string>;
}

function planPaths(ctx: MockCtx, pack: Pack, roots: PageRecord[], withChildren: boolean, prefix: string): { order: PageRecord[]; pathOf: Map<Id, string> } {
  const order: PageRecord[] = [];
  const pathOf = new Map<Id, string>();
  const visit = (p: PageRecord, dir: string) => {
    if (p.flags.template) return;
    const base = safeName(p.title);
    const file = pack.unique(dir, base, p.kind === 'database' ? '.csv' : p.kind === 'sheet' ? '.xlsx' : '.md');
    pathOf.set(p.id, file);
    order.push(p);
    if (!withChildren) return;
    const kids = ctx.pages.children(p.id);
    if (kids.length) {
      const folder = file.replace(/\.(md|csv|xlsx)$/, '') + '/';
      for (const k of kids) visit(k, folder);
    }
  };
  for (const r of roots) visit(r, prefix);
  return { order, pathOf };
}

async function writePages(ctx: MockCallCtx, pack: Pack, order: PageRecord[], w: PageWriter, opts: { includeAssets: boolean; assetDir: string; step?: (label: string) => void }): Promise<number> {
  const db = ctx.services.get<DbApi>('db.api');
  let files = 0;
  for (const p of order) {
    ctx.checkCancelled();
    const path = w.pathOf.get(p.id) as string;
    opts.step?.(`Writing “${p.title || 'Untitled'}”`);
    const out: MdOut = {
      title: (id) => knownTitle(ctx, id),
      pageHref: (id) => {
        const target = w.pathOf.get(id);
        return target ? relative(path, target) : null;
      },
      assetHref: (assetId) => {
        if (!opts.includeAssets) return null;
        const a = ctx.assets.get(assetId);
        if (!a) return null;
        let rel = w.assets.get(assetId);
        if (!rel) {
          rel = pack.unique(opts.assetDir, safeName(a.name.replace(/\.[^.]+$/, '')), /\.[^.]+$/.exec(a.name)?.[0] ?? '');
          w.assets.set(assetId, rel);
        }
        return relative(path, rel);
      },
    };
    if (p.kind === 'database' && db) {
      const csv = await capture(ctx, (c, g) => dbHandlers.db_export?.({ databaseId: p.id, format: 'csv', grantId: g }, c));
      if (csv) {
        pack.add(path, csv);
        files++;
      }
      // Row bodies → folder of .md files.
      const schema = db.schema(ctx, p.id);
      const titleProp = schema.database.primaryPropId;
      const folder = path.replace(/\.csv$/, '') + '/';
      for (const r of db.rows(ctx, p.id)) {
        const body = ctx.docs.get(r.id)?.doc;
        if (!body || !r.hasBody) continue;
        const v = r.values[titleProp];
        const title = v && v.t === 'text' ? v.v.map((x) => x.text).join('') : 'Untitled';
        const rowPath = pack.unique(folder, safeName(title), '.md');
        pack.add(rowPath, `---\ntitle: ${JSON.stringify(title)}\nid: ${r.id}\n---\n\n# ${escapeMd(title)}\n\n${docToMarkdown(body, out)}\n`);
        files++;
      }
    } else if (p.kind === 'sheet') {
      const xlsx = await capture(ctx, (c, g) => sheetHandlers.sheet_export?.({ workbookId: p.id, format: 'xlsx', grantId: g }, c));
      if (xlsx) {
        pack.add(path, xlsx);
        files++;
      }
    } else {
      pack.add(path, pageMarkdown(p, ctx.docs.get(p.id)?.doc, out));
      files++;
    }
    await ctx.sleep(0, ctx.signal);
  }
  if (opts.includeAssets) {
    for (const [assetId, rel] of w.assets) {
      const blob = ctx.assets.blob(assetId);
      if (blob) {
        pack.add(rel, new Uint8Array(await blob.arrayBuffer()));
        files++;
      }
    }
  }
  return files;
}

function collect(ctx: MockCtx, ids: Id[], withChildren: boolean): PageRecord[] {
  const roots = ids.map((id) => ctx.pages.require(id));
  // Drop roots that are descendants of other roots (they are exported with them).
  if (!withChildren) return roots;
  const set = new Set(ids);
  return roots.filter((r) => !ctx.pages.ancestors(r.id).some((a) => set.has(a.id)));
}

function flatten(ctx: MockCtx, roots: PageRecord[], withChildren: boolean): PageRecord[] {
  const out: PageRecord[] = [];
  const visit = (p: PageRecord) => {
    out.push(p);
    if (withChildren) ctx.pages.children(p.id).forEach(visit);
  };
  roots.forEach(visit);
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── handlers

export const handlers: MockHandlers = {
  export_pages: async (req, ctx) => {
    if (req.format === 'pdf') throw new BackendError('UNSUPPORTED', 'PDF export prints the page: open it and choose Export → PDF.');
    if (!req.pageIds.length) throw new BackendError('INVALID', 'Choose at least one page to export', { field: 'pageIds' });
    ctx.vault.requireReauth();
    const roots = collect(ctx, req.pageIds, req.includeChildren);
    const all = flatten(ctx, roots, req.includeChildren);
    ctx.progress(0, all.length + 1, 'Preparing');

    if (req.format === 'json') {
      const pages = all.map((p) => ({ meta: ctx.pages.toMeta(p), doc: ctx.docs.get(p.id)?.doc ?? null }));
      const body = JSON.stringify({ format: 'emp-pages', version: 1, exportedAt: new Date(ctx.clock.now()).toISOString(), pages }, null, 2);
      ctx.grants.write(req.grantId, body, 'application/json');
      ctx.progress(all.length + 1, all.length + 1, 'Done');
      if (ctx.vault.isEncrypted()) ctx.vault.securityLog('export_plain');
      return { files: 1 };
    }

    // Markdown. A zip grant gets the folder layout; otherwise one document with the sub-pages appended.
    const zipped = req.pageIds.length > 1 || all.some((p) => p.kind === 'database' || p.kind === 'sheet') ? true : null;
    const pack = new Pack();
    const { order, pathOf } = planPaths(ctx, pack, roots, req.includeChildren, '');
    let done = 0;
    const w: PageWriter = { pathOf, assets: new Map() };
    const step = (label: string) => ctx.progress(++done, order.length + 1, label);
    const nameHint = order.length > 1 || zipped;
    if (nameHint) {
      const files = await writePages(ctx, pack, order, w, { includeAssets: req.includeAssets, assetDir: 'assets/', step });
      const single = pack.files.size === 1 && order.length === 1;
      if (single) ctx.grants.write(req.grantId, new Blob([Array.from(pack.files.values())[0].slice()], { type: 'text/markdown' }), 'text/markdown');
      else if (writesZip(ctx, req.grantId)) ctx.grants.write(req.grantId, new Blob([zipStore(Array.from(pack.files, ([name, data]) => ({ name, data }))).slice()], { type: 'application/zip' }), 'application/zip');
      else {
        // Not a zip destination: one Markdown document, sub-pages appended as sections.
        const parts = order
          .filter((p) => p.kind !== 'database' && p.kind !== 'sheet')
          .map((p, k) => (k === 0 ? pageMarkdown(p, ctx.docs.get(p.id)?.doc, { title: (id) => knownTitle(ctx, id) }) : `\n---\n\n# ${escapeMd(p.title)}\n\n${docToMarkdown(ctx.docs.get(p.id)?.doc, { title: (id) => knownTitle(ctx, id) })}\n`));
        ctx.grants.write(req.grantId, parts.join(''), 'text/markdown');
        ctx.progress(order.length + 1, order.length + 1, 'Done');
        if (ctx.vault.isEncrypted()) ctx.vault.securityLog('export_plain');
        return { files: 1 };
      }
      ctx.progress(order.length + 1, order.length + 1, 'Done');
      if (ctx.vault.isEncrypted()) ctx.vault.securityLog('export_plain');
      return { files };
    }
    const p = order[0];
    step(`Writing “${p.title || 'Untitled'}”`);
    ctx.grants.write(req.grantId, pageMarkdown(p, ctx.docs.get(p.id)?.doc, { title: (id) => knownTitle(ctx, id) }), 'text/markdown');
    ctx.progress(order.length + 1, order.length + 1, 'Done');
    if (ctx.vault.isEncrypted()) ctx.vault.securityLog('export_plain');
    return { files: 1 };
  },

  export_everything: async (req, ctx) => {
    const ws = ctx.workspaceId();
    const pages = ctx.pages.table().filter((p) => !p.deletedAt && !p.flags.template && p.workspaceId === ws);
    const total = 7;
    const pack = new Pack();
    ctx.progress(0, total, 'Collecting pages');
    await ctx.sleep(80, ctx.signal);

    // pages/** — documents (databases and sheets go to their own folders)
    const docRoots = ctx.pages.children(null, ws).filter((p) => !p.flags.template);
    const { order, pathOf } = planPaths(ctx, pack, docRoots, true, 'pages/');
    const w: PageWriter = { pathOf, assets: new Map() };
    const docsOnly = order.filter((p) => p.kind !== 'database' && p.kind !== 'sheet');
    ctx.progress(1, total, `Writing ${docsOnly.length} pages`);
    await writePages(ctx, pack, docsOnly, w, { includeAssets: true, assetDir: 'attachments/' });

    // databases/*.csv + *.schema.json
    const db = ctx.services.get<DbApi>('db.api');
    const dbs = pages.filter((p) => p.kind === 'database');
    ctx.progress(2, total, `Exporting ${dbs.length} databases`);
    for (const d of dbs) {
      ctx.checkCancelled();
      const base = pack.unique('databases/', safeName(d.title), '');
      const csv = await capture(ctx, (c, g) => dbHandlers.db_export?.({ databaseId: d.id, format: 'csv', grantId: g }, c));
      if (csv) pack.add(`${base}.csv`, csv);
      if (db) {
        const s = db.schema(ctx, d.id);
        pack.add(`${base}.schema.json`, JSON.stringify({ id: d.id, title: d.title, properties: s.properties, views: s.views }, null, 2));
      }
    }

    // sheets/*.xlsx
    const sheets = pages.filter((p) => p.kind === 'sheet');
    ctx.progress(3, total, `Exporting ${sheets.length} workbooks`);
    for (const s of sheets) {
      ctx.checkCancelled();
      const xlsx = await capture(ctx, (c, g) => sheetHandlers.sheet_export?.({ workbookId: s.id, format: 'xlsx', grantId: g }, c)).catch(() => null);
      if (xlsx) pack.add(pack.unique('sheets/', safeName(s.title), '.xlsx'), xlsx);
    }

    // attachments/ (everything, including assets not referenced from documents)
    ctx.progress(4, total, 'Copying attachments');
    for (const a of ctx.db.table<{ id: Id; name: string; workspaceId: Id }>('assets').all()) {
      if (w.assets.has(a.id)) continue;
      const blob = ctx.assets.blob(a.id);
      if (!blob) continue;
      pack.add(pack.unique('attachments/', safeName(a.name.replace(/\.[^.]+$/, '')), /\.[^.]+$/.exec(a.name)?.[0] ?? ''), new Uint8Array(await blob.arrayBuffer()));
    }

    // calendar/*.ics
    ctx.progress(5, total, 'Writing calendars');
    try {
      const now = new Date(ctx.clock.now());
      const from = new Date(now.getTime() - 180 * 86_400_000).toISOString().slice(0, 10);
      const to = new Date(now.getTime() + 180 * 86_400_000).toISOString().slice(0, 10);
      const events = eventsBetween(ctx, from, to);
      const byCal = new Map<string, typeof events>();
      for (const e of events) byCal.set(e.calendarId, [...(byCal.get(e.calendarId) ?? []), e]);
      for (const [cal, list] of byCal) {
        const name = cal.replace(/^(ics|db|google):/, '') || 'Calendar';
        pack.add(pack.unique('calendar/', safeName(name), '.ics'), writeIcs(list.map((e) => ({ uid: `${e.id}@emp.local`, kind: 'event' as const, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description })), name, now));
      }
    } catch {
      /* no calendar data */
    }

    // emp-full.json — lossless, without secrets or key material
    ctx.progress(6, total, 'Writing the full data file');
    const dump = await dumpDb(ctx, { signal: ctx.signal });
    delete dump.asset_blobs;
    for (const name of Object.keys(dump)) if (/secret|security_log|imports/.test(name)) delete dump[name];
    if (dump._meta) dump._meta = (dump._meta as { id: string }[]).filter((m) => !/^(vault|backup\.|snapshots\.|google)/.test(m.id) && !/secret|token|password|key/i.test(m.id));
    pack.add('emp-full.json', JSON.stringify({ format: 'emp-full', version: 1, exportedAt: new Date(ctx.clock.now()).toISOString(), tables: dump }));

    // manifest.json with SHA-256 sums
    const entries: { path: string; bytes: number; sha256: string }[] = [];
    for (const [path, data] of pack.files) entries.push({ path, bytes: data.length, sha256: await sha256Hex(data) });
    pack.add('manifest.json', JSON.stringify({
      format: 'emp-export',
      version: 1,
      app: 'Ultranote 1.0.0',
      exportedAt: new Date(ctx.clock.now()).toISOString(),
      counts: { pages: docsOnly.length, databases: dbs.length, sheets: sheets.length, attachments: entries.filter((e) => e.path.startsWith('attachments/')).length },
      files: entries,
    }, null, 2));

    const zip = zipStore(Array.from(pack.files, ([name, data]) => ({ name, data })));
    const bytes = ctx.grants.write(req.grantId, new Blob([zip.slice()], { type: 'application/zip' }), 'application/zip');
    ctx.progress(total, total, 'Done');
    if (ctx.vault.isEncrypted()) ctx.vault.securityLog('export_plain');
    return { bytes };
  },
};

/** Zip destinations are grants whose name ends in .zip (the desktop save dialog picks the format). */
function writesZip(ctx: MockCtx, grantId: Id): boolean {
  return !!zipGrants.get(ctx.db)?.has(grantId);
}

const zipGrants = new WeakMap<object, Set<Id>>();

export function setup(ctx: MockCtx): void {
  const grants = ctx.grants as GrantsService;
  const save = grants.saveGrant.bind(grants);
  grants.saveGrant = (purpose, suggestedName) => {
    const g = save(purpose, suggestedName);
    if (/\.zip$/i.test(suggestedName)) {
      let set = zipGrants.get(ctx.db);
      if (!set) zipGrants.set(ctx.db, (set = new Set()));
      set.add(g.grantId);
    }
    return g;
  };
}
