/**
 * CommonMark + GFM reader for the browser preview's Markdown import (fix round 2B, docs-2a2-r3#4).
 *
 * The desktop app reads Markdown with pulldown-cmark (tables, strikethrough, task lists, footnotes, math, GFM alerts,
 * wikilinks, YAML front matter) and builds blocks from its events (`crates/emp-store/src/import/markdown.rs`). The
 * preview must read a file the same way, so this module produces the same event stream: the CommonMark block
 * structure (containers matched line by line, lazy continuation, setext headings, indented code, list looseness),
 * pulldown's inline rules (delimiter runs per line, `$` math with its open/close rules, code spans, links, images,
 * autolinks, inline HTML, `[[wikilinks]]`, entity references) and its extensions. Text events that are the source as
 * written carry their offset (`at`), as pulldown's offset iterator gives, so `#tags` are read from the source the same
 * way on both sides.
 *
 * Not covered (rare in notes; the desktop reads them, the preview reads them as text): definition lists and the `+++`
 * metadata style. Named references use the full HTML5 list pulldown decodes (`htmlEntities.ts`).
 */

import { HTML_ENTITIES } from './htmlEntities';

export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export type MdTag =
  | { k: 'paragraph' }
  | { k: 'heading'; level: number }
  | { k: 'blockquote'; alert: AlertKind | null }
  | { k: 'codeBlock'; info: string | null }
  | { k: 'htmlBlock' }
  | { k: 'list'; start: number | null }
  | { k: 'item' }
  | { k: 'footnoteDef' }
  | { k: 'table' }
  | { k: 'tableHead' }
  | { k: 'tableRow' }
  | { k: 'tableCell' }
  | { k: 'emphasis' }
  | { k: 'strong' }
  | { k: 'strike' }
  /** `pothole`: a wikilink written with a label after `|` (pulldown-cmark's `has_pothole`). */
  | { k: 'link'; dest: string; wiki: boolean; pothole?: boolean }
  | { k: 'image'; dest: string }
  | { k: 'metadata' };

export type MdEvent =
  | { t: 'start'; tag: MdTag }
  | { t: 'end'; tag: MdTag }
  /** `at`: offset of the text in the source when the text is the source as written (no escape, no entity). */
  | { t: 'text'; text: string; at: number | null }
  | { t: 'code'; text: string }
  | { t: 'inlineMath'; text: string }
  | { t: 'displayMath'; text: string }
  | { t: 'html'; text: string }
  | { t: 'inlineHtml'; text: string }
  | { t: 'footnoteRef'; label: string }
  | { t: 'softBreak' }
  | { t: 'hardBreak' }
  | { t: 'rule' }
  | { t: 'taskListMarker'; checked: boolean };

// ───────────────────────────────────────────────────────────────────────────── character classes

const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const isAsciiPunct = (c: string | undefined) => !!c && c.length === 1 && ASCII_PUNCT.test(c);
/** Unicode punctuation or symbol (pulldown's `is_punctuation`, CommonMark 0.31). */
const isPunct = (c: string | undefined) => !!c && /[\p{P}\p{S}]/u.test(c);
/** Rust `char::is_whitespace` (Unicode White_Space). */
export const isWs = (c: string | undefined) => !!c && /\p{White_Space}/u.test(c);
const isSpaceOrTab = (c: string | undefined) => c === ' ' || c === '\t';
const isBlankText = (s: string) => /^[ \t]*$/.test(s);

/** The character at a UTF-16 index, a surrogate pair as one. */
function charAt(s: string, i: number): string | undefined {
  const cp = s.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}
