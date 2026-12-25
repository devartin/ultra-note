/**
 * Property-type metadata (§8.1, §8.4, §8.5): labels, filter operators, aggregate functions, groupability and the
 * default config of each of the 25 v1 types. Formula and rollup use the operators of their result type.
 */
import type { AggFn, FilterOp, Property, PropType } from '@/backend/types';

export type TypeFamily = 'text' | 'number' | 'select' | 'status' | 'multi' | 'date' | 'checkbox' | 'relation' | 'files' | 'other';

export interface TypeMeta {
  type: PropType;
  label: string;
  family: TypeFamily;
  description: string;
  /** Can be created from the "+ property" menu. */
  creatable: boolean;
  /** Other names people know it by, for the type search. */
  words?: string;
}

export const TYPE_META: Record<PropType, TypeMeta> = {
  title: { type: 'title', label: 'Title', family: 'text', description: 'The name of each row', creatable: false },
  text: { type: 'text', label: 'Text', family: 'text', description: 'Notes, descriptions, anything', creatable: true },
  number: { type: 'number', label: 'Number', family: 'number', description: 'Numbers, percentages, bars', creatable: true },
  money: { type: 'money', label: 'Money', family: 'number', description: 'Exact amounts with a currency', creatable: true },
  select: { type: 'select', label: 'Select', family: 'select', description: 'One choice from a list', creatable: true, words: 'dropdown category choice person' },
  multi_select: { type: 'multi_select', label: 'Tags', family: 'multi', description: 'As many choices as you like', creatable: true, words: 'multi-select multiselect labels' },
  status: { type: 'status', label: 'Status', family: 'status', description: 'To do, in progress or done', creatable: true, words: 'stage state progress' },
  date: { type: 'date', label: 'Date', family: 'date', description: 'A day, a time or a range', creatable: true },
  checkbox: { type: 'checkbox', label: 'Checkbox', family: 'checkbox', description: 'Done or not', creatable: true },
  url: { type: 'url', label: 'Web link', family: 'text', description: 'An address on the web', creatable: true, words: 'url website' },
  email: { type: 'email', label: 'Email', family: 'text', description: 'An email address', creatable: true },
  phone: { type: 'phone', label: 'Phone', family: 'text', description: 'A phone number', creatable: true },
  files: { type: 'files', label: 'Files', family: 'files', description: 'Documents and pictures', creatable: true, words: 'files & media attachments images photos' },
  relation: { type: 'relation', label: 'Linked rows', family: 'relation', description: 'Rows of another database', creatable: true, words: 'relation connect lookup' },
  rollup: { type: 'rollup', label: 'Summary of linked rows', family: 'other', description: 'A count, sum or date from linked rows', creatable: true, words: 'rollup total' },
  formula: { type: 'formula', label: 'Formula', family: 'other', description: 'Worked out from other properties', creatable: true, words: 'calculate compute' },
  created_time: { type: 'created_time', label: 'Created time', family: 'date', description: 'When the row was created', creatable: true },
  updated_time: { type: 'updated_time', label: 'Last edited', family: 'date', description: 'When the row last changed', creatable: true },
  unique_id: { type: 'unique_id', label: 'ID', family: 'text', description: 'A number each row gets, like TASK-12', creatable: true, words: 'unique counter' },
  rating: { type: 'rating', label: 'Rating', family: 'number', description: 'Stars or hearts', creatable: true, words: 'stars score' },
  progress: { type: 'progress', label: 'Progress', family: 'number', description: 'How far along, from 0 to 100%', creatable: true, words: 'percent bar ring' },
  ticker: { type: 'ticker', label: 'Stock price', family: 'text', description: 'A stock, fund or crypto with its price', creatable: true, words: 'ticker symbol' },
  recurrence: { type: 'recurrence', label: 'Repeat', family: 'other', description: 'A schedule, like every Monday', creatable: true, words: 'recurrence recurring' },
  secret: { type: 'secret', label: 'Secret', family: 'other', description: 'Stored encrypted. Only the last 4 characters show', creatable: true, words: 'password key encrypted' },
  computed: { type: 'computed', label: 'Computed', family: 'other', description: 'Filled in by an app', creatable: false },
};

export const CREATE_ORDER: PropType[] = [
  'text', 'number', 'money', 'select', 'multi_select', 'status', 'date', 'checkbox', 'url', 'email', 'phone', 'files', 'relation',
  'rollup', 'formula', 'created_time', 'updated_time', 'unique_id', 'rating', 'progress', 'ticker', 'recurrence', 'secret',
];

/** How many of `CREATE_ORDER` "Add a property" shows before "more types": what most people reach for. */
export const FIRST_TYPES: PropType[] = ['text', 'number', 'money', 'select', 'multi_select', 'status', 'date', 'checkbox', 'files'];

