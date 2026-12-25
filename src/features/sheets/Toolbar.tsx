/**
 * The spreadsheet's tools (calm plan C2): undo, the number format in words, bold, text, fill, align, sum, then Sort and
 * filter, Insert and More. Everything else is one of these menus, has a key and is found by name in the palette
 * (commands.ts). "Show every tool" in More swaps in the bar with all of them (AllTools.tsx).
 */
import { regionShown } from './region';
import { AlignCenter, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, Ellipsis, Funnel, Italic, Merge, PaintBucket, Plus, Redo2, Sigma, Strikethrough, Underline, Undo2, WrapText } from 'lucide-react';
import { memo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { entry, Waiting } from '@/app/entry';
import type { CellStyle } from '@/backend/types';
import { cn } from '@/lib/cn';
import { selectBaseCurrency, useSettings } from '@/stores/settings';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from '@/ui/Menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover';
import { Tooltip } from '@/ui/Tooltip';
import { CondFormatPopover } from './CondFormatPopover';
import { useGridSelector, type GridController } from './GridController';
import { AfterMenu } from './menuFocus';
import { TEXT_SIZES } from './numberEntry';
import { useAllTools, type SheetUi } from './openGrids';
import { FILL_SWATCHES, STRONG_FILL_SWATCHES, TEXT_SWATCHES, type Swatch } from './palette';
import { runTool } from './sheetActions';
import { useDrawnColor } from './useDrawnColor';
import { applyBorders, BORDERS, CustomFormat, FormatItems, FunctionItems, InsertItems, labelForFormat, MoreItems, onToolbarKey, Sep, SortItems } from './toolParts';

const AllTools = entry(() => import('./AllTools'));

export interface ToolbarProps {
  ctrl: GridController;
  ui: SheetUi;
  /** Color-rules popover state (owned by the page: the grid menu and the palette open it too). */
  cfOpen: boolean | 'cell';
  onCfOpenChange: (open: boolean) => void;
}

export function Toolbar(props: ToolbarProps) {
  return useAllTools() ? (
    <Waiting.Provider value={<div className="emp-sheet-toolbar" aria-hidden />}>
      <AllTools.C {...props} />
    </Waiting.Provider>
  ) : (
    <CalmTools {...props} />
  );
}

/** Re-renders only when what it shows changes: moving between cells that look the same does not redraw the tools. */
const CalmTools = memo(function CalmTools({ ctrl, ui, cfOpen, onCfOpenChange }: ToolbarProps) {
  useGridSelector(ctrl, (c) => {
    const s = c.activeStyle;
    const f = s.font;
    const p = c.primary;
    return [s.numFmt ?? '', f?.b ? 1 : 0, f?.i ? 1 : 0, f?.u ? 1 : 0, f?.s ? 1 : 0, f?.color ?? '', f?.size ?? '', s.fill ?? '', s.align?.h ?? '', s.align?.wrap ? 1 : 0, p.r1 > p.r0 || p.c1 > p.c0 ? 1 : 0, c.mergeAt(c.active.r, c.active.c) ? 1 : 0].join('|');
  });
  const st = ctrl.activeStyle;
  const currency = useSettings(selectBaseCurrency);
  const label = labelForFormat(st.numFmt, currency);
  const [formatOpen, setFormatOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const afterMore = useRef<(() => void) | null>(null);
  const afterInsert = useRef<(() => void) | null>(null);
  const h = st.align?.h;
  const AlignIcon = h === 'center' ? AlignCenter : h === 'right' ? AlignRight : AlignLeft;
  const p = ctrl.primary;
  const multi = p.r1 > p.r0 || p.c1 > p.c0;
  const merged = !!ctrl.mergeAt(ctrl.active.r, ctrl.active.c);
  const run = (fn: () => unknown) => runTool(ctrl, fn);
  const style = (patch: Partial<CellStyle>) => run(() => ctrl.applyStyle(patch));
  const setAlign = (to: 'left' | 'center' | 'right') => style({ align: { h: h === to ? (null as unknown as 'left') : to } });

  return (
    <div
      className="emp-sheet-toolbar"
      role="toolbar"
      aria-label="Spreadsheet tools"
      // A click on a key leaves the keyboard in the cells (menus and pickers take it while they are open).
      onMouseDown={(e) => {
        const key = e.target instanceof Element ? e.target.closest('button') : null;
        if (key && !key.closest('[aria-haspopup]')) e.preventDefault();
      }}
      onKeyDown={(e) => onToolbarKey(e, ctrl)}
    >
      <IconButton size="sm" icon={Undo2} label="Undo" shortcut="mod+z" onClick={() => run(() => ctrl.undo())} />
      <IconButton size="sm" icon={Redo2} label="Redo" shortcut="mod+shift+z" onClick={() => run(() => ctrl.redo())} />
      <Sep />
      <Menu open={formatOpen} onOpenChange={setFormatOpen}>
        <Tooltip content="How numbers and dates are written">
          <MenuTrigger asChild>
            <button type="button" className="emp-tb-word emp-tb-format" aria-label={label === 'Format' ? 'Format' : `Format: ${label}`}>
              <span>{label}</span>
              <ChevronDown size={12} aria-hidden />
            </button>
          </MenuTrigger>
        </Tooltip>
        <MenuContent width={264}>
          <AfterMenu ctrl={ctrl} />
          <FormatItems ctrl={ctrl} current={st.numFmt} part="common" />
          <MenuSeparator />
          <MenuItem trailing={<span className="emp-fmt-sample">{regionShown('1.0')}</span>} keepOpen onSelect={() => void ctrl.adjustDecimals(-1)}>
            Fewer decimals
          </MenuItem>
          <MenuItem trailing={<span className="emp-fmt-sample">{regionShown('1.000')}</span>} keepOpen onSelect={() => void ctrl.adjustDecimals(1)}>
            More decimals
          </MenuItem>
          <MenuSeparator />
          <MenuSub>
            <MenuSubTrigger>More formats</MenuSubTrigger>
            <MenuSubContent className="emp-tb-sub">
              <FormatItems ctrl={ctrl} current={st.numFmt} part="more" />
              <MenuSeparator />
              <CustomFormat ctrl={ctrl} current={st.numFmt} onDone={() => setFormatOpen(false)} />
            </MenuSubContent>
          </MenuSub>
        </MenuContent>
      </Menu>
      <Sep />
      <IconButton size="sm" icon={Bold} label="Bold" shortcut="mod+b" active={!!st.font?.b} onClick={() => run(() => ctrl.toggleFont('b'))} />
      <Picker as="text" label="Text style and color" icon={Baseline} current={st.font?.color}>
        {(close) => (
          <>
            <div className="emp-pick-row" role="group" aria-label="Text style">
              <IconButton size="sm" icon={Italic} label="Italic" shortcut="mod+i" active={!!st.font?.i} onClick={() => void ctrl.toggleFont('i')} />
              <IconButton size="sm" icon={Underline} label="Underline" shortcut="mod+u" active={!!st.font?.u} onClick={() => void ctrl.toggleFont('u')} />
              <IconButton size="sm" icon={Strikethrough} label="Strikethrough" shortcut="mod+shift+s" active={!!st.font?.s} onClick={() => void ctrl.toggleFont('s')} />
              <span className="emp-pick-gap" />
              {TEXT_SIZES.map((t) => (
                <button key={t.label} type="button" className={cn('emp-pick-size', (st.font?.size ?? null) === t.size && 'is-current')} aria-label={`${t.label} text`} aria-pressed={(st.font?.size ?? null) === t.size} onClick={() => void ctrl.applyStyle({ font: { size: t.size as number } })}>
                  {t.label}
                </button>
              ))}
            </div>
            <Swatches
              as="text"
              name="Text color"
              rows={[TEXT_SWATCHES]}
              current={st.font?.color}
              onPick={(hex) => {
                style({ font: { color: hex || (null as unknown as string) } });
                close();
              }}
            />
          </>
        )}
      </Picker>
      <Picker as="fill" label="Fill and borders" icon={PaintBucket} current={st.fill}>
        {(close) => (
          <>
            <Swatches
              as="fill"
              name="Fill color"
              rows={[FILL_SWATCHES, STRONG_FILL_SWATCHES]}
              current={st.fill}
              onPick={(hex) => {
                style({ fill: hex });
                close();
              }}
            />
            <div className="emp-pick-row" role="group" aria-label="Borders">
              {BORDERS.map((b) => (
                <IconButton
                  key={b.kind}
                  size="sm"
                  icon={b.icon}
                  label={b.name}
                  className={b.kind === 'thick-bottom' ? 'is-thick' : undefined}
                  onClick={() => {
                    run(() => applyBorders(ctrl, b.kind));
                    close();
                  }}
                />
              ))}
            </div>
          </>
        )}
      </Picker>
      <Menu>
        <Tooltip content="Align and wrap">
          <MenuTrigger asChild>
            <button type="button" className="emp-tb-icon-menu" aria-label="Align and wrap">
              <AlignIcon size={16} aria-hidden />
              <ChevronDown size={12} aria-hidden />
            </button>
          </MenuTrigger>
        </Tooltip>
        <MenuContent width={208}>
          <AfterMenu ctrl={ctrl} />
          <MenuCheckboxItem icon={AlignLeft} checked={h === 'left'} keepOpen={false} onCheckedChange={() => setAlign('left')}>
            Left
          </MenuCheckboxItem>
          <MenuCheckboxItem icon={AlignCenter} checked={h === 'center'} keepOpen={false} onCheckedChange={() => setAlign('center')}>
            Center
          </MenuCheckboxItem>
          <MenuCheckboxItem icon={AlignRight} checked={h === 'right'} keepOpen={false} onCheckedChange={() => setAlign('right')}>
            Right
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuCheckboxItem icon={WrapText} checked={!!st.align?.wrap} keepOpen={false} onCheckedChange={() => style({ align: { wrap: !st.align?.wrap } })}>
            Wrap text
          </MenuCheckboxItem>
          <MenuItem icon={Merge} disabled={!merged && !multi} onSelect={() => run(() => ctrl.merge(!merged))}>
            {merged ? 'Unmerge cells' : 'Merge cells'}
          </MenuItem>
        </MenuContent>
      </Menu>
      <Sep />
      <SumKey ctrl={ctrl} />
      <WordMenu ctrl={ctrl} word="Sort and filter" icon={Funnel} width={232}>
        <SortItems ctrl={ctrl} />
      </WordMenu>
      <WordMenu ctrl={ctrl} word="Insert" icon={Plus} width={232} after={afterInsert}>
        <InsertItems ctrl={ctrl} ui={ui} after={(fn) => (afterInsert.current = fn)} />
      </WordMenu>
      <span className="emp-tb-space" />
      <WordMenu ctrl={ctrl} word="More" name="More spreadsheet tools" icon={Ellipsis} width={292} align="end" after={afterMore} anchorRef={moreRef}>
        <MoreItems ctrl={ctrl} ui={ui} after={(fn) => (afterMore.current = fn)} />
      </WordMenu>
      <CondFormatPopover ctrl={ctrl} open={!!cfOpen} at={cfOpen === 'cell' ? 'cell' : 'key'} onOpenChange={onCfOpenChange} fallbackAnchor={moreRef} hideKey />
    </div>
  );
});

/** Sum with its caret for the other everyday functions. Also ends the bar with every tool. */
export function SumKey({ ctrl }: { ctrl: GridController }) {
  return (
    <span className="emp-tb-split">
      <Tooltip content="Add up the numbers here" shortcut="alt+=">
        <button type="button" className="emp-tb-word emp-tb-sum" aria-label="Sum" onClick={() => void ctrl.autoSum()}>
          <Sigma size={16} aria-hidden />
          <span className="emp-tb-long">Sum</span>
        </button>
      </Tooltip>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className="emp-tb-caret" aria-label="Average, count and other functions">
            <ChevronDown size={12} aria-hidden />
          </button>
        </MenuTrigger>
        <MenuContent width={200}>
          <FunctionItems ctrl={ctrl} sum={false} />
        </MenuContent>
      </Menu>
    </span>
  );
}

/** A menu key that is a word; in a narrow window its icon stands for it (the word stays as its name and tooltip). */
export function WordMenu({ ctrl, word, name = word, icon: Icon, width, align, after, anchorRef, children }: { ctrl: GridController; word: string; name?: string; icon: typeof Funnel; width: number; align?: 'start' | 'end'; after?: RefObject<(() => void) | null>; anchorRef?: RefObject<HTMLButtonElement | null>; children: ReactNode }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button ref={anchorRef} type="button" className="emp-tb-word" aria-label={name} title={name}>
          <Icon size={16} className="emp-tb-short" aria-hidden />
          <span className="emp-tb-long">{word}</span>
          <ChevronDown size={12} aria-hidden />
        </button>
      </MenuTrigger>
      <MenuContent width={width} align={align}>
        <AfterMenu ctrl={ctrl} run={after} />
        {children}
      </MenuContent>
    </Menu>
  );
}

export function Picker({ label, as, icon: Icon, current, children }: { label: string; as: 'fill' | 'text'; icon: typeof Baseline; current?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const drawn = useDrawnColor(as);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={label}>
        <PopoverTrigger asChild>
          <button type="button" className="emp-tb-color" aria-label={label} data-active={open ? '' : undefined}>
            <Icon size={16} aria-hidden />
            <span className="emp-tb-color-bar" data-none={current ? undefined : ''} style={{ ['--swatch' as string]: drawn(current) }} />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="emp-swatch-pop">{children(() => setOpen(false))}</PopoverContent>
    </Popover>
  );
}

/** `as`: colors are kept as Excel has them and drawn for the theme; the swatches show them as the cells will. */
export function Swatches({ name, as, rows, current, onPick }: { name: string; as: 'fill' | 'text'; rows: Swatch[][]; current?: string; onPick: (hex: string) => void }) {
  const drawn = useDrawnColor(as);
  return (
    <div className="emp-swatch-rows" role="group" aria-label={name}>
      {rows.map((row, i) => (
        <div key={i} className="emp-swatch-row">
          {row.map((s) => (
            <button key={s.name} type="button" className={cn('emp-swatch', !s.hex && 'is-none', (current ?? '') === s.hex && 'is-current')} style={{ ['--swatch' as string]: drawn(s.hex) }} aria-label={s.name} title={s.name} onClick={() => onPick(s.hex)} />
          ))}
        </div>
      ))}
    </div>
  );
}

export default Toolbar;