/** The character before a UTF-16 index. */
function charBefore(s: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const lo = s.charCodeAt(i - 1);
  if (lo >= 0xdc00 && lo <= 0xdfff && i >= 2) {
    const hi = s.charCodeAt(i - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return s.slice(i - 2, i);
  }
  return s[i - 1];
}

// ───────────────────────────────────────────────────────────────────────────── entities

/** An entity or numeric character reference at `i` (`&…;`): its length and value. */
function scanEntity(s: string, i: number): { n: number; v: string } | null {
  const m = /^&(?:#[xX]([0-9a-fA-F]{1,6});|#([0-9]{1,7});|([A-Za-z][A-Za-z0-9]{1,31});)/.exec(s.slice(i, i + 40));
  if (!m) return null;
  if (m[3] !== undefined) {
    const v = HTML_ENTITIES.get(m[3]);
    return v === undefined ? null : { n: m[0].length, v };
  }
  const code = m[1] !== undefined ? parseInt(m[1], 16) : parseInt(m[2] ?? '0', 10);
  const v = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);
  return { n: m[0].length, v };
}

// ───────────────────────────────────────────────────────────────────────────── HTML (CommonMark §4.6, §6.6)

const TAGNAME = '[A-Za-z][A-Za-z0-9-]*';
const ATTRIBUTE = `(?:\\s+[a-zA-Z_:][a-zA-Z0-9:._-]*(?:\\s*=\\s*(?:[^"'=<>\`\\x00-\\x20]+|'[^']*'|"[^"]*"))?)`;
const OPENTAG = `<${TAGNAME}${ATTRIBUTE}*\\s*/?>`;
const CLOSETAG = `</${TAGNAME}\\s*[>]`;
const RE_HTML_TAG = new RegExp(
  `^(?:${OPENTAG}|${CLOSETAG}|<!---?>|<!--[\\s\\S]*?-->|[<][?][\\s\\S]*?[?][>]|<![A-Za-z]+[^>]*>|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>)`,
);
const BLOCK_TAGS =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[123456]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
const HTML_OPEN: RegExp[] = [
  /^$/,
  /^<(?:script|pre|textarea|style)(?:\s|>|$)/i,
  /^<!--/,
  /^<[?]/,
  /^<![A-Za-z]/,
  /^<!\[CDATA\[/,
  new RegExp(`^<[/]?(?:${BLOCK_TAGS})(?:\\s|[/]?[>]|$)`, 'i'),
  new RegExp(`^(?:${OPENTAG}|${CLOSETAG})\\s*$`, 'i'),
];
const HTML_CLOSE: RegExp[] = [/^$/, /<\/(?:script|pre|textarea|style)>/i, /-->/, /\?>/, />/, /\]\]>/];

// ───────────────────────────────────────────────────────────────────────────── blocks

type BlockType =
  | 'document'
  | 'blockquote'
  | 'list'
  | 'item'
  | 'footnoteDef'
  | 'paragraph'
  | 'heading'
  | 'thematicBreak'
  | 'codeBlock'
  | 'htmlBlock'
  | 'table'
  | 'metadata';

interface ListData {
  ordered: boolean;
  bulletChar: string;
  delimiter: string;
  start: number;
  markerOffset: number;
  padding: number;
}

/** A line of a leaf block: its text and the source offset of its first character. */
interface SrcLine {
  text: string;
  at: number;
}

interface Block {
  type: BlockType;
  parent: Block | null;
  children: Block[];
  open: boolean;
  startLine: number;
  /** Last line that put something in the block (blank lines do not count, except a quote's own `>` lines). */
  endLine: number;
  lines: SrcLine[];
  // per type
  level?: number;
  alert?: AlertKind | null;
  list?: ListData;
  tight?: boolean;
  task?: boolean | null;
  /** The item's first line was only its task marker: pulldown-cmark puts the marker before the item's blocks. */
  taskAlone?: boolean;
  fenced?: boolean;
  fenceChar?: string;
  fenceLength?: number;
  fenceOffset?: number;
  info?: string;
  htmlType?: number;
  cols?: number;
  rows?: SrcLine[][];
  label?: string;
}

const CODE_INDENT = 4;
const RE_ATX = /^#{1,6}(?:[ \t]+|$)/;
const RE_FENCE = /^`{3,}(?!.*`)|^~{3,}/;
const RE_CLOSE_FENCE = /^(?:`{3,}|~{3,})(?=[ \t]*$)/;
const RE_SETEXT = /^(?:=+|-+)[ \t]*$/;
const RE_HR = /^(?:\*[ \t]*){3,}$|^(?:_[ \t]*){3,}$|^(?:-[ \t]*){3,}$/;
const RE_BULLET = /^[*+-]/;
const RE_ORDERED = /^(\d{1,9})([.)])/;
const RE_ALERT = /^\[!(note|tip|important|warning|caution)\][ \t]*$/i;
const RE_FOOTNOTE_DEF = /^\[\^([^\]\s]+)\]:/;
const MAX_NEST = 100;

function newBlock(type: BlockType, line: number): Block {
  return { type, parent: null, children: [], open: true, startLine: line, endLine: line, lines: [] };
}

const canContain = (parent: BlockType, child: BlockType) => {
  if (parent === 'list') return child === 'item';
  if (parent === 'document' || parent === 'blockquote' || parent === 'item' || parent === 'footnoteDef') return child !== 'item';
  return false;
};
const acceptsLines = (t: BlockType) => t === 'paragraph' || t === 'codeBlock' || t === 'htmlBlock' || t === 'table' || t === 'metadata';

/** The cells of a table row (GFM): split at pipes that are not escaped, outer pipes dropped, cells trimmed of spaces and
 *  tabs only, as pulldown-cmark trims them (an ideographic or no-break space at a cell's edge is its text, r3-ds#2). */
function splitRow(line: string, at: number): SrcLine[] {
  let s = line;
  let base = at;
  const lead = /^[ \t]*/.exec(s)?.[0].length ?? 0;
  s = s.slice(lead);
  base += lead;
  if (s.startsWith('|')) {
    s = s.slice(1);
    base += 1;
  }
  s = s.replace(/[ \t]+$/, '');
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: SrcLine[] = [];
  let start = 0;
  for (let i = 0; i <= s.length; i++) {
    if (i === s.length || (s[i] === '|' && s[i - 1] !== '\\')) {
      const raw = s.slice(start, i);
      const l = /^[ \t]*/.exec(raw)?.[0].length ?? 0;
      cells.push({ text: raw.replace(/^[ \t]+|[ \t]+$/g, ''), at: base + start + l });
      start = i + 1;
    }
  }
  return cells;
}

/** A GFM delimiter row (`| --- | :-: |`): its column count, or 0. */
function delimiterCols(line: string): number {
  const s = line.trim();
  if (!s.includes('-')) return 0;
  const inner = s.replace(/^\|/, '').replace(/\|$/, '');
  const parts = inner.split('|');
  if (!parts.every((p) => /^[ \t]*:?-+:?[ \t]*$/.test(p))) return 0;
  if (parts.length === 1 && !s.startsWith('|') && !s.endsWith('|')) return 0;
  return parts.length;
}

/** Header cells of a table row (pulldown counts pipes that are not escaped). */
function headerCols(line: string): number {
  return splitRow(line, 0).length;
}

class BlockParser {
  readonly doc: Block;
  tip: Block;
  oldtip: Block;
  lastMatched: Block;
  line = '';
  lineAt = 0;
  lineNo = 0;
  offset = 0;
  column = 0;
  nextNonspace = 0;
  nextNonspaceColumn = 0;
  indent = 0;
  indented = false;
  blank = false;
  partialTab = false;
  allClosed = true;
  readonly refs = new Map<string, { dest: string; title: string }>();
  readonly footnotes = new Set<string>();

  constructor(private readonly lines: SrcLine[]) {
    this.doc = newBlock('document', 0);
    this.tip = this.doc;
    this.oldtip = this.doc;
    this.lastMatched = this.doc;
  }

  run(): Block {
    // YAML front matter: `---` on the first line, closed by `---` or `...` (pulldown: the first line inside is neither
    // blank nor the closing line).
    let from = 0;
    const first = this.lines[0]?.text ?? '';
    if (/^---[ \t]*$/.test(first) && this.lines.length > 2 && !isBlankText(this.lines[1].text) && !/^(?:---|\.\.\.) *$/.test(this.lines[1].text)) {
      const close = this.lines.findIndex((l, k) => k > 0 && /^(?:---|\.\.\.) *$/.test(l.text));
      if (close > 0) {
        const meta = newBlock('metadata', 1);
        meta.lines = this.lines.slice(1, close);
        meta.open = false;
        meta.parent = this.doc;
        this.doc.children.push(meta);
        from = close + 1;
        this.lineNo = from;
      }
    }
    for (let i = from; i < this.lines.length; i++) this.incorporate(this.lines[i]);
    while (this.tip !== this.doc) this.finalize(this.tip, this.lineNo);
    this.finalize(this.doc, this.lineNo);
    return this.doc;
  }

  findNextNonspace() {
    let i = this.offset;
    let cols = this.column;
    let c: string | undefined;
    while ((c = this.line[i]) !== undefined) {
      if (c === ' ') {
        i++;
        cols++;
      } else if (c === '\t') {
        i++;
        cols += 4 - (cols % 4);
      } else break;
    }
    this.blank = c === undefined;
    this.nextNonspace = i;
    this.nextNonspaceColumn = cols;
    this.indent = cols - this.column;
    this.indented = this.indent >= CODE_INDENT;
  }

  advanceNextNonspace() {
    this.offset = this.nextNonspace;
    this.column = this.nextNonspaceColumn;
    this.partialTab = false;
  }

  advanceOffset(count: number, columns: boolean) {
    let n = count;
    let c: string | undefined;
    while (n > 0 && (c = this.line[this.offset]) !== undefined) {
      if (c === '\t') {
        const toTab = 4 - (this.column % 4);
        if (columns) {
          this.partialTab = toTab > n;
          const adv = toTab > n ? n : toTab;
          this.column += adv;
          this.offset += this.partialTab ? 0 : 1;
          n -= adv;
        } else {
          this.partialTab = false;
          this.column += toTab;
          this.offset += 1;
          n -= 1;
        }
      } else {
        this.partialTab = false;
        this.offset += 1;
        this.column += 1;
        n -= 1;
      }
    }
  }

  /** The rest of the line from the current offset (a partly used tab gives its remaining columns as spaces). */
  rest(): SrcLine {
    if (this.partialTab) {
      const spaces = ' '.repeat(4 - (this.column % 4));
      return { text: spaces + this.line.slice(this.offset + 1), at: -1 };
    }
    return { text: this.line.slice(this.offset), at: this.lineAt + this.offset };
  }

  addChild(type: BlockType): Block {
    while (!canContain(this.tip.type, type)) this.finalize(this.tip, this.lineNo - 1);
    const b = newBlock(type, this.lineNo);
    b.parent = this.tip;
    this.tip.children.push(b);
    this.tip = b;
    return b;
  }

  closeUnmatched() {
    if (!this.allClosed) {
      while (this.oldtip !== this.lastMatched) {
        const parent = this.oldtip.parent;
        this.finalize(this.oldtip, this.lineNo - 1);
        if (!parent) break;
        this.oldtip = parent;
      }
      this.allClosed = true;
    }
  }

  depth(b: Block): number {
    let d = 0;
    for (let p = b.parent; p; p = p.parent) d++;
    return d;
  }

  /** Continues an open block on this line: 0 matched, 1 not matched, 2 the line is used up (a closing fence). */
  continueBlock(b: Block): 0 | 1 | 2 {
    switch (b.type) {
      case 'blockquote':
        if (!this.indented && this.line[this.nextNonspace] === '>') {
          this.advanceNextNonspace();
          this.advanceOffset(1, false);
          if (isSpaceOrTab(this.line[this.offset])) this.advanceOffset(1, true);
          return 0;
        }
        return 1;
      case 'item':
      case 'footnoteDef': {
        const width = b.type === 'item' ? (b.list as ListData).markerOffset + (b.list as ListData).padding : 4;
        if (this.blank) {
          // A list item can begin with at most one blank line; one with only a task marker on its first line began with
          // one, as pulldown-cmark reads it (fix round 3 r3: the preview kept `- [ ] ⏎⏎  para` open).
          if (b.type === 'item' && !b.children.length) return 1;
          this.advanceNextNonspace();
          return 0;
        }
        if (this.indent >= width) {
          this.advanceOffset(width, true);
          return 0;
        }
        return 1;
      }
      case 'codeBlock':
        if (b.fenced) {
          const m = this.indent <= 3 && this.line[this.nextNonspace] === b.fenceChar ? RE_CLOSE_FENCE.exec(this.line.slice(this.nextNonspace)) : null;
          if (m && m[0].length >= (b.fenceLength ?? 3)) {
            b.endLine = this.lineNo;
            this.finalize(b, this.lineNo);
            return 2;
          }
          let i = b.fenceOffset ?? 0;
          while (i > 0 && isSpaceOrTab(this.line[this.offset])) {
            this.advanceOffset(1, true);
            i--;
          }
          return 0;
        }
        if (this.indent >= CODE_INDENT) {
          this.advanceOffset(CODE_INDENT, true);
          return 0;
        }
        if (this.blank) {
          this.advanceNextNonspace();
          return 0;
        }
        return 1;
      case 'htmlBlock':
        return this.blank && (b.htmlType === 6 || b.htmlType === 7) ? 1 : 0;
      case 'paragraph':
      case 'table':
        return this.blank ? 1 : 0;
      case 'list':
      case 'document':
        return 0;
      default:
        return 1;
    }
  }

  /** Whether the rest of this line would start a block that ends a table (GFM: a table ends at a blank line or a block). */
  startsBlock(s: string): boolean {
    return RE_HR.test(s) || RE_ATX.test(s) || RE_FENCE.test(s) || s.startsWith('>') || (s.startsWith('<') && HTML_OPEN.slice(1, 7).some((r) => r.test(s)));
  }

  incorporate(src: SrcLine) {
    this.lineNo += 1;
    this.line = src.text;
    this.lineAt = src.at;
    this.offset = 0;
    this.column = 0;
    this.blank = false;
    this.partialTab = false;
    this.oldtip = this.tip;
    let container = this.doc;
    let allMatched = true;
    let last: Block | undefined;
    while ((last = container.children[container.children.length - 1]) && last.open) {
      container = last;
      this.findNextNonspace();
      const r = this.continueBlock(container);
      if (r === 2) return;
      if (r === 1) {
        allMatched = false;
        container = container.parent as Block;
        break;
      }
      if (container.type === 'blockquote') container.endLine = this.lineNo;
    }
    this.allClosed = container === this.oldtip;
    this.lastMatched = container;
    let leaf = container.type !== 'paragraph' && acceptsLines(container.type);
    // A table ends where a block starts.
    if (container.type === 'table' && allMatched) {
      this.findNextNonspace();
      if (!this.indented && this.startsBlock(this.line.slice(this.nextNonspace))) {
        this.finalize(container, this.lineNo - 1);
        container = container.parent as Block;
        this.lastMatched = container;
        this.oldtip = container;
        leaf = false;
      }
    }
    while (!leaf) {
      this.findNextNonspace();
      if (this.depth(container) >= MAX_NEST) {
        this.advanceNextNonspace();
        break;
      }
      const r = this.blockStart(container, allMatched);
      if (r === 0) {
        this.advanceNextNonspace();
        break;
      }
      container = this.tip;
      if (r === 2) leaf = true;
    }
    if (!this.allClosed && !this.blank && this.tip.type === 'paragraph') {
      // Lazy continuation of a paragraph.
      this.tip.lines.push(this.restTrimmed());
      this.touch(this.tip);
      return;
    }
    this.closeUnmatched();
    const t = container.type;
    if (acceptsLines(t)) {
      if (t === 'table') {
        container.rows?.push(splitRow(this.rest().text, this.rest().at));
        this.touch(container);
      } else if (t === 'paragraph') {
        if (this.maybeTable(container)) return;
        container.lines.push(this.restTrimmed());
        this.touch(container);
      } else if (container.fenced && container.startLine === this.lineNo) {
        // The opening fence line holds the info string, not code.
        this.touch(container);
      } else {
        container.lines.push(this.rest());
        if (!this.blank) this.touch(container);
        if (t === 'htmlBlock' && (container.htmlType ?? 0) >= 1 && (container.htmlType ?? 0) <= 5 && HTML_CLOSE[container.htmlType ?? 0].test(this.line.slice(this.offset))) {
          this.finalize(container, this.lineNo);
        }
      }
    } else if (this.offset < this.line.length && !this.blank) {
      const p = this.addChild('paragraph');
      this.advanceNextNonspace();
      if (this.maybeTable(p)) return;
      p.lines.push(this.restTrimmed());
      this.touch(p);
    }
  }

  /** The rest of the line as paragraph text (its leading white space is not text). */
  restTrimmed(): SrcLine {
    const r = this.rest();
    const lead = /^[ \t]*/.exec(r.text)?.[0].length ?? 0;
    return { text: r.text.slice(lead), at: r.at < 0 ? -1 : r.at + lead };
  }

  /** A line put something in `b`: it and the blocks around it reach this line. */
  touch(b: Block) {
    for (let p: Block | null = b; p; p = p.parent) p.endLine = Math.max(p.endLine, this.lineNo);
  }

  /**
   * GFM table (pulldown's rules): a paragraph's first line with pipes followed by a delimiter row with as many columns
   * becomes the table's header; a line that starts with `|` and is followed by such a row also ends a paragraph and
   * starts a table. `p` is the paragraph this line goes to; returns true when the line was used by a table.
   */
  maybeTable(p: Block): boolean {
    const r = this.restTrimmed();
    if (p.lines.length === 1 && p.endLine === this.lineNo - 1) {
      // This line may be the delimiter row under the paragraph's first line.
      const head = p.lines[0];
      const cols = delimiterCols(r.text);
      if (cols && /(?<!\\)\|/.test(head.text) && headerCols(head.text) === cols) {
        p.type = 'table';
        p.cols = cols;
        p.rows = [splitRow(head.text, head.at)];
        p.lines = [];
        this.touch(p);
        return true;
      }
    }
    if (p.lines.length >= 1 && r.text.startsWith('|')) {
      const next = this.lines[this.lineNo];
      if (next && delimiterCols(this.stripLike(next.text)) === headerCols(r.text) && headerCols(r.text) > 0) {
        // The paragraph ends here; this line opens a table.
        this.finalize(p, this.lineNo - 1);
        const t = this.addChild('paragraph');
        t.lines.push(r);
        this.touch(t);
        return true;
      }
    }
    return false;
  }

  /** A following line with the same container prefixes as this one taken off (a quote's `>` markers, an item's indent). */
  stripLike(text: string): string {
    let s = text;
    for (let b: Block | null = this.tip; b; b = b.parent) {
      if (b.type === 'blockquote') s = s.replace(/^ {0,3}> ?/, '');
    }
    return s.trimStart();
  }

  /** Tries the block starts at the current position: 0 none, 1 a container, 2 a leaf. */
  blockStart(container: Block, allMatched: boolean): 0 | 1 | 2 {
    const s = this.line.slice(this.nextNonspace);
    const interrupting = container.type === 'paragraph';
    const c = s[0];
    if (!this.indented) {
      // Footnote definition.
      const fn = RE_FOOTNOTE_DEF.exec(s);
      if (fn) {
        this.advanceNextNonspace();
        this.advanceOffset(fn[0].length, false);
        this.closeUnmatched();
        const b = this.addChild('footnoteDef');
        b.label = fn[1].toLowerCase();
        this.footnotes.add(b.label);
        return 1;
      }
      if (c === '>') {
        this.advanceNextNonspace();
        this.advanceOffset(1, false);
        if (isSpaceOrTab(this.line[this.offset])) this.advanceOffset(1, true);
        this.closeUnmatched();
        const b = this.addChild('blockquote');
        b.alert = null;
        const tag = RE_ALERT.exec(this.line.slice(this.offset));
        if (tag) {
          b.alert = tag[1].toLowerCase() as AlertKind;
          this.offset = this.line.length;
          this.column = this.offset;
          return 2;
        }
        return 1;
      }
      if (c === '#' && RE_ATX.test(s)) {
        const m = RE_ATX.exec(s) as RegExpExecArray;
        this.advanceNextNonspace();
        this.advanceOffset(m[0].length, false);
        this.closeUnmatched();
        const h = this.addChild('heading');
        h.level = m[0].trim().length;
        const raw = this.line.slice(this.offset);
        const text = raw.replace(/^[ \t]*#+[ \t]*$/, '').replace(/[ \t]+#+[ \t]*$/, '');
        const lead = /^[ \t]*/.exec(text)?.[0].length ?? 0;
        h.lines = [{ text: text.slice(lead).replace(/[ \t]+$/, ''), at: this.lineAt + this.offset + lead }];
        this.offset = this.line.length;
        this.touch(h);
        return 2;
      }
      const fence = RE_FENCE.exec(s);
      if (fence) {
        const len = fence[0].length;
        this.closeUnmatched();
        const b = this.addChild('codeBlock');
        b.fenced = true;
        b.fenceLength = len;
        b.fenceChar = fence[0][0];
        b.fenceOffset = this.indent;
        this.advanceNextNonspace();
        this.advanceOffset(len, false);
        b.info = this.line.slice(this.offset).trim().replace(/\\([!-/:-@[-`{-~])/g, '$1');
        this.offset = this.line.length;
        this.touch(b);
        return 2;
      }
      if (c === '<') {
        for (let type = 1; type <= 7; type++) {
          if (!HTML_OPEN[type].test(s)) continue;
          if (type === 7 && (interrupting || (!this.allClosed && !this.blank && this.tip.type === 'paragraph'))) break;
          this.closeUnmatched();
          const b = this.addChild('htmlBlock');
          b.htmlType = type;
          return 2;
        }
      }
      if (interrupting && allMatched && RE_SETEXT.test(s)) {
        this.closeUnmatched();
        const p = container;
        stripRefDefs(p, this.refs);
        if (p.lines.length) {
          p.type = 'heading';
          p.level = s[0] === '=' ? 1 : 2;
          const lastLine = p.lines[p.lines.length - 1];
          lastLine.text = lastLine.text.replace(/[ \t]+$/, '');
          p.endLine = this.lineNo;
          this.offset = this.line.length;
          this.finalize(p, this.lineNo);
          return 2;
        }
      }
      if (RE_HR.test(s)) {
        this.closeUnmatched();
        const b = this.addChild('thematicBreak');
        this.touch(b);
        this.offset = this.line.length;
        return 2;
      }
    }
    if (!this.indented || container.type === 'list') {
      const data = this.listMarker(container);
      if (data) {
        this.closeUnmatched();
        const tip = this.tip;
        if (tip.type !== 'list' || !listsMatch(tip.list as ListData, data)) {
          const l = this.addChild('list');
          l.list = data;
        }
        const item = this.addChild('item');
        item.list = data;
        this.touch(item);
        // A task marker (`[ ]`, `[x]`) at the start of the item's first line; the rest of the line is its text.
        const m = /^ {0,3}\[([ \txX])\](?=[ \t]|$)/.exec(this.line.slice(this.offset));
        if (m && !this.blank) {
          item.task = m[1] === 'x' || m[1] === 'X';
          this.advanceOffset(m[0].length, false);
          this.findNextNonspace();
          if (this.blank) {
            item.taskAlone = true;
            return 1;
          }
          this.advanceNextNonspace();
          this.addChild('paragraph');
          return 2;
        }
        return 1;
      }
    }
    if (this.indented && this.tip.type !== 'paragraph' && !this.blank) {
      this.advanceOffset(CODE_INDENT, true);
      this.closeUnmatched();
      const b = this.addChild('codeBlock');
      b.fenced = false;
      return 2;
    }
    return 0;
  }

  listMarker(container: Block): ListData | null {
    if (this.indent >= 4) return null;
    const s = this.line.slice(this.nextNonspace);
    let m: RegExpExecArray | null;
    let data: ListData;
    const interrupting = container.type === 'paragraph';
    if ((m = RE_BULLET.exec(s))) data = { ordered: false, bulletChar: m[0], delimiter: '', start: 0, markerOffset: this.indent, padding: 0 };
    else if ((m = RE_ORDERED.exec(s)) && (!interrupting || Number(m[1]) === 1))
      data = { ordered: true, bulletChar: '', delimiter: m[2], start: Number(m[1]), markerOffset: this.indent, padding: 0 };
    else return null;
    const next = this.line[this.nextNonspace + m[0].length];
    if (!(next === undefined || next === '\t' || next === ' ')) return null;
    if (interrupting && isBlankText(this.line.slice(this.nextNonspace + m[0].length))) return null;
    this.advanceNextNonspace();
    this.advanceOffset(m[0].length, true);
    const startCol = this.column;
    const startOff = this.offset;
    do {
      this.advanceOffset(1, true);
    } while (this.column - startCol < 5 && isSpaceOrTab(this.line[this.offset]));
    const blankItem = this.line[this.offset] === undefined;
    const spaces = this.column - startCol;
    if (spaces >= 5 || spaces < 1 || blankItem) {
      data.padding = m[0].length + 1;
      this.column = startCol;
      this.offset = startOff;
      this.partialTab = false;
      if (isSpaceOrTab(this.line[this.offset])) this.advanceOffset(1, true);
    } else data.padding = m[0].length + spaces;
    return data;
  }

  finalize(b: Block, line: number) {
    if (!b.open) return;
    b.open = false;
    void line;
    if (b.type === 'paragraph') {
      stripRefDefs(b, this.refs);
      const lastLine = b.lines[b.lines.length - 1];
      if (lastLine) lastLine.text = lastLine.text.replace(/[ \t]+$/, '');
    } else if (b.type === 'codeBlock' && !b.fenced) {
      while (b.lines.length && isBlankText(b.lines[b.lines.length - 1].text)) b.lines.pop();
    } else if (b.type === 'list') {
      b.tight = true;
      const items = b.children;
      for (let i = 0; i < items.length && b.tight; i++) {
        const it = items[i];
        if (i + 1 < items.length && items[i + 1].startLine > it.endLine + 1) b.tight = false;
        const kids = it.children;
        for (let j = 0; j + 1 < kids.length; j++) if (kids[j + 1].startLine > kids[j].endLine + 1) b.tight = false;
      }
    }
    if (this.tip === b) this.tip = b.parent ?? this.doc;
  }
}

