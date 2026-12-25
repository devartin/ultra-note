/**
 * Block menu (§7.6, calm plan C9): Turn into ▸ (a page too), Color ▸, Duplicate, Move to page…, Copy link, Copy as
 * Markdown, what this kind of block adds (table, callout, spreadsheet), Delete. Opened from the ⋮⋮ handle or ⌘/ with
 * blocks selected; it opens under the handle, so it never covers the sidebar.
 */
import type { Editor } from '@tiptap/core';
import { AlignCenter, AlignLeft, AlignRight, ClipboardCopy, Code2, Copy, Database, ExternalLink, Link, ListTodo, MoveRight, Paintbrush, PanelTop, PanelLeft, Repeat2, Sheet as SheetIcon, Smile, Replace, Settings2, Table2, Trash2, WrapText, type LucideIcon } from 'lucide-react';
import { notify } from '@/stores/toasts';
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from '@/ui/Menu';
import { TURN_INTO, blockLabel, currentTarget, isTextContent } from '../lib/blockTypes';
import { deleteBlocks, duplicateBlocks, findBlockById, turnInto, turnIntoNeedsConfirm, type BlockInfo } from '../lib/blocks';
import { addToTasks, hasTasks, taskLines } from '../lib/blockTasks';
import { editorContext } from '../lib/context';
import { openSheetRange } from '../lib/sheetRangeOverlay';
import { copyAsMarkdown } from '../extensions/clipboard';
import { setBlockSelection } from '../extensions/blockSelection';
import { notifyFlattened } from '../extensions/keymap';
import { cellAt } from '../lib/tables';
import { ColorMenu } from './ColorMenu';
import { TableItems } from './TableMenu';
import { openOverlay } from './overlay';
import type { RectLike } from './Floating';

/**
 * What a kind of block can do beside the general things: the same buttons it shows on hover, by name and by keyboard.
 * Each presses the block's own button, so there is one way it works.
 */
const OWN: Record<string, { label: string; icon: LucideIcon; press: string }[]> = {
  image: [
    { label: 'Align left', icon: AlignLeft, press: '[aria-label="Align left"]' },
    { label: 'Align center', icon: AlignCenter, press: '[aria-label="Align center"]' },
    { label: 'Align right', icon: AlignRight, press: '[aria-label="Align right"]' },
    { label: 'Replace image…', icon: Replace, press: '[aria-label="Replace image"]' },
    { label: 'Open original', icon: ExternalLink, press: '[aria-label="Open original"]' },
  ],
  codeBlock: [
    { label: 'Language…', icon: Code2, press: '.emp-code-lang' },
    { label: 'Wrap lines', icon: WrapText, press: '[aria-label="Wrap lines"]' },
    { label: 'Copy code', icon: ClipboardCopy, press: '[aria-label="Copy code"]' },
  ],
  chart: [{ label: 'Edit chart…', icon: Settings2, press: '[aria-label="Edit chart"]' }],
  kpi: [{ label: 'Edit key number…', icon: Settings2, press: '[aria-label="Edit key number"]' }],
};

/** Reading a table's types comes with the import rules of databases: loaded when a table is turned into one. */
const convert = () => import('../lib/tableConvert');

export interface BlockMenuProps {
  editor: Editor;
  ids: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RectLike;
  /**
   * "Move to…": the page picker belongs to the owner (BlockHandle). The menu unmounts as it closes on select, so a
   * picker rendered here would go with it before it ever showed (ED-29).
   */
  onMoveTo?: (ids: string[]) => void;
}

function infos(editor: Editor, ids: string[]): BlockInfo[] {
  return ids.map((id) => findBlockById(editor.state.doc, id)).filter((b): b is BlockInfo => !!b);
}

