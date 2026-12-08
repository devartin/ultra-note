/**
 * The browser preview reads and writes Markdown as the desktop app does (fix round 2B, docs-2a2-r3#1/#2/#3/#4).
 *
 * `markdownParity.json` holds Markdown files with what Rust's importer builds from them, and documents with the
 * Markdown Rust's exporter writes for them (and what that Markdown imports as); the Rust test `markdown_parity_fixture`
 * (crates/emp-store/src/import/markdown.rs) writes and checks every expected value. This test checks the preview's
 * importer (`parseMarkdown`) and exporter (`docToMarkdown`) against the same file, projected the same way.
 */
import { describe, expect, test } from 'vitest';
import parity from './markdownParity.json';
import { mdEvents } from './commonmark';
import { HTML_ENTITIES } from './htmlEntities';
import { docToMarkdown } from '@/backend/mock/commands/export';
import { parseMarkdown } from '@/backend/mock/commands/import';
import type { TipTapDoc, TipTapNode } from '@/backend/types';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

interface ImportCase {
  name: string;
  md: string;
  expect: Json;
}
interface ExportCase {
  name: string;
  doc: TipTapDoc;
  md: string;
  back: Json;
}

const attr = (n: TipTapNode, k: string): Json => {
  const v = (n.attrs as Record<string, unknown> | undefined)?.[k];
  return v === undefined ? null : (v as Json);
};

const markNames = (n: TipTapNode) =>
  (n.marks ?? []).map((m) => (m.type === 'link' ? `link:${String((m.attrs as { href?: unknown } | undefined)?.href ?? '')}` : m.type)).sort();

/** As Rust's `proj_inline`: runs of text with the same marks merged. */
function projInline(nodes: readonly TipTapNode[] | undefined): Json[] {
  const out: Json[] = [];
  let run: { marks: string[]; text: string } | null = null;
  const flush = () => {
    if (run) out.push(run.marks.length ? { marks: run.marks, text: run.text } : run.text);
    run = null;
  };
  for (const n of nodes ?? []) {
    if (n.type === 'text') {
      const t = n.text ?? '';
      if (!t) continue;
      const marks = markNames(n);
      const cur = run as { marks: string[]; text: string } | null;
      if (cur && cur.marks.join('\u0000') === marks.join('\u0000')) cur.text += t;
      else {
        flush();
        run = { marks, text: t };
      }
      continue;
    }
    flush();
    if (n.type === 'hardBreak') out.push({ br: true });
    else if (n.type === 'mention') out.push({ mention: attr(n, 'pageId') });
    else if (n.type === 'mathInline') out.push({ math: attr(n, 'latex') });
    else out.push({ node: n.type });
  }
  flush();
  return out;
}

const INLINE = new Set(['paragraph', 'heading', 'bulletItem', 'numberedItem', 'todoItem', 'toggle', 'quote', 'callout']);

/** As Rust's `proj_block`. */
function projBlock(c: TipTapNode): Json {
  const [content, ...parts] = c.content ?? [];
  if (!content) return null;
  const o: { [k: string]: Json } = { type: content.type };
  switch (content.type) {
    case 'heading':
      o.level = attr(content, 'level');
      break;
    case 'numberedItem':
      o.start = attr(content, 'start');
      break;
    case 'todoItem':
      o.checked = attr(content, 'checked');
      break;
    case 'codeBlock':
      o.language = attr(content, 'language');
      o.code = (content.content ?? []).map((t) => t.text ?? '').join('');
      break;
    case 'callout': {
      const icon = (content.attrs as { icon?: { v?: string } } | undefined)?.icon;
      o.icon = icon?.v ?? null;
      o.color = attr(content, 'color');
      break;
    }
    case 'mathBlock':
      o.latex = attr(content, 'latex');
      break;
    case 'image':
      o.assetId = attr(content, 'assetId');
      o.pendingUrl = attr(content, 'pendingUrl');
      break;
    case 'pageLink':
      o.pageId = attr(content, 'pageId');
      break;
    case 'table':
      o.headerRow = attr(content, 'headerRow');
      o.rows = (content.content ?? []).map((r) => (r.content ?? []).map((cell) => projInline(cell.content)));
      break;
  }
  if (INLINE.has(content.type)) {
    const t = projInline(content.content);
    if (t.length) o.text = t;
  }
  const kids = parts.filter((p) => p.type === 'blockGroup').flatMap((g) => (g.content ?? []).map(projBlock));
  if (kids.length) o.children = kids;
  return o;
}

