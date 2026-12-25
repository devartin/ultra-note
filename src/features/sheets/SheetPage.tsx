/**
 * Workbook page (route entry for `kind: 'sheet'` pages and `{t:'sheet'}` routes): the band (icon, title, Find), the
 * tools, the formula bar, the canvas grid and the sheet tabs with the selection's sums.
 */
import { AnimatePresence, m } from 'motion/react';
import { Search, Sheet as SheetIcon } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { registerFlush } from '@/app/boot';
import { installedApp, registerCommands } from '@/app/commands';
import { navigate, type AppRoute } from '@/app/router';
import type { Id } from '@/backend/types';
import { PageBand } from '@/features/shell/PageBand';
import { PageIcon } from '@/features/shell/PageIcon';
import { RouteSkeleton } from '@/features/shell/RouteSkeleton';
import { useTree } from '@/stores/tree';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { glyphName, PageGlyph } from '@/ui/icons/Icon';
import { useScreenKeys } from '@/ui/lists/useScreenKeys';
import { transitions } from '@/ui/motion/presets';
import { entry } from '@/app/entry';
import { FindPanel } from './FindPanel';
import { FormulaBar } from './FormulaBar';
import { isBlankFile } from './sheetActions';
import { GridController, useGridSelector } from './GridController';
import { GridView } from './GridView';
import { activeGrid, mountGrid, touchGrid, type SheetUi } from './openGrids';
import { SheetTabs } from './SheetTabs';
import { Toolbar } from './Toolbar';
import { ChecksWatcher } from './useChecks';
// Spreadsheet chrome loads with the spreadsheet, not with every screen (3c perf P1-8; shared rules: grid-shared.css).
import '@/styles/grid.css';
import './sheets.css';

// Rare dialogs load the first time they are asked for.
const NamesDialog = entry(() => import('./NamesDialog'));
const ListDialog = entry(() => import('./ListDialog'));
const SummaryDialog = entry(() => import('./SummaryDialog'));
const SheetHistory = entry(() => import('./SheetHistory'));

export interface SheetPageProps {
  pageId: Id;
  sheetId?: Id;
}

