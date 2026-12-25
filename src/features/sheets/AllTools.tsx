/**
 * "Show every tool": every tool one press away, for those who know them (More > Show every tool, remembered on this
 * Mac). Undo / redo, number formats, font styles, colors, alignment, wrap, borders, merge, freeze, sort, color rules,
 * filter, chart and Sum, then the Insert and More menus of the calm toolbar. State reflects the active cell's style.
 */
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ALargeSmall,
  ArrowDownAZ,
  ArrowUpAZ,
  Banknote,
  Baseline,
  Bold,
  ChartColumn,
  ChevronDown,
  DollarSign,
  Ellipsis,
  Funnel,
  Grid2x2,
  Hash,
  Italic,
  Merge,
  PaintBucket,
  Percent,
  Plus,
  Redo2,
  Sigma,
  Snowflake,
  Strikethrough,
  Underline,
  Undo2,
  WrapText,
} from 'lucide-react';
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { CellStyle } from '@/backend/types';
import { selectBaseCurrency, useSettings } from '@/stores/settings';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Menu, MenuCheckboxItem, MenuContent, MenuGroup, MenuItem, MenuLabel, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from '@/ui/Menu';
import { Tooltip } from '@/ui/Tooltip';
import { CondFormatPopover } from './CondFormatPopover';
import { useGridSelector, type GridController } from './GridController';
import { AfterMenu } from './menuFocus';
import { currencySign, isCurrencyFormat, PERCENT_FORMAT } from './numberEntry';
import { FILL_SWATCHES, STRONG_FILL_SWATCHES, TEXT_SWATCHES, type Swatch } from './palette';
import { runTool, sortBy, sortWordsOf } from './sheetActions';
import { Picker, SumKey, Swatches, WordMenu, type ToolbarProps } from './Toolbar';
import { BorderItems, CustomFormat, FormatItems, FreezeItems, FunctionItems, InsertItems, labelForFormat, MoreItems, MONEY_KEY, onToolbarKey, PERCENT_KEY, Sep, SizeItems, SwatchItems } from './toolParts';

/** The toolbar's groups after Undo / Redo (which never collapse), in the order they show. */
const GROUPS = ['num', 'font', 'align', 'data', 'insert', 'fx'] as const;
type GroupId = (typeof GROUPS)[number];
/**
 * As the toolbar narrows, groups move into the "More" menu in this order: the least-used first (freeze, sort and
 * conditional formatting; then alignment, borders and merge), so the basics (number formats, bold / italic / colour)
 * and Σ Functions stay on the bar at a 1280 px window and the text basics stay longest.
 */
const COLLAPSE_ORDER: readonly GroupId[] = ['data', 'align', 'insert', 'num', 'fx', 'font'];
const GROUP_LABEL: Record<GroupId, string> = { num: 'Number', font: 'Text', align: 'Layout', data: 'Sort', insert: 'Insert', fx: 'Functions' };
const MORE_W = 150; // Insert and More, used before they have been measured
const GAP = 2; // .emp-sheet-toolbar gap

/**
 * Re-renders only when what it shows changes (the active cell's style, multi-selection, merge, freeze) — not on
 * every selection move. Groups that don't fit are kept in the DOM (measurable, inert, invisible) and offered from a
 * "More" menu instead, so nothing is clipped at narrow widths.
 */