export function BlockMenu({ editor, ids, open, onOpenChange, anchor, onMoveTo }: BlockMenuProps) {
  const blocks = open ? infos(editor, ids) : [];
  const first = blocks[0];
  const readOnly = !editor.isEditable;
  const dispatch = (tr: Parameters<Editor['view']['dispatch']>[0]) => editor.view.dispatch(tr);
  const textish = blocks.every((b) => isTextContent(b.content) || b.content.type.name === 'codeBlock');
  const cur = first ? currentTarget(first.content) : undefined;
  const isTable = blocks.length === 1 && first?.content.type.name === 'table';
  const cell = isTable ? cellAt(editor.state.selection.$from) : null;
  const inThisTable = cell && cell.tablePos === first?.contentPos;
  const isCallout = blocks.length === 1 && first?.content.type.name === 'callout';
  const isSheetEmbed = blocks.length === 1 && first?.content.type.name === 'sheetEmbed' && !!first.content.attrs.workbookId;
  const done = () => {
    onOpenChange(false);
    requestAnimationFrame(() => editor.view.focus());
  };
  const refresh = () => infos(editor, ids);
  const dom = blocks.length === 1 && first ? (editor.view.nodeDOM(first.contentPos) as HTMLElement | null) : null;
  const own = readOnly || !dom?.querySelector ? [] : (OWN[first.content.type.name] ?? []).filter((o) => dom.querySelector(o.press));

  return (
    <Menu open={open} onOpenChange={onOpenChange} modal={false}>
      <MenuTrigger asChild>
        <span aria-hidden style={{ position: 'fixed', left: anchor.x, top: anchor.y, width: anchor.width, height: anchor.height, pointerEvents: 'none' }} />
      </MenuTrigger>
      <MenuContent side="bottom" align="start" width={252} noReturnFocus>
        <MenuLabel>{blocks.length > 1 ? `${blocks.length} blocks` : first ? blockLabel(first.content) : 'Block'}</MenuLabel>
        {textish && !readOnly ? (
          <MenuSub>
            <MenuSubTrigger icon={Repeat2}>Turn into</MenuSubTrigger>
            <MenuSubContent>
              {TURN_INTO.map((t) => (
                <MenuItem
                  key={t.key}
                  icon={t.icon}
                  shortcut={t.shortcut}
                  trailing={cur?.key === t.key && blocks.length === 1 ? <span className="emp-menu-check">✓</span> : undefined}
                  onSelect={() => {
                    if (t.type === '$page') editorContext(editor).hooks.turnIntoPage?.(ids);
                    else {
                      const list = refresh();
                      const flattens = turnIntoNeedsConfirm(list, t);
                      turnInto(editor.state, dispatch, list, t);
                      if (flattens) void notifyFlattened(editor);
                    }
                    done();
                  }}
                >
                  {t.label}
                </MenuItem>
              ))}
            </MenuSubContent>
          </MenuSub>
        ) : null}
        {isTable && !readOnly ? (
          <MenuSub>
            <MenuSubTrigger icon={Repeat2}>Turn into</MenuSubTrigger>
            <MenuSubContent>
              <MenuItem icon={Database} onSelect={() => void convert().then((m) => m.turnTableIntoDatabase(editor, first.id, first.content, first.contentPos))}>
                Database
              </MenuItem>
              <MenuItem icon={SheetIcon} onSelect={() => void convert().then((m) => m.turnTableIntoSpreadsheet(editor, first.id, first.content, first.contentPos))}>
                Spreadsheet
              </MenuItem>
            </MenuSubContent>
          </MenuSub>
        ) : null}
        {!readOnly ? (
          <MenuSub>
            <MenuSubTrigger icon={Paintbrush}>Color</MenuSubTrigger>
            <MenuSubContent>
              <ColorMenu
                editor={editor}
                blocks
                current={{ text: (first?.node.attrs.color as string | null) ?? null, bg: (first?.node.attrs.bg as string | null) ?? null }}
                onDone={() => {
                  done();
                }}
              />
            </MenuSubContent>
          </MenuSub>
        ) : null}
        <MenuSeparator />
        {!readOnly ? (
          <MenuItem
            icon={Copy}
            shortcut="mod+d"
            onSelect={() => {
              const res = duplicateBlocks(editor.state, dispatch, refresh());
              if (res) setBlockSelection(editor.view, res.ids);
            }}
          >
            Duplicate
          </MenuItem>
        ) : null}
        {!readOnly && onMoveTo && editorContext(editor).ownerKind === 'page' ? (
          <MenuItem icon={MoveRight} onSelect={() => onMoveTo(ids)}>
            Move to page…
          </MenuItem>
        ) : null}
        {!readOnly && hasTasks() && taskLines(blocks).length ? (
          <MenuItem icon={ListTodo} onSelect={() => void addToTasks(editor, refresh())}>
            Add to Tasks
          </MenuItem>
        ) : null}
        {blocks.length === 1 && editorContext(editor).hooks.blockLink ? (
          <MenuItem
            icon={Link}
            onSelect={() => {
              const href = editorContext(editor).hooks.blockLink?.(first.id);
              if (href) void navigator.clipboard.writeText(href).then(() => notify.success('Link to block copied'));
            }}
          >
            Copy link to block
          </MenuItem>
        ) : null}
        <MenuItem icon={ClipboardCopy} onSelect={() => void copyAsMarkdown(refresh().map((b) => b.node))}>
          Copy as Markdown
        </MenuItem>
        {isCallout && !readOnly ? (
          <MenuItem
            icon={Smile}
            onSelect={() => {
              const el = editor.view.nodeDOM(first.contentPos) as HTMLElement | null;
              const r = el?.querySelector('.emp-callout-icon')?.getBoundingClientRect() ?? el?.getBoundingClientRect();
              if (r) openOverlay({ kind: 'calloutIcon', editorId: editor.instanceId, pos: first.contentPos, rect: { x: r.left, y: r.top, width: r.width, height: r.height } });
            }}
          >
            Change icon
          </MenuItem>
        ) : null}
        {isSheetEmbed && !readOnly ? (
          <MenuItem icon={SheetIcon} onSelect={() => openSheetRange(editor, first.contentPos)}>
            Change range…
          </MenuItem>
        ) : null}
        {own.length ? (
          <>
            <MenuSeparator />
            {own.map((o) => (
              // Once the menu is gone: what the button opens (the language list) must not be closed with it.
              <MenuItem key={o.label} icon={o.icon} onSelect={() => setTimeout(() => dom?.querySelector<HTMLElement>(o.press)?.click(), 0)}>
                {o.label}
              </MenuItem>
            ))}
          </>
        ) : null}
        {isTable && !readOnly ? (
          <>
            <MenuSeparator />
            <MenuCheckboxItem
              icon={PanelTop}
              checked={!!first.content.attrs.headerRow}
              onCheckedChange={(v) => dispatch(editor.state.tr.setNodeMarkup(first.contentPos, undefined, { ...first.content.attrs, headerRow: v }))}
            >
              Header row
            </MenuCheckboxItem>
            <MenuCheckboxItem
              icon={PanelLeft}
              checked={!!first.content.attrs.headerCol}
              onCheckedChange={(v) => dispatch(editor.state.tr.setNodeMarkup(first.contentPos, undefined, { ...first.content.attrs, headerCol: v }))}
            >
              Header column
            </MenuCheckboxItem>
            {/* Only for the cell the caret is in: a menu that can't say which row it means must not delete one. */}
            {cell && inThisTable ? (
              <MenuSub>
                <MenuSubTrigger icon={Table2}>Rows and columns</MenuSubTrigger>
                <MenuSubContent>
                  <TableItems editor={editor} tablePos={cell.tablePos} row={cell.row} col={cell.col} onDone={done} />
                </MenuSubContent>
              </MenuSub>
            ) : null}
          </>
        ) : null}
        {!readOnly ? (
          <>
            <MenuSeparator />
            <MenuItem
              icon={Trash2}
              destructive
              shortcut="backspace"
              onSelect={() => {
                deleteBlocks(editor.state, dispatch, refresh());
                done();
              }}
            >
              Delete
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
