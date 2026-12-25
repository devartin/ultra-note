/**
 * A filter column's menu: sort the table by the column, and pick which of its values show (with how many rows have
 * each). Apply writes the column's condition (one undo step); Clear shows every row of the column again.
 */
import { ArrowDownAZ, ArrowUpAZ } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { SheetFilterValues } from '@/backend/types';
import { notify } from '@/stores/toasts';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { SearchField } from '@/ui/SearchField';
import { sortWordsOf } from '../sheetActions';
import type { GridController } from '../GridController';

/** Rows the list shows at once (search finds the rest). */
const SHOWN = 300;

export function FilterMenu({ ctrl, col, heading, onDone }: { ctrl: GridController; col: number; heading: string; onDone: () => void }) {
  const [values, setValues] = useState<SheetFilterValues | null>(null);
  const [query, setQuery] = useState('');
  const current = ctrl.filter?.cols.find((c) => c.col === col)?.hidden ?? [];
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(current));

  useEffect(() => {
    let live = true;
    ctrl
      .filterValues(col)
      .then((v) => live && setValues(v))
      .catch((e) => {
        if (!live) return;
        notify.fromError(e, 'Couldn’t list the values');
        setValues({ values: [], truncated: false });
      });
    return () => {
      live = false;
    };
  }, [ctrl, col]);

  const words = sortWordsOf(ctrl, col);
  const q = query.trim().toLowerCase();
  const matching = useMemo(() => (values?.values ?? []).filter((v) => !q || (v.text || 'empty').toLowerCase().includes(q)), [values, q]);
  const shown = matching.slice(0, SHOWN);
  const allOn = matching.every((v) => !hidden.has(v.text));
  const someOn = matching.some((v) => !hidden.has(v.text));

  const toggle = (text: string, on: boolean) =>
    setHidden((h) => {
      const n = new Set(h);
      if (on) n.delete(text);
      else n.add(text);
      return n;
    });
  const toggleAll = (on: boolean) =>
    setHidden((h) => {
      const n = new Set(h);
      for (const v of matching) {
        if (on) n.delete(v.text);
        else n.add(v.text);
      }
      return n;
    });

  // Values hidden before but no longer in the column stay out of the condition.
  const listed = new Set((values?.values ?? []).map((v) => v.text));
  const nextHidden = [...hidden].filter((t) => listed.has(t) || values?.truncated);
  const noneShown = !!values && values.values.length > 0 && values.values.every((v) => hidden.has(v.text));

  const apply = async () => {
    onDone();
    await ctrl.setFilterColumn(col, nextHidden);
  };

  return (
    <div className="emp-filter-menu" aria-label={`Filter ${heading}`}>
      <div className="emp-filter-sort">
        <Button size="sm" variant="ghost" icon={ArrowDownAZ} onClick={() => (onDone(), void ctrl.sortFilterColumn(col, 'asc'))}>
          {words.asc}
        </Button>
        <Button size="sm" variant="ghost" icon={ArrowUpAZ} onClick={() => (onDone(), void ctrl.sortFilterColumn(col, 'desc'))}>
          {words.desc}
        </Button>
      </div>
      {(values?.values.length ?? 0) > 8 ? <SearchField size="sm" autoFocus shortcut={null} placeholder="Search values" value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} aria-label="Search values" /> : null}
      <div className="emp-filter-list" role="group" aria-label="Values to show">
        {values === null ? (
          <p className="emp-filter-note">Loading values…</p>
        ) : matching.length === 0 ? (
          <p className="emp-filter-note">{q ? 'No values match' : 'This column is empty'}</p>
        ) : (
          <>
            <Checkbox checked={allOn ? true : someOn ? 'indeterminate' : false} onCheckedChange={(v) => toggleAll(v)} label={q ? 'Select all matches' : 'Select all'} />
            {shown.map((v) => (
              <div key={v.text} className="emp-filter-row">
                <Checkbox checked={!hidden.has(v.text)} onCheckedChange={(on) => toggle(v.text, on)} label={v.text === '' ? <em>(Empty)</em> : v.text} />
                <span className="emp-filter-count">{v.count}</span>
              </div>
            ))}
            {matching.length > SHOWN || values.truncated ? <p className="emp-filter-note">Showing {shown.length} values. Search to find the others.</p> : null}
          </>
        )}
      </div>
      <div className="emp-filter-foot">
        <Button size="sm" variant="ghost" disabled={!current.length && !hidden.size} onClick={() => (onDone(), void ctrl.setFilterColumn(col, []))}>
          Show all
        </Button>
        <span className="flex-1" />
        <Button size="sm" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={values === null || noneShown} onClick={() => void apply()}>
          Apply
        </Button>
      </div>
    </div>
  );
}