const listsMatch = (a: ListData, b: ListData) => a.ordered === b.ordered && a.delimiter === b.delimiter && a.bulletChar === b.bulletChar;

/** Link reference definitions at the start of a paragraph: recorded and taken out of its text. */
function stripRefDefs(p: Block, refs: Map<string, { dest: string; title: string }>) {
  for (;;) {
    if (!p.lines.length || !p.lines[0].text.startsWith('[')) return;
    const text = p.lines.map((l) => l.text).join('\n');
    const r = parseRefDef(text);
    if (!r) return;
    if (!refs.has(r.label)) refs.set(r.label, { dest: r.dest, title: r.title });
    // Drop the lines the definition used.
    const used = text.slice(0, r.length).split('\n').length - (text[r.length - 1] === '\n' ? 1 : 0);
    p.lines = p.lines.slice(used);
  }
}

export const normLabel = (s: string) => s.trim().replace(/[ \t\r\n]+/g, ' ').toLowerCase().toUpperCase();

/** `[label]: dest "title"` at the start of `s`: the definition and the length it used (up to its line end). */
function parseRefDef(s: string): { label: string; dest: string; title: string; length: number } | null {
  const lab = scanLinkLabel(s, 0);
  if (!lab || s[lab.end] !== ':' || lab.label.startsWith('^')) return null;
  let i = lab.end + 1;
  i = skipSpaceNl(s, i);
  const d = scanDest(s, i);
  if (!d) return null;
  if (d.dest === '' && s[i] !== '<') return null;
  i = d.end;
  const beforeTitle = i;
  let j = skipSpaceNl(s, i);
  let title = '';
  const t = j > beforeTitle ? scanTitle(s, j) : null;
  if (t) {
    const after = /^[ \t]*(?:\n|$)/.exec(s.slice(t.end));
    if (after) {
      title = t.title;
      j = t.end + after[0].length;
      return { label: normLabel(lab.label), dest: d.dest, title, length: j };
    }
  }
  const after = /^[ \t]*(?:\n|$)/.exec(s.slice(beforeTitle));
  if (!after) return null;
  return { label: normLabel(lab.label), dest: d.dest, title, length: beforeTitle + after[0].length };
}