/** As Rust's `proj_import`: the folder import's options (front matter callout, the opening heading names the page, a tags line). */
function projImport(md: string): Json {
  const tags = new Set<string>();
  const unresolved: { title: string; ref: string }[] = [];
  const parsed = parseMarkdown(
    md,
    {
      tags,
      unresolved,
      resolvePage: (t) => (t === 'Known' ? 'pgknown' : undefined),
      resolveAsset: (s) => (s === 'img.png' ? 'asset1' : undefined),
      // As Rust's `ParityResolve::page_by_id`: two live pages of the workspace, one of them with no title (fix round 5).
      resolvePageId: (id) => (id === 'pgknown' ? 'Known page' : id === 'pgblank' ? '' : undefined),
    },
    { takeTitle: true },
  );
  const blocks = parsed.blocks.length ? parsed.blocks.map(projBlock) : [{ type: 'paragraph' }];
  return { blocks, tags: [...tags], title: parsed.title ?? null, unresolved: unresolved.map((u) => u.ref) };
}

const file = parity as unknown as { import: ImportCase[]; export: ExportCase[] };

describe('Markdown import reads files as the desktop app does', () => {
  test.each(file.import.map((c) => [c.name, c] as const))('%s', (_, c) => {
    expect(projImport(c.md)).toEqual(c.expect);
  });
});

describe('Markdown export writes what the desktop app writes', () => {
  test.each(file.export.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const md = docToMarkdown(c.doc);
    expect(md).toBe(c.md);
    expect(projImport(md)).toEqual(c.back);
  });
});

describe('round trips (docs-2a2-r3)', () => {
  test('text that starts a line with a list marker, a rule or an underline comes back as the same text', () => {
    const c = file.export.find((x) => x.name === 'line starts that would start a block');
    expect(c).toBeDefined();
    const md = docToMarkdown(c?.doc);
    expect(md).toContain('Shopping:\\\n\\- milk');
    expect(md).toContain('Steps:\\\n1\\. first');
    expect(md).toContain('Rule\\\n\\---');
    expect(md).toContain('Underline\\\n\\===');
    const back = parseMarkdown(md);
    expect(back.blocks.every((b) => b.content?.[0]?.type === 'paragraph')).toBe(true);
    // Breaks are a backslash at the end of the line and leading spaces a character reference, so the first trip is exact.
    const again = docToMarkdown({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: back.blocks }] });
    expect(again).toBe(md);
  });

  test('two breaks in a row, leading spaces or a tab, and spaces after a break come back as written (fix round 2B r2)', () => {
    const c = file.export.find((x) => x.name === 'breaks, leading spaces and references');
    expect(c).toBeDefined();
    const md = docToMarkdown(c?.doc);
    expect(md).toContain('Double\\\n\\\nbreak');
    expect(md).not.toContain('  \n  \n');
    expect(md).toContain('&#32;   four spaces lead');
    expect(md).toContain('&#9;Tab lead');
    const back = parseMarkdown(md);
    const texts = back.blocks.map((b) => (projBlock(b) as { text?: Json } | null)?.text);
    expect(texts).toContainEqual(['Double', { br: true }, { br: true }, 'break']);
    expect(texts).toContainEqual(['    four spaces lead']);
    expect(texts).toContainEqual(['\tTab lead']);
    expect(texts).toContainEqual(['text', { br: true }, '    indented after break']);
    const again = docToMarkdown({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: back.blocks }] });
    expect(again).toBe(md);
  });

  test('escaped and numeric hashtags are not tags, so a round trip adds no "Tags:" line', () => {
    const tags = new Set<string>();
    const first = parseMarkdown('Body #alpha and #42\n', { tags });
    expect([...tags]).toEqual(['alpha']);
    const md = docToMarkdown({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: first.blocks }] });
    expect(md).toBe('Body \\#alpha and \\#42\n\nTags: \\#alpha\n');
    const again = new Set<string>();
    const second = parseMarkdown(md, { tags: again });
    expect(again.size).toBe(0);
    expect(second.blocks.map(projBlock)).toEqual(first.blocks.map(projBlock));
  });

  test('text with dollars, escapes and a year at a line start stays text', () => {
    const blocks = parseMarkdown('Rent was $900 and food $300\n\nCost: \\$5 \\* 2 \\#tag a\\_b\n\nRevenue grew in\n2024. Next year\n').blocks.map(projBlock);
    expect(blocks).toEqual([
      { type: 'paragraph', text: ['Rent was $900 and food $300'] },
      { type: 'paragraph', text: ['Cost: $5 * 2 #tag a_b'] },
      { type: 'paragraph', text: ['Revenue grew in 2024. Next year'] },
    ]);
  });

  test('the reader gives text events their source offsets (tags are read from the source)', () => {
    const md = 'a \\#b #c';
    const texts = mdEvents(md).filter((e) => e.t === 'text');
    for (const e of texts) if (e.t === 'text' && e.at !== null) expect(md.slice(e.at, e.at + e.text.length)).toBe(e.text);
  });
});

