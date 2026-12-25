/**
 * Sheet tabs: switch, add, rename (double-click), move (drag, or from the tab's menu), color, hide and delete. The active
 * tab has a small caret that opens its menu, the same as a right-click. "All sheets" shows when a sheet is hidden or the
 * tabs do not fit; the selection's sums stand at the right.
 */
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowLeft, ArrowRight, Check, ChevronDown, EyeOff, List, Palette, PenLine, Plus, Trash2, X } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { registerCommands } from '@/app/commands';
import type { BlockColor, SheetMeta } from '@/backend/types';
import { colorName } from '@/ui/ColorPicker';
import { cn } from '@/lib/cn';
import { AlertDialog } from '@/ui/AlertDialog';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/ui/ContextMenu';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from '@/ui/Menu';
import { useGridSelector, type GridController } from './GridController';
import { AfterMenu } from './menuFocus';
import { TAB_COLORS } from './palette';
import { moveSheet } from './sheetActions';
import { StatusBar } from './StatusBar';

export interface SheetTabsProps {
  ctrl: GridController;
  /** Set here: starts renaming the current tab (the palette's "Rename this sheet"). */
  renameRef: RefObject<(() => void) | null>;
}

/** Re-renders only when the sheet list or the current sheet changes — not on selection moves (the status bar on the
 *  right subscribes to the selection on its own). */
