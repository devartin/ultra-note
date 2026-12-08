/**
 * Workbook page (route entry for `kind: 'sheet'` pages and `{t:'sheet'}` routes): header (icon, title, find,
 * import / export), toolbar, formula bar, the canvas grid and the sheet tabs with the selection status.
 */
import { AnimatePresence, m } from 'motion/react';
import { ChevronDown, Download, FileSpreadsheet, FileText, FileUp, Search, Sheet as SheetIcon, TableProperties } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { registerFlush } from '@/app/boot';
import { registerCommands } from '@/app/commands';
import { navigate } from '@/app/router';
import { api, hasCode } from '@/backend';
import type { Id } from '@/backend/types';
import { ensureReauth, withReauth } from '@/features/settings/reauthStore';
import { RouteSkeleton } from '@/features/shell/RouteSkeleton';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/ui/Menu';
import { transitions } from '@/ui/motion/presets';
import { glyphName, PageGlyph } from '@/ui/icons/Icon';
import { PageIcon } from '@/features/shell/PageIcon';
import { FindPanel } from './FindPanel';
import { FormulaBar } from './FormulaBar';
import { GridController, useGridSelector } from './GridController';
import { GridView } from './GridView';
import { SheetTabs } from './SheetTabs';
import { Toolbar } from './Toolbar';
// Spreadsheet chrome loads with the spreadsheet, not with every screen (3c perf P1-8; shared rules: grid-shared.css).
import '@/styles/grid.css';
import './sheets.css';

export interface SheetPageProps {
  pageId: Id;
  sheetId?: Id;
}

