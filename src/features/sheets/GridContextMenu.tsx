/** The menu of a cell, a column letter or a row number (calm plan C6): what it is for stays direct, the rest is one level
 *  down, and it fits a 640px window without scrolling. */
import { ClipboardPaste, Copy, Scissors, Trash2 } from 'lucide-react';
import { memo, useRef } from 'react';
import { isMac } from '@/lib/platform';
import { notify } from '@/stores/toasts';
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from '@/ui/ContextMenu';
import { colName, MAX_ROWS } from './engine/addr';
import type { GridController } from './GridController';
import { AfterMenu } from './menuFocus';
import { filteredRows, fitToData, sortBy, sortWordsOf } from './sheetActions';

export interface GridContextMenuProps {
  ctrl: GridController;
  zone: 'cell' | 'colhead' | 'rowhead';
  onCondFormat: () => void;
  onList?: () => void;
  onSummary?: () => void;
}

async function readClipboard(): Promise<string | null> {
  try {
    return (await navigator.clipboard?.readText()) ?? null;
  } catch {
    return null;
  }
}

/**
 * The content panel is memoised and its items are a separate component, so they're only built while the menu is
 * open (reading the selection fresh at that moment) instead of on every selection move of the grid.
 */
export const GridContextMenu = memo(function GridContextMenu(props: GridContextMenuProps) {
  const afterMenu = useRef<(() => void) | null>(null);
  return (
    <ContextMenuContent width={240} className="emp-grid-menu">
      <AfterMenu ctrl={props.ctrl} run={afterMenu} />
      <GridMenuItems {...props} onCondFormat={() => (afterMenu.current = props.onCondFormat)} onList={props.onList && (() => (afterMenu.current = props.onList!))} onSummary={props.onSummary && (() => (afterMenu.current = props.onSummary!))} />
    </ContextMenuContent>
  );
});

