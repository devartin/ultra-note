/**
 * A view with nothing in it. A new database says in one line what a row is, with the one key that adds the first and the
 * way to bring rows in from a file; a view that is empty because of its filter or search says which, and clears it.
 */
import { Plus } from 'lucide-react';
import { Button } from '@/ui/Button';
import { useDbView } from '../context';
import { countConditions } from '../engine/filter';
import { filterSummary } from '../filter/FilterBuilder';

export function EmptyRows({ filtered, what = 'rows', onAdd }: { filtered: boolean; what?: 'rows' | 'cards'; /** Adds the row in place, with the cursor in its name. */ onAdd?: () => void }) {
  const { schema, view, search, setSearch, patchView, readOnly, newRow, openImport, inline } = useDbView();
  if (filtered) {
    const n = countConditions(view.filter);
    const why = n === 1 ? ` ${filterSummary(schema, view.filter)}` : n > 1 ? ' these filters' : ` “${search}”`;
    return (
      <div className="edb-empty-rows" data-db-empty="filtered">
        <p className="edb-empty-text">
          No {what} match{why}.
        </p>
        <div className="edb-empty-actions">
          {n ? (
            <Button size="sm" variant="secondary" onClick={() => patchView({ filter: undefined })}>
              Clear the filter
            </Button>
          ) : null}
          {search ? (
            <Button size="sm" variant="secondary" onClick={() => setSearch('')}>
              Clear the search
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="edb-empty-rows" data-db-empty="empty">
      <p className="edb-empty-text">Each row is one thing you keep track of: a client, a book, a task.</p>
      {readOnly ? null : (
        <div className="edb-empty-actions">
          <Button size={inline ? 'sm' : 'md'} variant={inline ? 'secondary' : 'primary'} icon={Plus} className="edb-empty-add" onClick={() => (onAdd ? onAdd() : void newRow(undefined, { open: true }))}>
            {what === 'cards' ? 'Add the first card' : 'Add the first row'}
          </Button>
          <Button size={inline ? 'sm' : 'md'} variant="ghost" onClick={openImport}>
            Import rows from a file…
          </Button>
        </div>
      )}
    </div>
  );
}