const safeName = (s: string) => (s || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'Untitled';

export default function SheetPage({ pageId, sheetId }: SheetPageProps) {
  const ctrl = useMemo(() => new GridController(pageId, sheetId), [pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the load state lives up here: selection moves and edits re-render the children that subscribe to them
  // (formula bar, grid, status), not the whole workbook chrome.
  useGridSelector(ctrl, (c) => `${c.loaded ? 1 : 0}|${c.loadError ?? ''}`);
  const barRef = useRef<HTMLTextAreaElement | null>(null);
  const [cfOpen, setCfOpen] = useState(false);

  useEffect(() => {
    void ctrl.load();
    const unflush = registerFlush(async () => {
      if (ctrl.edit) await ctrl.commitEdit(null);
    });
    return () => {
      unflush();
      if (ctrl.edit) void ctrl.commitEdit(null);
      ctrl.dispose();
    };
  }, [ctrl]);

  useEffect(() => {
    if (sheetId && ctrl.loaded) void ctrl.setSheet(sheetId);
  }, [sheetId, ctrl]);

  // Palette commands while a spreadsheet is open.
  useEffect(
    () =>
      registerCommands([
        { id: 'sheet.insertChart', title: 'Insert chart', section: 'Spreadsheet', icon: 'sheet', keywords: ['chart', 'graph', 'plot', 'bar', 'line', 'pie'], when: () => ctrl.loaded, run: () => ctrl.insertChart() },
        { id: 'sheet.filter', title: 'Turn filter on or off', section: 'Spreadsheet', icon: 'sheet', shortcut: 'mod+shift+f', keywords: ['filter', 'autofilter', 'hide rows'], when: () => ctrl.loaded, run: () => ctrl.toggleFilter() },
      ]),
    [ctrl],
  );

  const ui = useMemo(
    () => ({
      openFind: (replace?: boolean) => {
        ctrl.setFind({ open: true, replace: !!replace || ctrl.find.replace });
      },
      openCondFormat: () => setCfOpen(true),
    }),
    [ctrl],
  );

  const onFind = useCallback(() => ui.openFind(false), [ui]);

  if (ctrl.loadError) {
    return (
      <div className="flex h-full min-h-[420px] items-center justify-center p-8">
        <EmptyState icon={SheetIcon} title="This spreadsheet couldn’t be opened" body={ctrl.loadError} actions={<Button onClick={() => window.location.reload()}>Reload</Button>} />
      </div>
    );
  }

  return (
    <div className="emp-sheet-host">
      <AnimatePresence mode="wait" initial={false}>
        {!ctrl.loaded ? (
          <m.div key="sk" className="emp-sheet-page" exit={{ opacity: 0, transition: transitions.pageOut }}>
            <RouteSkeleton variant="grid" label="Loading spreadsheet" />
          </m.div>
        ) : (
          <m.div key="page" className="emp-sheet-page" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: transitions.crossfade }} onPointerDownCapture={notePointerDown} onMouseDownCapture={replayPointerDown}>
            <SheetHeader ctrl={ctrl} pageId={pageId} onFind={onFind} />
            <Toolbar ctrl={ctrl} cfOpen={cfOpen} onCfOpenChange={setCfOpen} />
            <FormulaBar ctrl={ctrl} barRef={barRef} />
            <div className="emp-wb-body">
              <GridView ctrl={ctrl} ui={ui} barRef={barRef} />
              <FindPanel ctrl={ctrl} />
            </div>
            <SheetTabs ctrl={ctrl} />
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

let lastPointerDown = 0;
const notePointerDown = () => {
  lastPointerDown = performance.now();
};
/**
 * WebKitGTK can stop sending pointerdown after a context menu (it keeps the right button "pressed", so the next left
 * press arrives as a chorded pointermove and a plain mousedown). Toolbar menus, the number-format and named-range
 * pickers open on pointerdown, so a mousedown with no pointerdown before it is replayed on its trigger. The grid has
 * its own mouse fallback.
 */
const replayPointerDown = (e: ReactMouseEvent) => {
  if (e.button !== 0 || performance.now() - lastPointerDown < 400) return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t || t.closest('.emp-sheet-grid')) return;
  const trigger = t.closest<HTMLElement>('[aria-haspopup="menu"], [role="combobox"]');
  if (!trigger || trigger.matches(':disabled, [data-disabled]')) return;
  trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true, clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }));
};

/** The active cell as shown in the Import menu; subscribes on its own so the header doesn't follow the selection. */
function SelectionAnchor({ ctrl }: { ctrl: GridController }) {
  return <>{useGridSelector(ctrl, (c) => c.selectionLabel.split(':')[0])}</>;
}

const SheetHeader = memo(function SheetHeader({ ctrl, pageId, onFind }: { ctrl: GridController; pageId: Id; onFind: () => void }) {
  const sheetName = useGridSelector(ctrl, (c) => c.sheet?.name ?? 'Sheet');
  const meta = useTree((s) => s.byId.get(pageId));
  const [title, setTitle] = useState<string | null>(null);
  const shown = title ?? meta?.title ?? '';

  const commitTitle = () => {
    if (title === null) return;
    const next = title.trim();
    setTitle(null);
    if (meta && next !== meta.title) void useTree.getState().rename(pageId, next);
  };

  const exportAs = async (format: 'xlsx' | 'csv') => {
    const base = safeName(meta?.title || 'Workbook');
    try {
      // Encrypted workspace: the password first, then the save dialog (the exported file isn't encrypted).
      if (!(await ensureReauth('save an unencrypted copy of this spreadsheet'))) return;
      const grant = await api.file.saveGrant({
        purpose: 'export',
        suggestedName: format === 'xlsx' ? `${base}.xlsx` : `${base} - ${safeName(sheetName)}.csv`,
        filters: [format === 'xlsx' ? { name: 'Excel workbook', extensions: ['xlsx'] } : { name: 'CSV', extensions: ['csv'] }],
      });
      if (!grant) return;
      const id = notify.info(format === 'xlsx' ? 'Exporting spreadsheet…' : `Exporting “${sheetName}”…`, { duration: Infinity });
      try {
        // Should the 5 minutes run out while the save dialog is up, the password is asked again and the same file is
        // written (as page exports do, r3-x-exportreauth).
        const done = await withReauth('save an unencrypted copy of this spreadsheet', async () => {
          const job = await api.sheet.export({ workbookId: ctrl.workbookId, format, sheetId: format === 'csv' ? ctrl.sheetId : undefined, grantId: grant.grantId });
          return job.result;
        });
        notify.dismiss(id);
        if (done === null) return;
        notify.success('Export complete', { description: `Saved to ${grant.displayName}.` });
        // Ticks Spreadsheet Studio's "Export to Excel" step; nothing depends on the answer.
        if (format === 'xlsx') void api.lifeapp.event({ event: 'sheet.exported', data: { format } }).catch(() => undefined);
      } catch (e) {
        notify.dismiss(id);
        throw e;
      }
    } catch (e) {
      if (hasCode(e, 'REAUTH_REQUIRED')) {
        notify.warning('Confirm your password to export', { description: 'Exported files aren’t encrypted. Enter your password in Settings, Privacy & security, then try again.' });
        return;
      }
      notify.fromError(e, 'Couldn’t export');
    }
  };

  // A file (CSV included) always becomes a spreadsheet here; the general Import dialog turns a CSV into a database.
  const importAsSpreadsheet = async () => {
    try {
      const grants = await api.file.pick({ purpose: 'import', filters: [{ name: 'Spreadsheets', extensions: ['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv'] }], multiple: false });
      const g = grants[0];
      const ws = meta?.workspaceId;
      if (!g || !ws) return;
      const id = notify.info(`Importing “${g.displayName}”…`, { duration: Infinity });
      try {
        const job = await api.sheet.importFile({ grantId: g.grantId, workspaceId: ws, parentId: meta?.parentId ?? null, asDatabase: false });
        const r = await job.result;
        notify.dismiss(id);
        useTree.getState().upsert([r.page]);
        useTree.getState().reveal(r.page.id);
        navigate({ t: 'page', id: r.page.id });
        notify.success(`Created “${r.page.title || 'Untitled spreadsheet'}”`, r.warnings.length ? { description: r.warnings.slice(0, 2).join(' ') } : undefined);
      } catch (e) {
        notify.dismiss(id);
        throw e;
      }
    } catch (e) {
      notify.fromError(e, 'Couldn’t import that file');
    }
  };

  // The file is read by the backend (a native file chooser on desktop), so this works the same in both apps.
  const insertCsv = async () => {
    try {
      const grants = await api.file.pick({ purpose: 'import', filters: [{ name: 'CSV or TSV', extensions: ['csv', 'tsv', 'txt'] }], multiple: false });
      const g = grants[0];
      if (!g) return;
      const anchor = ctrl.selectionLabel.split(':')[0];
      if (await ctrl.insertFile(g.grantId)) notify.success(`Inserted ${g.displayName}`, { description: `At ${anchor} on “${ctrl.sheet?.name ?? 'this sheet'}”.` });
    } catch (e) {
      notify.fromError(e, 'Couldn’t insert that file');
    }
  };

  return (
    <header className="emp-wb-header">
      {/* the page anatomy every page shares (VIS-04): an icon band, then the one page title with the actions on its line */}
      <span className="emp-wb-icon" aria-hidden>
        {meta?.icon?.t === 'asset' ? <PageIcon icon={meta.icon} kind="sheet" size={44} /> : glyphName(meta?.icon) ? <PageGlyph icon={meta?.icon} context="header" size={28} /> : <SheetIcon size={28} strokeWidth={1.75} absoluteStrokeWidth className="text-tertiary" />}
      </span>
      <div className="emp-wb-headline">
        <input
          className="emp-wb-title"
          value={shown}
          placeholder="Untitled spreadsheet"
          aria-label="Spreadsheet title"
          spellCheck={false}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitTitle();
              ctrl.focusGrid?.();
            } else if (e.key === 'Escape') {
              setTitle(null);
              ctrl.focusGrid?.();
            }
          }}
        />
        <span className="flex-1" />
        <IconButton size="sm" icon={Search} label="Find and replace" shortcut="mod+f" onClick={onFind} />
        <Menu>
          <MenuTrigger asChild>
            <Button size="sm" variant="ghost" icon={FileUp} iconRight={ChevronDown}>
              Import
            </Button>
          </MenuTrigger>
          <MenuContent align="end" width={280}>
            <MenuLabel>Import</MenuLabel>
            <MenuItem icon={FileSpreadsheet} onSelect={() => void importAsSpreadsheet()}>
              Excel, OpenDocument or CSV as a new spreadsheet…
            </MenuItem>
            <MenuItem icon={TableProperties} onSelect={() => void insertCsv()}>
              CSV into this sheet at <SelectionAnchor ctrl={ctrl} />…
            </MenuItem>
          </MenuContent>
        </Menu>
        <Menu>
          <MenuTrigger asChild>
            <Button size="sm" variant="ghost" icon={Download} iconRight={ChevronDown}>
              Export
            </Button>
          </MenuTrigger>
          <MenuContent align="end" width={260}>
            <MenuLabel>Export</MenuLabel>
            <MenuItem icon={FileSpreadsheet} onSelect={() => void exportAs('xlsx')}>
              Excel workbook (.xlsx)
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={FileText} onSelect={() => void exportAs('csv')}>
              “{sheetName}” as CSV
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </header>
  );
});