function skipSpaceNl(s: string, i: number): number {
  let j = i;
  let nl = false;
  while (j < s.length && (s[j] === ' ' || s[j] === '\t' || (s[j] === '\n' && !nl))) {
    if (s[j] === '\n') nl = true;
    j++;
  }
  return j;
}

/** A link label `[…]` at `i` (no unescaped brackets inside, at most 999 characters). */
function scanLinkLabel(s: string, i: number): { label: string; end: number } | null {
  if (s[i] !== '[') return null;
  let j = i + 1;
  while (j < s.length && j - i <= 1000) {
    const c = s[j];
    if (c === '\\' && isAsciiPunct(s[j + 1])) {
      j += 2;
      continue;
    }
    if (c === '[') return null;
    if (c === ']') {
      const label = s.slice(i + 1, j);
      if (!label.trim()) return null;
      return { label, end: j + 1 };
    }
    j++;
  }
  return null;
}

const unescape = (s: string) =>
  s.replace(/\\([!-/:-@[-`{-~])|&(?:#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g, (m, esc: string | undefined) => {
    if (esc) return esc;
    return scanEntity(m, 0)?.v ?? m;
  });

/** A link destination at `i`: `<…>` or a run without spaces or control characters, parentheses balanced. */
function scanDest(s: string, i: number): { dest: string; end: number } | null {
  if (s[i] === '<') {
    let j = i + 1;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\' && isAsciiPunct(s[j + 1])) {
        j += 2;
        continue;
      }
      if (c === '\n' || c === '<') return null;
      if (c === '>') return { dest: unescape(s.slice(i + 1, j)), end: j + 1 };
      j++;
    }
    return null;
  }
  let depth = 0;
  let j = i;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\' && isAsciiPunct(s[j + 1])) {
      j += 2;
      continue;
    }
    if (c <= ' ' || c === '\u007f') break;
    if (c === '(') {
      depth++;
      if (depth > 32) return null;
    } else if (c === ')') {
      if (depth === 0) break;
      depth--;
    }
    j++;
  }
  if (depth !== 0) return null;
  return { dest: unescape(s.slice(i, j)), end: j };
}

function scanTitle(s: string, i: number): { title: string; end: number } | null {
  const open = s[i];
  const close = open === '(' ? ')' : open;
  if (open !== '"' && open !== "'" && open !== '(') return null;
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\' && isAsciiPunct(s[j + 1])) {
      j += 2;
      continue;
    }
    if (open === '(' && c === '(') return null;
    if (c === close) return { title: unescape(s.slice(i + 1, j)), end: j + 1 };
    if (c === '\n' && s[j + 1] === '\n') return null;
    j++;
  }
  return null;
}

// ───────────────────────────────────────────────────────────────────────────── inlines

type Inl =
  | { k: 'text'; s: number; e: number; v?: string }
  // `s`: where the break starts (its trailing spaces or backslash), so a link or inline HTML that ends before it keeps
  // it after (`tokenAt`; fix round 3 r2).
  | { k: 'soft'; s: number }
  | { k: 'hard'; s: number }
  | { k: 'delim'; ch: string; count: number; run: number; open: boolean; close: boolean; s: number }
  | { k: 'math'; open: boolean; close: boolean; ctx: number; s: number }
  | { k: 'tick'; count: number; esc: boolean; s: number }
  | { k: 'lt'; s: number }
  | { k: 'img'; s: number }
  | { k: 'lopen'; s: number }
  | { k: 'lclose'; s: number }
  // resolved
  | { k: 'code'; v: string }
  | { k: 'imath'; v: string; display: boolean }
  | { k: 'html'; v: string }
  | { k: 'fnref'; label: string }
  | { k: 'node'; tag: MdTag; kids: Inl[] };

interface InlineSrc {
  /** The block's text, its lines joined by `\n`. */
  s: string;
  /** Source offset of each line's start in `s`: [index in s, source offset or -1]. */
  map: [number, number][];
}

function srcOffset(src: InlineSrc, i: number): number | null {
  let lo = 0;
  for (let k = 0; k < src.map.length; k++) if (src.map[k][0] <= i) lo = k;
  const [start, at] = src.map[lo];
  return at < 0 ? null : at + (i - start);
}

class InlineParser {
  constructor(
    private readonly src: InlineSrc,
    private readonly refs: Map<string, { dest: string; title: string }>,
    private readonly footnotes: Set<string>,
    private readonly inTable: boolean,
  ) {}

  /** Splits the text into runs and delimiters, as pulldown's first pass does. */
  tokenize(): Inl[] {
    const s = this.src.s;
    const out: Inl[] = [];
    let begin = 0;
    let lineStart = 0;
    const braces: number[] = [];
    let nextCtx = 0;
    const flush = (end: number) => {
      if (end > begin) out.push({ k: 'text', s: begin, e: end });
    };
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '\n') {
        let back = 0;
        while (s[i - 1 - back] === '\\') back++;
        if (back % 2 === 1) {
          flush(i - 1);
          out.push({ k: 'hard', s: i - 1 });
        } else {
          let ws = 0;
          while (s[i - 1 - ws] === ' ' || s[i - 1 - ws] === '\t') ws++;
          flush(i - ws);
          out.push(ws >= 2 ? { k: 'hard', s: i - ws } : { k: 'soft', s: i - ws });
        }
        i++;
        begin = i;
        lineStart = i;
        continue;
      }
      if (c === '\\') {
        if (isAsciiPunct(s[i + 1])) {
          flush(i);
          if (s[i + 1] === '`') {
            let n = 1;
            while (s[i + 1 + n] === '`') n++;
            out.push({ k: 'tick', count: n, esc: true, s: i + 1 });
            i += 1 + n;
            begin = i;
            continue;
          }
          if (s[i + 1] === '|' && this.inTable) {
            begin = i + 1;
            i += 2;
            continue;
          }
          begin = i + 1;
          i += 2;
          continue;
        }
        i++;
        continue;
      }
      if (c === '*' || c === '_' || c === '~') {
        let n = 1;
        while (s[i + n] === c) n++;
        const line = s.slice(lineStart);
        const ix = i - lineStart;
        const open = canOpen(line, ix, n);
        const close = canClose(line, ix, n);
        const valid = c !== '~' || n <= 2;
        if ((open || close) && valid) {
          flush(i);
          out.push({ k: 'delim', ch: c, count: n, run: n, open, close, s: i });
          begin = i + n;
        }
        i += n;
        continue;
      }
      if (c === '$') {
        const open = s[i + 1] !== undefined && !/[ \t\n\r\f\v]/.test(s[i + 1]);
        const close = i > lineStart && !/[ \t\n\r\f\v]/.test(s[i - 1]);
        if (!braces.length) braces.push(-1);
        flush(i);
        out.push({ k: 'math', open, close, ctx: braces[braces.length - 1], s: i });
        i++;
        begin = i;
        continue;
      }
      if (c === '{') {
        if (braces.length) braces.push(nextCtx++);
        i++;
        continue;
      }
      if (c === '}') {
        if (braces.length === 1) braces[0] -= 1;
        else if (braces.length > 1) braces.pop();
        i++;
        continue;
      }
      if (c === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        flush(i);
        out.push({ k: 'tick', count: n, esc: false, s: i });
        i += n;
        begin = i;
        continue;
      }
      if (c === '<' && s[i + 1] !== '\\') {
        flush(i);
        out.push({ k: 'lt', s: i });
        i++;
        begin = i;
        continue;
      }
      if (c === '!' && s[i + 1] === '[') {
        flush(i);
        out.push({ k: 'img', s: i });
        i += 2;
        begin = i;
        continue;
      }
      if (c === '[') {
        flush(i);
        out.push({ k: 'lopen', s: i });
        i++;
        begin = i;
        continue;
      }
      if (c === ']') {
        flush(i);
        out.push({ k: 'lclose', s: i });
        i++;
        begin = i;
        continue;
      }
      if (c === '&') {
        const ent = scanEntity(s, i);
        if (ent) {
          flush(i);
          out.push({ k: 'text', s: i, e: i + ent.n, v: ent.v });
          i += ent.n;
          begin = i;
          continue;
        }
      }
      i++;
    }
    flush(s.length);
    return out;
  }

  /** Source position just after a token (or the next token's start). */
  endOf(toks: Inl[], k: number): number {
    const t = toks[k];
    switch (t.k) {
      case 'text':
        return t.e;
      case 'delim':
        return t.s + t.count;
      case 'tick':
        return t.s + t.count;
      case 'img':
        return t.s + 2;
      case 'math':
      case 'lt':
      case 'lopen':
      case 'lclose':
        return t.s + 1;
      default:
        return -1;
    }
  }

  /** Index of the first token at or after source position `pos` (tokens before it are inside a span). */
  tokenAt(toks: Inl[], from: number, pos: number): number {
    let k = from;
    while (k < toks.length) {
      const st = startOf(toks[k]);
      if (st >= pos) break;
      const end = this.endOf(toks, k);
      if (end > pos && toks[k].k === 'text') {
        // A text run that the span ends inside: keep its tail.
        const t = toks[k] as { k: 'text'; s: number; e: number; v?: string };
        if (t.v === undefined) toks[k] = { k: 'text', s: pos, e: t.e };
        break;
      }
      k++;
    }
    return k;
  }

  parse(): Inl[] {
    const toks = this.tokenize();
    this.pass1(toks);
    return this.emphasis(toks);
  }

  pass1(toks: Inl[]) {
    const s = this.src.s;
    const linkStack: { tok: Inl; img: boolean; disabled: boolean }[] = [];
    const wikiStack: { tok: Inl; img: boolean; disabled: boolean }[] = [];
    let k = 0;
    const toText = (i: number, from: number, to: number) => {
      toks[i] = { k: 'text', s: from, e: to };
    };
    while (k < toks.length) {
      const t = toks[k];
      if (t.k === 'lt') {
        const auto = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\x00-\x20]*)>/.exec(s.slice(t.s));
        const mail = auto ? null : /^<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/.exec(s.slice(t.s));
        const m = auto ?? mail;
        if (m) {
          const end = t.s + m[0].length;
          const j = this.tokenAt(toks, k + 1, end);
          const node: Inl = { k: 'node', tag: { k: 'link', dest: auto ? m[1] : m[1], wiki: false }, kids: [{ k: 'text', s: t.s + 1, e: end - 1 }] };
          toks.splice(k, j - k, node);
          k++;
          continue;
        }
        const h = RE_HTML_TAG.exec(s.slice(t.s));
        if (h) {
          const end = t.s + h[0].length;
          const j = this.tokenAt(toks, k + 1, end);
          toks.splice(k, j - k, { k: 'html', v: h[0] });
          k++;
          continue;
        }
        toText(k, t.s, t.s + 1);
        k++;
        continue;
      }
      if (t.k === 'math') {
        if (!t.open) {
          toText(k, t.s, t.s + 1);
          k++;
          continue;
        }
        const display = toks[k + 1]?.k === 'math' && (toks[k + 1] as { s: number }).s === t.s + 1;
        let j = k + (display ? 2 : 1);
        let found = -1;
        for (; j < toks.length; j++) {
          const d = toks[j];
          if (d.k !== 'math' || d.ctx !== t.ctx) continue;
          const dDisplay = toks[j + 1]?.k === 'math' && (toks[j + 1] as { s: number }).s === d.s + 1;
          if ((!display && d.close) || (display && dDisplay)) found = j;
          break;
        }
        if (found < 0) {
          toText(k, t.s, t.s + 1);
          k++;
          continue;
        }
        const closer = toks[found] as { s: number };
        const endDisplay = display && toks[found + 1]?.k === 'math' && (toks[found + 1] as { s: number }).s === closer.s + 1;
        const isDisplay = display && endDisplay;
        const from = t.s + (isDisplay ? 2 : 1);
        const to = closer.s;
        if (!isDisplay && from === to) {
          toText(k, t.s, t.s + 1);
          k++;
          continue;
        }
        let body = s.slice(from, to);
        if (this.inTable) body = body.replace(/\\\|/g, '|');
        const last = isDisplay ? found + 1 : found;
        toks.splice(k, last - k + 1, { k: 'imath', v: body, display: isDisplay });
        k++;
        continue;
      }
      if (t.k === 'tick') {
        let want = t.count - (t.esc ? 1 : 0);
        if (want === 0) {
          toText(k, t.s, t.s + t.count);
          k++;
          continue;
        }
        const from = t.s + (t.esc ? 1 : 0) + (t.count - (t.esc ? 1 : 0)) - want;
        let found = -1;
        for (let j = k + 1; j < toks.length; j++) {
          const d = toks[j];
          if (d.k === 'tick' && d.count === want && !d.esc) {
            found = j;
            break;
          }
          if (d.k === 'tick' && d.esc && d.count - 1 === want) {
            // A backslash inside a code span is literal: the run after it closes the span.
            found = j;
            break;
          }
        }
        if (found < 0) {
          toText(k, t.s, t.s + t.count);
          k++;
          continue;
        }
        const closer = toks[found] as { s: number; esc: boolean };
        const codeFrom = t.s + t.count;
        const codeTo = closer.esc ? closer.s - 1 : closer.s;
        let body = s.slice(codeFrom, codeTo).replace(/\n/g, ' ');
        if (this.inTable) body = body.replace(/\\\|/g, '|');
        if (body.length > 2 && body.startsWith(' ') && body.endsWith(' ') && body.trim()) body = body.slice(1, -1);
        void from;
        want = 0;
        toks.splice(k, found - k + 1, { k: 'code', v: body });
        if (closer.esc) toks.splice(k + 1, 0);
        k++;
        continue;
      }
      if (t.k === 'lopen' || t.k === 'img') {
        const doubled = toks[k + 1]?.k === 'lopen';
        const el = { tok: t, img: t.k === 'img', disabled: false };
        if (doubled) wikiStack.push({ ...el });
        linkStack.push(el);
        k++;
        continue;
      }
      if (t.k === 'lclose') {
        const tos = linkStack.pop();
        if (toks[k + 1]?.k === 'lclose') {
          const done = this.wikilink(toks, k, wikiStack, linkStack);
          if (done >= 0) {
            k = done + 1;
            continue;
          }
        }
        if (!tos || tos.disabled) {
          toText(k, t.s, t.s + 1);
          k++;
          continue;
        }
        const oi = toks.indexOf(tos.tok);
        const r = this.link(toks, oi, k, tos.img);
        if (r < 0) {
          toText(k, t.s, t.s + 1);
          k++;
          continue;
        }
        if (r === -2) continue;
        if (!tos.img) for (const el of linkStack) if (!el.img) el.disabled = true;
        if (!tos.img) for (const el of wikiStack) if (!el.img) el.disabled = true;
        k = oi + 1;
        continue;
      }
      k++;
    }
    // Openers that found no closer are text.
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.k === 'lopen' || t.k === 'lclose') toks[i] = { k: 'text', s: t.s, e: t.s + 1 };
      else if (t.k === 'img') toks[i] = { k: 'text', s: t.s, e: t.s + 2 };
    }
  }

  /** `[[target]]`, `[[target|label]]`, `![[image]]` closing at `ci` (this `]` and the next). */
  wikilink(toks: Inl[], ci: number, wikiStack: { tok: Inl; img: boolean; disabled: boolean }[], linkStack: { tok: Inl; img: boolean; disabled: boolean }[]): number {
    const s = this.src.s;
    const tos = wikiStack.pop();
    if (!tos || tos.disabled) return -1;
    const oi = toks.indexOf(tos.tok);
    if (oi < 0 || oi + 2 > ci) return -1;
    const bodyStart = (tos.tok as { s: number }).s + (tos.img ? 3 : 2);
    const bodyEnd = (toks[ci] as { s: number }).s;
    if (bodyEnd <= bodyStart) return -1;
    const body = s.slice(bodyStart, bodyEnd);
    const pipe = body.indexOf('|');
    let target: string;
    let kids: Inl[];
    if (pipe >= 0) {
      target = body.slice(0, pipe);
      if (!target) return -1;
      const from = bodyStart + pipe + 1;
      const inner = toks.slice(oi + 2, ci);
      const at = this.tokenAt(inner, 0, from);
      kids = from >= bodyEnd ? [] : inner.slice(at);
    } else {
      target = body;
      kids = [{ k: 'text', s: bodyStart, e: bodyEnd }];
    }
    const node: Inl = { k: 'node', tag: tos.img ? { k: 'image', dest: target } : { k: 'link', dest: target, wiki: true, pothole: pipe >= 0 }, kids: tos.img ? kids : this.emphasisKids(kids) };
    toks.splice(oi, ci + 2 - oi, node);
    for (const el of linkStack) if (!el.img) el.disabled = true;
    wikiStack.length = 0;
    for (let i = linkStack.length - 1; i >= 0; i--) if (toks.indexOf(linkStack[i].tok) < 0) linkStack.splice(i, 1);
    return oi;
  }

  emphasisKids(kids: Inl[]): Inl[] {
    return kids;
  }

  /** A link or image from the opener at `oi` to the `]` at `ci`; returns -1 when it is not one. */
  link(toks: Inl[], oi: number, ci: number, img: boolean): number {
    const s = this.src.s;
    const opener = toks[oi] as { s: number };
    const closeAt = (toks[ci] as { s: number }).s;
    const labelStart = opener.s + (img ? 2 : 1);
    // Inline link: `(dest "title")`.
    if (s[closeAt + 1] === '(') {
      let i = skipSpaceNl(s, closeAt + 2);
      const d = s[i] === ')' ? { dest: '', end: i } : scanDest(s, i);
      if (d) {
        i = d.end;
        const j = skipSpaceNl(s, i);
        let ok = true;
        let end = j;
        if (s[j] !== ')') {
          const t = j > i ? scanTitle(s, j) : null;
          if (!t) ok = false;
          else {
            end = skipSpaceNl(s, t.end);
            if (s[end] !== ')') ok = false;
          }
        }
        if (ok) {
          const after = end + 1;
          const tail = this.tokenAt(toks, ci + 1, after);
          const kids = toks.slice(oi + 1, ci);
          const node: Inl = { k: 'node', tag: img ? { k: 'image', dest: d.dest } : { k: 'link', dest: d.dest, wiki: false }, kids };
          toks.splice(oi, tail - oi, node);
          return oi;
        }
      }
    }
    // Reference links: `[text][label]`, `[text][]`, `[text]`.
    const full = scanLinkLabel(s, closeAt + 1);
    let label: string | null = null;
    let after = closeAt + 1;
    if (full) {
      label = full.label;
      after = full.end;
    } else if (s.slice(closeAt + 1, closeAt + 3) === '[]') {
      label = s.slice(labelStart, closeAt);
      after = closeAt + 3;
    } else {
      label = s.slice(labelStart, closeAt);
    }
    if (!full && label.startsWith('^') && !img) {
      const fl = label.slice(1).toLowerCase();
      if (this.footnotes.has(fl)) {
        toks.splice(oi, ci + 1 - oi, { k: 'fnref', label: label.slice(1) });
        return oi;
      }
    }
    const def = label !== null ? this.refs.get(normLabel(label)) : undefined;
    if (!def) return -1;
    const tail = this.tokenAt(toks, ci + 1, after);
    const kids = toks.slice(oi + 1, ci);
    toks.splice(oi, tail - oi, { k: 'node', tag: img ? { k: 'image', dest: def.dest } : { k: 'link', dest: def.dest, wiki: false }, kids });
    return oi;
  }

  /** Emphasis, strong and strikethrough over a run of tokens (pulldown's second pass), recursively inside links. */
  emphasis(toks: Inl[]): Inl[] {
    type El = { idx: number; count: number; run: number; ch: string; both: boolean };
    const stack: El[] = [];
    const lower: number[] = Array.from({ length: 9 }, () => 0);
    const lb = (ch: string, run: number, both: boolean) => {
      if (ch === '_') return both ? lower[6 + (run % 3)] : Math.min(lower[6 + (run % 3)], lower[0]);
      if (ch === '*') return both ? lower[2 + (run % 3)] : Math.min(lower[2 + (run % 3)], lower[1]);
      return lower[5];
    };
    const setLb = (ch: string, run: number, both: boolean, v: number) => {
      if (ch === '_') {
        lower[6 + (run % 3)] = v;
        if (!both) lower[0] = v;
      } else if (ch === '*') {
        lower[2 + (run % 3)] = v;
        if (!both) lower[1] = v;
      } else lower[5] = v;
    };
    const truncate = (n: number) => {
      stack.length = n;
      for (let i = 0; i < lower.length; i++) if (lower[i] > n) lower[i] = n;
    };
    // Work on a list where each delimiter character is its own slot, so matched parts wrap the right range.
    const seq: (Inl | { k: 'dch'; ch: string; s: number })[] = [];
    const runs: { at: number; t: Extract<Inl, { k: 'delim' }> }[] = [];
    for (const t of toks) {
      if (t.k === 'delim') {
        runs.push({ at: seq.length, t });
        for (let i = 0; i < t.count; i++) seq.push({ k: 'dch', ch: t.ch, s: t.s + i });
      } else if (t.k === 'node' && t.tag.k === 'link') seq.push({ ...t, kids: this.emphasis(t.kids) });
      else if (t.k === 'node' && t.tag.k === 'image') seq.push({ ...t, kids: this.emphasis(t.kids) });
      else seq.push(t);
    }
    // Matches: opener slots [a, a+n) with closer slots [b, b+n) become a span (n = 1 emphasis or strike, 2 strong).
    const spans: { a: number; b: number; n: number; ch: string }[] = [];
    for (const { at, t } of runs) {
      let count = t.count;
      let pos = at;
      const both = t.open && t.close;
      if (t.close) {
        while (count > 0) {
          const bound = Math.min(stack.length, lb(t.ch, t.run, both));
          let mi = -1;
          for (let i = stack.length - 1; i >= bound; i--) {
            const el = stack[i];
            if (t.ch === '~' && t.run !== el.run) continue;
            if (el.ch === t.ch && ((!both && !el.both) || (t.run + el.run) % 3 !== 0 || t.run % 3 === 0)) {
              mi = i;
              break;
            }
          }
          if (mi < 0) {
            setLb(t.ch, t.run, both, stack.length);
            break;
          }
          const el = stack[mi];
          truncate(mi);
          const n = Math.min(count, el.count);
          // Inside out, two at a time (strong) then one.
          let left = n;
          let oEnd = el.idx + el.count;
          let cStart = pos;
          while (left > 0) {
            const inc = t.ch === '~' ? (left >= 2 ? 2 : 1) : left >= 2 ? 2 : 1;
            spans.push({ a: oEnd - inc, b: cStart, n: inc, ch: t.ch });
            oEnd -= inc;
            cStart += inc;
            left -= inc;
          }
          if (el.count > n) stack.push({ idx: el.idx, count: el.count - n, run: el.run, ch: el.ch, both: el.both });
          count -= n;
          pos += n;
        }
      }
      if (count > 0 && t.open) stack.push({ idx: pos, count, run: t.run, ch: t.ch, both });
    }
    // Build the tree: unmatched delimiter slots are text.
    const used = new Set<number>();
    for (const sp of spans) for (let i = 0; i < sp.n; i++) {
      used.add(sp.a + i);
      used.add(sp.b + i);
    }
    const build = (from: number, to: number): Inl[] => {
      const out: Inl[] = [];
      let i = from;
      while (i < to) {
        const sp = spans.find((x) => x.a === i && x.b + x.n <= to);
        if (sp) {
          const tag: MdTag = sp.ch === '~' ? { k: 'strike' } : sp.n === 2 ? { k: 'strong' } : { k: 'emphasis' };
          out.push({ k: 'node', tag, kids: build(sp.a + sp.n, sp.b) });
          i = sp.b + sp.n;
          continue;
        }
        const x = seq[i];
        if (x.k === 'dch') out.push({ k: 'text', s: x.s, e: x.s + 1 });
        else out.push(x);
        i++;
      }
      return out;
    };
    // Outermost spans first: sort so that a span starting earlier (and longer) is found first.
    spans.sort((p, q) => p.a - q.a || q.b - p.b);
    return build(0, seq.length);
  }
}