describe('named references (fix round 2B r2)', () => {
  const text = (md: string) =>
    mdEvents(md)
      .map((e) => (e.t === 'text' ? e.text : ''))
      .join('');

  test('the preview knows every name the desktop decodes', () => {
    expect(HTML_ENTITIES.size).toBe(2125);
    expect(text('&frac13; &Alpha; &OElig; &lowast; &bigstar; &NotEqualTilde; &ThinSpace; &sbquo; &prime; &not;')).toBe(
      '\u2153 \u0391 \u0152 \u2217 \u2605 \u2242\u0338 \u2009 \u201a \u2032 \u00ac',
    );
  });

  test('a name not in the list, or one an object would have, stays as written', () => {
    expect(text('&bogus; &constructor; &toString; &amp &#xZZ;')).toBe('&bogus; &constructor; &toString; &amp &#xZZ;');
  });
});

describe('marks round trip (fix round 3)', () => {
  type Mk = string;
  const marked = (text: string, marks: readonly Mk[]): TipTapNode =>
    marks.length
      ? { type: 'text', text, marks: marks.map((m) => (m.startsWith('link:') ? { type: 'link', attrs: { href: m.slice(5) } } : { type: m })) }
      : { type: 'text', text };
  /** Each character with its marks (white space without them: the export writes it outside the delimiters). */
  const charMarks = (nodes: readonly TipTapNode[]) =>
    nodes.flatMap((n) => {
      if (n.type !== 'text') return [[n.type === 'hardBreak' ? '\n' : '￼', '']];
      const m = markNames(n).join(',');
      return Array.from(n.text ?? '').map((c) => [c, /\p{White_Space}/u.test(c) ? '' : m]);
    });
  const roundTrip = (nodes: TipTapNode[]) => {
    const md = docToMarkdown({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: [{ type: 'blockContainer', attrs: { id: 'b1' }, content: [{ type: 'paragraph', content: nodes }] }] }] });
    const back = parseMarkdown(md).blocks;
    return { md, back: back.length === 1 && back[0].content?.[0]?.type === 'paragraph' ? (back[0].content[0].content ?? []) : null };
  };
  const marks: Mk[][] = [[], ['bold'], ['italic'], ['strike'], ['bold', 'italic'], ['code'], ['link:https://x.io/a'], ['underline'], ['bold', 'link:https://x.io/a'], ['italic', 'strike']];

  test('every pair of pieces with every mark comes back with the same text and marks, as on desktop', () => {
    const pieces = ['Hello', 'world ', ' lead', '"quoted"', '(paren)', 'end.', 'x', '日本', '🎉', 'a*b', "it's", '--', '9', '~tilde~'];
    const failures: string[] = [];
    for (const a of pieces)
      for (const ma of marks)
        for (const b of pieces)
          for (const mb of marks) {
            const nodes = [marked('A ', []), marked(a, ma), marked(b, mb), marked(' Z', [])];
            const { md, back } = roundTrip(nodes);
            if (!back || JSON.stringify(charMarks(back)) !== JSON.stringify(charMarks(nodes))) failures.push(`${a}${JSON.stringify(ma)} + ${b}${JSON.stringify(mb)} → ${JSON.stringify(md)}`);
          }
    expect(failures.slice(0, 10)).toEqual([]);
    // 19,600 export and import round trips: about 3 s on an idle machine, and several times that when a full run has
    // every worker busy (fix round 5 r5-test-flakes). The default 5 s timed out under load; the three-piece test below
    // (64,000 round trips) has had 60 s since round 2B without a flake, so this one gets the same.
  }, 60_000);

  test('three pieces in a row: marks that go on, end and start again', () => {
    const pieces = ['x', '"q"', ' s ', '日本'];
    const failures: string[] = [];
    for (const a of pieces)
      for (const ma of marks)
        for (const b of pieces)
          for (const mb of marks)
            for (const c of pieces)
              for (const mc of marks) {
                const nodes = [marked(a, ma), marked(b, mb), marked(c, mc), marked(' Z', [])];
                const { md, back } = roundTrip(nodes);
                if (!back || JSON.stringify(charMarks(back)) !== JSON.stringify(charMarks(nodes))) failures.push(`${a}${JSON.stringify(ma)} + ${b}${JSON.stringify(mb)} + ${c}${JSON.stringify(mc)} → ${JSON.stringify(md)}`);
              }
    expect(failures.slice(0, 10)).toEqual([]);
  }, 60_000);
});

