/**
 * Simple tables: where the caret is, and every change that must keep the grid whole. A table is `tableRow+` of
 * `tableCell+` and ProseMirror knows nothing about columns, so its own delete, insert and paste happily merge cells of
 * two rows or split a table in two. Everything that touches more than the text of one cell goes through here.
 */
import { Fragment, type Node as PMNode, type ResolvedPos, type Slice } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { ATOM_TYPES } from './blockTypes';

export interface CellRef {
  /** Position before the table node. */
  tablePos: number;
  table: PMNode;
  row: number;
  col: number;
  cell: PMNode;
  /** Position before the cell. */
  cellPos: number;
}

const DEFAULT_WIDTH = 140;
const MAX_ROWS = 500;

/** The table cell around a position, or null. */
export function cellAt($pos: ResolvedPos): CellRef | null {
  for (let d = $pos.depth; d > 1; d--) {
    if ($pos.node(d).type.name !== 'tableCell') continue;
    return { tablePos: $pos.before(d - 2), table: $pos.node(d - 2), row: $pos.index(d - 2), col: $pos.index(d - 1), cell: $pos.node(d), cellPos: $pos.before(d) };
  }
  return null;
}

/** Columns of the widest row: a row can be short after an old change that lost a cell. */
export function columnCount(table: PMNode): number {
  let n = 1;
  table.forEach((r) => {
    n = Math.max(n, r.childCount);
  });
  return n;
}

const NUMBER = /^[-+−(]?\s*\p{Sc}?\s*[-+−]?\d[\d\s.,'’]*\s*(?:%|\p{Sc}|\p{Lu}{3})?\)?$/u;

/** Columns that hold nothing but amounts and numbers under the head (two at least): they line up at the right. */
export function numberColumns(table: PMNode, headerRow: boolean): number[] {
  const out: number[] = [];
  const cols = columnCount(table);
  for (let c = 0; c < cols; c++) {
    let numbers = 0;
    let other = false;
    table.forEach((row, _o, r) => {
      if (other || (headerRow && r === 0)) return;
      const text = c < row.childCount ? row.child(c).textContent.trim() : '';
      if (NUMBER.test(text)) numbers++;
      else if (text) other = true;
    });
    if (!other && numbers >= 2) out.push(c);
  }
  return out;
}

/** Position before a cell; a short row gives its last one. */
export function cellPosition(table: PMNode, tablePos: number, row: number, col: number): number {
  let pos = tablePos + 1;
  const r = Math.max(0, Math.min(row, table.childCount - 1));
  for (let i = 0; i < r; i++) pos += table.child(i).nodeSize;
  pos += 1;
  const line = table.child(r);
  for (let i = 0; i < Math.min(col, line.childCount - 1); i++) pos += line.child(i).nodeSize;
  return pos;
}

/** Put the caret in a cell, at its end or its start. */
export function selectCell(tr: Transaction, tablePos: number, row: number, col: number, atEnd = true): Transaction {
  const table = tr.doc.nodeAt(tablePos);
  if (!table || table.type.name !== 'table') return tr;
  const pos = cellPosition(table, tablePos, row, col);
  const cell = tr.doc.nodeAt(pos);
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1 + (atEnd ? cell?.content.size ?? 0 : 0)));
}

// ───────────────────────────────────────────────────────────────────────────── text across cells

/** Whether the selection ends in two different text blocks with at least one of them a table cell. */
export function spansCells(state: EditorState): boolean {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || sel.empty || sel.$from.sameParent(sel.$to)) return false;
  return !!cellAt(sel.$from) || !!cellAt(sel.$to);
}

/**
 * Delete the selected text cell by cell (each row and cell stays) and put `text` where the selection began. Null when the
 * selection is not one that crosses cells: the usual delete is right then.
 */