function startOf(t: Inl): number {
  return 's' in t && typeof t.s === 'number' ? t.s : -1;
}

/** pulldown `delim_run_can_open` (line relative). */
function canOpen(line: string, ix: number, run: number): boolean {
  const next = charAt(line, ix + run);
  if (next === undefined || isWs(next)) return false;
  if (ix === 0) return true;
  const delim = line[ix];
  if (delim === '*' && !isPunct(next)) return true;
  if (delim === '~' && run > 1) return true;
  const prev = charBefore(line, ix) as string;
  if (delim === '~' && prev === '~' && !isPunct(next)) return true;
  return isWs(prev) || isPunct(prev);
}

/** pulldown `delim_run_can_close` (line relative). */
function canClose(line: string, ix: number, run: number): boolean {
  if (ix === 0) return false;
  const prev = charBefore(line, ix) as string;
  if (isWs(prev)) return false;
  const next = charAt(line, ix + run);
  if (next === undefined) return true;
  const delim = line[ix];
  if ((delim === '*' || (delim === '~' && run > 1)) && !isPunct(prev)) return true;
  if (delim === '~' && prev === '~') return true;
  return isWs(next) || isPunct(next);
}

// ───────────────────────────────────────────────────────────────────────────── events

function inlineSrc(lines: SrcLine[]): InlineSrc {
  let s = '';
  const map: [number, number][] = [];
  lines.forEach((l, k) => {
    if (k) s += '\n';
    map.push([s.length, l.at]);
    s += l.text;
  });
  return { s, map };
}

