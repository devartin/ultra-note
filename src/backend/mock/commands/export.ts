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
  // `==word==` is a highlight: only two that could open one are written with a backslash (Rust `escape`).
  s.replace(/[\\`*_[\]<>#|~$]|(?<!=)=(?==[^=\s])|&(?=#[xX][0-9a-fA-F]{1,32};|#[0-9]{1,32};|[A-Za-z][A-Za-z0-9]{0,31};)/g, '\\$&');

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

// ── inline content (Rust `render_inline` and its helpers, fix round 3) ─────────────────────────────────────────

/** A mark written as delimiters around its text, outermost first (Rust `Wrap`). */
type Wrap = { k: 'link'; href: string } | { k: 'bold' } | { k: 'italic' } | { k: 'strike' } | { k: 'highlight' } | { k: 'underline' };
const RANK: Record<Wrap['k'], number> = { link: 0, bold: 1, italic: 2, strike: 3, highlight: 4, underline: 5 };
const sameWrap = (a: Wrap, b: Wrap) => a.k === b.k && (a.k !== 'link' || a.href === (b as { href: string }).href);
const hasWrap = (list: readonly Wrap[], w: Wrap) => list.some((x) => sameWrap(x, w));

type Seg = { k: 'text'; raw: string; wraps: Wrap[]; code: boolean } | { k: 'atom'; text: string } | { k: 'breaks'; n: number };
type Tok = { k: 'text'; s: string } | { k: 'delim'; s: string; open: boolean } | { k: 'syntax'; s: string };

function wrapOf(m: { type: string; attrs?: unknown }, r: MdOut): Wrap | null {
  switch (m.type) {
    case 'bold':
    case 'italic':
    case 'strike':
    case 'highlight':
    case 'underline':
      return { k: m.type };
    case 'link': {
      const raw = (m.attrs as { href?: unknown } | undefined)?.href;
      const href = typeof raw === 'string' ? raw : '';
      const id = internalId(href);
      return { k: 'link', href: id !== null ? (r.pageHref?.(id) ?? href) : href };
    }
    default:
      return null;
  }
}

/** Rust `delim`: `**`/`*`, or `__`/`_` (`under`); `~~`; null for brackets and tags. */
function delimOf(w: Wrap, under: boolean): string | null {
  if (w.k === 'bold') return under ? '__' : '**';
  if (w.k === 'italic') return under ? '_' : '*';
  if (w.k === 'strike') return '~~';
  if (w.k === 'highlight') return '==';
  return null;
}
function opener(w: Wrap, under: boolean): Tok {
  const d = delimOf(w, under);
  if (d) return { k: 'delim', s: d, open: true };
  return { k: 'syntax', s: w.k === 'underline' ? '<u>' : '[' };
}
function closer(w: Wrap, under: boolean): Tok {
  const d = delimOf(w, under);
  if (d) return { k: 'delim', s: d, open: false };
  return { k: 'syntax', s: w.k === 'underline' ? '</u>' : w.k === 'link' ? `](${mdUrl(w.href)})` : '' };
}

/** Rust `code_span`: a fence longer than any backtick run, padded where CommonMark would strip or merge. */
function codeSpan(raw: string): string {
  const longest = Math.max(0, ...raw.split(/[^`]+/).map((x) => x.length));
  const fence = '`'.repeat(longest + 1);
  const pad = raw.startsWith('`') || raw.endsWith('`') || (raw.startsWith(' ') && raw.endsWith(' ') && /[^ ]/.test(raw));
  return pad ? `${fence} ${raw} ${fence}` : `${fence}${raw}${fence}`;
}