describe('containers with no text of their own (fix round 5, r5-md-emptypara)', () => {
  const t = (text: string): TipTapNode => ({ type: 'text', text });
  let n = 0;
  const box = (content: TipTapNode, kids?: TipTapNode[]): TipTapNode => ({
    type: 'blockContainer',
    attrs: { id: `b5x${String(++n).padStart(6, '0')}` },
    content: kids ? [content, { type: 'blockGroup', content: kids }] : [content],
  });
  const para = (nodes: TipTapNode[]) => box({ type: 'paragraph', content: nodes });
  const docOf = (blocks: TipTapNode[]): TipTapDoc => ({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: blocks }] });
  /** As Rust's `shape`: `kind:text` for a block, `kind:[children]` for one with nested blocks. */
  const shape = (b: TipTapNode): string => {
    const [content, ...parts] = b.content ?? [];
    const kids = parts.filter((p) => p.type === 'blockGroup').flatMap((g) => g.content ?? []);
    const text = (content?.content ?? []).map((x) => (x.type === 'text' ? (x.text ?? '') : '')).join('');
    return kids.length ? `${content?.type}:[${kids.map(shape).join(', ')}]` : `${content?.type}:${text}`;
  };

  test('an empty, line-break-only or text first block and what follows it stay under bullet, numbered, task, quote and callout', () => {
    const heads: [string, TipTapNode][] = [
      ['bulletItem', { type: 'bulletItem' }],
      ['numberedItem', { type: 'numberedItem', attrs: { start: 1 } }],
      ['todoItem', { type: 'todoItem', attrs: { checked: false } }],
      ['todoItem', { type: 'todoItem', attrs: { checked: true } }],
      ['bulletItem', { type: 'toggle' }],
      ['quote', { type: 'quote' }],
      ['callout', { type: 'callout', attrs: { icon: { t: 'lucide', v: 'info' }, color: 'blue' } }],
      ['callout', { type: 'callout', attrs: { icon: { t: 'emoji', v: '🔥' }, color: 'orange' } }],
    ];
    const firsts: [string, () => TipTapNode[]][] = [
      ['', () => []],
      ['', () => [{ type: 'hardBreak' }]],
      ['First child', () => [t('First child')]],
    ];
    const seconds: ([string, () => TipTapNode] | null)[] = [
      null,
      ['paragraph:Second child', () => para([t('Second child')])],
      ['bulletItem:Item', () => box({ type: 'bulletItem', content: [t('Item')] })],
    ];
    const failures: string[] = [];
    let cases = 0;
    for (const [kind, head] of heads)
      for (const [firstText, first] of firsts)
        for (const second of seconds) {
          const kids = [para(first())];
          const want = [`paragraph:${firstText}`];
          if (second) {
            kids.push(second[1]());
            want.push(second[0]);
          }
          const md = docToMarkdown(docOf([para([t('Before')]), box(head, kids), para([t('After')])]));
          const back = parseMarkdown(md).blocks;
          const got = back.map(shape);
          const expected = ['paragraph:Before', `${kind}:[${want.join(', ')}]`, 'paragraph:After'];
          if (JSON.stringify(got) !== JSON.stringify(expected)) failures.push(`${head.type} ${JSON.stringify(first())} ${second?.[0] ?? '-'}: ${JSON.stringify(got)} from ${JSON.stringify(md)}`);
          else if (docToMarkdown(docOf(back)) !== md) failures.push(`${head.type} written again differs: ${JSON.stringify(md)}`);
          cases++;
        }
    expect(cases).toBe(8 * 3 * 3);
    expect(failures).toEqual([]);
    // How it reads: `<br>` stands for the item's empty text and for an empty paragraph.
    expect(docToMarkdown(docOf([box({ type: 'bulletItem' }, [para([]), para([t('Second child')])])]))).toBe('- \n  <br>\n\n  <br>\n\n  Second child\n');
    // Hand-written: an HTML block that is only `<br>` is an empty line, so a bare item's first `<br>` is its text.
    expect(parseMarkdown('- \n  <br>\n\n  Kid\n\n<br>\n\nText\n').blocks.map(shape)).toEqual(['bulletItem:[paragraph:Kid]', 'paragraph:', 'paragraph:Text']);
  });
});