function emitInline(nodes: Inl[], src: InlineSrc, out: MdEvent[]) {
  for (const n of nodes) {
    switch (n.k) {
      case 'text': {
        const text = n.v ?? src.s.slice(n.s, n.e);
        if (text) out.push({ t: 'text', text, at: n.v === undefined ? srcOffset(src, n.s) : null });
        break;
      }
      case 'soft':
        out.push({ t: 'softBreak' });
        break;
      case 'hard':
        out.push({ t: 'hardBreak' });
        break;
      case 'code':
        out.push({ t: 'code', text: n.v });
        break;
      case 'imath':
        out.push(n.display ? { t: 'displayMath', text: n.v } : { t: 'inlineMath', text: n.v });
        break;
      case 'html':
        out.push({ t: 'inlineHtml', text: n.v });
        break;
      case 'fnref':
        out.push({ t: 'footnoteRef', label: n.label });
        break;
      case 'node':
        out.push({ t: 'start', tag: n.tag });
        emitInline(n.kids, src, out);
        out.push({ t: 'end', tag: n.tag });
        break;
      default: {
        // An opener or delimiter left over: its characters are text.
        const st = startOf(n);
        if (st >= 0) {
          const len = n.k === 'delim' ? n.count : n.k === 'tick' ? n.count : n.k === 'img' ? 2 : 1;
          out.push({ t: 'text', text: src.s.slice(st, st + len), at: srcOffset(src, st) });
        }
      }
    }
  }
}

