/** Tables stay a grid whatever is deleted, typed over or pasted into them (the mock and the desktop share this code). */
import { getSchema } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import type { TipTapNode } from '@/backend/types';
import { fixDocument } from '../extensions/blockId';
import { schemaExtensions } from '../schema';
import { markdownToBlocks } from './markdown';
import { cellAt, cellPosition, cellsOf, changeTable, clearAcrossCells, inlineOf, linesInline, numberColumns, parseTabGrid, pasteCells, sortedRows, type TableOp } from './tables';

const schema: Schema = getSchema(schemaExtensions());

const block = (content: TipTapNode): TipTapNode => ({ type: 'blockContainer', attrs: { id: Math.random().toString(36).slice(2, 14).padEnd(12, '0') }, content: [content] });
const para = (t: string) => block({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : undefined });
const table = (...rows: string[][]) =>
  block({ type: 'table', attrs: { colWidths: rows[0].map((_, i) => 100 + i) }, content: rows.map((r) => ({ type: 'tableRow', content: r.map((t) => ({ type: 'tableCell', content: t ? [{ type: 'text', text: t }] : undefined })) })) });
const docOf = (...blocks: TipTapNode[]): PMNode => schema.nodeFromJSON({ type: 'doc', content: [{ type: 'blockGroup', content: blocks }] });

const at = (doc: PMNode, text: string, end = false): number => {
  let pos = -1;
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text?.includes(text)) pos = p + n.text.indexOf(text) + (end ? text.length : 0);
    return pos < 0;
  });
  return pos;
};
const select = (doc: PMNode, from: string, to: string) => {
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, at(doc, from), at(doc, to, true))));
};
const caret = (doc: PMNode, text: string) => {
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, at(doc, text, true))));
};
/** The document as text: a table as rows of cells, a line break as "/". */
const read = (doc: PMNode): unknown[] => {
  const out: unknown[] = [];
  const inline = (n: PMNode) => n.textBetween(0, n.content.size, '', (l) => (l.type.name === 'hardBreak' ? '/' : '*'));
  doc.firstChild?.forEach((c) => {
    const n = c.firstChild as PMNode;
    if (n.type.name !== 'table') return void out.push(inline(n));
    const rows: string[][] = [];
    n.forEach((r) => {
      const cells: string[] = [];
      r.forEach((x) => cells.push(inline(x)));
      rows.push(cells);
    });
    out.push(rows);
  });
  return out;
};
const ABC = () => docOf(table(['A', 'B', 'C'], ['D', 'E', 'F'], ['G', 'H', 'I']));

describe('a selection across cells', () => {
  it('Delete empties the cells and keeps every one of them', () => {
    const s = select(ABC(), 'D', 'H');
    const tr = clearAcrossCells(s)!;
    expect(read(tr.doc)).toEqual([[['A', 'B', 'C'], ['', '', ''], ['', '', 'I']]]);
    expect(cellAt(tr.selection.$from)).toMatchObject({ row: 1, col: 0 });
  });
  it('typing puts the letter in the first cell', () => {
    const tr = clearAcrossCells(select(ABC(), 'A', 'B'), 'z')!;
    expect(read(tr.doc)).toEqual([[['z', '', 'C'], ['D', 'E', 'F'], ['G', 'H', 'I']]]);
    expect(tr.selection.$from.parentOffset).toBe(1);
  });
  it('from a paragraph into the table keeps both', () => {
    const d = docOf(para('before'), table(['A', 'B'], ['C', 'D']), para('after'));
    expect(read(clearAcrossCells(select(d, 'fore', 'A'))!.doc)).toEqual(['be', [['', 'B'], ['C', 'D']], 'after']);
    expect(read(clearAcrossCells(select(d, 'D', 'aft'))!.doc)).toEqual(['before', [['A', 'B'], ['C', '']], 'er']);
  });
  it('leaves other selections to the editor', () => {
    const d = docOf(para('one'), para('two'), table(['A', 'B']));
    expect(clearAcrossCells(select(d, 'one', 'two'))).toBeNull();
    expect(clearAcrossCells(select(d, 'A', 'A'))).toBeNull();
    expect(clearAcrossCells(caret(d, 'A'))).toBeNull();
  });
});

