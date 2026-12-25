import type { Id, Layout, Property } from '@/backend/types';

/**
 * What a new board, gallery or list shows under each title: two values, the first date and the first state or choice
 * the view is not grouped by; else the first two properties. Everything else is one step away in View. `null`: the
 * layout keeps what it was given.
 */
export function quietProps(props: readonly Property[], layout: Layout, groupedBy?: Id): Id[] | null {
  if (layout !== 'board' && layout !== 'gallery' && layout !== 'list') return null;
  const rest = props.filter((p) => p.type !== 'title' && p.type !== 'secret' && !p.hidden && !(layout === 'board' && p.id === groupedBy));
  const date = rest.find((p) => p.type === 'date');
  const state = rest.find((p) => p.type === 'status' || p.type === 'select');
  const pick = [date, state].filter((p): p is Property => !!p);
  for (const p of rest) if (pick.length < 2 && !pick.includes(p)) pick.push(p);
  return pick.map((p) => p.id);
}
