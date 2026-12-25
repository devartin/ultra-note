/**
 * The pieces both toolbars are made of (Toolbar.tsx, the calm one, and AllTools.tsx, "Show every tool"): the number
 * formats and their samples, the items of every menu, the swatches. One place, so the two never say it differently.
 */
import { regionShown } from './region';
import { ArrowDownAZ, ArrowUpAZ, CalendarDays, ChartColumn, Clock, Columns3, Eraser, FileInput, FileSpreadsheet, FileText, Funnel, Grid2x2, Keyboard, ListChecks, PanelBottom, PanelTop, Paintbrush, Rows3, Search, Sigma, SlidersHorizontal, Snowflake, Square, SquareDashed, Table2, Tag } from 'lucide-react';
import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { BorderStyle, CellStyle } from '@/backend/types';
import { runCommand } from '@/app/commands';
import { cn } from '@/lib/cn';
import { isMac } from '@/lib/platform';
import { selectBaseCurrency, useSettings } from '@/stores/settings';
import { MenuCheckboxItem, MenuItem, MenuLabel, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger } from '@/ui/Menu';
import { cellName, colName, MAX_COLS, MAX_ROWS } from './engine/addr';
import { formatValue } from './engine/numfmt';
import type { GridController } from './GridController';
import { backToGrid } from './menuFocus';
import { currencyFormat, currencySign, isCurrencyFormat, PERCENT_FORMAT, TEXT_SIZES } from './numberEntry';
import { BORDER_GRAY, type Swatch } from './palette';
import { exportSheet, importAsSpreadsheet, insertCsv } from './sheetFiles';
import { setAllTools, useAllTools, type SheetUi } from './openGrids';
import { filteredRows, insertNow, insertToday, runTool, setFormat, sortBy, sortWordsOf, typeInto } from './sheetActions';

/** The number formats on offer, currency ones in the workspace's own currency. */
export function numberFormats(currency: string): { label: string; code: string | null; sample: number }[] {
  const sign = currencySign(currency);
  return [
    { label: 'Automatic', code: null, sample: 1234.5 },
    { label: 'Plain number', code: '0', sample: 1234.5 },
    { label: 'Number', code: '#,##0.00', sample: 1234.5 },
    { label: 'Currency', code: currencyFormat(currency), sample: 1234.5 },
    { label: 'Currency (rounded)', code: currencyFormat(currency, 0), sample: 1234.5 },
    { label: 'Currency, lined up', code: `_(${sign}* #,##0.00_);_(${sign}* (#,##0.00);_(${sign}* "-"??_);_(@_)`, sample: -1234.5 },
    { label: 'Negatives in brackets', code: '#,##0.00;(#,##0.00)', sample: -1234.5 },
    { label: 'Percent', code: PERCENT_FORMAT, sample: 0.1234 },
    { label: 'Very large or small (1.2E+03)', code: '0.00E+00', sample: 1234.5 },
    { label: 'In thousands (k)', code: '#,##0.0,"k"', sample: 1234500 },
    { label: 'In millions (M)', code: '#,##0.0,,"M"', sample: 1234500 },
  ];
}
export const DATE_FORMATS: { label: string; code: string; sample: number }[] = [
  { label: 'Date', code: 'yyyy-mm-dd', sample: 46352.5 },
  { label: 'Long date', code: 'mmmm d, yyyy', sample: 46352.5 },
  { label: 'Short date', code: 'mmm d', sample: 46352.5 },
  { label: 'Month and year', code: 'mmm yyyy', sample: 46352.5 },
  { label: 'Time', code: 'h:mm AM/PM', sample: 46352.5625 },
  { label: 'Date and time', code: 'yyyy-mm-dd h:mm', sample: 46352.5625 },
  { label: 'Total hours (duration)', code: '[h]:mm:ss', sample: 1.5625 },
];