describe('links to pages of the workspace (fix round 5, r5-md-pagelinks)', () => {
  const pages: Record<string, string> = { pg_live: 'Live page', pg_blank: '' };
  const read = (md: string) => {
    const unresolved: { title: string; ref: string }[] = [];
    const blocks = parseMarkdown(md, { unresolved, resolvePageId: (id) => pages[id] }).blocks;
    return { inline: blocks.map((b) => b.content?.[0]?.content ?? []), unresolved };
  };

  test('a link named as the page is a mention again; another label keeps a link to the page', () => {
    const { inline, unresolved } = read('[Live page](emp://page/pg_live)\n\n[Untitled](emp://page/pg_blank)\n\n[Linked page](emp://page/pg_live)\n\n[see here](emp://page/pg_live)\n\n[Live page](emp://page/pg_live#blk9)\n');
    expect(inline[0]).toEqual([{ type: 'mention', attrs: { kind: 'page', pageId: 'pg_live' } }]);
    expect(inline[1]).toEqual([{ type: 'mention', attrs: { kind: 'page', pageId: 'pg_blank' } }]);
    expect(inline[2]).toEqual([{ type: 'mention', attrs: { kind: 'page', pageId: 'pg_live' } }]);
    expect(inline[3]).toEqual([{ type: 'text', text: 'see here', marks: [{ type: 'link', attrs: { href: 'emp://page/pg_live' } }] }]);
    expect(inline[4]).toEqual([{ type: 'text', text: 'Live page', marks: [{ type: 'link', attrs: { href: 'emp://page/pg_live#blk9' } }] }]);
    expect(unresolved).toEqual([]);
  });

  test('a link to a page that is not there (or trashed, or elsewhere) keeps only its text', () => {
    const { inline, unresolved } = read('Go [Gone page](emp://page/pg_gone) now\n\n[Upper](emp://page/PG_LIVE)\n');
    // Text only: no link mark and no mention (the label's text runs as written).
    expect(projInline(inline[0])).toEqual(['Go Gone page now']);
    expect(projInline(inline[1])).toEqual(['Upper']);
    expect(unresolved).toEqual([]);
    // Without a workspace to look in (a paste, a test), nothing resolves.
    expect(parseMarkdown('[Live page](emp://page/pg_live)\n').blocks[0].content?.[0]?.content).toEqual([{ type: 'text', text: 'Live page' }]);
  });

  test('an escaped character joins the text around it, so “Hi!” before a mention stays one text node', () => {
    // The export escapes a “!” before a link so it is no image; desktop joins the parser's pieces the same way.
    const { inline } = read('Hi\\![Live page](emp://page/pg_live)\n\nA\\*b\\*c **bold**\n');
    expect(inline[0]).toEqual([{ type: 'text', text: 'Hi!' }, { type: 'mention', attrs: { kind: 'page', pageId: 'pg_live' } }]);
    expect(inline[1]).toEqual([{ type: 'text', text: 'A*b*c ' }, { type: 'text', text: 'bold', marks: [{ type: 'bold' }] }]);
  });
});
