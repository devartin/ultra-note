/** Which properties a view shows, and in what order. A name opens that property's settings; Alt+Up and Down move it. */
import { Reorder } from 'motion/react';
import { Eye, EyeOff, GripVertical, Plus } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import type { Id, Property } from '@/backend/types';
import { IconButton } from '@/ui/IconButton';
import { spring } from '@/ui/motion/tokens';
import { useDbView } from '../context';

export function PropsPage({ onEdit, onAdd }: { onEdit: (id: Id) => void; onAdd?: () => void }) {
  const { schema, view, patchView } = useDbView();
  const primary = schema.database.primaryPropId;
  const all = schema.properties;
  const [q, setQ] = useState('');
  const shownIds = view.visibleProps.filter((id) => all.some((p) => p.id === id));
  const shown = shownIds.map((id) => all.find((p) => p.id === id)!);
  const hidden = all.filter((p) => !shownIds.includes(p.id) && (p.id !== primary || view.layout === 'table'));
  const match = (name: string) => !q || name.toLowerCase().includes(q.toLowerCase());
  const setShown = (ids: string[]) => patchView({ visibleProps: view.layout === 'table' && !ids.includes(primary) ? [primary, ...ids] : ids });
  const move = (e: KeyboardEvent, id: Id) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    e.stopPropagation();
    const i = shownIds.indexOf(id);
    const to = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || to < 0 || to >= shownIds.length) return;
    const next = [...shownIds];
    next.splice(to, 0, ...next.splice(i, 1));
    setShown(next);
  };
  const line = (p: Property, on: boolean) => (
    <>
      <button type="button" className="edb-props-name" data-line="" title="Settings of this property" onClick={() => onEdit(p.id)} onKeyDown={(e) => on && move(e, p.id)}>
        {p.name}
      </button>
      {p.id === primary && view.layout === 'table' ? null : <IconButton size="xs" icon={on ? Eye : EyeOff} label={on ? `Hide ${p.name}` : `Show ${p.name}`} onClick={() => setShown(on ? shownIds.filter((x) => x !== p.id) : [...shownIds, p.id])} />}
    </>
  );
  return (
    <div className="edb-props-page">
      {all.length > 8 ? <input className="edb-input w-full" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a property" aria-label="Find a property" /> : null}
      <div className="edb-props-scroll">
        <div className="edb-props-label">
          <span>Shown</span>
          <button type="button" className="edb-text-action" onClick={() => setShown(view.layout === 'table' ? [primary] : [])}>
            Hide all
          </button>
        </div>
        <Reorder.Group axis="y" values={shownIds} onReorder={setShown} className="edb-props-list">
          {shown.filter((p) => match(p.name)).map((p) => (
            <Reorder.Item key={p.id} value={p.id} className="edb-props-row" transition={spring.layout}>
              <GripVertical size={14} className="edb-grip-handle" aria-hidden />
              {line(p, true)}
            </Reorder.Item>
          ))}
        </Reorder.Group>
        {hidden.length ? (
          <>
            <div className="edb-props-label">
              <span>Hidden</span>
              <button type="button" className="edb-text-action" onClick={() => setShown([...shownIds, ...hidden.map((p) => p.id)])}>
                Show all
              </button>
            </div>
            {hidden.filter((p) => match(p.name)).map((p) => (
              <div key={p.id} className="edb-props-row is-hidden">
                <span className="w-[14px]" />
                {line(p, false)}
              </div>
            ))}
          </>
        ) : null}
      </div>
      {onAdd ? (
        <button type="button" className="emp-menu-item w-full" data-line="" onClick={onAdd}>
          <span className="emp-menu-icon">
            <Plus size={16} aria-hidden />
          </span>
          <span className="emp-menu-label text-left">Add a property</span>
        </button>
      ) : null}
    </div>
  );
}