/** Types a search finds by name, by an older or other name, or by what they are for. */
export function findTypes(q: string): PropType[] {
  const s = q.trim().toLowerCase();
  if (!s) return CREATE_ORDER;
  const at = (t: PropType) => {
    const m = TYPE_META[t];
    if (m.label.toLowerCase().startsWith(s)) return 0;
    if (m.label.toLowerCase().includes(s)) return 1;
    return m.words?.includes(s) ? 2 : m.description.toLowerCase().includes(s) ? 3 : 9;
  };
  return CREATE_ORDER.filter((t) => at(t) < 9).sort((a, b) => at(a) - at(b));
}

/** What the two directions of a sort mean for this kind of value. */
export function sortWords(p: Pick<Property, 'type' | 'config'> | undefined, dir: 'asc' | 'desc'): string {
  const [up, down] = ((): [string, string] => {
    switch (p ? familyOf(p) : 'date') {
      case 'number':
        return ['Smallest first', 'Largest first'];
      case 'date':
        return ['Oldest first', 'Newest first'];
      case 'checkbox':
        return ['Ticked last', 'Ticked first'];
      case 'select':
      case 'status':
      case 'multi':
        return ['In their order', 'In reverse order'];
      default:
        return ['A to Z', 'Z to A'];
    }
  })();
  return dir === 'asc' ? up : down;
}

/** Result family of a formula/rollup from its cached result type ('number'|'money'|'text'|'bool'|'date'|'list'). */
export function resultFamily(kind: string | undefined): TypeFamily {
  switch (kind) {
    case 'number':
    case 'money':
      return 'number';
    case 'bool':
      return 'checkbox';
    case 'date':
      return 'date';
    default:
      return 'text';
  }
}

export function familyOf(p: Pick<Property, 'type' | 'config'>): TypeFamily {
  if (p.type === 'formula' || p.type === 'rollup' || p.type === 'computed') {
    return resultFamily(typeof p.config?.resultType === 'string' ? (p.config.resultType as string) : undefined);
  }
  if (p.type === 'recurrence' || p.type === 'secret') return 'other';
  return TYPE_META[p.type]?.family ?? 'other';
}

