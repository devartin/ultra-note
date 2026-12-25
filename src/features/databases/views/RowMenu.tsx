/**
 * What can be done with a row, on right-click anywhere it is drawn (table row, card, list row, calendar chip) and from
 * the "…" on cards. One menu per view, not one per row: rows carry `data-row` (and `data-group`), and the menu acts on
 * the row under the pointer, or on the whole selection when that row is part of it.
 */
import { ArrowDown, ArrowRight, Copy, CornerUpRight, Eraser, Link, Maximize2, MoreHorizontal, PanelRight, Trash2 } from 'lucide-react';
import { useState, type MouseEvent, type ReactElement } from 'react';
import type { CellValue, Id } from '@/backend/types';
import { formatInteger } from '@/lib/format';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/ui/ContextMenu';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';
import { markUserEdit } from '@/ui/motion/RollingNumber';
import { useDbView } from '../context';
import { emptyCell } from '../engine/values';
import { copyRowLink } from '../rowLink';
import { useController } from '../ViewController';
import { groupCellValue } from './groupValue';
import type { RowRef } from './tableRows';

export interface RowMenuProps {
  /** The element that holds the rows. */
  children: ReactElement;
  selected?: ReadonlySet<Id>;
  /** The row the keyboard is on, for the menu key when no row is under the event. */
  current?: () => RowRef | null;
  onDelete?: (ids: Id[]) => void;
  /** A marked block of cells (tables): on one of its cells the menu is about the block. */
  block?: { has: (id: Id, c: number) => boolean; down: boolean; right: boolean; run: (what: 'clear' | 'down' | 'right') => void; copy: () => void };
}

export function RowContextMenu({ children, selected, current, onDelete, block }: RowMenuProps) {
  const { controller, view, propsById, openRow, readOnly } = useDbView();
  const snap = useController(controller);
  const [at, setAt] = useState<{ ids: Id[]; group?: string; block?: boolean } | null>(null);
  const gp = view.groupBy ? propsById.get(view.groupBy.prop) : undefined;
  // A multi-select row sits in several groups at once: there is no single place to move it to.
  const groups = gp && gp.type !== 'multi_select' ? (snap.groups ?? []).filter((g) => g.key !== at?.group && groupCellValue(gp, g.key) !== undefined) : [];
  const many = (at?.ids.length ?? 0) > 1;
  const n = formatInteger(at?.ids.length ?? 0);

  const moveTo = (key: string) => {
    if (!at || !gp) return;
    const value: CellValue | null = groupCellValue(gp, key) ?? emptyCell(gp);
    markUserEdit();
    if (at.ids.length === 1 && at.group !== undefined && value) void controller.moveCard(at.ids[0], at.group, key, 0, { prop: gp.id, value, empty: emptyCell(gp) });
    else void controller.updateMany(at.ids, gp.id, value, `Move ${many ? 'rows' : 'row'}`);
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          const el = (e.target as Element).closest<HTMLElement>('[data-row]');
          const row: RowRef | null = el?.dataset.row ? { id: el.dataset.row, group: el.dataset.group } : (current?.() ?? null);
          if (!row) return e.preventDefault(); // not on a row: no menu of ours
          const col = (e.target as Element).closest<HTMLElement>('[data-col]')?.dataset.col;
          setAt({ block: !!block && col !== undefined && block.has(row.id, Number(col)), ids: selected && selected.size > 1 && selected.has(row.id) ? [...selected] : [row.id], group: row.group });
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent width={220}>
        {at?.block && block ? (
          <>
            <ContextMenuItem icon={Copy} shortcut="mod+c" onSelect={block.copy}>
              Copy cells
            </ContextMenuItem>
            {block.down ? (
              <ContextMenuItem icon={ArrowDown} shortcut="mod+d" onSelect={() => block.run('down')}>
                Fill down
              </ContextMenuItem>
            ) : null}
            {block.right ? (
              <ContextMenuItem icon={ArrowRight} shortcut="mod+r" onSelect={() => block.run('right')}>
                Fill right
              </ContextMenuItem>
            ) : null}
            <ContextMenuItem icon={Eraser} shortcut="backspace" onSelect={() => block.run('clear')}>
              Clear cells
            </ContextMenuItem>
          </>
        ) : null}
        {at?.block && block ? null : many ? null : (
          <>
            <ContextMenuItem icon={PanelRight} onSelect={() => at && openRow(at.ids[0], 'peek')}>
              Open at the side
            </ContextMenuItem>
            <ContextMenuItem icon={Maximize2} onSelect={() => at && openRow(at.ids[0], 'page')}>
              Open as full page
            </ContextMenuItem>
            <ContextMenuItem icon={Link} onSelect={() => at && void copyRowLink(at.ids[0])}>
              Copy link
            </ContextMenuItem>
          </>
        )}
        {readOnly || (at?.block && block) ? null : (
          <>
            {many ? null : <ContextMenuSeparator />}
            {groups.length ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger icon={CornerUpRight}>Move to</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  {groups.map((g) => (
                    <ContextMenuItem key={g.key} onSelect={() => moveTo(g.key)}>
                      {g.color ? <Tag color={g.color}>{g.label}</Tag> : g.label}
                    </ContextMenuItem>
                  ))}
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : null}
            <ContextMenuItem icon={Copy} onSelect={() => at && void controller.duplicateRows(at.ids)}>
              {many ? `Duplicate ${n} rows` : 'Duplicate'}
            </ContextMenuItem>
            <ContextMenuItem icon={Trash2} destructive onSelect={() => at && (onDelete ? onDelete(at.ids) : void controller.deleteRows(at.ids))}>
              {many ? `Delete ${n} rows` : 'Delete'}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The "…" of a card: opens the same menu under itself. */
export function RowMoreButton({ title }: { title: string }) {
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
  };
  return <IconButton size="xs" icon={MoreHorizontal} label={`Options for ${title || 'Untitled'}`} aria-haspopup="menu" className="edb-card-more" onPointerDown={(e) => e.stopPropagation()} onClick={open} />;
}