export const SheetTabs = memo(function SheetTabs({ ctrl, renameRef }: SheetTabsProps) {
  useGridSelector(ctrl, (c) => `${c.sheetId}|${c.checks ? `${c.checks.id}${c.checks.pass}` : ''}|${c.sheets.map((s) => `${s.id}:${s.name}:${s.color ?? ''}:${s.hidden ? 1 : 0}`).join('|')}`);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SheetMeta | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const visible = ctrl.sheets.filter((s) => !s.hidden);
  const hidden = ctrl.sheets.filter((s) => s.hidden);
  const checks = ctrl.checks;
  useEffect(() => {
    renameRef.current = () => setRenaming(ctrl.sheetId);
    return () => {
      renameRef.current = null;
    };
  }, [ctrl, renameRef]);
  // "Go to sheet: Budget" in the palette, hidden ones too (that shows them again).
  const names = ctrl.sheets.map((s) => `${s.id}:${s.name}:${s.hidden ? 1 : 0}`).join('|');
  useEffect(
    () =>
      registerCommands(
        ctrl.sheets.slice(0, 60).map((s) => ({
          id: `sheet.goto.${s.id}`,
          title: `Go to sheet: ${s.name}${s.hidden ? ' (hidden)' : ''}`,
          section: 'Spreadsheet',
          scope: 'sheet',
          icon: 'sheet',
          searchOnly: true,
          keywords: ['tab', 'switch sheet'],
          when: () => s.id !== ctrl.sheetId,
          run: async () => {
            if (s.hidden) await ctrl.hideSheet(s.id, false);
            await ctrl.setSheet(s.id);
            ctrl.focusGrid?.();
          },
        })),
      ),
    [ctrl, names], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // The list of all sheets, only when the tabs alone don't show them.
  const scroller = useRef<HTMLDivElement | null>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setTight(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [visible.length, ctrl.sheets]);

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const ids = visible.map((s) => s.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    if (to > from) void ctrl.reorderSheet(String(active.id), undefined, ids[to]);
    else void ctrl.reorderSheet(String(active.id), ids[to]);
  };

  return (
    <div className="emp-wb-footer">
      <div className="emp-sheet-tabbar">
        <div
          ref={scroller}
          className="emp-sheet-tabs-scroll"
          role="tablist"
          aria-label="Sheets"
          onKeyDown={(e) => {
            // ← and → on a tab go to the sheet beside it, as tabs do everywhere.
            if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !(e.target instanceof HTMLElement) || e.target.getAttribute('role') !== 'tab') return;
            e.preventDefault();
            const i = visible.findIndex((s) => s.id === ctrl.sheetId) + (e.key === 'ArrowRight' ? 1 : -1);
            const next = visible[(i + visible.length) % visible.length];
            const list = e.currentTarget;
            if (next) void ctrl.setSheet(next.id).then(() => list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
          }}
        >
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={visible.map((s) => s.id)} strategy={horizontalListSortingStrategy}>
              {visible.map((s) => (
                <SheetTab
                  key={s.id}
                  ctrl={ctrl}
                  sheet={s}
                  checks={checks?.id === s.id ? checks.pass : undefined}
                  active={s.id === ctrl.sheetId}
                  renaming={renaming === s.id}
                  canDelete={ctrl.sheets.length > 1}
                  canHide={visible.length > 1}
                  onSelect={() => void ctrl.setSheet(s.id).then(() => ctrl.focusGrid?.())}
                  onRename={() => setRenaming(s.id)}
                  onRenameDone={async (name) => {
                    setRenaming(null);
                    if (name && name !== s.name) await ctrl.renameSheet(s.id, name);
                    ctrl.focusGrid?.();
                  }}
                  onMove={(by) => void moveSheet(ctrl, s.id, by)}
                  first={s === visible[0]}
                  last={s === visible[visible.length - 1]}
                  onColor={(c) => void ctrl.colorSheet(s.id, c)}
                  onHide={() => void ctrl.hideSheet(s.id, true)}
                  onDelete={() => setConfirmDelete(s)}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>
        <IconButton size="sm" icon={Plus} label="Add a sheet" onClick={() => void ctrl.addSheet()} />
        {hidden.length || tight ? (
          <Menu>
            <MenuTrigger asChild>
              <Button size="sm" variant="ghost" icon={List} aria-label="All sheets" className="emp-tab-all">
                {hidden.length ? `${hidden.length} hidden` : 'All sheets'}
              </Button>
            </MenuTrigger>
            <MenuContent width={240} side="top">
              <MenuLabel>Sheets</MenuLabel>
              {ctrl.sheets.map((s) => (
                <MenuItem
                  key={s.id}
                  icon={s.hidden ? EyeOff : <span className="emp-tab-dot" data-color={s.color ?? undefined} />}
                  trailing={s.id === ctrl.sheetId ? <span className="emp-tab-current">Current</span> : s.hidden ? <span className="emp-tab-current">Hidden, shows it</span> : undefined}
                  onSelect={() => (s.hidden ? void ctrl.hideSheet(s.id, false) : void ctrl.setSheet(s.id))}
                >
                  {s.name}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      <StatusBar ctrl={ctrl} />
      <AlertDialog
        open={!!confirmDelete}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={`Delete “${confirmDelete?.name ?? ''}”?`}
        description="Formulas on other sheets that refer to it will show #REF!. This can’t be undone."
        confirmLabel="Delete sheet"
        tone="danger"
        onConfirm={async () => {
          if (confirmDelete) await ctrl.removeSheet(confirmDelete.id);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
});

interface SheetTabProps {
  ctrl: GridController;
  sheet: SheetMeta;
  /** A Checks sheet's result: true when every check passes. */
  checks?: boolean;
  active: boolean;
  renaming: boolean;
  canDelete: boolean;
  canHide: boolean;
  onSelect(): void;
  onRename(): void;
  onRenameDone(name: string | null): void;
  first: boolean;
  last: boolean;
  onMove(by: -1 | 1): void;
  onColor(c: BlockColor | null): void;
  onHide(): void;
  onDelete(): void;
}

function SheetTab({ ctrl, sheet, checks, active, renaming, canDelete, canHide, first, last, onSelect, onRename, onRenameDone, onMove, onColor, onHide, onDelete }: SheetTabProps) {
  const color = checks === undefined ? sheet.color : checks ? 'green' : 'red';
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sheet.id, disabled: renaming });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(sheet.name);
  // One answer per rename: Enter and Escape move the focus, and the blur that follows must not answer again (Escape
  // would save the new name).
  const answered = useRef(false);
  const finish = (name: string | null) => {
    if (answered.current) return;
    answered.current = true;
    onRenameDone(name);
  };
  // The name field opens once the menu has gone: the menu's closing focus would otherwise land in the grid, and the
  // new name would be typed into the selected cell.
  const afterMenu = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (renaming) {
      answered.current = false;
      setDraft(sheet.name);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [renaming, sheet.name]);
  const items = { color: sheet.color, canDelete, canHide, first, last, onRename: () => (afterMenu.current = onRename), onMove, onColor, onHide, onDelete };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <span ref={setNodeRef} className={cn('emp-sheet-tab-wrap', active && 'is-active', isDragging && 'is-dragging')} style={{ transform: CSS.Translate.toString(transform), transition }}>
        <div
          className={cn('emp-sheet-tab', active && 'is-active')}
          data-color={color ?? undefined}
          data-checks={checks === undefined ? undefined : checks ? 'pass' : 'fail'}
          title={checks === undefined ? undefined : checks ? 'All checks pass' : 'Some checks fail: open this sheet to see which'}
          onClick={() => !renaming && onSelect()}
          onDoubleClick={onRename}
          onKeyDown={(e) => {
            if (renaming) return;
            if (e.key === 'Enter' || e.key === 'F2') {
              e.preventDefault();
              onRename();
            }
          }}
          {...attributes}
          {...listeners}
          role="tab"
          aria-selected={active}
          tabIndex={active ? 0 : -1}
        >
          {checks !== undefined ? (
            <span className="emp-sheet-tab-check" aria-hidden>
              {checks ? <Check size={12} strokeWidth={2.5} /> : <X size={12} strokeWidth={2.5} />}
            </span>
          ) : color ? (
            <span className="emp-sheet-tab-color" aria-hidden />
          ) : null}
          {renaming ? (
            <input
              ref={inputRef}
              className="emp-sheet-tab-input"
              value={draft}
              maxLength={31}
              size={Math.max(4, draft.length)}
              aria-label="Sheet name"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => finish(draft.trim() || null)}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key !== 'Enter' && e.key !== 'Escape') return;
                // The key must not reach the cells, where the focus goes next (Enter typed a line break there).
                e.preventDefault();
                finish(e.key === 'Enter' ? draft.trim() || null : null);
              }}
            />
          ) : (
            <span className="emp-sheet-tab-label">
              {sheet.name}
              {checks !== undefined ? <span className="sr-only">{checks ? ', all checks pass' : ', some checks fail'}</span> : null}
            </span>
          )}
        </div>
        {active && !renaming ? (
          <Menu>
            <MenuTrigger asChild>
              <button type="button" className="emp-sheet-tab-more" aria-label={`Options for the sheet ${sheet.name}`} title="Rename, color, move, hide or delete">
                <ChevronDown size={12} aria-hidden />
              </button>
            </MenuTrigger>
            <MenuContent width={216} side="top" align="end">
              <AfterMenu ctrl={ctrl} run={afterMenu} />
              <TabItems {...items} kit={{ Item: MenuItem, Separator: MenuSeparator, Sub: MenuSub, SubTrigger: MenuSubTrigger, SubContent: MenuSubContent }} />
            </MenuContent>
          </Menu>
        ) : null}
        </span>
      </ContextMenuTrigger>
      <ContextMenuContent width={216}>
        <AfterMenu ctrl={ctrl} run={afterMenu} />
        <TabItems {...items} kit={{ Item: ContextMenuItem, Separator: ContextMenuSeparator, Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger, SubContent: ContextMenuSubContent }} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The parts a menu is made of: the tab's menu opens from its caret and with a right-click, and says the same. */
interface MenuKit {
  Item: typeof MenuItem | typeof ContextMenuItem;
  Separator: typeof MenuSeparator | typeof ContextMenuSeparator;
  Sub: typeof MenuSub | typeof ContextMenuSub;
  SubTrigger: typeof MenuSubTrigger | typeof ContextMenuSubTrigger;
  SubContent: typeof MenuSubContent | typeof ContextMenuSubContent;
}
interface TabItemsProps extends Pick<SheetTabProps, 'canDelete' | 'canHide' | 'first' | 'last' | 'onRename' | 'onMove' | 'onColor' | 'onHide' | 'onDelete'> {
  color: SheetMeta['color'];
}

function TabItems({ kit: { Item, Separator, Sub, SubTrigger, SubContent }, color, canDelete, canHide, first, last, onRename, onMove, onColor, onHide, onDelete }: TabItemsProps & { kit: MenuKit }): ReactNode {
  return (
    <>
      <Item icon={PenLine} onSelect={onRename}>
        Rename
      </Item>
      <Sub>
        <SubTrigger icon={Palette}>Tab color</SubTrigger>
        <SubContent>
          <div className="emp-tab-colors">
            <button type="button" className={cn('emp-tab-color-swatch is-none', !color && 'is-current')} aria-label="No color" onClick={() => onColor(null)} />
            {TAB_COLORS.map((c) => (
              <button key={c} type="button" className={cn('emp-tab-color-swatch', color === c && 'is-current')} data-color={c} aria-label={colorName(c)} onClick={() => onColor(c)} />
            ))}
          </div>
        </SubContent>
      </Sub>
      <Item icon={ArrowLeft} disabled={first} onSelect={() => onMove(-1)}>
        Move left
      </Item>
      <Item icon={ArrowRight} disabled={last} onSelect={() => onMove(1)}>
        Move right
      </Item>
      <Item icon={EyeOff} disabled={!canHide} onSelect={onHide}>
        Hide sheet
      </Item>
      <Separator />
      <Item icon={Trash2} destructive disabled={!canDelete} onSelect={onDelete}>
        Delete sheet…
      </Item>
    </>
  );
}

export default SheetTabs;