const TEXT_OPS: FilterOp[] = ['contains', 'not_contains', 'eq', 'neq', 'starts_with', 'ends_with', 'empty', 'not_empty'];
const NUM_OPS: FilterOp[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty'];
const SELECT_OPS: FilterOp[] = ['eq', 'neq', 'any_of', 'none_of', 'empty', 'not_empty'];
const MULTI_OPS: FilterOp[] = ['any_of', 'all_of', 'none_of', 'empty', 'not_empty'];
const DATE_OPS: FilterOp[] = ['eq', 'before', 'after', 'on_or_before', 'on_or_after', 'between', 'within', 'empty', 'not_empty'];

export function operatorsFor(p: Pick<Property, 'type' | 'config'>): FilterOp[] {
  if (p.type === 'status') return [...SELECT_OPS.slice(0, 4), 'group_eq', 'empty', 'not_empty'];
  if (p.type === 'files') return ['empty', 'not_empty'];
  if (p.type === 'relation') return ['contains', 'not_contains', 'empty', 'not_empty'];
  if (p.type === 'secret' || p.type === 'recurrence') return ['empty', 'not_empty'];
  switch (familyOf(p)) {
    case 'text':
      return TEXT_OPS;
    case 'number':
      return NUM_OPS;
    case 'select':
      return SELECT_OPS;
    case 'multi':
      return MULTI_OPS;
    case 'date':
      return DATE_OPS;
    case 'checkbox':
      return ['checked', 'unchecked'];
    default:
      return ['empty', 'not_empty'];
  }
}

export const OP_LABEL: Record<FilterOp, string> = {
  eq: 'is',
  neq: 'is not',
  contains: 'contains',
  not_contains: 'does not contain',
  starts_with: 'starts with',
  ends_with: 'ends with',
  empty: 'is empty',
  not_empty: 'is not empty',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  between: 'is between',
  any_of: 'is any of',
  none_of: 'is none of',
  all_of: 'has all of',
  group_eq: 'is in group',
  before: 'is before',
  after: 'is after',
  on_or_before: 'is on or before',
  on_or_after: 'is on or after',
  within: 'is within',
  checked: 'is checked',
  unchecked: 'is unchecked',
};

export function opNeedsValue(op: FilterOp): boolean {
  return !['empty', 'not_empty', 'checked', 'unchecked'].includes(op);
}

export const AGG_LABEL: Record<AggFn, string> = {
  count: 'Count all',
  count_values: 'Count values',
  count_unique: 'Count unique',
  empty: 'Count empty',
  not_empty: 'Count not empty',
  pct_empty: 'Percent empty',
  pct_not_empty: 'Percent not empty',
  sum: 'Sum',
  avg: 'Average',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  range: 'Range',
  earliest: 'Earliest',
  latest: 'Latest',
  checked: 'Checked',
  unchecked: 'Unchecked',
  pct_checked: 'Percent checked',
};

/** Short prefix shown in the footer cell before the value. */
export const AGG_SHORT: Record<AggFn, string> = {
  count: 'Count',
  count_values: 'Values',
  count_unique: 'Unique',
  empty: 'Empty',
  not_empty: 'Not empty',
  pct_empty: 'Empty',
  pct_not_empty: 'Not empty',
  sum: 'Sum',
  avg: 'Avg',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  range: 'Range',
  earliest: 'Earliest',
  latest: 'Latest',
  checked: 'Done',
  unchecked: 'Left',
  pct_checked: 'Done',
};

const BASE_AGGS: AggFn[] = ['count', 'count_values', 'count_unique', 'empty', 'not_empty', 'pct_empty', 'pct_not_empty'];

export function aggsFor(p: Pick<Property, 'type' | 'config'>): AggFn[] {
  switch (familyOf(p)) {
    case 'number':
      return [...BASE_AGGS, 'sum', 'avg', 'median', 'min', 'max', 'range'];
    case 'date':
      return [...BASE_AGGS, 'earliest', 'latest', 'range'];
    case 'checkbox':
      return ['count', 'checked', 'unchecked', 'pct_checked'];
    default:
      return BASE_AGGS;
  }
}

export const GROUPABLE_TYPES: PropType[] = ['select', 'status', 'multi_select', 'checkbox', 'date', 'created_time', 'updated_time', 'relation', 'text', 'title', 'url', 'email', 'phone', 'rating'];

export function isGroupable(p: Pick<Property, 'type'>): boolean {
  return GROUPABLE_TYPES.includes(p.type);
}

/** Board columns come from select / status / checkbox (§8.3). */
export function isBoardGroupable(p: Pick<Property, 'type'>): boolean {
  return p.type === 'select' || p.type === 'status' || p.type === 'checkbox' || p.type === 'multi_select';
}

export function isDateLike(p: Pick<Property, 'type' | 'config'>): boolean {
  return familyOf(p) === 'date';
}

export function isNumeric(p: Pick<Property, 'type' | 'config'>): boolean {
  return familyOf(p) === 'number';
}

export const DEFAULT_STATUS_OPTIONS = [
  { name: 'Not started', color: 'gray', group: 'todo' },
  { name: 'In progress', color: 'blue', group: 'in_progress' },
  { name: 'Done', color: 'green', group: 'complete' },
] as const;

/** Default config for a new property of `type` (the mock adds ids to options). Money is in the workspace's `currency`. */
export function defaultConfig(type: PropType, currency = 'USD'): Record<string, unknown> {
  switch (type) {
    // A new number reads 1,250 (VIS-09); Rust's create_prop_tx fills the same format when none is given.
    case 'number':
      return { format: 'comma', display: 'number' };
    case 'money':
      return { currency, perRowCurrency: false, decimals: 2 };
    case 'select':
    case 'multi_select':
      return { options: [], sort: 'manual' };
    case 'status':
      return { options: DEFAULT_STATUS_OPTIONS.map((o) => ({ ...o })), sort: 'manual' };
    // No format of their own: dates follow Settings (Region, Date format, Clock) until one is picked here.
    case 'date':
    case 'created_time':
    case 'updated_time':
      return {};
    case 'unique_id':
      return { prefix: '' };
    case 'rating':
      return { max: 5, icon: 'star' };
    case 'progress':
      return { display: 'bar' };
    case 'ticker':
      return { showQuote: true };
    case 'relation':
      return { targetDatabaseId: null, dual: null, limit: 'many' };
    case 'rollup':
      return { relationPropId: null, targetPropId: null, fn: 'count_all' };
    case 'formula':
      return { expression: '' };
    default:
      return {};
  }
}

export const ROLLUP_FNS: { fn: string; label: string; family?: TypeFamily[] }[] = [
  { fn: 'show_original', label: 'Show original' },
  { fn: 'show_unique', label: 'Show unique values' },
  { fn: 'count_all', label: 'Count all' },
  { fn: 'count_values', label: 'Count values' },
  { fn: 'count_unique', label: 'Count unique values' },
  { fn: 'count_empty', label: 'Count empty' },
  { fn: 'count_not_empty', label: 'Count not empty' },
  { fn: 'pct_empty', label: 'Percent empty' },
  { fn: 'pct_not_empty', label: 'Percent not empty' },
  { fn: 'sum', label: 'Sum', family: ['number'] },
  { fn: 'average', label: 'Average', family: ['number'] },
  { fn: 'median', label: 'Median', family: ['number'] },
  { fn: 'min', label: 'Min', family: ['number'] },
  { fn: 'max', label: 'Max', family: ['number'] },
  { fn: 'range', label: 'Range', family: ['number'] },
  { fn: 'earliest', label: 'Earliest date', family: ['date'] },
  { fn: 'latest', label: 'Latest date', family: ['date'] },
  { fn: 'date_range', label: 'Date range', family: ['date'] },
  { fn: 'checked', label: 'Checked', family: ['checkbox'] },
  { fn: 'unchecked', label: 'Unchecked', family: ['checkbox'] },
  { fn: 'pct_checked', label: 'Percent checked', family: ['checkbox'] },
  { fn: 'pct_unchecked', label: 'Percent unchecked', family: ['checkbox'] },
];