function inlines(lines: SrcLine[], p: BlockParser, out: MdEvent[], inTable = false) {
  const src = inlineSrc(lines);
  if (!src.s) return;
  const nodes = new InlineParser(src, p.refs, p.footnotes, inTable).parse();
  emitInline(nodes, src, out);
}

function emitBlock(b: Block, p: BlockParser, out: MdEvent[], tight: boolean) {
  switch (b.type) {
    case 'document':
      for (const c of b.children) emitBlock(c, p, out, false);
      return;
    case 'metadata':
      out.push({ t: 'start', tag: { k: 'metadata' } });
      out.push({ t: 'text', text: b.lines.map((l) => l.text + '\n').join(''), at: null });
      out.push({ t: 'end', tag: { k: 'metadata' } });
      return;
    case 'paragraph':
      if (!b.lines.length) return;
      if (!tight) out.push({ t: 'start', tag: { k: 'paragraph' } });
      inlines(b.lines, p, out);
      if (!tight) out.push({ t: 'end', tag: { k: 'paragraph' } });
      return;
    case 'heading': {
      const tag: MdTag = { k: 'heading', level: b.level ?? 1 };
      out.push({ t: 'start', tag });
      inlines(b.lines.map((l, k) => (k ? { text: l.text.replace(/^[ \t]+/, ''), at: l.at } : l)), p, out);
      out.push({ t: 'end', tag });
      return;
    }
    case 'thematicBreak':
      out.push({ t: 'rule' });
      return;
    case 'codeBlock': {
      const tag: MdTag = { k: 'codeBlock', info: b.fenced ? (b.info ?? '') : null };
      out.push({ t: 'start', tag });
      const body = b.lines.map((l) => l.text + '\n').join('');
      if (body) out.push({ t: 'text', text: body, at: null });
      out.push({ t: 'end', tag });
      return;
    }
    case 'htmlBlock': {
      const tag: MdTag = { k: 'htmlBlock' };
      out.push({ t: 'start', tag });
      for (const l of b.lines) out.push({ t: 'html', text: l.text + '\n' });
      out.push({ t: 'end', tag });
      return;
    }
    case 'blockquote': {
      const tag: MdTag = { k: 'blockquote', alert: b.alert ?? null };
      out.push({ t: 'start', tag });
      for (const c of b.children) emitBlock(c, p, out, false);
      out.push({ t: 'end', tag });
      return;
    }
    case 'list': {
      const data = b.list as ListData;
      const tag: MdTag = { k: 'list', start: data.ordered ? data.start : null };
      out.push({ t: 'start', tag });
      for (const item of b.children) {
        const it: MdTag = { k: 'item' };
        out.push({ t: 'start', tag: it });
        let marker = item.task !== undefined && item.task !== null;
        if (marker && item.taskAlone) {
          // A first line with only the task marker: pulldown-cmark adds the marker to the item before its first block,
          // so the item is a task before an empty first block is read as its text (fix round 5).
          out.push({ t: 'taskListMarker', checked: !!item.task });
          marker = false;
        }
        for (const c of item.children) {
          if (marker && c.type === 'paragraph') {
            // The marker is the first thing in the item's first paragraph.
            if (!b.tight) out.push({ t: 'start', tag: { k: 'paragraph' } });
            out.push({ t: 'taskListMarker', checked: !!item.task });
            inlines(c.lines, p, out);
            if (!b.tight) out.push({ t: 'end', tag: { k: 'paragraph' } });
            marker = false;
            continue;
          }
          emitBlock(c, p, out, !!b.tight);
        }
        if (marker) out.push({ t: 'taskListMarker', checked: !!item.task });
        out.push({ t: 'end', tag: it });
      }
      out.push({ t: 'end', tag });
      return;
    }
    case 'footnoteDef': {
      const tag: MdTag = { k: 'footnoteDef' };
      out.push({ t: 'start', tag });
      for (const c of b.children) emitBlock(c, p, out, false);
      out.push({ t: 'end', tag });
      return;
    }
    case 'table': {
      const cols = b.cols ?? 1;
      out.push({ t: 'start', tag: { k: 'table' } });
      (b.rows ?? []).forEach((row, r) => {
        const tag: MdTag = r === 0 ? { k: 'tableHead' } : { k: 'tableRow' };
        out.push({ t: 'start', tag });
        for (let c = 0; c < cols; c++) {
          out.push({ t: 'start', tag: { k: 'tableCell' } });
          const cell = row[c];
          if (cell && cell.text) inlines([cell], p, out, true);
          out.push({ t: 'end', tag: { k: 'tableCell' } });
        }
        out.push({ t: 'end', tag });
      });
      out.push({ t: 'end', tag: { k: 'table' } });
      return;
    }
    default:
      return;
  }
}

/** Markdown → pulldown-cmark-style events (see the module docs). `\r\n` and `\r` read as line ends. */
export function mdEvents(md: string): MdEvent[] {
  const text = md.replace(/\r\n?/g, '\n');
  const lines: SrcLine[] = [];
  let at = 0;
  for (const l of text.split('\n')) {
    lines.push({ text: l.replace(/\u0000/g, '\ufffd'), at });
    at += l.length + 1;
  }
  if (text.endsWith('\n')) lines.pop();
  const p = new BlockParser(lines);
  const doc = p.run();
  // Footnote labels are known once every block is read; the inline pass runs after.
  const out: MdEvent[] = [];
  emitBlock(doc, p, out, false);
  return out;
}
