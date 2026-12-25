/** The icons in front of rows: a page's own, an app's, a place's. */
import { CandlestickChart, ChartLine, FolderKanban, HeartPulse, LayoutGrid, ListChecks, ReceiptText, Sheet, Star, FileText, Wallet } from 'lucide-react';
import type { PageMeta } from '@/backend/types';
import { PageIcon } from '@/features/shell/PageIcon';
import { Icon, type IconComponent } from '../kit';

const APP_ICONS: Record<string, IconComponent> = {
  'life-os': ListChecks,
  habits: HeartPulse,
  'money-hq': Wallet,
  portfolio: CandlestickChart,
  markets: ChartLine,
  'tax-organizer': ReceiptText,
  'spreadsheet-studio': Sheet,
};
export const appIcon = (appId: string): IconComponent => APP_ICONS[appId] ?? LayoutGrid;

export const SECTION_ICONS = { favorites: Star, projects: FolderKanban, documents: FileText, spreadsheets: Sheet } as const;

export function Glyph({ icon }: { icon: IconComponent }) {
  return (
    <span className="ph-browse-glyph">
      <Icon icon={icon} />
    </span>
  );
}

export function PageGlyph({ page }: { page: Pick<PageMeta, 'icon' | 'kind' | 'flags'> }) {
  const color = page.icon && 'color' in page.icon ? page.icon.color : undefined;
  return (
    <span className="ph-browse-glyph" data-c={color}>
      <PageIcon page={page} size={22} />
    </span>
  );
}