/** Rust `segments`: a hard break is kept only between two pieces. */
function segments(node: TipTapNode, r: MdOut): Seg[] {
  const segs: Seg[] = [];
  let breaks = 0;
  for (const c of mergedText(kids(node))) {
    let seg: Seg;
    if (c.type === 'text') {
      const marks = c.marks ?? [];
      const wraps: Wrap[] = [];
      for (const m of marks) {
        const w = wrapOf(m, r);
        if (w && !hasWrap(wraps, w)) wraps.push(w);
      }
      wraps.sort((a, b2) => RANK[a.k] - RANK[b2.k]);
      seg = { k: 'text', raw: c.text ?? '', wraps, code: marks.some((m) => m.type === 'code') };
    } else if (c.type === 'hardBreak') {
      breaks++;
      continue;
    } else if (c.type === 'mention') {
      if (attrStr(c, 'kind') === 'date') {
        const start = (c.attrs as { date?: { start?: unknown } } | undefined)?.date?.start;
        seg = { k: 'atom', text: `@${typeof start === 'string' ? start : ''}` };
      } else if (attrStr(c, 'kind') === 'row') {
        seg = { k: 'atom', text: `[${escapeMd(attrStr(c, 'label')?.trim() || 'Untitled')}](emp://row/${attrStr(c, 'rowId') ?? ''})` };
      } else {
        const heading = attrStr(c, 'heading');
        seg = { k: 'atom', text: pageLink(attrStr(c, 'pageId') ?? '', r) + (heading ? `: ${escapeMd(heading)}` : '') };
      }
    } else if (c.type === 'emoji') seg = { k: 'atom', text: attrStr(c, 'native') ?? '' };
    else if (c.type === 'mathInline') seg = { k: 'atom', text: `$${attrStr(c, 'latex') ?? ''}$` };
    else continue;
    if ((seg.k === 'text' && !seg.raw) || (seg.k === 'atom' && !seg.text)) continue;
    if (breaks > 0 && segs.length) segs.push({ k: 'breaks', n: breaks });
    breaks = 0;
    segs.push(seg);
  }
  return segs;
}