export function clearAcrossCells(state: EditorState, text = ''): Transaction | null {
  if (!spansCells(state)) return null;
  const { from, to } = state.selection;
  const ranges: [number, number][] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const a = Math.max(from, pos + 1);
    const b = Math.min(to, pos + 1 + node.content.size);
    if (b > a) ranges.push([a, b]);
    return false;
  });
  const tr = state.tr;
  for (const [a, b] of ranges.reverse()) tr.delete(a, b);
  if (text) tr.insertText(text, from);
  tr.setSelection(TextSelection.create(tr.doc, from + text.length));
  return tr;
}

// ───────────────────────────────────────────────────────────────────────────── rows and columns

type Grid = PMNode[][];

function gridOf(table: PMNode): Grid {
  const cols = columnCount(table);
  const rows: Grid = [];
  table.forEach((r) => {
    const cells: PMNode[] = [];
    r.forEach((c) => cells.push(c));
    while (cells.length < cols) cells.push(emptyCell(table));
    rows.push(cells);
  });
  return rows;
}

const emptyCell = (table: PMNode): PMNode => table.type.schema.nodes.tableCell.create();

function widthsOf(table: PMNode): number[] {
  const w = Array.isArray(table.attrs.colWidths) ? (table.attrs.colWidths as number[]) : [];
  const cols = columnCount(table);
  return Array.from({ length: cols }, (_, i) => (typeof w[i] === 'number' ? w[i] : DEFAULT_WIDTH));
}

function rebuilt(table: PMNode, grid: Grid, widths: number[]): PMNode {
  const row = table.type.schema.nodes.tableRow;
  return table.type.create(
    { ...table.attrs, colWidths: widths },
    grid.map((cells) => row.create(null, cells)),
    table.marks,
  );
}

/** The table with every short row filled up; null when it is a proper grid already. */
export function padded(table: PMNode): PMNode | null {
  const cols = columnCount(table);
  let ragged = false;
  table.forEach((r) => {
    if (r.childCount < cols) ragged = true;
  });
  return ragged ? rebuilt(table, gridOf(table), widthsOf(table)) : null;
}

export type TableOp =
  | { op: 'insertRow'; at: number }
  | { op: 'insertColumn'; at: number }
  | { op: 'moveRow'; from: number; to: number }
  | { op: 'moveColumn'; from: number; to: number }
  | { op: 'deleteRow'; at: number }
  | { op: 'deleteColumn'; at: number }
  | { op: 'sort'; col: number; dir: 1 | -1 };

/** What a cell is worth when a column is put in order: its number or its day when every cell has one, else its words. */
function sortKeys(texts: string[]): (number | string)[] {
  const full = texts.filter(Boolean);
  const number = (t: string) => {
    if (!NUMBER.test(t)) return NaN;
    const minus = /^\(|[-−]/.test(t);
    // "1.234,50" and "1,234.50": the last mark with one or two digits after it is the decimal one.
    const digits = t.replace(/[^\d.,]/g, '').replace(/[.,](?=\d{1,2}$)/, '|').replace(/[.,]/g, '').replace('|', '.');
    return (minus ? -1 : 1) * Number(digits);
  };
  if (full.length && full.every((t) => !Number.isNaN(number(t)))) return texts.map((t) => (t ? number(t) : ''));
  const day = (t: string) => (/\d/.test(t) && /[a-z]{3}|\d{4}|\d[/.-]\d/i.test(t) ? Date.parse(t) : NaN);
  if (full.length && full.every((t) => !Number.isNaN(day(t)))) return texts.map((t) => (t ? day(t) : ''));
  return texts;
}

/** The order of the rows by one column: empty cells last, a "Total" line at the foot stays there, ties keep their order. */
export function sortedRows(texts: string[][], col: number, dir: 1 | -1, headed: boolean): number[] {
  const first = headed ? 1 : 0;
  const last = texts.length - 1;
  const foot = last > first && /^(grand |sub)?(total|sum)\b/i.test(texts[last][0] ?? '') ? 1 : 0;
  const body = Array.from({ length: texts.length - first - foot }, (_, i) => i + first);
  const keys = new Map(sortKeys(body.map((r) => (texts[r][col] ?? '').trim())).map((k, i) => [body[i], k]));
  const by = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  body.sort((a, b) => {
    const [x, y] = [keys.get(a)!, keys.get(b)!];
    if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1;
    return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : by.compare(String(x), String(y)));
  });
  return [...(first ? [0] : []), ...body, ...(foot ? [last] : [])];
}

