/**
 * Multi-level sorts (§8.5): property + direction per level, reorder, add, clear. With nothing sorted it is the list of
 * properties, and one press on one of them sorts by it.
 */
import { m, Reorder } from 'motion/react';
import { GripVertical, Plus, X } from 'lucide-react';
import type { DbSchema, Sort } from '@/backend/types';
import { IconButton } from '@/ui/IconButton';
import { Select } from '@/ui/Select';
import { spring } from '@/ui/motion/tokens';
import { sortWords } from '../engine/schema';
import { TypeIcon } from '../properties/meta';

export interface SortMenuProps {
  schema: DbSchema;
  sorts: Sort[];
  onChange: (s: Sort[]) => void;
}

export function SortMenu({ schema, sorts, onChange }: SortMenuProps) {
  const options = [
    ...schema.properties.filter((p) => p.type !== 'secret' && p.type !== 'files').map((p) => ({ value: p.id, label: p.name, icon: <TypeIcon type={p.type} /> })),
    { value: '$created', label: 'Created time', icon: <TypeIcon type="created_time" /> },
    { value: '$updated', label: 'Last edited time', icon: <TypeIcon type="updated_time" /> },
  ];
  const unused = options.filter((o) => !sorts.some((s) => s.prop === o.value));
  const keyed = sorts.map((s) => ({ ...s, key: s.prop }));
  const propOf = (id: string) => schema.properties.find((p) => p.id === id);
  if (!sorts.length) {
    return (
      <div className="edb-pick-list">
        <p className="edb-hint">Rows stay where you drag them until you sort.</p>
        {options.map((o) => (
          <button key={o.value} type="button" className="emp-menu-item w-full" data-line="" onClick={() => onChange([{ prop: o.value as Sort['prop'], dir: 'asc' }])}>
            <span className="emp-menu-icon">{o.icon}</span>
            <span className="emp-menu-label text-left">{o.label}</span>
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="edb-sort">
      <Reorder.Group axis="y" values={keyed} onReorder={(next) => onChange(next.map(({ key: _k, ...s }) => s))} className="edb-sort-list">
        {keyed.map((s, i) => (
          <Reorder.Item key={s.key} value={s} className="edb-sort-row" transition={spring.layout} whileDrag={{ scale: 1.02, boxShadow: 'var(--elev-2)' }}>
            <span className="edb-grip-handle" aria-hidden>
              <GripVertical size={14} />
            </span>
            <Select size="sm" searchable value={s.prop} onValueChange={(v) => onChange(sorts.map((x, j) => (j === i ? { ...x, prop: v as Sort['prop'] } : x)))} options={options.filter((o) => o.value === s.prop || !sorts.some((x) => x.prop === o.value))} className="edb-sort-prop" listWidth={240} />
            <Select size="sm" value={s.dir} onValueChange={(dir) => onChange(sorts.map((x, j) => (j === i ? { ...x, dir } : x)))} options={(['asc', 'desc'] as const).map((d) => ({ value: d, label: sortWords(propOf(s.prop), d) }))} className="edb-sort-dir" aria-label="Direction" />
            <IconButton size="xs" icon={X} label="Remove this sort" onClick={() => onChange(sorts.filter((_, j) => j !== i))} />
          </Reorder.Item>
        ))}
      </Reorder.Group>
      <div className="edb-f-actions">
        {unused.length ? (
          <m.button type="button" className="edb-f-add" onClick={() => onChange([...sorts, { prop: unused[0].value as Sort['prop'], dir: 'asc' }])}>
            <Plus size={14} aria-hidden /> Then sort by…
          </m.button>
        ) : null}
        {sorts.length ? (
          <button type="button" className="edb-f-add ml-auto" onClick={() => onChange([])}>
            Stop sorting
          </button>
        ) : null}
      </div>
    </div>
  );
}
