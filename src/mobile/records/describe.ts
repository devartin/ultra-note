/**
 * What a record says about itself: the quiet line under its title in a list, and which properties its page shows first
 * (calm plan §3). Pure, for the tests; the words come from the same formatter as the desktop's cells.
 */
import type { BlockColor, CellValue, DbSchema, Id, Property, RowDTO, View } from '@/backend/types';
import { formatCell, formatMoneyValue, formulaCurrency } from '@/features/databases/engine/format';
import { cellOptionIds, isEmptyCell, isReadOnlyType, optionById, plainText } from '@/features/databases/engine/values';

/** One thing in the quiet line. */
export interface Piece {
  prop: Property;
  text: string;
  /** The colour of the option, for the small mark before it. */
  color?: BlockColor;
  /** Hidden while numbers are hidden. */
  sensitive?: boolean;
  /** Linked records: their titles arrive by themselves. */
  links?: Id[];
}

/** Text longer than this is a note, not a fact to scan. */
const SHORT = 28;
export const MAX_PIECES = 2;
/** Filled properties a record shows before "n more details". */
export const FIRST_FACTS = 7;
/** What a new, empty record offers at once. */
const FRESH_FACTS = 5;

/** Never in the quiet line: ids, addresses, files, and what the app writes by itself. */
const NOT_IN_LINE = new Set<Property['type']>(['title', 'unique_id', 'url', 'email', 'phone', 'files', 'secret', 'created_time', 'updated_time']);

export function titleOf(row: Pick<RowDTO, 'values'> | undefined, schema: DbSchema): string {
  const c = row?.values[schema.database.primaryPropId];
  return c?.t === 'text' ? plainText(c.v).trim() : '';
}

/** The value of a property on a row; created and edited times live on the row itself. */
export function cellOf(row: RowDTO, p: Property): CellValue | undefined {
  const c = row.values[p.id];
  if (c) return c;
  if (p.type === 'created_time') return { t: 'ts', v: row.createdAt };
  if (p.type === 'updated_time') return { t: 'ts', v: row.updatedAt };
  return undefined;
}

/** The view's properties in its order, without the title. */
export function viewProps(schema: DbSchema, view: View | undefined): Property[] {
  const byId = new Map(schema.properties.map((p) => [p.id, p] as const));
  return (view?.visibleProps ?? []).map((id) => byId.get(id)).filter((p): p is Property => !!p && p.id !== schema.database.primaryPropId);
}

/**
 * The property a circle in front of the row ticks: the first thing the view shows after the title is a checkbox
 * ("Packed" on a packing list), or the app says it is what "done" means.
 */
export function doneProp(schema: DbSchema, view: View | undefined): Property | undefined {
  const shown = viewProps(schema, view);
  if (shown[0]?.type === 'checkbox') return shown[0];
  return shown.find((p) => p.type === 'checkbox' && /\.done$/.test(p.role ?? ''));
}

/**
 * The property whose colour stands for a record in a list: its status, else the one choice the view shows. None when the
 * records are ticked, or when two choices would compete.
 */
export function colorProp(props: readonly Property[], skip: ReadonlySet<Id> = new Set()): Property | undefined {
  const of = (type: Property['type']) => props.filter((p) => p.type === type && !skip.has(p.id));
  const choices = of('select');
  return of('status')[0] ?? (choices.length === 1 ? choices[0] : undefined);
}

/** The colour a person gave the chosen option, when it has one. */
export function colorOf(row: RowDTO, p: Property | undefined): string | undefined {
  const c = p ? cellOf(row, p) : undefined;
  return p && c && (c.t === 'select' || c.t === 'status') ? optionById(p, c.v)?.color : undefined;
}

/** A formula over money is money; the desktop's cells say so too. */
export function computedText(p: Property, c: Extract<CellValue, { t: 'computed' }>, props: readonly Property[]): string {
  if (c.v.kind === 'error') return 'Error';
  if (c.v.kind === 'bool') return c.v.value ? 'Yes' : 'No';
  if (c.v.kind === 'number' && typeof c.v.value === 'number') {
    const cur = formulaCurrency(p, props);
    if (cur) return formatMoneyValue(c.v.value, cur);
  }
  return c.v.display;
}