const isWsChar = (c: string) => /\p{White_Space}/u.test(c);
const isAsciiPunctChar = (c: string) => c.length === 1 && /[!-/:-@[-`{-~]/.test(c);
/** Rust `maybe_punct`: ASCII punctuation, or anything outside ASCII that is not a letter, a digit or white space. */
const maybePunct = (c: string) => isAsciiPunctChar(c) || (c.codePointAt(0)! > 0x7f && !/[\p{Alphabetic}\p{N}]/u.test(c) && !isWsChar(c));
const reference = (c: string) => `&#x${c.codePointAt(0)!.toString(16).toUpperCase()};`;
const firstCh = (s: string): string | undefined => (s ? String.fromCodePoint(s.codePointAt(0)!) : undefined);
const lastCh = (s: string): string | undefined => (s ? Array.from(s.slice(-2)).pop() : undefined);

function firstOf(toks: readonly Tok[], from: number): string | undefined {
  for (let i = from; i < toks.length; i++) if (toks[i].s) return firstCh(toks[i].s);
  return undefined;
}
function lastOf(toks: readonly Tok[], to: number): string | undefined {
  for (let i = to - 1; i >= 0; i--) if (toks[i].s) return lastCh(toks[i].s);
  return undefined;
}
function encodeFirst(toks: Tok[], from: number): boolean {
  for (let i = from; i < toks.length; i++) {
    const t = toks[i];
    if (!t.s) continue;
    if (t.k !== 'text') return false;
    const c = firstCh(t.s)!;
    toks[i] = { k: 'text', s: reference(c) + t.s.slice(c.length) };
    return true;
  }
  return false;
}
function encodeLast(toks: Tok[], to: number): boolean {
  for (let i = to - 1; i >= 0; i--) {
    const t = toks[i];
    if (!t.s) continue;
    if (t.k !== 'text') return false;
    const c = lastCh(t.s)!;
    toks[i] = { k: 'text', s: t.s.slice(0, t.s.length - c.length) + reference(c) };
    return true;
  }
  return false;
}

/** Rust `fix_flanking`: where a delimiter run would not open or close as meant, the letter next to it becomes a reference. */
function fixFlanking(toks: Tok[]): void {
  const plainCh = (c: string) => !isWsChar(c) && !isAsciiPunctChar(c);
  let changed = true;
  while (changed) {
    changed = false;
    let openStars = 0;
    let i = 0;
    while (i < toks.length) {
      const t = toks[i];
      if (t.k !== 'delim') {
        i++;
        continue;
      }
      const ch = t.s[0];
      let opens = false;
      let closes = false;
      let opened = 0;
      let j = i;
      while (j < toks.length) {
        const d = toks[j];
        if (d.k !== 'delim' || d.s[0] !== ch) break;
        if (d.open) {
          opens = true;
          opened++;
        } else {
          closes = true;
          if (ch === '*') openStars = Math.max(0, openStars - 1);
        }
        j++;
      }
      const nested = ch === '*' && openStars > 0;
      if (ch === '*') openStars += opened;
      const under = ch === '_';
      let p = lastOf(toks, i);
      let n = firstOf(toks, j);
      if (closes && (under || (p !== undefined && maybePunct(p))) && n !== undefined && plainCh(n)) changed = encodeFirst(toks, j) || changed;
      p = lastOf(toks, i);
      n = firstOf(toks, j);
      if (opens && ch !== '~' && (under || nested || (n !== undefined && maybePunct(n))) && p !== undefined && plainCh(p)) changed = encodeLast(toks, i) || changed;
      i = j;
    }
  }
}

/** Rust `render_inline`: marks open and close where they change, white space at a mark's edges outside its delimiters. */
function renderInline(node: TipTapNode, r: MdOut): string {
  const segs = segments(node, r);
  const toks: Tok[] = [];
  const active: { w: Wrap; under: boolean }[] = [];
  let trail = '';
  const closeFrom = (keep: number) => {
    while (active.length > keep) {
      const a = active.pop()!;
      toks.push(closer(a.w, a.under));
    }
  };
  const pushTrail = () => {
    if (trail) toks.push({ k: 'text', s: trail });
    trail = '';
  };
  segs.forEach((seg, i) => {
    if (seg.k === 'breaks') {
      closeFrom(0);
      pushTrail();
      toks.push({ k: 'syntax', s: '\\\n'.repeat(seg.n) });
      return;
    }
    if (seg.k === 'atom') {
      closeFrom(0);
      pushTrail();
      toks.push({ k: 'text', s: seg.text });
      return;
    }
    let lead = '';
    let core: string;
    let tail = '';
    if (seg.code) core = codeSpan(seg.raw);
    else {
      const from = seg.raw.length - seg.raw.replace(/^\p{White_Space}+/u, '').length;
      const to = seg.raw.replace(/\p{White_Space}+$/u, '').length;
      if (to <= from) {
        trail += seg.raw;
        return;
      }
      lead = seg.raw.slice(0, from);
      core = escapeMd(seg.raw.slice(from, to));
      tail = seg.raw.slice(to);
    }
    let keep = 0;
    while (keep < active.length && hasWrap(seg.wraps, active[keep].w)) keep++;
    closeFrom(keep);
    trail += lead;
    pushTrail();
    const nextSeg = segs[i + 1];
    const next = nextSeg?.k === 'text' ? nextSeg.wraps : [];
    const open = seg.wraps.filter((w) => !active.some((a) => sameWrap(a.w, w)));
    open.sort((a, b2) => Number(!hasWrap(next, a)) - Number(!hasWrap(next, b2)) || RANK[a.k] - RANK[b2.k]);
    const first = seg.code ? '`' : firstCh(core);
    open.forEach((w, k) => {
      const last = toks[toks.length - 1];
      const afterCloser = last?.k === 'delim' && !last.open && last.s.startsWith('*');
      const inStar = active.some((a) => !a.under && (a.w.k === 'bold' || a.w.k === 'italic'));
      const nx = k + 1 < open.length ? '*' : first;
      const under = afterCloser || (inStar && nx !== undefined && maybePunct(nx));
      toks.push(opener(w, under));
      active.push({ w, under });
    });
    toks.push(seg.code ? { k: 'syntax', s: core } : { k: 'text', s: core });
    trail += tail;
  });
  closeFrom(0);
  pushTrail();
  fixFlanking(toks);
  let out = '';
  for (const t of toks) {
    // A `!` right before a link's `[` (or a page link's) would turn the link into an image: it is written as `\!`.
    if (t.s.startsWith('[') && out.endsWith('!')) {
      const backslashes = /\\*$/.exec(out.slice(0, -1))?.[0].length ?? 0;
      if (backslashes % 2 === 0) out = `${out.slice(0, -1)}\\!`;
    }
    out += t.s;
  }
  return out;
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

/** The last `n` characters written (or fewer). */
function tailOf(out: readonly string[], n: number): string {
  let s = '';
  for (let i = out.length - 1; i >= 0 && s.length < n; i--) s = out[i] + s;
  return s;
}

/** Rust `blank`: a blank line at `indent` (a bare `>` inside a quote). */
const blank = (out: string[], indent: string) => out.push(indent.trimEnd() + '\n');
/** Rust `ends_blank`. */
function endsBlank(out: readonly string[], indent: string): boolean {
  if (!out.length) return true;
  const want = `\n${indent.trimEnd()}\n`;
  return tailOf(out, want.length).endsWith(want);
}

/** Rust `list_start`: the first item's `start` (up to nine digits), else 1. */
function listStart(content: TipTapNode): number {
  const v = (content.attrs as { start?: unknown } | undefined)?.start;
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 999_999_999 ? v : 1;
}

/** Rust `push_quoted`: every line under `> ` (a bare `>` for an empty line). */
function pushQuoted(out: string[], indent: string, text: string) {
  for (const line of text.split('\n')) out.push(indent + (line ? `> ${line}` : '>') + '\n');
}

const ALERTS: [string, string, string][] = [
  ['NOTE', 'info', 'blue'],
  ['TIP', 'lightbulb', 'green'],
  ['IMPORTANT', 'circle-alert', 'purple'],
  ['WARNING', 'triangle-alert', 'yellow'],
  ['CAUTION', 'octagon-x', 'red'],
];
/** Rust `CALLOUT_COLORS`. */
export const CALLOUT_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

/** Rust `callout_icon`: a Lucide name or an emoji the `emp-callout` comment may carry; null otherwise. */
export function calloutIcon(icon: unknown): [string, string] | null {
  if (!icon || typeof icon !== 'object') return null;
  const { t, v } = icon as { t?: unknown; v?: unknown };
  if (typeof t !== 'string' || typeof v !== 'string') return null;
  const ok =
    t === 'lucide'
      ? v.length > 0 && v.length <= 64 && /^[a-z0-9-]+$/.test(v) && !v.includes('--')
      : t === 'emoji'
        ? v.length > 0 && Array.from(v).length <= 16 && !/[\p{Cc}\p{White_Space}]/u.test(v) && !v.includes('--') && !v.includes('>')
        : false;
  return ok ? [t, v] : null;
}

/** Rust `callout_head`: the alert kind, and the `emp-callout` comment for a look that is not the alert's own. */
function calloutHead(content: TipTapNode): [string, string | null] {
  const raw = attrStr(content, 'color');
  const color = raw !== null && CALLOUT_COLORS.includes(raw) ? raw : 'gray';
  const icon = calloutIcon((content.attrs as { icon?: unknown } | undefined)?.icon);
  if (icon && icon[0] === 'lucide') {
    const hit = ALERTS.find(([, i, c]) => i === icon[1] && c === color);
    if (hit) return [hit[0], null];
  }
  const kind =
    color === 'green' ? 'TIP' : color === 'purple' || color === 'pink' ? 'IMPORTANT' : color === 'yellow' || color === 'orange' || color === 'brown' ? 'WARNING' : color === 'red' ? 'CAUTION' : 'NOTE';
  const json = `{"color":${JSON.stringify(color)}${icon ? `,"icon":{"t":${JSON.stringify(icon[0])},"v":${JSON.stringify(icon[1])}}` : ''}}`;
  return [kind, `<!-- emp-callout ${json} -->`];
}

/** Rust `allowed_image_url`. */
const allowedImageUrl = (u: string) => /^https?:\/\//i.test(u) && !Array.from(u).some((c) => /\p{Cc}/u.test(c) || (c !== ' ' && /\p{White_Space}/u.test(c)));

/** Renders one block's content; true when the whole block was written as an `emp-block` fence. `num`: a numbered item's number; `lead`: the line the block starts right after. */
function renderBlock(block: TipTapNode, content: TipTapNode, r: MdOut, indent: string, num: number, lead: Lead, out: string[]): boolean {
  const inline = () => escapeLineStarts(renderInline(content, r));
  const linkOf = () => attrStr(content, 'databaseId') ?? attrStr(content, 'workbookId') ?? '';
  switch (content.type) {
    case 'paragraph': {
      const text = inline();
      if (lead === 'marker') {
        // The first block under an item (quote, callout) with nothing on its own line: a paragraph there would come back
        // as the item's text, and an empty one would end the item, taking the blocks after it out of it. `<br>` stands
        // for the item's empty text and for an empty paragraph, which the importer reads back as an empty line (Rust
        // `render_block`, fix round 5).
        pushLines(out, indent, '', '<br>');
        blank(out, indent);
        pushLines(out, indent, '', text === '' ? '<br>' : text);
      } else pushLines(out, indent, '', text);
      blank(out, indent);
      return false;
    }
    case 'heading': {
      const raw = (content.attrs as { level?: unknown } | undefined)?.level;
      const level = Math.min(3, Math.max(1, typeof raw === 'number' && raw >= 0 ? Math.floor(raw) : 1));
      // A heading is one line: a line break in it is written as `<br>`, which the importer reads back as one.
      pushLines(out, indent, `${'#'.repeat(level)} `, inline().replace(/\\\n/g, '<br>'));
      blank(out, indent);
      return false;
    }
    case 'bulletItem':
    case 'toggle':
      pushLines(out, indent, '- ', inline());
      return false;
    case 'numberedItem':
      pushLines(out, indent, `${num}. `, inline());
      return false;
    case 'todoItem':
      pushLines(out, indent, (content.attrs as { checked?: unknown } | undefined)?.checked === true ? '- [x] ' : '- [ ] ', inline());
      return false;
    case 'quote':
      pushQuoted(out, indent, inline());
      return false;
    case 'callout': {
      const [kind, comment] = calloutHead(content);
      pushQuoted(out, indent, `[!${kind}]`);
      if (comment) pushQuoted(out, indent, comment);
      const text = inline();
      if (text) pushQuoted(out, indent, text);
      return false;
    }
    case 'codeBlock': {
      const lang = attrStr(content, 'language');
      const code = plainText(content);
      const fence = fenceFor(code);
      pushLines(out, indent, '', `${fence}${lang !== null && lang !== 'plain' ? lang : ''}\n${code}\n${fence}`);
      blank(out, indent);
      return false;
    }
    case 'divider':
      pushLines(out, indent, '', '---');
      blank(out, indent);
      return false;
    case 'mathBlock':
      pushLines(out, indent, '', `$$\n${attrStr(content, 'latex') ?? ''}\n$$`);
      blank(out, indent);
      return false;
    case 'image': {
      // A stored image links its file; one never fetched links where it lives; one with neither is left out.
      const id = attrStr(content, 'assetId') ?? '';
      const pending = attrStr(content, 'pendingUrl');
      const href = id ? (r.assetHref?.(id) ?? `assets/${id}`) : pending !== null && allowedImageUrl(pending) ? pending : null;
      if (href !== null) {
        pushLines(out, indent, '', `![${escapeMd(attrStr(content, 'caption') ?? '')}](${mdUrl(href)})`);
        blank(out, indent);
      }
      return false;
    }
    case 'file': {
      const id = attrStr(content, 'assetId') ?? '';
      if (id) {
        const href = r.assetHref?.(id) ?? `assets/${id}`;
        pushLines(out, indent, '', `[${escapeMd(href.split('/').pop() ?? 'file')}](${mdUrl(href)})`);
        blank(out, indent);
      }
      return false;
    }
    case 'pageRef':
    case 'pageLink':
      pushLines(out, indent, '', pageLink(attrStr(content, 'pageId') ?? '', r));
      blank(out, indent);
      return false;
    case 'table':
      renderTable(content, r, indent, out);
      blank(out, indent);
      return false;
    case 'columnList': {
      // Columns pass the line they start after on to their first block.
      const start = out.length;
      for (const col of kids(content))
        for (const g of kids(col))
          if (renderGroup(g, r, indent, out.length === start ? lead : 'free', out)) blank(out, indent);
      return false;
    }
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
      blank(out, indent);
      return false;
    }
    if (id && title !== null) {
      // A database or spreadsheet that is not part of the export: a readable link to it, not JSON.
      pushLines(out, indent, '', pageLink(id, r));
      blank(out, indent);
      return false;
    }
  }
  // Blocks only Ultranote has: the whole block as lossless fenced JSON (the importer reads a `blockContainer`).
  pushLines(out, indent, '', '```emp-block\n' + JSON.stringify(nodeValue(block)) + '\n```');
  blank(out, indent);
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

/**
 * Rust `Lead`: the line before a group. `free`: a blank line, another block's end or nothing; `text`: a list item's line
 * with text (a block that cannot interrupt it needs a blank line first); `marker`: a list item's marker with nothing
 * after it (a blank line would end the item, so none is written before the first block).
 */
type Lead = 'free' | 'text' | 'marker';

/** Removes the last `n` characters written (each piece written is a non-empty line, so a count of pieces that has not
 * grown means nothing was written). */
function dropTail(out: string[], n: number) {
  while (n > 0 && out.length) {
    const last = out[out.length - 1];
    if (last.length <= n) {
      out.pop();
      n -= last.length;
    } else {
      out[out.length - 1] = last.slice(0, last.length - n);
      n = 0;
    }
  }
}

/** Rust `bare_marker`: a list item whose marker line has nothing after the marker (no text, or only a line break). */
const bareMarker = (content: TipTapNode, r: MdOut) => renderInline(content, r) === '';

/** Renders a group's blocks; true when the last line written belongs to a list item (Rust `render_group`). */
function renderGroup(group: TipTapNode, r: MdOut, indent: string, lead: Lead, out: string[]): boolean {
  let nIndex = 0;
  let num = 0;
  // Nothing written yet: the next block starts right after the group's lead line.
  const start = out.length;
  // A paragraph straight under an item's line would be read as more of the item's text: it needs the blank line too.
  let afterList = lead === 'text';
  for (const c of kids(group)) {
    if (c.type !== 'blockContainer') continue;
    const [content, ...parts] = kids(c);
    if (!content) continue;
    if (content.type === 'numberedItem') {
      nIndex++;
      num = nIndex === 1 ? listStart(content) : num + 1;
    } else nIndex = 0;
    const list = isListItem(content.type);
    const bare = list && bareMarker(content, r);
    const first = out.length === start;
    // Anything but another item straight after a list would be read as part of its last item (lazy continuation); so
    // would a numbered list that does not start at 1, and an item with nothing after its marker right under an item's
    // text. Right after a marker with nothing after it, a blank line would end that item: none is written.
    const lateStart = nIndex === 1 && num !== 1;
    const emptyStart = bare && content.type !== 'todoItem' && first && lead === 'text';
    if ((afterList && !list) || lateStart || emptyStart)
      if (!endsBlank(out, indent) && !(first && lead === 'marker')) blank(out, indent);
    const fenced = renderBlock(c, content, r, indent, num, first ? lead : 'free', out);
    afterList = list;
    if (fenced) continue;
    const groups = parts.filter((p) => p.type === 'blockGroup');
    if (content.type === 'quote' || content.type === 'callout') {
      // Blocks nested under a quote or a callout are written inside it, each line under `> `.
      const inner = `${indent}> `;
      if (groups.some((g) => kids(g).length)) {
        blank(out, inner);
        // A quote or callout with no text of its own: its first nested block is read like an item's under a bare marker
        // (a paragraph there would come back as its text) (Rust `render_group`, fix round 5).
        let innerLead: Lead = bareMarker(content, r) ? 'marker' : 'free';
        for (const g of groups) {
          const before = out.length;
          renderGroup(g, r, inner, innerLead, out);
          if (out.length > before) innerLead = 'free';
        }
        const tail = `\n${inner.trimEnd()}\n`;
        if (tailOf(out, tail.length).endsWith(tail)) dropTail(out, tail.length - 1);
      }
      blank(out, indent);
      afterList = false;
      continue;
    }
    // Nested blocks start where the item's text does: two spaces under "- ", the marker's width under "1. ".
    const width = content.type === 'numberedItem' ? `${num}. `.length : 2;
    const childIndent = indent + ' '.repeat(width);
    // An item with nothing after its marker: its first nested block follows the marker line straight away (a blank line
    // there would end the item; Rust `render_group`, fix round 3 r2 and r3).
    let childLead: Lead = list ? (bare ? 'marker' : 'text') : 'free';
    for (const g of groups) {
      afterList = renderGroup(g, r, childIndent, childLead, out) || afterList;
      childLead = list ? 'text' : 'free';
    }
  }
  return afterList;
}

/** A document as Markdown, as Rust's `to_markdown` writes it. */
export function docToMarkdown(doc: TipTapDoc | null | undefined, out: MdOut = {}): string {
  const parts: string[] = [];
  for (const g of doc?.content ?? []) renderGroup(g, out, '', 'free', parts);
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
    let eventCount = 0;
    try {
      const now = new Date(ctx.clock.now());
      const from = new Date(now.getTime() - 180 * 86_400_000).toISOString().slice(0, 10);
      const to = new Date(now.getTime() + 180 * 86_400_000).toISOString().slice(0, 10);
      const events = eventsBetween(ctx, from, to);
      const byCal = new Map<string, typeof events>();
      for (const e of events) byCal.set(e.calendarId, [...(byCal.get(e.calendarId) ?? []), e]);
      for (const [cal, list] of byCal) {
        eventCount += list.length;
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
    const counts = {
      pages: docsOnly.length,
      databases: dbs.length,
      rows: db ? dbs.reduce((n, d) => n + db.rows(ctx, d.id).length, 0) : 0,
      spreadsheets: sheets.length,
      files: entries.filter((e) => e.path.startsWith('attachments/')).length,
      events: eventCount,
    };
    return { bytes, counts };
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