const move = <T>(list: T[], from: number, to: number): T[] => {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
};

/** What the table menu does, for the cell the caret is in. Null when it can't be done (the last row, past an edge). */
export function changeTable(state: EditorState, tablePos: number, change: TableOp, caret: { row: number; col: number }): Transaction | null {
  const table = state.doc.nodeAt(tablePos);
  if (!table || table.type.name !== 'table') return null;
  let grid = gridOf(table);
  let widths = widthsOf(table);
  const rows = grid.length;
  const cols = widths.length;
  let { row, col } = caret;
  const inRows = (i: number) => i >= 0 && i < rows;
  const inCols = (i: number) => i >= 0 && i < cols;
  switch (change.op) {
    case 'insertRow':
      grid.splice(change.at, 0, Array.from({ length: cols }, () => emptyCell(table)));
      row = change.at;
      break;
    case 'insertColumn':
      grid.forEach((r) => r.splice(change.at, 0, emptyCell(table)));
      widths.splice(change.at, 0, DEFAULT_WIDTH);
      col = change.at;
      break;
    case 'moveRow':
      if (!inRows(change.from) || !inRows(change.to) || change.from === change.to) return null;
      grid = move(grid, change.from, change.to);
      row = change.to;
      break;
    case 'moveColumn':
      if (!inCols(change.from) || !inCols(change.to) || change.from === change.to) return null;
      grid = grid.map((r) => move(r, change.from, change.to));
      widths = move(widths, change.from, change.to);
      col = change.to;
      break;
    case 'sort': {
      if (!inCols(change.col)) return null;
      const order = sortedRows(grid.map((r) => r.map((c) => c.textContent)), change.col, change.dir, !!table.attrs.headerRow);
      if (order.every((r, i) => r === i)) return null;
      row = order.indexOf(row);
      grid = order.map((r) => grid[r]);
      break;
    }
    case 'deleteRow':
      if (!inRows(change.at) || rows <= 1) return null;
      grid.splice(change.at, 1);
      row = Math.min(change.at, rows - 2);
      break;
    case 'deleteColumn':
      if (!inCols(change.at) || cols <= 1) return null;
      grid.forEach((r) => r.splice(change.at, 1));
      widths.splice(change.at, 1);
      col = Math.min(change.at, cols - 2);
      break;
  }
  const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, rebuilt(table, grid, widths));
  return selectCell(tr, tablePos, row, col);
}

// ───────────────────────────────────────────────────────────────────────────── pasting into a cell

/** Text copied from a spreadsheet: tabs between cells; a cell with a line break or a tab in it is quoted. */
export function parseTabGrid(text: string): string[][] | null {
  if (!text.includes('\t')) return null;
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const rows: string[][] = [[]];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (ch === '\t' || ch === '\n') {
      rows[rows.length - 1].push(cur);
      cur = '';
      if (ch === '\n') rows.push([]);
    } else cur += ch;
  }
  // A quote that never closes was just a quote mark.
  if (quoted) return s.split('\n').map((l) => l.split('\t'));
  rows[rows.length - 1].push(cur);
  return rows;
}