describe('rows and columns', () => {
  const run = (op: TableOp, from = 'E') => {
    const s = caret(ABC(), from);
    const c = cellAt(s.selection.$from)!;
    const tr = changeTable(s, c.tablePos, op, c);
    return tr ? { grid: read(tr.doc)[0], cell: cellAt(tr.selection.$from), widths: tr.doc.nodeAt(c.tablePos)!.attrs.colWidths } : null;
  };
  it('inserts, moves and deletes, with the widths in step and the caret in the cell that is meant', () => {
    expect(run({ op: 'insertRow', at: 1 })).toMatchObject({ grid: [['A', 'B', 'C'], ['', '', ''], ['D', 'E', 'F'], ['G', 'H', 'I']], cell: { row: 1, col: 1 } });
    expect(run({ op: 'insertColumn', at: 2 })).toMatchObject({ grid: [['A', 'B', '', 'C'], ['D', 'E', '', 'F'], ['G', 'H', '', 'I']], cell: { row: 1, col: 2 }, widths: [100, 101, 140, 102] });
    expect(run({ op: 'moveRow', from: 1, to: 0 })).toMatchObject({ grid: [['D', 'E', 'F'], ['A', 'B', 'C'], ['G', 'H', 'I']], cell: { row: 0, col: 1 } });
    expect(run({ op: 'moveColumn', from: 1, to: 2 })).toMatchObject({ grid: [['A', 'C', 'B'], ['D', 'F', 'E'], ['G', 'I', 'H']], cell: { row: 1, col: 2 }, widths: [100, 102, 101] });
    expect(run({ op: 'deleteRow', at: 1 })).toMatchObject({ grid: [['A', 'B', 'C'], ['G', 'H', 'I']], cell: { row: 1, col: 1 } });
    expect(run({ op: 'deleteColumn', at: 1 })).toMatchObject({ grid: [['A', 'C'], ['D', 'F'], ['G', 'I']], widths: [100, 102] });
  });
  it('does nothing past an edge or with the last row or column', () => {
    expect(run({ op: 'moveRow', from: 0, to: -1 })).toBeNull();
    expect(run({ op: 'moveColumn', from: 2, to: 3 })).toBeNull();
    const s = caret(docOf(table(['only'])), 'only');
    const c = cellAt(s.selection.$from)!;
    expect(changeTable(s, c.tablePos, { op: 'deleteRow', at: 0 }, c)).toBeNull();
    expect(changeTable(s, c.tablePos, { op: 'deleteColumn', at: 0 }, c)).toBeNull();
  });
  it('repairs a table that lost a cell', () => {
    const d = docOf(table(['A', 'B', 'C'], ['D'], ['G', 'H', 'I']));
    expect(read(fixDocument(EditorState.create({ doc: d }).tr)!.doc)).toEqual([[['A', 'B', 'C'], ['D', '', ''], ['G', 'H', 'I']]]);
    expect(fixDocument(EditorState.create({ doc: ABC() }).tr)).toBeNull();
  });
  it('finds a cell by row and column', () => {
    const d = ABC();
    expect(d.nodeAt(cellPosition(d.nodeAt(2)!, 2, 2, 1))?.textContent).toBe('H');
  });
});

