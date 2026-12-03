/**
 * The empty state of a database view (VIS-07): the kit EmptyState, centred in the full width of the view rather than
 * a left-aligned line inside the table. A view that is empty because of its filter or search says so instead.
 * The "+ New" row above it stays the one way to add a row, so the empty state carries no second button.
 */
import { Rows3, SearchX } from 'lucide-react';
import { shortcutLabel } from '@/lib/platform';
import { EmptyState } from '@/ui/EmptyState';

export function EmptyRows({ filtered, what = 'rows' }: { filtered: boolean; what?: 'rows' | 'cards' }) {
  return (
    <div className="edb-empty-rows" data-db-empty={filtered ? 'filtered' : 'empty'}>
      {filtered ? (
        <EmptyState icon={SearchX} title={what === 'cards' ? 'No cards match' : 'No rows match'} body="Change the filter or the search to see more." />
      ) : (
        <EmptyState icon={Rows3} title="No rows yet" body={`Add the first one with New, or press ${shortcutLabel('alt+shift+n')}.`} />
      )}
    </div>
  );
}