function GridMenuItems({ ctrl, zone, onCondFormat, onList, onSummary }: GridContextMenuProps) {
  const p = ctrl.primary;
  // What the menu says it does is what it does: rows a filter hides aren't counted.
  const rows = p.r1 >= MAX_ROWS - 1 ? p.r1 - p.r0 + 1 : ctrl.rowsIn(p);
  const skips = rows < p.r1 - p.r0 + 1;
  const cols = p.c1 - p.c0 + 1;
  const rowsLabel = rows > 1 && rows < 1_000_000 ? `${rows} rows` : 'row';
  const colsLabel = cols > 1 && cols < 16_384 ? `${cols} columns` : 'column';
  const merged = !!ctrl.mergeAt(ctrl.active.r, ctrl.active.c);
  const multi = rows > 1 || cols > 1;
  const exec = (cmd: 'copy' | 'cut') => {
    ctrl.focusGrid?.();
    // Fires the grid's copy / cut handler with clipboard access.
    if (!document.execCommand(cmd)) notify.info(`Use ${cmd === 'copy' ? '⌘C' : '⌘X'} to ${cmd}`);
  };
  const paste = async (mode: 'all' | 'values' | 'formats') => {
    if (mode !== 'all' && ctrl.hasInternalClip()) return ctrl.pasteSpecial(mode);
    const text = await readClipboard();
    if (text === null) {
      if (ctrl.hasInternalClip()) return ctrl.pasteText('', undefined, mode);
      notify.info('Use ⌘V to paste', { description: 'The browser needs a keyboard shortcut to read the clipboard.' });
      return;
    }
    await ctrl.pasteText(text, undefined, mode);
  };
  // On a Mac, with whole rows or columns selected (⌘- and ⌘= zoom the app; elsewhere Ctrl does).
  const insertKey = isMac && zone !== 'cell' ? 'ctrl+shift+=' : undefined;
  const deleteKey = isMac && zone !== 'cell' ? 'ctrl+-' : undefined;
  const words = sortWordsOf(ctrl);
  const sorts = (
    <>
      <ContextMenuItem onSelect={() => sortBy(ctrl, 'asc')}>{words.asc}</ContextMenuItem>
      <ContextMenuItem onSelect={() => sortBy(ctrl, 'desc')}>{words.desc}</ContextMenuItem>
    </>
  );
  const filter = (
    <>
      <ContextMenuItem shortcut="mod+shift+f" onSelect={() => void ctrl.toggleFilter()}>
        {ctrl.filter ? 'Turn the filter off' : 'Filter this table'}
      </ContextMenuItem>
      {filteredRows(ctrl) ? <ContextMenuItem onSelect={() => void ctrl.clearFilterConditions()}>Show all rows</ContextMenuItem> : null}
    </>
  );
  const chart = (
    <>
      <ContextMenuItem onSelect={() => void ctrl.insertChart()}>Chart these cells</ContextMenuItem>
      {onSummary ? <ContextMenuItem onSelect={onSummary}>Summarize this table…</ContextMenuItem> : null}
    </>
  );
  const list = onList ? <ContextMenuItem onSelect={onList}>Dropdown list…</ContextMenuItem> : null;
  const merge = merged ? (
    <ContextMenuItem onSelect={() => void ctrl.merge(false)}>Unmerge cells</ContextMenuItem>
  ) : (
    <ContextMenuItem disabled={!multi || rows * cols > 100_000} onSelect={() => void ctrl.merge(true)}>
      Merge cells
    </ContextMenuItem>
  );
  const colors = <ContextMenuItem onSelect={onCondFormat}>Color rules…</ContextMenuItem>;
  return (
    <>
      <ContextMenuItem icon={Scissors} shortcut="mod+x" onSelect={() => exec('cut')}>
        Cut
      </ContextMenuItem>
      <ContextMenuItem icon={Copy} shortcut="mod+c" onSelect={() => exec('copy')}>
        Copy
      </ContextMenuItem>
      <ContextMenuItem icon={ClipboardPaste} shortcut="mod+v" onSelect={() => void paste('all')}>
        Paste
      </ContextMenuItem>
      <ContextMenuSub>
        <ContextMenuSubTrigger>Paste only</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem shortcut="mod+shift+v" onSelect={() => void paste('values')}>
            Values
          </ContextMenuItem>
          <ContextMenuItem disabled={!ctrl.hasInternalClip()} onSelect={() => void paste('formats')}>
            Formatting
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      {zone !== 'colhead' ? (
        <>
          <ContextMenuItem shortcut={insertKey} onSelect={() => void ctrl.insert('rows', 'before')}>
            Insert {rowsLabel} above
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void ctrl.insert('rows', 'after')}>Insert {rowsLabel} below</ContextMenuItem>
        </>
      ) : null}
      {zone !== 'rowhead' ? (
        <>
          <ContextMenuItem shortcut={insertKey} onSelect={() => void ctrl.insert('cols', 'before')}>
            Insert {colsLabel} left
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void ctrl.insert('cols', 'after')}>Insert {colsLabel} right</ContextMenuItem>
        </>
      ) : null}
      {zone === 'cell' ? <ContextMenuSeparator /> : null}
      {zone !== 'colhead' ? (
        <ContextMenuItem icon={Trash2} destructive shortcut={deleteKey} onSelect={() => void ctrl.deleteSpan('rows')}>
          Delete {rows > 1 && rows < 1_000_000 ? (skips ? `${rows} rows` : `rows ${p.r0 + 1}–${p.r1 + 1}`) : `row ${p.r0 + 1}`}
        </ContextMenuItem>
      ) : null}
      {zone !== 'rowhead' ? (
        <ContextMenuItem icon={Trash2} destructive shortcut={deleteKey} onSelect={() => void ctrl.deleteSpan('cols')}>
          Delete {cols > 1 && cols < 16_384 ? `columns ${colName(p.c0)}–${colName(p.c1)}` : `column ${colName(p.c0)}`}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger>Clear</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem shortcut="delete" onSelect={() => void ctrl.clear('contents')}>
            Contents
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void ctrl.clear('formats')}>Formatting</ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      {zone === 'cell' ? (
        <>
          <ContextMenuSub>
            <ContextMenuSubTrigger>Sort and filter</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {sorts}
              {filter}
            </ContextMenuSubContent>
          </ContextMenuSub>
          {chart}
          {list}
          <ContextMenuSub>
            <ContextMenuSubTrigger>More</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {merge}
              <FreezeItem ctrl={ctrl} zone={zone} />
              {colors}
            </ContextMenuSubContent>
          </ContextMenuSub>
        </>
      ) : (
        <>
          {zone === 'colhead' ? sorts : null}
          <ContextMenuItem onSelect={() => fitToData(ctrl, zone === 'colhead' ? 'cols' : 'rows')}>Fit to data</ContextMenuItem>
          <FreezeItem ctrl={ctrl} zone={zone} />
          <HideItems ctrl={ctrl} axis={zone === 'colhead' ? 'cols' : 'rows'} />
          <ContextMenuSub>
            <ContextMenuSubTrigger>More</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {zone === 'rowhead' ? sorts : null}
              {filter}
              {chart}
              {list}
              {merge}
              {colors}
            </ContextMenuSubContent>
          </ContextMenuSub>
        </>
      )}
    </>
  );
}

