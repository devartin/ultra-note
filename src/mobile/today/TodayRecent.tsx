/** Recent, closed at the foot of Today. Nothing is worked out until it is opened. */
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useRecentPages } from '@/features/home/data';
import { PageIcon } from '@/features/shell/PageIcon';
import { formatRelative } from '@/lib/dates';
import { useWorkspace } from '@/stores/workspace';
import { Row } from '../kit';
import { usePhoneNav } from '../nav/store';

const MOST = 5;
let opened = false;

export function TodayRecent() {
  const [open, setOpen] = useState(opened);
  const some = useWorkspace((s) => s.recents.length > 0);
  if (!some) return null;
  const turn = () => {
    opened = !open;
    setOpen(!open);
  };
  return (
    <section className="ph-section">
      <button type="button" className="ph-today-head" aria-expanded={open} onClick={turn}>
        <h2>Recent</h2>
        <ChevronRight size={16} strokeWidth={2} aria-hidden />
      </button>
      {open ? <Pages /> : null}
    </section>
  );
}

function Pages() {
  const pages = useRecentPages(MOST);
  return (
    <>
      {pages.map(({ meta: p, at }) => (
        <Row key={p.id} leading={<PageIcon page={p} size={20} />} title={p.title || 'Untitled'} detail={formatRelative(Math.min(at, Date.now()))} onPress={() => usePhoneNav.getState().open({ t: 'page', id: p.id })} />
      ))}
    </>
  );
}
