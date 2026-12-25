/**
 * What a view filter becomes when the column it reads changes type: a port of `convert_property_filters`
 * (crates/emp-store/src/repo/views.rs) for the browser preview. A condition keeps meaning the same rows, so one on an
 * option becomes one on its name ("Stage is not Lost") and back; what the new type can't express goes.
 */
import type { Filter, FilterOp, Property, PropType } from '@/backend/types';
import { MAX_FILTER_DEPTH, type Condition } from './filter';
import { operatorsFor } from './schema';
import { asciiLower, fmtNum, parseBoolText, parseDateText, rustTrim } from './tableImport';
import { optionsOf } from './values';
import { parseNumberText } from './moneyText';

type Kind = 'text' | 'number' | 'select' | 'multi' | 'date' | 'check' | 'other';

function kindOf(t: PropType): Kind {
  switch (t) {
    case 'title': case 'text': case 'url': case 'email': case 'phone': case 'unique_id': case 'ticker': case 'recurrence': case 'secret':
      return 'text';
    case 'number': case 'money': case 'rating': case 'progress':
      return 'number';
    case 'select': case 'status':
      return 'select';
    case 'multi_select':
      return 'multi';
    case 'date': case 'created_time': case 'updated_time':
      return 'date';
    case 'checkbox':
      return 'check';
    default:
      return 'other';
  }
}

export function convertFilter(f: Filter | undefined, from: Property, to: Property, depth = 0): Filter | undefined {
  if (!f) return undefined;
  if ('and' in f || 'or' in f) {
    const kids = ('and' in f ? f.and : f.or).map((k) => convertFilter(k, from, to, depth + 1)).filter((k): k is Filter => !!k);
    return kids.length ? ('and' in f ? { and: kids } : { or: kids }) : undefined;
  }
  return f.prop === from.id ? convertCondition(f, from, to, depth) : f;
}

/** Rust `ops_for`: a check box and tags also take an operator the builder doesn't list. */
function allowed(to: Property, op: FilterOp): boolean {
  if (to.type === 'checkbox') return op === 'checked' || op === 'unchecked' || op === 'eq';
  return operatorsFor(to).includes(op) || (to.type === 'multi_select' && op === 'contains');
}

function convertCondition({ op, value }: Condition, from: Property, to: Property, depth: number): Filter | undefined {
  const was = kindOf(from.type);
  const now = kindOf(to.type);
  const cond = (o: FilterOp, v?: unknown): Filter | undefined => (allowed(to, o) ? ({ prop: to.id, op: o, ...(v === undefined ? {} : { value: v }) } as Filter) : undefined);
  const noValue = op === 'empty' || op === 'not_empty' || op === 'checked' || op === 'unchecked';
  const unfinished = !noValue && (value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length));
  // A rule still being written, or one about being empty, says the same of any type.
  if (unfinished || op === 'empty' || op === 'not_empty') return cond(op, value);
  const choice = (k: Kind) => k === 'select' || k === 'multi';
  if (was === now && !choice(was)) return cond(op, value);

  // What the condition compares with, as the text a person sees.
  const options = optionsOf(from);
  const raw = (Array.isArray(value) ? value : [value]).flatMap((v) => (typeof v === 'string' ? [v] : typeof v === 'number' ? [fmtNum(v)] : typeof v === 'boolean' ? [v ? 'Yes' : 'No'] : []));
  const texts =
    op === 'checked' ? ['Yes'] : op === 'unchecked' ? ['No'] : op === 'group_eq' ? options.filter((o) => raw.includes(o.group ?? 'todo')).map((o) => o.name) : raw.map((x) => options.find((o) => o.id === x)?.name ?? x);
  const negative = op === 'neq' || op === 'none_of' || op === 'not_contains';

  if (choice(now)) {
    // By name: a condition between choice types finds its options again (they keep their ids).
    if ((op === 'contains' || op === 'not_contains' || op === 'starts_with' || op === 'ends_with') && !choice(was)) return undefined;
    const same = (a: string, b: string) => asciiLower(rustTrim(a)) === asciiLower(rustTrim(b));
    const ids = texts.flatMap((t) => optionsOf(to).find((o) => same(o.name, t))?.id ?? []);
    if (!ids.length) return undefined;
    if (op === 'all_of') return now === 'multi' ? cond('all_of', ids) : undefined;
    if (ids.length === 1 && now === 'select') return cond(negative ? 'neq' : 'eq', ids[0]);
    return cond(negative ? 'none_of' : 'any_of', ids);
  }

  // Tags read "Red, Blue" as text: a condition on one of them looks inside it.
  const plain: FilterOp = was === 'multi' ? (negative ? 'not_contains' : 'contains') : negative ? 'neq' : 'eq';
  // `contains`, `before`, `more than`: only between types that share them, with a value the new type reads.
  const one = choice(was) || ['eq', 'neq', 'any_of', 'none_of', 'all_of', 'group_eq', 'checked', 'unchecked'].includes(op) ? plain : op;
  const conds: Filter[] = [];
  for (const t of texts) {
    let c: Filter | undefined;
    if (now === 'text') c = cond(one, t);
    else if (now === 'number') {
      const n = parseNumberText(t);
      c = n === null ? undefined : cond(one, n);
    } else if (now === 'date') {
      const d = parseDateText(t, false);
      c = d ? cond(one, d.start) : undefined;
    } else if (now === 'check') {
      const b = parseBoolText(t);
      if (b !== null && (one === 'eq' || one === 'neq')) c = cond(b === (one === 'eq') ? 'checked' : 'unchecked');
    }
    // One alternative lost would let too few rows through (or too many): the whole condition goes.
    if (!c) return undefined;
    conds.push(c);
  }
  if (conds.length < 2) return conds[0];
  if (depth >= MAX_FILTER_DEPTH) return undefined;
  return negative || op === 'all_of' ? { and: conds } : { or: conds };
}