export const AllTools = memo(function AllTools({ ctrl, ui, cfOpen, onCfOpenChange }: ToolbarProps) {
  useGridSelector(ctrl, (c) => {
    const p = c.primary;
    const f = c.frozen;
    const s = c.activeStyle;
    const fo = s.font;
    // Only what the keys show: moving between cells that look the same doesn't re-render the toolbar.
    return [s.numFmt ?? '', fo?.b ? 1 : 0, fo?.i ? 1 : 0, fo?.u ? 1 : 0, fo?.s ? 1 : 0, fo?.color ?? '', fo?.size ?? '', s.fill ?? '', s.align?.h ?? '', s.align?.wrap ? 1 : 0, p.r1 > p.r0 || p.c1 > p.c0 ? 1 : 0, c.mergeAt(c.active.r, c.active.c) ? 1 : 0, f.rows, f.cols, c.filter ? 1 : 0].join('|');
  });
  const st = ctrl.activeStyle;
  const h = st.align?.h;
  const p = ctrl.primary;
  const multi = p.r1 > p.r0 || p.c1 > p.c0;
  const merged = !!ctrl.mergeAt(ctrl.active.r, ctrl.active.c);
  const frozen = ctrl.frozen;
  const filterOn = !!ctrl.filter;
  const currency = useSettings(selectBaseCurrency);
  const fmtLabel = labelForFormat(st.numFmt, currency);
  const money = isCurrencyFormat(st.numFmt);
  const percent = !!st.numFmt?.includes('%');
  const run = (fn: () => unknown) => runTool(ctrl, fn);
  const words = sortWordsOf(ctrl);
  const style = (patch: Partial<CellStyle>) => run(() => ctrl.applyStyle(patch));
  const setSize = (size: number | null) => ctrl.applyStyle({ font: { size: size as number } });
  const setAlign = (to: 'left' | 'center' | 'right') => style({ align: { h: h === to ? (null as unknown as 'left') : to } });

  // ── overflow: how many groups (the first of COLLAPSE_ORDER) are collapsed into "More"
  const barRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const groupRefs = useRef<Partial<Record<GroupId, HTMLDivElement | null>>>({});
  const [collapsed, setCollapsed] = useState(0);
  const measure = useCallback(() => {
    const bar = barRef.current;
    const head = headRef.current;
    if (!bar || !head) return;
    const cs = getComputedStyle(bar);
    const avail = bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 1;
    const width = (g: GroupId) => (groupRefs.current[g]?.offsetWidth ?? 0) + GAP;
    const moreW = (moreRef.current?.parentElement?.offsetWidth ?? MORE_W) + GAP;
    let used = head.offsetWidth + moreW + GROUPS.reduce((a, g) => a + width(g), 0);
    let k = 0;
    if (used > avail) {
      while (k < COLLAPSE_ORDER.length && used > avail) {
        used -= width(COLLAPSE_ORDER[k]);
        k++;
      }
    }
    setCollapsed(k);
  }, []);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [measure]);
  // The format label changes the number group's width.
  useLayoutEffect(measure, [measure, fmtLabel]);
  const hidden = (g: GroupId) => COLLAPSE_ORDER.indexOf(g) < collapsed;
  const groupProps = (g: GroupId) => ({
    ref: (el: HTMLDivElement | null) => {
      groupRefs.current[g] = el;
    },
    className: 'emp-tb-group',
    'data-group': g,
    'data-collapsed': hidden(g) ? '' : undefined,
    inert: hidden(g),
    'aria-hidden': hidden(g) || undefined,
  });
  const moreGroups = GROUPS.filter(hidden);
  // Opening a popover from a menu item must wait until the menu (and its focus scope) has fully unmounted, or the
  // menu's teardown dismisses the popover straight away.
  const afterClose = useRef<(() => void) | null>(null);
  const afterInsert = useRef<(() => void) | null>(null);

  return (
    <div
      ref={barRef}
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
      <div ref={headRef} className="emp-tb-group" data-group="history">
        <IconButton size="sm" icon={Undo2} label="Undo" shortcut="mod+z" onClick={() => run(() => ctrl.undo())} />
        <IconButton size="sm" icon={Redo2} label="Redo" shortcut="mod+shift+z" onClick={() => run(() => ctrl.redo())} />
      </div>
      <div {...groupProps('num')}>
        <Sep />
        <IconButton size="sm" icon={currencySign(currency) === '$' ? DollarSign : Banknote} label="Currency" shortcut={MONEY_KEY} active={money} onClick={() => run(() => ctrl.setNumFmt(ctrl.moneyFormat))} />
        <IconButton size="sm" icon={Percent} label="Percent" shortcut={PERCENT_KEY} active={percent} onClick={() => run(() => ctrl.setNumFmt(PERCENT_FORMAT))} />
        <Tooltip content="Fewer decimals">
          <button type="button" className="emp-tb-text" aria-label="Fewer decimals" onClick={() => run(() => ctrl.adjustDecimals(-1))}>
            .0<span className="emp-tb-arrow">←</span>
          </button>
        </Tooltip>
        <Tooltip content="More decimals">
          <button type="button" className="emp-tb-text" aria-label="More decimals" onClick={() => run(() => ctrl.adjustDecimals(1))}>
            .00<span className="emp-tb-arrow">→</span>
          </button>
        </Tooltip>
        <NumberFormatMenu ctrl={ctrl} label={fmtLabel} current={st.numFmt} />
      </div>
      <div {...groupProps('font')}>
        <Sep />
        <IconButton size="sm" icon={Bold} label="Bold" shortcut="mod+b" active={!!st.font?.b} onClick={() => run(() => ctrl.toggleFont('b'))} />
        <IconButton size="sm" icon={Italic} label="Italic" shortcut="mod+i" active={!!st.font?.i} onClick={() => run(() => ctrl.toggleFont('i'))} />
        <IconButton size="sm" icon={Underline} label="Underline" shortcut="mod+u" active={!!st.font?.u} onClick={() => run(() => ctrl.toggleFont('u'))} />
        <IconButton size="sm" icon={Strikethrough} label="Strikethrough" shortcut="mod+shift+s" active={!!st.font?.s} onClick={() => run(() => ctrl.toggleFont('s'))} />
        <Menu>
          <Tooltip content="Text size">
            <MenuTrigger asChild>
              <button type="button" className="emp-tb-icon-menu" aria-label="Text size">
                <ALargeSmall size={16} aria-hidden />
                <ChevronDown size={12} aria-hidden />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent width={160}>
            <AfterMenu ctrl={ctrl} />
            <SizeItems current={st.font?.size} onPick={setSize} />
          </MenuContent>
        </Menu>
        <ColorButton as="text" label="Text color" icon={Baseline} current={st.font?.color} swatches={[TEXT_SWATCHES]} onPick={(hex) => style({ font: { color: hex || (null as unknown as string) } })} />
        <ColorButton as="fill" label="Fill color" icon={PaintBucket} current={st.fill} swatches={[FILL_SWATCHES, STRONG_FILL_SWATCHES]} onPick={(hex) => style({ fill: hex })} />
      </div>
      <div {...groupProps('align')}>
        <Sep />
        <IconButton size="sm" icon={AlignLeft} label="Align left" active={h === 'left'} onClick={() => setAlign('left')} />
        <IconButton size="sm" icon={AlignCenter} label="Align center" active={h === 'center'} onClick={() => setAlign('center')} />
        <IconButton size="sm" icon={AlignRight} label="Align right" active={h === 'right'} onClick={() => setAlign('right')} />
        <IconButton size="sm" icon={WrapText} label="Wrap text" active={!!st.align?.wrap} onClick={() => style({ align: { wrap: !st.align?.wrap } })} />
        <BordersMenu ctrl={ctrl} />
        <IconButton size="sm" icon={Merge} label={merged ? 'Unmerge cells' : 'Merge cells'} active={merged} disabled={!merged && !multi} onClick={() => run(() => ctrl.merge(!merged))} />
      </div>
      <div {...groupProps('data')}>
        <Sep />
        <Menu>
          <MenuTrigger asChild>
            <Button size="sm" variant="ghost" icon={Snowflake} iconRight={ChevronDown} active={!!(frozen.rows || frozen.cols)} className="emp-tb-menu">
              Freeze
            </Button>
          </MenuTrigger>
          <MenuContent width={240}>
            <AfterMenu ctrl={ctrl} />
            <MenuLabel>Freeze panes</MenuLabel>
            <FreezeItems ctrl={ctrl} />
          </MenuContent>
        </Menu>
        <IconButton size="sm" icon={ArrowDownAZ} label={words.asc} onClick={() => sortBy(ctrl, 'asc')} />
        <IconButton size="sm" icon={ArrowUpAZ} label={words.desc} onClick={() => sortBy(ctrl, 'desc')} />
        <CondFormatPopover ctrl={ctrl} open={!!cfOpen} at={cfOpen === 'cell' ? 'cell' : 'key'} onOpenChange={onCfOpenChange} fallbackAnchor={moreRef} />
      </div>
      <div {...groupProps('insert')}>
        <Sep />
        <IconButton size="sm" icon={Funnel} label={filterOn ? 'Turn filter off' : 'Turn filter on'} shortcut="mod+shift+f" active={filterOn} aria-pressed={filterOn} onClick={() => run(() => ctrl.toggleFilter())} />
        <IconButton size="sm" icon={ChartColumn} label="Insert chart" onClick={() => void ctrl.insertChart()} />
      </div>
      <div {...groupProps('fx')}>
        <Sep />
        <SumKey ctrl={ctrl} />
      </div>
      <div className="emp-tb-group" data-group="more">
        <WordMenu ctrl={ctrl} word="Insert" icon={Plus} width={232} align="end" after={afterInsert}>
          <InsertItems ctrl={ctrl} ui={ui} after={(fn) => (afterInsert.current = fn)} />
        </WordMenu>
        <WordMenu ctrl={ctrl} word="More" name="More spreadsheet tools" icon={Ellipsis} width={292} align="end" after={afterClose} anchorRef={moreRef}>
          <MoreItems ctrl={ctrl} ui={ui} after={(fn) => (afterClose.current = fn)} />
              {moreGroups.length ? <MenuSeparator /> : null}
              {moreGroups.map((g, i) => (
                <MenuGroup key={g}>
                  {i ? <MenuSeparator /> : null}
                  <MenuLabel>{GROUP_LABEL[g]}</MenuLabel>
                  {g === 'num' ? (
                    <>
                      <MenuCheckboxItem icon={DollarSign} shortcut={MONEY_KEY} checked={money} keepOpen={false} onCheckedChange={() => void ctrl.setNumFmt(ctrl.moneyFormat)}>
                        Currency
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={Percent} shortcut={PERCENT_KEY} checked={percent} keepOpen={false} onCheckedChange={() => void ctrl.setNumFmt(PERCENT_FORMAT)}>
                        Percent
                      </MenuCheckboxItem>
                      <MenuItem icon={<span className="emp-tb-glyph">.0</span>} keepOpen onSelect={() => void ctrl.adjustDecimals(-1)}>
                        Fewer decimals
                      </MenuItem>
                      <MenuItem icon={<span className="emp-tb-glyph">.00</span>} keepOpen onSelect={() => void ctrl.adjustDecimals(1)}>
                        More decimals
                      </MenuItem>
                      <MenuSub>
                        <MenuSubTrigger icon={Hash}>Format · {fmtLabel}</MenuSubTrigger>
                        <MenuSubContent className="emp-tb-sub">
                          <FormatItems ctrl={ctrl} current={st.numFmt} part="all" />
                        </MenuSubContent>
                      </MenuSub>
                    </>
                  ) : g === 'font' ? (
                    <>
                      <MenuCheckboxItem icon={Bold} shortcut="mod+b" checked={!!st.font?.b} onCheckedChange={() => void ctrl.toggleFont('b')}>
                        Bold
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={Italic} shortcut="mod+i" checked={!!st.font?.i} onCheckedChange={() => void ctrl.toggleFont('i')}>
                        Italic
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={Underline} shortcut="mod+u" checked={!!st.font?.u} onCheckedChange={() => void ctrl.toggleFont('u')}>
                        Underline
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={Strikethrough} checked={!!st.font?.s} onCheckedChange={() => void ctrl.toggleFont('s')}>
                        Strikethrough
                      </MenuCheckboxItem>
                      <MenuSub>
                        <MenuSubTrigger icon={ALargeSmall}>Text size</MenuSubTrigger>
                        <MenuSubContent>
                          <SizeItems current={st.font?.size} onPick={setSize} />
                        </MenuSubContent>
                      </MenuSub>
                      <MenuSub>
                        <MenuSubTrigger icon={Baseline}>Text color</MenuSubTrigger>
                        <MenuSubContent className="emp-tb-sub">
                          <SwatchItems swatches={TEXT_SWATCHES} current={st.font?.color} onPick={(hex) => style({ font: { color: hex || (null as unknown as string) } })} />
                        </MenuSubContent>
                      </MenuSub>
                      <MenuSub>
                        <MenuSubTrigger icon={PaintBucket}>Fill color</MenuSubTrigger>
                        <MenuSubContent className="emp-tb-sub">
                          <SwatchItems swatches={[...FILL_SWATCHES, ...STRONG_FILL_SWATCHES]} current={st.fill} onPick={(hex) => style({ fill: hex })} />
                        </MenuSubContent>
                      </MenuSub>
                    </>
                  ) : g === 'align' ? (
                    <>
                      <MenuCheckboxItem icon={AlignLeft} checked={h === 'left'} onCheckedChange={() => setAlign('left')}>
                        Align left
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={AlignCenter} checked={h === 'center'} onCheckedChange={() => setAlign('center')}>
                        Align center
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={AlignRight} checked={h === 'right'} onCheckedChange={() => setAlign('right')}>
                        Align right
                      </MenuCheckboxItem>
                      <MenuCheckboxItem icon={WrapText} checked={!!st.align?.wrap} onCheckedChange={() => style({ align: { wrap: !st.align?.wrap } })}>
                        Wrap text
                      </MenuCheckboxItem>
                      <MenuSub>
                        <MenuSubTrigger icon={Grid2x2}>Borders</MenuSubTrigger>
                        <MenuSubContent>
                          <BorderItems ctrl={ctrl} />
                        </MenuSubContent>
                      </MenuSub>
                      <MenuItem icon={Merge} disabled={!merged && !multi} onSelect={() => void ctrl.merge(!merged)}>
                        {merged ? 'Unmerge cells' : 'Merge cells'}
                      </MenuItem>
                    </>
                  ) : g === 'data' ? (
                    // Freeze and Color rules are in More already.
                    <>
                      <MenuItem icon={ArrowDownAZ} onSelect={() => sortBy(ctrl, 'asc')}>
                        {words.asc}
                      </MenuItem>
                      <MenuItem icon={ArrowUpAZ} onSelect={() => sortBy(ctrl, 'desc')}>
                        {words.desc}
                      </MenuItem>
                    </>
                  ) : g === 'insert' ? (
                    <>
                      <MenuCheckboxItem icon={Funnel} shortcut="mod+shift+f" checked={filterOn} keepOpen={false} onCheckedChange={() => void ctrl.toggleFilter()}>
                        Filter
                      </MenuCheckboxItem>
                      <MenuItem icon={ChartColumn} onSelect={() => void ctrl.insertChart()}>
                        Chart
                      </MenuItem>
                    </>
                  ) : (
                    <MenuSub>
                      <MenuSubTrigger icon={Sigma}>Insert function</MenuSubTrigger>
                      <MenuSubContent>
                        <FunctionItems ctrl={ctrl} />
                      </MenuSubContent>
                    </MenuSub>
                  )}
                </MenuGroup>
              ))}
        </WordMenu>
      </div>
    </div>
  );
});

