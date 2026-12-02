/** Spreadsheet range embed (§7.1): renders the sheets feature's SheetEmbed; empty blocks pick a workbook. */
import type { NodeViewProps } from '@tiptap/react';
import { Sheet } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/Skeleton';
import { PagePicker } from '../menus/PagePicker';
import { usePageMeta } from '../lib/pageInfo';
import { embedProblem } from '../lib/sheetRange';
import { openSheetRange } from '../lib/sheetRangeOverlay';
import { useWorkbookSheets } from './sheetSource';

const SheetEmbed = lazy(() => import('@/features/sheets/SheetEmbed'));

export default function SheetEmbedView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const { workbookId, sheetId, range } = node.attrs as { workbookId: string | null; sheetId: string | null; range: string };
  const [picking, setPicking] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  // Also a spreadsheet in Trash (the page tree leaves those out); null when it was deleted for good. Read again when
  // it leaves the tree while shown (moved to Trash, deleted for good).
  const meta = usePageMeta(workbookId);
  // Its sheets are read only when it shows a chosen sheet (which may have been removed since), and again whenever
  // the spreadsheet changes (its edited time moves), so a sheet removed while the page is open is said at once (r4#3).
  const pinned = !!meta && embedProblem(meta, null, range || '', sheetId) === undefined;
  const { sheets, error } = useWorkbookSheets(workbookId && pinned ? workbookId : null, meta?.updatedAt);
  // A spreadsheet that cannot be read is said by the embed itself (its own message and Open button).
  const problem = error ? null : embedProblem(meta, sheets, range || '', sheetId);
  /** The settings, focused where the action points: the spreadsheet picker ("Change source"), the Sheet field. */
  const openSettings = (focus?: 'book' | 'sheet') => {
    const pos = typeof getPos === 'function' ? getPos() : undefined;
    if (typeof pos === 'number') openSheetRange(editor, pos, focus);
  };
  if (!workbookId) {
    return (
      <div className="emp-embed-empty">
        <Sheet size={18} className="text-tertiary" />
        <span className="emp-embed-empty-title">Embed a spreadsheet</span>
        <span className="emp-embed-empty-sub">Show a live range from a spreadsheet.</span>
        <span className="flex-1" />
        {editor.isEditable ? (
          <Button size="sm" variant="secondary" onClick={(e) => { setAnchor((e.currentTarget as HTMLElement).getBoundingClientRect()); setPicking(true); }}>
            Choose…
          </Button>
        ) : null}
        <PagePicker
          open={picking}
          anchor={anchor}
          title="Spreadsheets"
          kinds={['sheet']}
          placeholder="Search spreadsheets…"
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            updateAttributes({ workbookId: id, sheetId: null, range: '' });
            // Then which sheet and range, as "/sheet" does for a spreadsheet you already have (SH-31).
            requestAnimationFrame(() => openSettings());
          }}
        />
      </div>
    );
  }
  if (problem === undefined) return <Skeleton height={200} radius={10} />;
  if (problem) {
    return (
      <div className="emp-sheet-embed-note" data-embed-note="">
        <div className="emp-embed-caption">
          <Sheet size={14} />
          <span className="truncate">{meta?.title || 'Spreadsheet'}</span>
        </div>
        <div className="emp-embed-error" role="status">
          <span>{problem.text}</span>
          {editor.isEditable ? (
            <button type="button" className="emp-embed-retry shrink-0" onClick={() => openSettings(problem.action === 'Choose a sheet' ? 'sheet' : 'book')}>
              {problem.action}
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <Suspense fallback={<Skeleton height={200} radius={10} />}>
      {/* Read again whenever the spreadsheet changes (its edited time moves), as charts and key numbers are: a cell edited
          or a first sheet removed while the page is open shows at once (r2A-2 #2). */}
      <SheetEmbed pageId={workbookId} sheetId={sheetId ?? undefined} range={range || undefined} version={meta?.updatedAt ?? null} />
    </Suspense>
  );
}
