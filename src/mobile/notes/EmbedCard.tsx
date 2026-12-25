/**
 * A database, spreadsheet or chart inside a document, on the phone: its name and what it is. Pressing it opens the
 * phone's own screen; what only the Mac draws says so.
 */
import type { NodeViewProps } from '@tiptap/react';
import { ChartNoAxesColumn, ChevronRight, Database, Hash, LineChart, Sheet } from 'lucide-react';
import type { Id } from '@/backend/types';
import { usePageMeta } from '@/features/editor/lib/pageInfo';
import { notify } from '@/stores/toasts';
import { Icon, type IconComponent } from '../kit';
import type { PhoneRoute } from '../nav/routes';
import { usePhoneNav } from '../nav/store';
import './notes.css';

interface Card {
  page: Id | null;
  icon: IconComponent;
  kind: string;
  to: PhoneRoute | null;
}

function cardOf(name: string, a: Record<string, unknown>): Card {
  const id = (v: unknown): Id | null => (typeof v === 'string' && v ? v : null);
  const src = (a.source ?? {}) as Record<string, unknown>;
  switch (name) {
    case 'databaseView': {
      const db = id(a.databaseId);
      return { page: db, icon: Database, kind: 'Database', to: db ? { t: 'db', id: db, viewId: id(a.viewId) ?? undefined } : null };
    }
    case 'sheetEmbed': {
      const book = id(a.workbookId);
      return { page: book, icon: Sheet, kind: a.range ? `Spreadsheet, ${String(a.range)}` : 'Spreadsheet', to: book ? { t: 'sheet', id: book, sheetId: id(a.sheetId) ?? undefined } : null };
    }
    case 'watchlist':
      return { page: null, icon: LineChart, kind: 'Markets', to: { t: 'markets' } };
    default: {
      const book = id(src.workbookId);
      const db = id(src.databaseId);
      const app = id(src.instanceId);
      return { page: book ?? db, icon: name === 'kpi' ? Hash : ChartNoAxesColumn, kind: name === 'kpi' ? 'Key number, drawn on your Mac' : 'Chart, drawn on your Mac', to: book ? { t: 'sheet', id: book } : db ? { t: 'db', id: db } : app ? { t: 'app', instanceId: app } : null };
    }
  }
}

const NAMES: Record<string, string> = { databaseView: 'Database', sheetEmbed: 'Spreadsheet', chart: 'Chart', kpi: 'Key number', watchlist: 'Watchlist' };

export default function EmbedCard({ node }: NodeViewProps) {
  const name = node.type.name;
  const card = cardOf(name, node.attrs);
  const meta = usePageMeta(card.page);
  const label = typeof node.attrs.label === 'string' ? node.attrs.label.trim() : '';
  const title = label || meta?.title.trim() || NAMES[name] || 'Block';
  return (
    <button type="button" className="ph-note-embed" onMouseDown={(e) => e.preventDefault()} onClick={() => (card.to ? usePhoneNav.getState().open(card.to) : notify.info(`${title} is on your Mac`, { id: 'ph-mac' }))}>
      <Icon icon={card.icon} />
      <span>
        <b>{title}</b>
        <span>{title === card.kind ? 'Set it up on your Mac' : card.kind}</span>
      </span>
      {card.to ? <ChevronRight size={16} strokeWidth={2} aria-hidden /> : null}
    </button>
  );
}
