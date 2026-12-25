/** Linked records: the ones that are linked first, then any other by name. Each press links or unlinks at once. */
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/backend';
import type { Id, Property } from '@/backend/types';
import { relationCache } from '@/features/databases/store';
import { PickSheet, type Pick } from './PickSheet';
import { useLinkTitles } from './Value';

const WAIT_MS = 120;

export function LinkSheet({ prop, value, onSave, onClose }: { prop: Property; value: readonly Id[]; onSave(v: Id[]): void; onClose(): void }) {
  const [ids, setIds] = useState<Id[]>([...value]);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Pick<Id>[] | null>(null);
  const one = prop.config.limit === 'one';
  // Those linked when the sheet opened stay at the top, so nothing moves under the finger.
  const linked = useLinkTitles(prop, value);
  useEffect(() => {
    let live = true;
    const t = setTimeout(
      () => {
        api.db
          .relationOptions({ propertyId: prop.id, search: q, limit: 50 })
          .then((list) => {
            if (!live) return;
            for (const o of list) relationCache.remember(prop, o.id, o.title, o.icon);
            setFound(list.map((o) => ({ value: o.id, label: o.title || 'Untitled' })));
          })
          .catch(() => live && setFound([]));
      },
      q ? WAIT_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, prop]);
  const items = useMemo(() => {
    if (q) return found ?? [];
    const top = linked.map((l) => ({ value: l.id, label: l.title || 'Untitled' }));
    return [...top, ...(found ?? []).filter((o) => !top.some((t) => t.value === o.value))];
  }, [q, found, linked]);
  const write = (next: Id[]) => {
    setIds(next);
    onSave(next);
  };
  return (
    <PickSheet
      title={prop.name}
      items={items}
      value={ids}
      many={!one}
      search={{ value: q, onChange: setQ, placeholder: 'Find a record' }}
      onPick={(id, on) => write(one ? (on ? [id] : []) : on ? [...ids, id] : ids.filter((x) => x !== id))}
      clear={one && ids.length ? { label: 'Clear', onPress: () => write([]) } : undefined}
      empty={found ? (q ? 'No record with that name' : 'Nothing to link to yet') : undefined}
      onClose={onClose}
    />
  );
}