const isNumber = (c: CellValue) => c.t === 'number' || c.t === 'progress' || (c.t === 'computed' && (c.v.kind === 'number' || c.v.kind === 'money'));

/** At most two pieces: what the view shows first, without what the group already says, empty values and long text. */
export function piecesOf(row: RowDTO, schema: DbSchema, props: readonly Property[], skip: ReadonlySet<Id> = new Set()): Piece[] {
  const out: Piece[] = [];
  for (const p of props) {
    if (out.length === MAX_PIECES) break;
    if (skip.has(p.id) || NOT_IN_LINE.has(p.type)) continue;
    const c = cellOf(row, p);
    if (!c || isEmptyCell(c)) continue;
    const piece = pieceOf(c, p, schema);
    if (piece) out.push(piece);
  }
  return out;
}

function pieceOf(c: CellValue, p: Property, schema: DbSchema): Piece | null {
  switch (c.t) {
    case 'select':
    case 'status': {
      const o = optionById(p, c.v);
      return o ? { prop: p, text: o.name, color: o.color } : null;
    }
    case 'multi': {
      const names = cellOptionIds(c).map((id) => optionById(p, id)?.name).filter(Boolean);
      return names.length ? { prop: p, text: names.slice(0, 2).join(' and ') } : null;
    }
    case 'check':
      return { prop: p, text: p.name };
    case 'relation':
      return { prop: p, text: '', links: c.v.slice(0, 2) };
    case 'rating':
      return { prop: p, text: `${p.name} ${c.v} of ${Number(p.config.max ?? 5)}` };
    case 'text': {
      const text = plainText(c.v).trim();
      return text.length <= SHORT && !text.includes('\n') ? { prop: p, text } : null;
    }
    case 'computed': {
      const text = computedText(p, c, schema.properties);
      if (!text || c.v.kind === 'error' || (c.v.kind !== 'number' && c.v.kind !== 'money' && text.length > SHORT)) return null;
      return isNumber(c) ? { prop: p, text: `${p.name} ${text}`, sensitive: true } : { prop: p, text };
    }
    default: {
      const text = formatCell(c, p);
      if (!text) return null;
      // A bare number says nothing without its name; an amount of money does.
      if (isNumber(c)) return { prop: p, text: `${p.name} ${text}`, sensitive: true };
      return { prop: p, text, sensitive: c.t === 'money' };
    }
  }
}

/** Properties of a record's page: the view's order, then the rest of the database; computed ones last. */
export function factProps(schema: DbSchema, view: View | undefined): Property[] {
  const shown = viewProps(schema, view);
  const seen = new Set(shown.map((p) => p.id));
  const rest = schema.properties.filter((p) => !p.hidden && !seen.has(p.id) && p.id !== schema.database.primaryPropId);
  const all = [...shown, ...rest];
  return [...all.filter((p) => !isReadOnlyType(p.type)), ...all.filter((p) => isReadOnlyType(p.type))];
}

/**
 * What shows at once and what waits behind "n more details": filled ones first, at most seven. A new record has none
 * filled, so it offers the first few to fill in. `keep`: properties that stay in sight (just emptied, or the done circle).
 */
export function splitFacts(row: RowDTO, props: readonly Property[], keep: ReadonlySet<Id> = new Set()): { first: Property[]; rest: Property[] } {
  const filled = props.filter((p) => keep.has(p.id) || !isEmptyCell(cellOf(row, p)));
  const mine = filled.filter((p) => !isReadOnlyType(p.type));
  const first = mine.length ? filled.slice(0, FIRST_FACTS) : props.slice(0, FRESH_FACTS);
  const rest = props.filter((p) => !first.includes(p));
  // One more line costs less than the line that hides it.
  return rest.length === 1 ? { first: [...props], rest: [] } : { first, rest };
}