function NumberFormatMenu({ ctrl, label, current }: { ctrl: GridController; label: string; current?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <Button size="sm" variant="ghost" iconRight={ChevronDown} className="emp-tb-menu emp-tb-fmt" aria-label={`Number format: ${label}`}>
          <span className="emp-tb-fmt-label">{label}</span>
        </Button>
      </MenuTrigger>
      <MenuContent width={300}>
        <AfterMenu ctrl={ctrl} />
        <FormatItems ctrl={ctrl} current={current} part="all" />
        <MenuSeparator />
        <CustomFormat ctrl={ctrl} current={current} onDone={() => setOpen(false)} />
      </MenuContent>
    </Menu>
  );
}

function ColorButton({ label, as, icon, current, swatches, onPick }: { label: string; as: 'fill' | 'text'; icon: typeof Baseline; current?: string; swatches: Swatch[][]; onPick: (hex: string) => void }) {
  return (
    <Picker as={as} label={label} icon={icon} current={current}>
      {(close) => (
        <Swatches
          as={as}
          name={label}
          rows={swatches}
          current={current}
          onPick={(hex) => {
            onPick(hex);
            close();
          }}
        />
      )}
    </Picker>
  );
}

function BordersMenu({ ctrl }: { ctrl: GridController }) {
  return (
    <Menu>
      <Tooltip content="Borders">
        <MenuTrigger asChild>
          <button type="button" className="emp-tb-icon-menu" aria-label="Borders">
            <Grid2x2 size={16} aria-hidden />
            <ChevronDown size={12} aria-hidden />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent width={200}>
        <AfterMenu ctrl={ctrl} />
        <BorderItems ctrl={ctrl} />
      </MenuContent>
    </Menu>
  );
}

export default AllTools;
