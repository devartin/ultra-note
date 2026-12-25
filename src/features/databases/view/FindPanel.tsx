/**
 * "Search or filter": one panel for finding rows. The field searches live; what is typed also narrows the list of
 * properties and choices below it ("won" offers "Stage is Won"), so a rule is one word and Enter away. The rules that
 * are on stand between the two.
 */
import { Plus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Filter, Property } from '@/backend/types';
import { cn } from '@/lib/cn';
import { useDbView } from '../context';
import { groupChildren } from '../engine/filter';
import { optionsOf } from '../engine/values';
import { defaultCondition, FilterBuilder, normalizeRoot, virtualProp } from '../filter/FilterBuilder';
import { TypeIcon } from '../properties/meta';

interface Offer {
  key: string;
  prop: Property;
  label: string;
  hint?: string;
  rule: Filter;
}

/** Properties shown before "All properties". */
const FIRST = 7;

/** The rules a search word can stand for: properties by name, then choices by name. */
export function offersFor(props: readonly Property[], q: string): Offer[] {
  const s = q.trim().toLowerCase();
  const usable = [...props.filter((p) => p.type !== 'secret'), virtualProp('$created'), virtualProp('$updated')];
  const byName = usable.filter((p) => !s || p.name.toLowerCase().includes(s)).map((p): Offer => ({ key: p.id, prop: p, label: p.name, rule: defaultCondition(p) }));
  if (!s) return byName;
  const byChoice = usable.flatMap((p) =>
    p.type === 'select' || p.type === 'status' || p.type === 'multi_select'
      ? optionsOf(p)
          .filter((o) => o.name.toLowerCase().includes(s))
          .map((o): Offer => ({ key: `${p.id}:${o.id}`, prop: p, label: o.name, hint: p.name, rule: p.type === 'multi_select' ? { prop: p.id, op: 'any_of', value: [o.id] } : { prop: p.id, op: 'eq', value: o.id } }))
      : [],
  );
  return [...byChoice, ...byName];
}

export function FindPanel({ onClose, toRows }: { onClose: () => void; toRows: () => void }) {
  const { schema, view, patchView, search, setSearch, readOnly } = useDbView();
  const [q, setQ] = useState(search);
  const [all, setAll] = useState(false);
  /** With rules on, the columns for one more are behind "Add another rule". */
  const [more, setMore] = useState(false);
  const [fresh, setFresh] = useState<number>();
  const [hi, setHi] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const setter = useRef(setSearch);
  setter.current = setSearch;
  const cleared = useRef(false);
  useEffect(() => {
    if (cleared.current) return;
    const h = setTimeout(() => setter.current(q.trim()), 160);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => setHi(-1), [q]);
  // The typed filter is saved a moment after the last key, not on every one.
  const [local, setLocal] = useState(view.filter);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsaved = useRef<{ f: Filter | undefined } | null>(null);
  useEffect(() => {
    if (!unsaved.current) setLocal(view.filter);
  }, [view.filter]);
  const patch = useRef(patchView);
  patch.current = patchView;
  const saveNow = () => {
    if (timer.current) clearTimeout(timer.current);
    const u = unsaved.current;
    unsaved.current = null;
    if (u) patch.current({ filter: u.f });
  };
  useEffect(() => () => saveNow(), []);
  const change = (f: Filter | undefined, now = false) => {
    setLocal(f);
    unsaved.current = { f };
    if (timer.current) clearTimeout(timer.current);
    if (now) saveNow();
    else timer.current = setTimeout(saveNow, 220);
  };

  // The properties this view shows come first, in its order.
  const props = useMemo(() => {
    const at = (p: Property) => (view.visibleProps.includes(p.id) ? view.visibleProps.indexOf(p.id) : 999);
    return [...schema.properties].sort((a, b) => at(a) - at(b));
  }, [schema.properties, view.visibleProps]);
  const offers = useMemo(() => offersFor(props, q), [props, q]);
  const rules = groupChildren(normalizeRoot(local)).length > 0;
  const folded = rules && !more && !q.trim();
  const shown = folded ? [] : q.trim() || all ? offers.slice(0, 40) : offers.slice(0, FIRST);
  const add = (o: Offer) => {
    const root = normalizeRoot(local);
    const kids = [...groupChildren(root), o.rule];
    change('or' in root ? { or: kids } : { and: kids }, true);
    setFresh(kids.length - 1);
    setQ('');
    setter.current('');
    setAll(false);
    setMore(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(-1, Math.min(shown.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1)));
      setHi(next);
      list.current?.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (hi >= 0 && shown[hi]) add(shown[hi]);
      else {
        setter.current(q.trim());
        onClose();
        toRows();
      }
    } else if (e.key === 'Escape' && q) {
      cleared.current = true;
      setter.current('');
    }
  };
  return (
    <>
      <div className="edb-find">
        <Search size={16} aria-hidden />
        <input ref={input} autoFocus value={q} onChange={(e) => ((cleared.current = false), setQ(e.target.value))} onKeyDown={onKey} placeholder="Search these rows" aria-label="Search rows" role="combobox" aria-expanded aria-controls="edb-find-list" aria-activedescendant={hi >= 0 ? `edb-find-${hi}` : undefined} />
        {q ? (
          <button type="button" className="edb-find-clear" aria-label="Clear search" onClick={() => (setQ(''), input.current?.focus())}>
            <X size={14} aria-hidden />
          </button>
        ) : null}
      </div>
      {rules ? <FilterBuilder schema={schema} filter={local} fresh={fresh} onChange={(f) => change(f)} /> : null}
      {!readOnly ? (
        <div ref={list} id="edb-find-list" role="listbox" aria-label="Show only rows where" className="edb-find-list">
          {shown.length ? <div className="emp-menu-header">{rules ? 'Add another rule' : 'Show only rows where'}</div> : null}
          {shown.map((o, i) => (
            <button key={o.key} type="button" id={`edb-find-${i}`} data-i={i} role="option" aria-selected={i === hi} tabIndex={-1} className={cn('emp-menu-item w-full', i === hi && 'is-hi')} onMouseEnter={() => setHi(i)} onMouseLeave={() => setHi(-1)} onClick={() => add(o)}>
              <span className="emp-menu-icon">
                <TypeIcon type={o.prop.type} size={16} />
              </span>
              <span className="emp-menu-label text-left">{o.hint ? `${o.hint} is ${o.label}` : o.label}</span>
            </button>
          ))}
          {folded ? (
            <button type="button" className="emp-menu-item w-full" onClick={() => (setMore(true), input.current?.focus())}>
              <span className="emp-menu-icon">
                <Plus size={16} aria-hidden />
              </span>
              <span className="emp-menu-label text-left">Add another rule</span>
            </button>
          ) : !q.trim() && !all && offers.length > FIRST ? (
            <button type="button" className="emp-menu-item w-full" onClick={() => setAll(true)}>
              <span className="emp-menu-icon" />
              <span className="emp-menu-label text-left text-tertiary">{offers.length - FIRST} more</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
