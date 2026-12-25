/**
 * Rows and columns of a simple table: insert, move, delete, always for one named cell. Opened by a right-click in a cell
 * or by the button in the corner of the cell under the pointer; the block menu shows the same items when the caret is in
 * the table.
 */
import type { Editor } from '@tiptap/core';
import { ArrowDown, ArrowDownWideNarrow, ArrowLeft, ArrowRight, ArrowUp, ArrowUpNarrowWide, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/ui/Menu';
import { changeTable, columnCount, numberColumns, type TableOp } from '../lib/tables';
import type { OverlayRequest } from './overlay';

interface Cell {
  editor: Editor;
  tablePos: number;
  row: number;
  col: number;
}

export function TableItems({ editor, tablePos, row, col, onDone }: Cell & { onDone?: () => void }) {
  const table = editor.state.doc.nodeAt(tablePos);
  if (!table || table.type.name !== 'table') return null;
  const rows = table.childCount;
  const cols = columnCount(table);
  const numbers = numberColumns(table, !!table.attrs.headerRow).includes(col);
  const run = (change: TableOp) => () => {
    const tr = changeTable(editor.state, tablePos, change, { row, col });
    if (tr) editor.view.dispatch(tr);
    onDone?.();
  };
  return (
    <>
      <MenuItem icon={BetweenHorizontalStart} onSelect={run({ op: 'insertRow', at: row })}>
        Insert row above
      </MenuItem>
      <MenuItem icon={BetweenHorizontalEnd} onSelect={run({ op: 'insertRow', at: row + 1 })}>
        Insert row below
      </MenuItem>
      <MenuItem icon={BetweenVerticalStart} onSelect={run({ op: 'insertColumn', at: col })}>
        Insert column left
      </MenuItem>
      <MenuItem icon={BetweenVerticalEnd} onSelect={run({ op: 'insertColumn', at: col + 1 })}>
        Insert column right
      </MenuItem>
      {rows > 1 || cols > 1 ? <MenuSeparator /> : null}
      {rows > 1 ? (
        <>
          <MenuItem icon={ArrowUp} disabled={row === 0} onSelect={run({ op: 'moveRow', from: row, to: row - 1 })}>
            Move row up
          </MenuItem>
          <MenuItem icon={ArrowDown} disabled={row === rows - 1} onSelect={run({ op: 'moveRow', from: row, to: row + 1 })}>
            Move row down
          </MenuItem>
        </>
      ) : null}
      {cols > 1 ? (
        <>
          <MenuItem icon={ArrowLeft} disabled={col === 0} onSelect={run({ op: 'moveColumn', from: col, to: col - 1 })}>
            Move column left
          </MenuItem>
          <MenuItem icon={ArrowRight} disabled={col === cols - 1} onSelect={run({ op: 'moveColumn', from: col, to: col + 1 })}>
            Move column right
          </MenuItem>
        </>
      ) : null}
      {rows > 2 ? (
        <>
          <MenuSeparator />
          <MenuItem icon={ArrowUpNarrowWide} onSelect={run({ op: 'sort', col, dir: 1 })}>
            {numbers ? 'Smallest first' : 'Sort A to Z'}
          </MenuItem>
          <MenuItem icon={ArrowDownWideNarrow} onSelect={run({ op: 'sort', col, dir: -1 })}>
            {numbers ? 'Largest first' : 'Sort Z to A'}
          </MenuItem>
        </>
      ) : null}
      {rows > 1 || cols > 1 ? <MenuSeparator /> : null}
      {rows > 1 ? (
        <MenuItem icon={Trash2} destructive onSelect={run({ op: 'deleteRow', at: row })}>
          Delete row
        </MenuItem>
      ) : null}
      {cols > 1 ? (
        <MenuItem icon={Trash2} destructive onSelect={run({ op: 'deleteColumn', at: col })}>
          Delete column
        </MenuItem>
      ) : null}
    </>
  );
}

export function TableMenu({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <Menu
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) onDone();
      }}
      modal={false}
    >
      <MenuTrigger asChild>
        <span aria-hidden className="emp-menu-anchor" style={{ ['--x' as string]: `${req.rect.x}px`, ['--y' as string]: `${req.rect.y}px`, ['--w' as string]: `${req.rect.width}px`, ['--h' as string]: `${req.rect.height}px` }} />
      </MenuTrigger>
      <MenuContent align="start" width={220} noReturnFocus>
        <TableItems editor={editor} tablePos={req.pos} row={Number(req.data?.row ?? 0)} col={Number(req.data?.col ?? 0)} />
      </MenuContent>
    </Menu>
  );
}