/** Hide the selected rows / columns, and show the hidden ones the selection spans (or touches). */
function HideItems({ ctrl, axis }: { ctrl: GridController; axis: 'rows' | 'cols' }) {
  const p = ctrl.primary;
  const one = axis === 'rows' ? 'row' : 'column';
  const n = axis === 'rows' ? ctrl.rowsIn(p) : p.c1 - p.c0 + 1;
  const name = (i: number) => (axis === 'rows' ? String(i + 1) : colName(i));
  const hidden = ctrl.hiddenNear(axis);
  const last = hidden[hidden.length - 1];
  return (
    <>
      <ContextMenuItem onSelect={() => void ctrl.hide(axis)}>
        {n > 1 ? `Hide ${n.toLocaleString()} ${one}s` : `Hide ${one}`}
      </ContextMenuItem>
      {hidden.length ? (
        <ContextMenuItem onSelect={() => void ctrl.unhide(axis)}>
          {hidden.length === 1 ? `Show hidden ${one} ${name(last)}` : last - hidden[0] === hidden.length - 1 ? `Show hidden ${one}s ${name(hidden[0])}–${name(last)}` : `Show ${hidden.length} hidden ${one}s`}
        </ContextMenuItem>
      ) : null}
    </>
  );
}

/** Freezes through the row or column whose header was clicked and leaves the other direction as it is; in a cell, the
 *  rows above it and the columns before it. */
function FreezeItem({ ctrl, zone }: { ctrl: GridController; zone: GridContextMenuProps['zone'] }) {
  const p = ctrl.primary;
  const { rows, cols } = ctrl.frozen;
  if (zone === 'rowhead') {
    const n = p.r1 + 1;
    const off = rows === n;
    return (
      <ContextMenuItem disabled={n > 200} onSelect={() => void ctrl.freeze(off ? 0 : n, cols)}>
        {off ? 'Unfreeze rows' : n === 1 ? 'Freeze row 1' : `Freeze up to row ${n}`}
      </ContextMenuItem>
    );
  }
  if (zone === 'colhead') {
    const n = p.c1 + 1;
    const off = cols === n;
    return (
      <ContextMenuItem disabled={n > 50} onSelect={() => void ctrl.freeze(rows, off ? 0 : n)}>
        {off ? 'Unfreeze columns' : n === 1 ? 'Freeze column A' : `Freeze up to column ${colName(p.c1)}`}
      </ContextMenuItem>
    );
  }
  const { r, c } = ctrl.active;
  return (
    <ContextMenuItem disabled={(r === 0 && c === 0) || r > 200 || c > 50} onSelect={() => void ctrl.freeze(r, c)}>
      Freeze up to here
    </ContextMenuItem>
  );
}

export default GridContextMenu;
