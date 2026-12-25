/**
 * Copy and paste in a table. Copied cells go out as text (tab-separated, as every spreadsheet reads it) and are also
 * remembered as values, so pasting them back here keeps what text can't carry: links to rows, files, formatting.
 * Text from anywhere else is read with the rules of a table import (engine/tableImport.ts) in the person's own number
 * and date format; an option that doesn't exist yet is added, a value its column can't hold is left out and counted.
 */
import type { CellValue, DbSchema, Id, Property, RowDTO } from '@/backend/types';
import { parseNatural } from '@/lib/nlp';
import { regionDayFirst } from '@/features/search/dayOrder';
import { notify } from '@/stores/toasts';
import { nextTagColor } from '@/ui/Tag';
import { cellFor } from './engine/filter';
import { formatCell, moneyCurrency } from './engine/format';
import { amountMoney, amountNumber, markCurrency, readAmount } from './engine/moneyText';
import { importCell, splitList } from './engine/tableImport';
import { linesForSelection, parseTsv, toTsv } from './engine/tsv';
import { tiled } from './views/cellBlock';
import { isoDayOf, isReadOnlyType, optionsOf, rowTitle } from './engine/values';
import { typedDecimal } from './engine/typed';
import { upsertOption } from './properties/OptionPicker';
import { relationCache, useSchemas } from './store';
import type { ViewController } from './ViewController';

/** New rows a paste adds at most; more than that is an import. */
export const PASTE_MAX_ROWS = 2000;
/** Options a paste adds to one property at most. */
const MAX_NEW_OPTIONS = 100;

let copied: { text: string; cells: { prop: Property; value: CellValue | undefined }[][] } | null = null;

const valueOf = (row: RowDTO, p: Property) => cellFor(row, p.type === 'created_time' ? '$created' : p.type === 'updated_time' ? '$updated' : p.id);

/** One cell as the person sees it. */
export function cellText(row: RowDTO, p: Property): string {
  if (p.type === 'title') return rowTitle(row, p.id);
  if (p.type === 'secret') return '';
  return formatCell(valueOf(row, p), p, { relationTitle: (id) => relationCache.title(p.id, id)?.title });
}

/** The text of these cells, remembered as values for a paste in this window. */
export function copyRows(rows: RowDTO[], props: (Property | undefined)[]): string {
  const cols = props.filter((p): p is Property => !!p);
  const single = rows.length === 1 && cols.length === 1;
  const text = single ? cellText(rows[0], cols[0]) : toTsv(rows.map((r) => cols.map((p) => cellText(r, p))));
  copied = { text, cells: rows.map((r) => cols.map((prop) => ({ prop, value: valueOf(r, prop) }))) };
  return text;
}

/** A copied value as it is, when the column can hold it as it is. */
function sameValue(from: Property, to: Property): boolean {
  if (from.type !== to.type) return false;
  if (from.id === to.id) return true;
  if (from.type === 'relation') return from.config.targetDatabaseId === to.config.targetDatabaseId && to.config.limit !== 'one';
  return !['select', 'status', 'multi_select', 'money', 'rating', 'secret'].includes(from.type);
}