/** Lines of text as cell content: line breaks between them. */
export function linesInline(schema: PMNode['type']['schema'], text: string): Fragment {
  const nodes: PMNode[] = [];
  text
    .replace(/\r\n?/g, '\n')
    .replace(/\n+$/, '')
    .split('\n')
    .forEach((line, i) => {
      if (i) nodes.push(schema.nodes.hardBreak.create());
      if (line) nodes.push(schema.text(line));
    });
  return Fragment.from(nodes);
}

/** The cells of pasted content that is nothing but table rows; null when there is anything else in it. */
export function cellsOf(slice: Slice): Fragment[][] | null {
  const rows: Fragment[][] = [];
  let other = false;
  const walk = (frag: Fragment) =>
    frag.forEach((n) => {
      if (n.type.name === 'tableRow') {
        const cells: Fragment[] = [];
        n.forEach((c) => cells.push(c.content));
        rows.push(cells);
      } else if (n.type.name === 'tableCell') rows.push([n.content]);
      else if (n.isText || n.isInline || ATOM_TYPES.has(n.type.name) || (n.isTextblock && n.content.size)) other = true;
      else walk(n.content);
    });
  walk(slice.content);
  return rows.length && !other ? rows : null;
}

/** Everything a cell can hold of pasted content, one line per block, and the blocks it can't (pictures, files …). */
export function inlineOf(slice: Slice): { inline: Fragment; blocks: PMNode[] } {
  let inline = Fragment.empty;
  const blocks: PMNode[] = [];
  let schema: PMNode['type']['schema'] | null = null;
  const line = (content: Fragment) => {
    if (!content.size) return;
    if (inline.size && schema) inline = inline.addToEnd(schema.nodes.hardBreak.create());
    content.forEach((n) => {
      inline = inline.addToEnd(n);
    });
  };
  const walk = (frag: Fragment) => {
    if (frag.firstChild?.isInline) return line(frag);
    frag.forEach((n) => {
      schema = n.type.schema;
      const { nodes } = schema;
      if (n.type.name === 'codeBlock') line(linesInline(schema, n.textContent));
      else if (n.isTextblock) line(n.content);
      else if (n.type.name === 'mathBlock') line(Fragment.from(nodes.mathInline.create({ latex: n.attrs.latex })));
      else if ((n.type.name === 'pageRef' || n.type.name === 'pageLink') && n.attrs.pageId) line(Fragment.from(nodes.mention.create({ kind: 'page', pageId: n.attrs.pageId })));
      else if (n.type.name === 'blockContainer' && n.firstChild && ATOM_TYPES.has(n.firstChild.type.name) && !['mathBlock', 'pageRef', 'pageLink', 'divider'].includes(n.firstChild.type.name)) blocks.push(n);
      else walk(n.content);
    });
  };
  walk(slice.content);
  return { inline, blocks };
}

/** Write a grid into the table from the caret's cell on, adding the rows and columns it needs. */
export function pasteCells(state: EditorState, tr: Transaction, cells: Fragment[][]): Transaction {
  const at = cellAt(tr.selection.$from);
  if (!at) return tr;
  const values = cells.slice(0, MAX_ROWS);
  const grid = gridOf(at.table);
  const widths = widthsOf(at.table);
  const cols = Math.max(widths.length, at.col + Math.max(...values.map((r) => r.length)));
  while (widths.length < cols) widths.push(DEFAULT_WIDTH);
  grid.forEach((r) => {
    while (r.length < cols) r.push(emptyCell(at.table));
  });
  while (grid.length < at.row + values.length) grid.push(Array.from({ length: cols }, () => emptyCell(at.table)));
  const cell = state.schema.nodes.tableCell;
  values.forEach((r, i) => r.forEach((v, j) => (grid[at.row + i][at.col + j] = cell.create(null, v))));
  tr.replaceWith(at.tablePos, at.tablePos + at.table.nodeSize, rebuilt(at.table, grid, widths));
  const last = values[values.length - 1];
  return selectCell(tr, at.tablePos, at.row + values.length - 1, at.col + Math.max(0, last.length - 1));
}