// ⌘⇧4 and ⌘⇧5 take screenshots on a Mac: Control does it there.
export const MONEY_KEY = isMac ? 'ctrl+shift+4' : 'mod+shift+4';
export const PERCENT_KEY = isMac ? 'ctrl+shift+5' : 'mod+shift+5';
export const NUMBER_KEY = isMac ? 'ctrl+shift+1' : 'mod+shift+1';

export function Sep() {
  return <span className="emp-tb-sep" aria-hidden />;
}

/** The toolbar's own keys: ← → go from one key to the next, Escape goes back to the cells. */
export function onToolbarKey(e: ReactKeyboardEvent<HTMLDivElement>, ctrl: GridController): void {
  if (e.key === 'Escape') {
    e.preventDefault();
    backToGrid(ctrl);
    return;
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const keys = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter((k) => !k.closest('[inert]'));
  const at = keys.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  keys[(at + (e.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length].focus();
}

export function SizeItems({ current, onPick }: { current?: number; onPick: (size: number | null) => unknown }) {
  return (
    <>
      {TEXT_SIZES.map((t) => (
        <MenuItem key={t.label} className={cn((current ?? null) === t.size && 'is-current')} trailing={<span className="emp-fmt-sample">{t.size ?? 13}</span>} onSelect={() => void onPick(t.size)}>
          {t.label}
        </MenuItem>
      ))}
    </>
  );
}

/** Freeze-pane choices; reads the active cell when the menu opens (the toolbar doesn't follow selection moves). */
export function FreezeItems({ ctrl }: { ctrl: GridController }) {
  const frozen = ctrl.frozen;
  const { r, c } = ctrl.active;
  return (
    <>
      <MenuItem onSelect={() => runTool(ctrl, () => ctrl.freeze(1, frozen.cols))}>Top row</MenuItem>
      <MenuItem onSelect={() => runTool(ctrl, () => ctrl.freeze(frozen.rows, 1))}>First column</MenuItem>
      <MenuItem disabled={r === 0 && c === 0} onSelect={() => runTool(ctrl, () => ctrl.freeze(r, c))}>
        {`Up to ${r ? `row ${r}` : ''}${r && c ? ' and ' : ''}${c ? `column ${colName(c - 1)}` : ''}` || 'Up to the selection'}
      </MenuItem>
      <MenuSeparator />
      <MenuItem disabled={!frozen.rows && !frozen.cols} onSelect={() => runTool(ctrl, () => ctrl.freeze(0, 0))}>
        Unfreeze
      </MenuItem>
    </>
  );
}

export function SwatchItems({ swatches, current, onPick }: { swatches: Swatch[]; current?: string; onPick: (hex: string) => void }) {
  return (
    <>
      {swatches.map((s) => (
        <MenuItem
          key={s.name + s.hex}
          icon={<span className={cn('emp-tb-dot', !s.hex && 'is-none')} style={s.hex ? { background: s.hex } : undefined} />}
          className={cn((current ?? '') === s.hex && 'is-current')}
          onSelect={() => onPick(s.hex)}
        >
          {s.name}
        </MenuItem>
      ))}
    </>
  );
}

/** The number formats, everyday ones first (calm plan C2): the rest is one level down. */
const COMMON = ['Automatic', 'Number', 'Currency', 'Percent'];
const COMMON_DATES = ['Date', 'Time'];
const KEY_OF: Record<string, string> = { Number: NUMBER_KEY, Currency: MONEY_KEY, Percent: PERCENT_KEY };

export function FormatItems({ ctrl, current, part }: { ctrl: GridController; current?: string; part: 'all' | 'common' | 'more' }) {
  const formats = numberFormats(useSettings(selectBaseCurrency));
  const keep = (label: string, common: string[]) => part === 'all' || common.includes(label) === (part === 'common');
  const item = (f: { label: string; code: string | null; sample: number }) => (
    <MenuItem
      key={f.label}
      shortcut={part === 'common' ? KEY_OF[f.label] : undefined}
      trailing={<span className="emp-fmt-sample">{sample(f.sample, f.code ?? undefined)}</span>}
      onSelect={() => setFormat(ctrl, f.code)}
      className={cn(f.code === (current ?? null) && 'is-current')}
    >
      {f.label}
    </MenuItem>
  );
  const text = (
    <MenuItem trailing={<span className="emp-fmt-sample">abc</span>} onSelect={() => setFormat(ctrl, '@')} className={cn(current === '@' && 'is-current')}>
      Plain text
    </MenuItem>
  );
  return (
    <>
      {part === 'all' ? <MenuLabel>Number</MenuLabel> : null}
      {formats.filter((f) => keep(f.label, COMMON)).map(item)}
      {part === 'common' ? null : <MenuSeparator />}
      {part === 'all' ? <MenuLabel>Date & time</MenuLabel> : null}
      {DATE_FORMATS.filter((f) => keep(f.label, COMMON_DATES)).map(item)}
      {part === 'more' ? null : text}
    </>
  );
}

/** The field for a format of one's own, with what it makes of a number. */
export function CustomFormat({ ctrl, current, onDone }: { ctrl: GridController; current?: string; onDone: () => void }) {
  const [custom, setCustom] = useState<string | null>(null);
  return (
    <div className="emp-fmt-custom" onKeyDown={(e) => e.stopPropagation()}>
      <input
        className="emp-fmt-custom-input"
        placeholder="Your own, e.g. #,##0.0 “kg”"
        aria-label="Custom number format"
        value={custom ?? current ?? ''}
        onChange={(e) => setCustom(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && custom) {
            e.preventDefault();
            setFormat(ctrl, custom);
            onDone();
          }
        }}
      />
      {custom ? <span className="emp-fmt-sample">{safeSample(custom)}</span> : null}
    </div>
  );
}

const FUNCTIONS: [string, string][] = [
  ['SUM', 'Sum'],
  ['AVERAGE', 'Average'],
  ['COUNT', 'Count'],
  ['MAX', 'Max'],
  ['MIN', 'Min'],
];

/** Sum and its companions. The menu gives focus back as it closes; the cell opens after that, so Enter keeps it. */
export function FunctionItems({ ctrl, sum = true }: { ctrl: GridController; sum?: boolean }) {
  return (
    <>
      {FUNCTIONS.filter(([fn]) => sum || fn !== 'SUM').map(([fn, name]) => (
        <MenuItem key={fn} onSelect={() => window.setTimeout(() => (ctrl.focusGrid?.(), void ctrl.autoSum(fn)), 30)}>
          {name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon={Sigma} onSelect={() => typeInto(ctrl, '=')}>
        All functions…
      </MenuItem>
    </>
  );
}

const count = (n: number, one: string) => (n > 1 ? `${n.toLocaleString()} ${one}s` : one);

/** Insert: a chart or a function, rows and columns, today and now, a CSV file. */
export function InsertItems({ ctrl, ui, after }: { ctrl: GridController; ui: SheetUi; after: (fn: () => void) => void }) {
  const p = ctrl.primary;
  const rows = p.r1 >= MAX_ROWS - 1 ? 1 : p.r1 - p.r0 + 1;
  const cols = p.c1 >= MAX_COLS - 1 ? 1 : p.c1 - p.c0 + 1;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return (
    <>
      <MenuItem icon={ChartColumn} onSelect={() => void ctrl.insertChart()}>
        Chart
      </MenuItem>
      <MenuItem icon={Sigma} onSelect={() => typeInto(ctrl, '=')}>
        Function…
      </MenuItem>
      <MenuItem icon={Table2} onSelect={() => after(ui.openSummary)}>
        Summary of this table…
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={() => after(ui.openList)}>
        Dropdown list…
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={Rows3} onSelect={() => void ctrl.insert('rows', 'before')}>{`${cap(count(rows, 'row'))} above`}</MenuItem>
      <MenuItem icon={Rows3} onSelect={() => void ctrl.insert('rows', 'after')}>{`${cap(count(rows, 'row'))} below`}</MenuItem>
      <MenuItem icon={Columns3} onSelect={() => void ctrl.insert('cols', 'before')}>{`${cap(count(cols, 'column'))} left`}</MenuItem>
      <MenuItem icon={Columns3} onSelect={() => void ctrl.insert('cols', 'after')}>{`${cap(count(cols, 'column'))} right`}</MenuItem>
      <MenuSeparator />
      <MenuItem icon={CalendarDays} shortcut="mod+;" onSelect={() => insertToday(ctrl)}>
        Today’s date
      </MenuItem>
      <MenuItem icon={Clock} shortcut="mod+shift+;" onSelect={() => insertNow(ctrl)}>
        Time now
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={FileInput} onSelect={() => void insertCsv(ctrl)}>{`A CSV file at ${cellName(p.r0, p.c0)}…`}</MenuItem>
    </>
  );
}

/** Sort and filter, in words that fit the column. */
export function SortItems({ ctrl }: { ctrl: GridController }) {
  const words = sortWordsOf(ctrl);
  return (
    <>
      <MenuItem icon={ArrowDownAZ} onSelect={() => sortBy(ctrl, 'asc')}>
        {words.asc}
      </MenuItem>
      <MenuItem icon={ArrowUpAZ} onSelect={() => sortBy(ctrl, 'desc')}>
        {words.desc}
      </MenuItem>
      <MenuSeparator />
      <MenuCheckboxItem icon={Funnel} shortcut="mod+shift+f" checked={!!ctrl.filter} keepOpen={false} onCheckedChange={() => runTool(ctrl, () => ctrl.toggleFilter())}>
        Filter this table
      </MenuCheckboxItem>
      {filteredRows(ctrl) ? (
        <MenuItem icon={Rows3} onSelect={() => runTool(ctrl, () => ctrl.clearFilterConditions())}>
          Show all rows
        </MenuItem>
      ) : null}
    </>
  );
}

/** More: everything that is not for every day, files included. `after` runs once the menu has gone. */
export function MoreItems({ ctrl, ui, after }: { ctrl: GridController; ui: SheetUi; after: (fn: () => void) => void }) {
  const frozen = ctrl.frozen;
  const every = useAllTools();
  return (
    <>
      <MenuItem icon={Search} shortcut={isMac ? 'mod+alt+f' : 'mod+h'} onSelect={() => after(() => ui.openFind(true))}>
        Find and replace
      </MenuItem>
      <MenuSub>
        <MenuSubTrigger icon={Snowflake}>{frozen.rows || frozen.cols ? 'Frozen rows and columns' : 'Freeze rows and columns'}</MenuSubTrigger>
        <MenuSubContent>
          <FreezeItems ctrl={ctrl} />
        </MenuSubContent>
      </MenuSub>
      <MenuItem icon={Paintbrush} onSelect={() => after(() => ui.openCondFormat())}>
        Color rules…
      </MenuItem>
      <MenuItem icon={Tag} onSelect={() => after(ui.openNames)}>
        Named ranges…
      </MenuItem>
      <MenuItem icon={Eraser} onSelect={() => runTool(ctrl, () => ctrl.clear('formats'))}>
        Clear formatting
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={FileInput} onSelect={() => void importAsSpreadsheet(ctrl.workbookId)}>
        Import a file as a new spreadsheet…
      </MenuItem>
      <MenuItem icon={FileSpreadsheet} onSelect={() => void exportSheet(ctrl, 'xlsx')}>
        Export as Excel…
      </MenuItem>
      <MenuItem icon={FileText} onSelect={() => void exportSheet(ctrl, 'csv')}>{`Export “${ctrl.sheet?.name ?? 'Sheet'}” as CSV…`}</MenuItem>
      <MenuSeparator />
      <MenuCheckboxItem icon={SlidersHorizontal} checked={every} keepOpen={false} onCheckedChange={(on) => after(() => setAllTools(!!on))}>
        Show every tool
      </MenuCheckboxItem>
      <MenuItem icon={Keyboard} shortcut="mod+/" onSelect={() => after(() => void runCommand('shortcuts.open'))}>
        Keyboard shortcuts
      </MenuItem>
    </>
  );
}

/** Format samples in menus are display text: a true minus (U+2212), like the grid paints. */
export function sample(n: number, code: string | undefined): string {
  return regionShown(formatValue(n, code).text.replace(/^-/, '−'));
}

export function labelForFormat(code: string | undefined, currency: string): string {
  if (!code) return 'Format';
  const hit = [...numberFormats(currency), ...DATE_FORMATS].find((f) => f.code === code);
  if (hit) return hit.label;
  if (code.includes('%')) return 'Percent';
  if (isCurrencyFormat(code)) return 'Currency';
  if (/[ymd]/i.test(code) && !/[0#]/.test(code)) return 'Date';
  return 'Custom';
}

export function safeSample(code: string): string {
  try {
    return sample(-1234.567, code);
  } catch {
    return '—';
  }
}

export type BorderKind = 'all' | 'outer' | 'bottom' | 'top' | 'thick-bottom' | 'none';

export async function applyBorders(ctrl: GridController, kind: BorderKind): Promise<void> {
  const color = BORDER_GRAY;
  const line = (style: BorderStyle['style'] = 'thin'): BorderStyle => ({ style, color });
  const p = ctrl.primary;
  const r1 = Math.min(p.r1, Math.max(p.r0, (ctrl.sheet?.maxRow ?? p.r0) + 1));
  const c1 = Math.min(p.c1, Math.max(p.c0, (ctrl.sheet?.maxCol ?? p.c0) + 1));
  const rect = { ...p, r1: p.r1 >= MAX_ROWS - 1 ? r1 : p.r1, c1: p.c1 >= MAX_COLS - 1 ? c1 : p.c1 };
  const run = async (rects: (typeof rect)[], border: CellStyle['border'] | null) => {
    const saved = ctrl.sel;
    ctrl.sel = { ...saved, ranges: rects };
    await ctrl.applyStyle({ border: border as CellStyle['border'] });
    ctrl.sel = saved;
  };
  if (kind === 'none') await run([rect], null);
  else if (kind === 'all') await run([rect], { t: line(), r: line(), b: line(), l: line() });
  else if (kind === 'bottom') await run([{ ...rect, r0: rect.r1 }], { b: line() });
  else if (kind === 'thick-bottom') await run([{ ...rect, r0: rect.r1 }], { b: line('medium') });
  else if (kind === 'top') await run([{ ...rect, r1: rect.r0 }], { t: line() });
  else {
    await run([{ ...rect, r1: rect.r0 }], { t: line() });
    await run([{ ...rect, r0: rect.r1 }], { b: line() });
    await run([{ ...rect, c1: rect.c0 }], { l: line() });
    await run([{ ...rect, c0: rect.c1 }], { r: line() });
  }
  ctrl.paint();
  ctrl.emit();
}

export const BORDERS: { kind: BorderKind; name: string; icon: typeof Square }[] = [
  { kind: 'all', name: 'All borders', icon: Grid2x2 },
  { kind: 'outer', name: 'Outside borders', icon: Square },
  { kind: 'bottom', name: 'Bottom border', icon: PanelBottom },
  { kind: 'thick-bottom', name: 'Thick bottom border', icon: PanelBottom },
  { kind: 'top', name: 'Top border', icon: PanelTop },
  { kind: 'none', name: 'No borders', icon: SquareDashed },
];

export function BorderItems({ ctrl }: { ctrl: GridController }) {
  return (
    <>
      {BORDERS.map((b) => (
        <MenuItem key={b.kind} icon={b.icon} onSelect={() => runTool(ctrl, () => applyBorders(ctrl, b.kind))}>
          {b.name}
        </MenuItem>
      ))}
    </>
  );
}