describe('pasting into a cell', () => {
  const grid = (text: string) => parseTabGrid(text)!.map((r) => r.map((v) => linesInline(schema, v)));
  const paste = (from: string, cells: Fragment[][]) => {
    const s = caret(ABC(), from);
    return read(pasteCells(s, s.tr, cells).doc);
  };
  it('writes copied cells over the table, and grows it where they do not fit', () => {
    expect(paste('E', grid('1\t2\n3\t4\n'))).toEqual([[['A', 'B', 'C'], ['D', '1', '2'], ['G', '3', '4']]]);
    expect(paste('I', grid('1\t2\n3\t4'))).toEqual([[['A', 'B', 'C', ''], ['D', 'E', 'F', ''], ['G', 'H', '1', '2'], ['', '', '3', '4']]]);
    expect(paste('A', grid('1\t2'))).toEqual([[['1', '2', 'C'], ['D', 'E', 'F'], ['G', 'H', 'I']]]);
  });
  it('reads quoted cells with line breaks, and stray quotes', () => {
    expect(parseTabGrid('"two\nlines"\tb\r\n"say ""hi"""\td')).toEqual([['two\nlines', 'b'], ['say "hi"', 'd']]);
    expect(parseTabGrid('"open\tb')).toEqual([['"open', 'b']]);
    expect(parseTabGrid('Hello, world\nfoo, bar')).toBeNull();
  });
  it('takes the cells of a copied table, and nothing when other text came along', () => {
    const slice = (...b: TipTapNode[]) => new Slice(Fragment.from(b.map((x) => schema.nodeFromJSON(x))), 0, 0);
    expect(cellsOf(slice(table(['1', '2'], ['3', '4'])))?.map((r) => r.map((f) => f.textBetween(0, f.size)))).toEqual([['1', '2'], ['3', '4']]);
    expect(cellsOf(slice(para('x'), table(['1', '2'])))).toBeNull();
    const s = select(ABC(), 'D', 'H');
    expect(cellsOf(s.selection.content())).toHaveLength(2);
  });
  it('turns blocks into lines, and hands back what a cell cannot hold', () => {
    const blocks = [...markdownToBlocks('- one\n  - two\n\npara\n\n```\na\nb\n```'), block({ type: 'image', attrs: { assetId: 'x' } })];
    const { inline, blocks: rest } = inlineOf(new Slice(Fragment.from(blocks.map((x) => schema.nodeFromJSON(x))), 0, 0));
    expect(inline.textBetween(0, inline.size, '', (l) => (l.type.name === 'hardBreak' ? '/' : '*'))).toBe('one/two/para/a/b');
    expect(rest.map((b) => b.firstChild?.type.name)).toEqual(['image']);
  });
});

describe('columns of figures', () => {
  const cols = (...rows: string[][]) => numberColumns(docOf(table(...rows)).firstChild!.firstChild!.firstChild as PMNode, true);
  it('amounts and counts line up at the right, words and mixed columns do not', () => {
    expect(cols(['Item', 'Labor', 'Total', 'Start', 'Share'], ['Ruben', '$9,400', '21 850 €', 'Dec 7', '45%'], ['Bay', '', '1.200,50', 'Jan 4', '−3%'])).toEqual([2, 4]);
  });
  it('one figure alone, or a figure among words, is not a column of figures', () => {
    expect(cols(['A', 'B', 'C'], ['x', '5', '5'], ['y', '', 'about 6'])).toEqual([]);
  });
});

describe('the order of a sorted column', () => {
  const by = (col: number, dir: 1 | -1, headed: boolean, ...rows: string[][]) => sortedRows(rows, col, dir, headed).map((r) => rows[r][0]);
  it('amounts by value, the head and a total stay in place, empty cells last', () => {
    const rows = [['Item', 'Cost'], ['Paint', '$900'], ['Floor', '$1,250.50'], ['Lamp', ''], ['Tap', '$88'], ['Total', '$2,238.50']];
    expect(by(1, 1, true, ...rows)).toEqual(['Item', 'Tap', 'Paint', 'Floor', 'Lamp', 'Total']);
    expect(by(1, -1, true, ...rows)).toEqual(['Item', 'Floor', 'Paint', 'Tap', 'Lamp', 'Total']);
  });
  it('commas and points both ways, and negatives', () => expect(by(1, 1, false, ['a', '1.234,50'], ['b', '80,25'], ['c', '(300)'], ['d', '−4'])).toEqual(['c', 'd', 'b', 'a']));
  it('days by date, words as people read them', () => {
    expect(by(1, 1, false, ['a', 'Mar 4, 2027'], ['b', 'Dec 20, 2026'], ['c', 'Jan 2, 2027'])).toEqual(['b', 'c', 'a']);
    expect(by(0, 1, false, ['Room 10'], ['room 2'], ['Attic'])).toEqual(['Attic', 'room 2', 'Room 10']);
  });
});