/** Text as a value of `p`, in the person's own format; `null` clears, `undefined` doesn't fit. */
export function readCell(p: Property, raw: string): CellValue | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  if (p.type === 'number') {
    const a = readAmount(s, typedDecimal() === ',');
    const n = a && amountNumber(a);
    return n === null ? undefined : { t: 'number', v: n };
  }
  if (p.type === 'money') {
    const a = readAmount(s, typedDecimal() === ',');
    const v = a && amountMoney(a);
    if (!a || v === null) return undefined;
    const own = moneyCurrency(p);
    const cur = markCurrency(a.mark, [own]) ?? own;
    // €5 is five euros, not five dollars: only a column where rows keep their own currency can take it.
    return cur === own || p.config.perRowCurrency ? { t: 'money', v, cur } : undefined;
  }
  // A time without a zone is the time on this computer's clock.
  const v = importCell(p, raw, { dayFirst: regionDayFirst(), decimalComma: typedDecimal() === ',', tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (typeof v === 'object') return v.value;
  if (p.type === 'date') {
    const r = parseNatural(s, new Date(), { dayFirst: regionDayFirst() });
    if (r.start) {
      const one = (d: Date) => (r.hasTime ? d.toISOString() : isoDayOf(d.getTime()));
      return { t: 'date', v: { start: one(r.start), ...(r.end ? { end: one(r.end) } : {}), time: !!r.hasTime } };
    }
  }
  return undefined;
}

export interface PasteTarget {
  text: string;
  /** The visible columns from the cursor's on. */
  props: Property[];
  schema: DbSchema;
  controller: ViewController;
  /** Up to `n` rows from the cursor's on. */
  rows: (n: number) => Promise<RowDTO[]>;
  /** The selected rows in the order they are drawn, when the cursor is on one of several: the paste stays inside them. */
  selected?: () => RowDTO[] | Promise<RowDTO[]>;
  /** A block of cells is marked: `rows` and `props` start at its first corner, and one value or one line fills it. */
  block?: { rows: number; cols: number };
  /** Where rows past the end go. */
  newRow: { group?: string; values?: Record<Id, CellValue> };
}

export async function pasteText({ text, props, schema, controller, rows, selected, block, newRow }: PasteTarget): Promise<void> {
  const mine = copied && copied.text === text.replace(/\r\n?/g, '\n') ? copied.cells : null;
  const own = mine && block ? tiled(mine, block.rows, block.cols) : mine;
  const lines = own ? null : parseTsv(text);
  const grid = lines && block ? tiled(lines, block.rows, block.cols) : lines;
  const height = own ? own.length : grid!.length;
  const lineWidth = own ? (own[0]?.length ?? 0) : Math.max(...grid!.map((r) => r.length));
  const width = Math.min(props.length, lineWidth);
  try {
    const picked = selected ? await selected() : null;
    const plan = picked ? linesForSelection(height, lineWidth, picked.length) : null;
    const at = picked && plan ? picked.slice(0, plan.used) : await rows(height);
    const cols = grid ? await withOptions(schema.database.id, props.slice(0, width), grid) : props.slice(0, width);
    let left = 0;
    let written = 0;
    const cellsOf = (line: number): Record<Id, CellValue | null> => {
      const out: Record<Id, CellValue | null> = {};
      cols.forEach((p, c) => {
        // Computed columns keep their place in the pasted block; there is nothing to write in them.
        if (isReadOnlyType(p.type) || p.type === 'secret') return;
        const src = own?.[line]?.[c];
        const raw = own ? (src ? cellTextOf(src) : '') : (grid![line][c] ?? '');
        if (!own && c >= grid![line].length) return;
        const v = src && sameValue(src.prop, p) ? (src.value ?? null) : readCell(p, raw);
        if (v === undefined) left++;
        else {
          out[p.id] = v;
          written++;
        }
      });
      return out;
    };
    const updates: { id: Id; values: Record<Id, CellValue | null> }[] = [];
    const before: typeof updates = [];
    at.forEach((row, i) => {
      const values = cellsOf(plan ? plan.line(i) : i);
      if (!Object.keys(values).length) return;
      updates.push({ id: row.id, values });
      before.push({ id: row.id, values: Object.fromEntries(Object.keys(values).map((k) => [k, row.values[k] ?? null])) });
    });
    // One value that fits none of the rows it fills is one value that doesn’t fit.
    if (plan && height === 1 && lineWidth === 1) left = Math.min(left, 1);
    const over = plan ? 0 : Math.max(0, height - at.length);
    const added = Array.from({ length: Math.min(over, PASTE_MAX_ROWS) }, (_, i) => ({
      ...newRow.values,
      ...Object.fromEntries(Object.entries(cellsOf(at.length + i)).filter((e): e is [string, CellValue] => e[1] !== null)),
    }));
    const note = [
      left ? `${left === 1 ? '1 value doesn’t' : `${left} values don’t`} fit ${left === 1 ? 'its column' : 'their columns'}` : '',
      plan?.leftOut ? `${plan.leftOut} of the ${height} lines ${plan.leftOut === 1 ? 'was' : 'were'} left out, because ${at.length} rows are selected` : '',
      over > PASTE_MAX_ROWS ? `only the first ${PASTE_MAX_ROWS.toLocaleString('en-US')} new rows were added; import the file for more` : '',
    ].filter(Boolean).join(', and ');
    if (!written) {
      if (left) notify.warning('Nothing pasted', { description: `${note[0].toUpperCase()}${note.slice(1)}.` });
      return;
    }
    if (updates.length === 1 && !added.length && !left && written === 1) {
      await controller.updateCells(updates[0].id, updates[0].values, { label: 'Paste' });
      return;
    }
    const what = `Pasted ${written === 1 ? '1 value' : `${written} values`}`;
    await controller.createMany(added, 'Paste', { also: updates, before, group: newRow.group, toast: note ? `${what}. ${note[0].toUpperCase()}${note.slice(1)}.` : what });
  } catch (e) {
    notify.fromError(e, "Couldn’t paste");
  }
}

/** The cells of a block emptied, as one step. Computed columns and names stay as they are. */
export async function clearCells(rows: readonly RowDTO[], props: readonly Property[], controller: Pick<ViewController, 'createMany'>): Promise<void> {
  const cols = props.filter((p) => !isReadOnlyType(p.type) && p.type !== 'title');
  await writeCells(rows, controller, 'Clear cells', (row) => Object.fromEntries(cols.filter((p) => row.values[p.id] != null).map((p) => [p.id, null])));
}

/** ⌘D and ⌘R in a block: the first row's values go down, the first column's go right. */
export async function fillCells(rows: readonly RowDTO[], props: readonly Property[], to: 'down' | 'right', controller: Pick<ViewController, 'createMany'>): Promise<void> {
  let left = 0;
  const cell = (from: RowDTO, src: Property, p: Property): CellValue | null | undefined => {
    const value = valueOf(from, src);
    return sameValue(src, p) ? (value ?? null) : readCell(p, cellTextOf({ prop: src, value }));
  };
  await writeCells(rows, controller, to === 'down' ? 'Fill down' : 'Fill right', (row, i) => {
    const out: Record<Id, CellValue | null> = {};
    props.forEach((p, c) => {
      if (to === 'down' ? i === 0 : c === 0) return;
      if (isReadOnlyType(p.type) || p.type === 'secret') return;
      const v = to === 'down' ? cell(rows[0], p, p) : cell(row, props[0], p);
      if (v === undefined) left++;
      else out[p.id] = v;
    });
    return out;
  }, () => (left ? `${left === 1 ? '1 value doesn’t fit its column and was' : `${left} values don’t fit their columns and were`} left out.` : undefined));
}

/** Writes what `valuesFor` says into each row, as one step that ⌘Z takes back whole. */
async function writeCells(rows: readonly RowDTO[], controller: Pick<ViewController, 'createMany'>, label: string, valuesFor: (row: RowDTO, i: number) => Record<Id, CellValue | null>, say: () => string | undefined = () => undefined): Promise<void> {
  const also: { id: Id; values: Record<Id, CellValue | null> }[] = [];
  const before: typeof also = [];
  rows.forEach((row, i) => {
    const values = valuesFor(row, i);
    if (!Object.keys(values).length) return;
    also.push({ id: row.id, values });
    before.push({ id: row.id, values: Object.fromEntries(Object.keys(values).map((k) => [k, row.values[k] ?? null])) });
  });
  if (also.length) await controller.createMany([], label, { also, before, toast: say() });
  else if (say()) notify.warning('Nothing filled', { description: say() });
}

function cellTextOf({ prop, value }: { prop: Property; value: CellValue | undefined }): string {
  if (prop.type === 'secret') return '';
  return formatCell(value, prop, { relationTitle: (id) => relationCache.title(prop.id, id)?.title });
}

/** The columns, with the option names the pasted text uses added to their properties. */
async function withOptions(dbId: Id, cols: Property[], grid: string[][]): Promise<Property[]> {
  const out: Property[] = [];
  for (let c = 0; c < cols.length; c++) {
    let p = useSchemas.getState().schemas[dbId]?.properties.find((x) => x.id === cols[c].id) ?? cols[c];
    if (p.type === 'select' || p.type === 'status' || p.type === 'multi_select') {
      const known = new Set(optionsOf(p).map((o) => o.name.toLowerCase()));
      const names = grid.flatMap((r) => (p.type === 'multi_select' ? splitList(r[c] ?? '') : [(r[c] ?? '').trim()])).filter(Boolean);
      let room = MAX_NEW_OPTIONS;
      for (const name of names) {
        if (known.has(name.toLowerCase()) || name.length > 200 || room-- <= 0) continue;
        known.add(name.toLowerCase());
        p = (await upsertOption(dbId, p, { name, color: nextTagColor(name, optionsOf(p).map((o) => o.color)), group: p.type === 'status' ? 'todo' : undefined })) ?? p;
      }
    }
    out.push(p);
  }
  return out;
}