export default function SheetPage({ pageId, sheetId }: SheetPageProps) {
  const ctrl = useMemo(() => new GridController(pageId, sheetId), [pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the load state lives up here: selection moves and edits re-render the children that subscribe to them
  // (formula bar, grid, status), not the whole workbook chrome.
  useGridSelector(ctrl, (c) => `${c.loaded ? 1 : 0}|${c.loadError ?? ''}`);
  const barRef = useRef<HTMLTextAreaElement | null>(null);
  const [cfOpen, setCfOpen] = useState<boolean | 'cell'>(false);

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

  const renameRef = useRef<(() => void) | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [names, setNames] = useState(false);
  const [ask, setAsk] = useState<'list' | 'summary' | 'history' | null>(null);
  const ui = useMemo<SheetUi>(
    () => ({
      openFind: (replace?: boolean) => {
        ctrl.setFind({ open: true, replace: !!replace || ctrl.find.replace });
      },
      openCondFormat: (at) => setCfOpen(at ?? true),
      openNames: () => setNames(true),
      openList: () => setAsk('list'),
      openSummary: () => setAsk('summary'),
      openHistory: () => setAsk('history'),
      renameTab: () => renameRef.current?.(),
      focusTools: () => hostRef.current?.querySelector<HTMLElement>('.emp-sheet-toolbar button:not(:disabled)')?.focus(),
    }),
    [ctrl],
  );
  const closeAsk = () => {
    setAsk(null);
    window.setTimeout(() => ctrl.focusGrid?.(), 0);
  };
  // The palette's spreadsheet commands (commands.ts) act on the spreadsheet that last had the keyboard.
  const grid = useMemo(() => ({ pageId, ctrl, ui }), [pageId, ctrl, ui]);
  useEffect(() => mountGrid(grid), [grid]);
  // "Version history" of the page menu and the palette, under the name a document's has (page.history).
  useEffect(
    () =>
      registerCommands([
        { id: 'page.history', title: 'Version history', section: 'Page', scope: 'sheet', icon: 'history', keywords: ['versions', 'restore', 'undo', 'earlier', 'go back', 'save a version'], run: ui.openHistory },
      ]),
    [ui],
  );

  // ⌘F finds in the spreadsheet also when the keyboard is somewhere else on the page (the cells handle it themselves).
  const find = (replace: boolean) => (activeGrid() === grid ? ui.openFind(replace) : false);
  useScreenKeys({ 'mod+f': () => find(false), 'mod+alt+f': () => find(true) }, { peek: true });

  if (ctrl.loadError) {
    return (
      <div className="flex h-full min-h-[420px] items-center justify-center p-8">
        <EmptyState icon={SheetIcon} title="This spreadsheet couldn’t be opened" body={ctrl.loadError} actions={<Button onClick={() => window.location.reload()}>Reload</Button>} />
      </div>
    );
  }

  return (
    <div ref={hostRef} className="emp-sheet-host" data-page={pageId} onFocusCapture={() => touchGrid(grid)}>
      <AnimatePresence mode="wait" initial={false}>
        {!ctrl.loaded ? (
          <m.div key="sk" className="emp-sheet-page" exit={{ opacity: 0, transition: transitions.pageOut }}>
            <RouteSkeleton variant="grid" label="Loading spreadsheet" />
          </m.div>
        ) : (
          <m.div key="page" className="emp-sheet-page" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: transitions.crossfade }} onPointerDownCapture={notePointerDown} onMouseDownCapture={replayPointerDown}>
            <SheetHeader ctrl={ctrl} pageId={pageId} ui={ui} />
            <Toolbar ctrl={ctrl} ui={ui} cfOpen={cfOpen} onCfOpenChange={setCfOpen} />
            <FormulaBar ctrl={ctrl} barRef={barRef} openNames={ui.openNames} />
            <div className="emp-wb-body">
              <GridView ctrl={ctrl} ui={ui} barRef={barRef} />
              <EmptyHint ctrl={ctrl} />
              <FindPanel ctrl={ctrl} />
            </div>
            <SheetTabs ctrl={ctrl} renameRef={renameRef} />
            <ChecksWatcher ctrl={ctrl} />
            {names ? <NamesDialog.C ctrl={ctrl} onClose={() => setNames(false)} /> : null}
            {ask === 'list' ? <ListDialog.C ctrl={ctrl} onClose={closeAsk} /> : null}
            {ask === 'summary' ? <SummaryDialog.C ctrl={ctrl} onClose={closeAsk} /> : null}
            {ask === 'history' ? <SheetHistory.C ctrl={ctrl} title={useTree.getState().byId.get(pageId)?.title ?? ''} onClose={closeAsk} /> : null}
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

/** A spreadsheet with nothing in it says what to do, over the grid, until the first value is in. Nothing moves then. */
function EmptyHint({ ctrl }: { ctrl: GridController }) {
  const empty = useGridSelector(ctrl, isBlankFile);
  if (!empty) return null;
  return (
    <p className="emp-wb-hint">
      Type in any cell, or{' '}
      <button type="button" onClick={() => navigate(studioRoute())}>
        start from a template
      </button>
    </p>
  );
}

const studioRoute = (): AppRoute => {
  const app = installedApp('spreadsheet-studio');
  return app ? { t: 'app', instanceId: app.id } : { t: 'lifeapps' };
};

/** One band: the page's icon, its title and Find. It speaks up only when one of the spreadsheet's own checks fails.
 *  Files go in and out in More, at the end of the tools. */
const SheetHeader = memo(function SheetHeader({ ctrl, pageId, ui }: { ctrl: GridController; pageId: Id; ui: SheetUi }) {
  const meta = useTree((s) => s.byId.get(pageId));
  const failing = useGridSelector(ctrl, (c) => (c.checks && !c.checks.pass && c.checks.id !== c.sheetId ? c.checks.id : null));
  const [title, setTitle] = useState<string | null>(null);
  const shown = title ?? meta?.title ?? '';

  const commitTitle = () => {
    if (title === null) return;
    const next = title.trim();
    setTitle(null);
    if (meta && next !== meta.title) void useTree.getState().rename(pageId, next);
  };

  return (
    <PageBand
      className="emp-wb-band"
      title={
        <span className="emp-wb-name">
          <span className="emp-wb-icon" aria-hidden>
            {meta?.icon?.t === 'asset' ? <PageIcon icon={meta.icon} kind="sheet" size={20} /> : glyphName(meta?.icon) ? <PageGlyph icon={meta?.icon} context="header" size={20} /> : <SheetIcon size={20} strokeWidth={1.75} absoluteStrokeWidth />}
          </span>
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
        </span>
      }
      actions={
        <>
          {failing ? (
            <Button size="sm" variant="ghost" className="emp-wb-alert" onClick={() => void ctrl.setSheet(failing).then(() => ctrl.focusGrid?.())}>
              A check fails
            </Button>
          ) : null}
          <IconButton size="sm" icon={Search} label="Find" shortcut="mod+f" onClick={() => ui.openFind(false)} />
        </>
      }
    />
  );
});
