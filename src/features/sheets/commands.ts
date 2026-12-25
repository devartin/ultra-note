/**
 * Every spreadsheet tool by name, for the palette (calm plan D): the words of the menus, with Excel's as keywords. They act
 * on the spreadsheet that last had the keyboard (openGrids.ts) and call what the menus call, so the names cannot drift.
 */
import type { AppCommand } from '@/app/commands';
import { cellName, MAX_ROWS } from './engine/addr';
import { listAt } from './engine/listAt';
import type { GridController } from './GridController';
import { currencyFormat, PERCENT_FORMAT } from './numberEntry';
import { activeGrid, allTools, setAllTools, type OpenGrid } from './openGrids';
import { fitToData, insertNow, insertToday, moveSheet, runTool, sortWordsOf, typeInto } from './sheetActions';
import { exportSheet, importAsSpreadsheet, insertCsv } from './sheetFiles';
import { applyBorders, type BorderKind } from './toolParts';
import { FILL_SWATCHES, TEXT_SWATCHES } from './palette';
import { selectBaseCurrency, useSettings } from '@/stores/settings';

const open = () => !!activeGrid()?.ctrl.loaded;
const sheets = (g: GridController | undefined) => g?.sheets.filter((s) => !s.hidden) ?? [];

type Do = (c: GridController, g: OpenGrid) => unknown;
type Extra = Partial<Pick<AppCommand, 'shortcut' | 'when' | 'disabled' | 'danger' | 'icon' | 'searchOnly'>>;

/** One command: `run` gets the spreadsheet, and the keyboard goes back to its cells. */
function cmd(id: string, title: string | ((c: GridController) => string), keywords: string[], run: Do, extra: Extra & { own?: boolean } = {}): AppCommand {
  const { own, ...rest } = extra;
  return {
    id: `sheet.${id}`,
    title: typeof title === 'string' ? title : () => (open() ? title(activeGrid()!.ctrl) : title({} as GridController)),
    section: 'Spreadsheet',
    scope: 'sheet',
    icon: 'sheet',
    searchOnly: true,
    keywords,
    when: open,
    ...rest,
    run: () => {
      const g = activeGrid();
      if (!g) return;
      // `own`: it opens a field, a dialog or a menu that takes the keyboard by itself.
      if (own) void run(g.ctrl, g);
      else runTool(g.ctrl, () => run(g.ctrl, g));
    },
  };
}

const border = (id: string, title: string, kind: BorderKind, words: string[] = []) => cmd(`border.${id}`, title, ['border', 'line', 'outline', ...words], (c) => applyBorders(c, kind));
const format = (id: string, title: string, code: string | null | (() => string), words: string[], shortcut?: string) =>
  cmd(`format.${id}`, title, ['number format', ...words], (c) => c.setNumFmt(typeof code === 'function' ? code() : code), { shortcut });
const align = (id: 'left' | 'center' | 'right') => cmd(`align.${id}`, `Align ${id}`, ['alignment', id === 'center' ? 'centre' : id], (c) => c.applyStyle({ align: { h: id } }));
const font = (key: 'b' | 'i' | 'u' | 's', title: string, words: string[], shortcut: string) => cmd(`font.${key}`, title, words, (c) => c.toggleFont(key), { shortcut });
const money = () => currencyFormat(selectBaseCurrency(useSettings.getState()));
const current = (c: GridController) => c.sheets.find((s) => s.id === c.sheetId);

export const commands: AppCommand[] = [
  // Look
  font('b', 'Bold', ['strong'], 'mod+b'),
  font('i', 'Italic', ['slanted'], 'mod+i'),
  font('u', 'Underline', [], 'mod+u'),
  font('s', 'Strikethrough', ['cross out'], 'mod+shift+s'),
  ...TEXT_SWATCHES.map((s) => cmd(`color.${s.name.toLowerCase()}`, s.hex ? `Text color: ${s.name.toLowerCase()}` : 'Text color: automatic', ['font color', 'colour'], (c) => c.applyStyle({ font: { color: s.hex || (null as unknown as string) } }))),
  ...FILL_SWATCHES.map((s) => cmd(`fill.${s.name.toLowerCase()}`, s.hex ? `Fill color: ${s.name.toLowerCase()}` : 'Fill color: none', ['background', 'highlight', 'colour', 'cell color'], (c) => c.applyStyle({ fill: s.hex }))),
  align('left'),
  align('center'),
  align('right'),
  cmd('wrap', 'Wrap text', ['line break', 'multi line'], (c) => c.applyStyle({ align: { wrap: !c.activeStyle.align?.wrap } })),
  cmd('merge', 'Merge or unmerge cells', ['combine', 'join', 'span'], (c) => c.merge(!c.mergeAt(c.active.r, c.active.c))),
  border('all', 'Borders: all', 'all', ['grid']),
  border('outside', 'Borders: outside', 'outer', ['box', 'frame']),
  border('bottom', 'Borders: bottom', 'bottom'),
  border('thick', 'Borders: thick bottom', 'thick-bottom', ['total']),
  border('top', 'Borders: top', 'top'),
  border('none', 'Borders: none', 'none', ['remove']),
  cmd('clearFormatting', 'Clear formatting', ['remove formatting', 'plain', 'reset style'], (c) => c.clear('formats')),
  cmd('textLarger', 'Text size: large', ['font size', 'bigger'], (c) => c.applyStyle({ font: { size: 16 } })),
  cmd('textTitle', 'Text size: title', ['font size', 'heading'], (c) => c.applyStyle({ font: { size: 20 } })),
  cmd('textNormal', 'Text size: normal', ['font size', 'default'], (c) => c.applyStyle({ font: { size: null as unknown as number } })),
  cmd('textSmall', 'Text size: small', ['font size', 'smaller'], (c) => c.applyStyle({ font: { size: 11 } })),
  cmd('colorRules', 'Color rules…', ['conditional formatting', 'highlight cells', 'data bars', 'color scale', 'heat map'], (_c, g) => window.setTimeout(() => g.ui.openCondFormat(), 0), { own: true }),

  // Lists and summaries
  cmd('list', 'Dropdown list…', ['data validation', 'choices', 'allowed values', 'pick list', 'select', 'drop down'], (_c, g) => window.setTimeout(g.ui.openList, 0), { own: true }),
  cmd('openList', 'Choose from this cell’s list', ['dropdown', 'open list'], (c) => c.openList(), { own: true, shortcut: 'alt+arrowdown', when: () => open() && !!listAt(activeGrid()!.ctrl.lists, activeGrid()!.ctrl.active.r, activeGrid()!.ctrl.active.c) }),
  cmd('summary', 'Summarize this table (pivot)…', ['pivot table', 'summary', 'group by', 'total by category', 'total by month', 'crosstab', 'subtotals'], (_c, g) => window.setTimeout(g.ui.openSummary, 0), { own: true }),

  // Format
  format('automatic', 'Automatic format', null, ['general', 'reset number']),
  format('number', 'Format as number', '#,##0.00', ['comma', 'thousands'], 'ctrl+shift+1'),
  format('currency', 'Format as currency', money, ['money', 'dollar', 'euro', 'accounting'], 'ctrl+shift+4'),
  format('percent', 'Format as percent', PERCENT_FORMAT, ['percentage'], 'ctrl+shift+5'),
  format('date', 'Format as date', 'yyyy-mm-dd', ['day']),
  format('time', 'Format as time', 'h:mm AM/PM', ['hour', 'clock']),
  format('text', 'Format as plain text', '@', ['string', 'keep zeros']),
  cmd('formats', 'Number formats…', ['custom format', 'scientific', 'brackets', 'thousands', 'millions', 'long date', 'duration', 'month and year'], (_c, g) => openTool(g, '.emp-tb-format, .emp-tb-fmt'), { own: true }),
  cmd('fewerDecimals', 'Fewer decimals', ['round', 'decimal places'], (c) => c.adjustDecimals(-1)),
  cmd('moreDecimals', 'More decimals', ['precision', 'decimal places'], (c) => c.adjustDecimals(1)),

  // Calculate and order
  cmd('sum', 'Sum', ['autosum', 'add up', 'total'], (c) => c.autoSum(), { shortcut: 'alt+=' }),
  cmd('average', 'Average', ['mean', 'function'], (c) => c.autoSum('AVERAGE')),
  cmd('count', 'Count', ['how many', 'function'], (c) => c.autoSum('COUNT')),
  cmd('max', 'Max', ['largest', 'maximum', 'function'], (c) => c.autoSum('MAX')),
  cmd('min', 'Min', ['smallest', 'minimum', 'function'], (c) => c.autoSum('MIN')),
  cmd('functions', 'All functions…', ['formula', 'fx', 'insert function', 'vlookup'], (c) => typeInto(c, '=')),
  cmd('sortAsc', (c) => `Sort: ${c.sel ? sortWordsOf(c).asc : 'A to Z'}`, ['sort ascending', 'order', 'a to z', 'smallest first', 'oldest first'], (c) => c.sort('asc')),
  cmd('sortDesc', (c) => `Sort: ${c.sel ? sortWordsOf(c).desc : 'Z to A'}`, ['sort descending', 'order', 'z to a', 'largest first', 'newest first'], (c) => c.sort('desc')),
  cmd('filter', 'Filter on or off', ['turn filter', 'autofilter', 'hide rows'], (c) => c.toggleFilter(), { shortcut: 'mod+shift+f', searchOnly: false }),
  cmd('filterColumn', 'Filter this column…', ['autofilter', 'choose values'], (c) => c.openFilterMenu?.(c.active.c), { shortcut: 'alt+arrowdown', own: true, disabled: () => (activeGrid()?.ctrl.filter ? null : 'Turn the filter on first') }),
  cmd('showAllRows', 'Show all rows', ['clear filter', 'unfilter'], (c) => c.clearFilterConditions(), { disabled: () => (activeGrid()?.ctrl.rows.filteredCount ? null : 'No row is hidden by a filter') }),

  // Cells
  cmd('rowAbove', 'Insert row above', ['add row'], (c) => c.insert('rows', 'before')),
  cmd('rowBelow', 'Insert row below', ['add row'], (c) => c.insert('rows', 'after')),
  cmd('colLeft', 'Insert column left', ['add column'], (c) => c.insert('cols', 'before')),
  cmd('colRight', 'Insert column right', ['add column'], (c) => c.insert('cols', 'after')),
  cmd('deleteRows', 'Delete rows', ['remove row'], (c) => c.deleteSpan('rows'), { danger: true }),
  cmd('deleteCols', 'Delete columns', ['remove column'], (c) => c.deleteSpan('cols'), { danger: true }),
  cmd('fitCols', 'Fit columns to their data', ['autofit', 'column width', 'resize'], (c) => fitToData(c, 'cols')),
  cmd('fitRows', 'Fit rows to their data', ['autofit', 'row height', 'resize'], (c) => fitToData(c, 'rows')),
  cmd('hideRows', 'Hide these rows', ['collapse rows'], (c) => c.hide('rows')),
  cmd('hideCols', 'Hide these columns', ['collapse columns'], (c) => c.hide('cols')),
  cmd('showRows', 'Show hidden rows here', ['unhide rows'], (c) => c.unhide('rows'), { disabled: () => (activeGrid()?.ctrl.hiddenNear('rows').length ? null : 'Select the rows around the hidden ones') }),
  cmd('showCols', 'Show hidden columns here', ['unhide columns'], (c) => c.unhide('cols'), { disabled: () => (activeGrid()?.ctrl.hiddenNear('cols').length ? null : 'Select the columns around the hidden ones') }),
  cmd('selectRow', 'Select this row', ['whole row'], (c) => c.selectRows(c.primary.r0, c.primary.r1), { shortcut: 'shift+space' }),
  cmd('selectCol', 'Select this column', ['whole column'], (c) => c.selectCols(c.primary.c0, c.primary.c1), { shortcut: 'ctrl+space' }),
  cmd('freezeTop', 'Freeze the top row', ['freeze panes', 'sticky header', 'lock'], (c) => c.freeze(1, c.frozen.cols)),
  cmd('freezeFirst', 'Freeze the first column', ['freeze panes', 'sticky', 'lock'], (c) => c.freeze(c.frozen.rows, 1)),
  cmd('freezeHere', 'Freeze up to this cell', ['freeze panes', 'lock'], (c) => c.freeze(c.active.r, c.active.c), { disabled: () => (activeGrid()?.ctrl.active.r || activeGrid()?.ctrl.active.c ? null : 'Pick a cell below or right of what should stay') }),
  cmd('unfreeze', 'Unfreeze', ['freeze panes', 'unlock'], (c) => c.freeze(0, 0), { disabled: () => (activeGrid()?.ctrl.frozen.rows || activeGrid()?.ctrl.frozen.cols ? null : 'Nothing is frozen') }),
  cmd('clear', 'Clear contents', ['empty cells', 'erase'], (c) => c.clear('contents'), { shortcut: 'delete' }),
  cmd('pasteValues', 'Paste values only', ['paste special', 'without formulas'], (c) => c.pasteValues(), { shortcut: 'mod+shift+v' }),
  cmd('pasteFormats', 'Paste formatting only', ['paste special', 'format painter'], (c) => c.pasteSpecial('formats'), { disabled: () => (activeGrid()?.ctrl.hasInternalClip() ? null : 'Copy some cells first') }),
  cmd('fillDown', 'Fill down', ['copy down'], (c) => c.fillDown(), { shortcut: 'mod+d' }),
  cmd('fillRight', 'Fill right', ['copy across'], (c) => c.fillRight(), { shortcut: 'mod+r' }),
  cmd('series', 'Continue the series', ['autofill', 'sequence', 'count up'], (c) => continueSeries(c), { disabled: () => (activeGrid() && activeGrid()!.ctrl.primary.r1 > activeGrid()!.ctrl.primary.r0 ? null : 'Select the first values and the empty cells under them') }),
  cmd('today', 'Insert today’s date', ['date'], (c) => insertToday(c), { shortcut: 'mod+;' }),
  cmd('now', 'Insert the time', ['time now', 'clock'], (c) => insertNow(c), { shortcut: 'mod+shift+;' }),

  // Go
  cmd('find', 'Find and replace', ['search', 'substitute'], (_c, g) => window.setTimeout(() => g.ui.openFind(true), 0), { own: true, shortcut: 'mod+f', searchOnly: false }),
  cmd('goto', 'Go to a cell or name…', ['name box', 'jump', 'reference'], (_c, g) => focusName(g), { own: true }),
  cmd('name', 'Name these cells…', ['named range', 'define name'], (_c, g) => focusName(g), { own: true }),
  cmd('names', 'Named ranges…', ['define name', 'name manager'], (_c, g) => window.setTimeout(g.ui.openNames, 0), { own: true }),

  // Charts and files
  cmd('insertChart', 'Insert chart', ['graph', 'plot', 'bar', 'line', 'pie'], (c) => c.insertChart(), { own: true, searchOnly: false }),
  cmd('editChart', 'Edit this chart', ['graph'], (c) => c.selectChart(c.selectedChart, { edit: true }), { own: true, when: () => open() && !!activeGrid()!.ctrl.selectedChart }),
  cmd('deleteChart', 'Delete this chart', ['remove graph'], (c) => c.selectedChart && c.deleteChart(c.selectedChart), { danger: true, when: () => open() && !!activeGrid()!.ctrl.selectedChart }),
  cmd('csv', 'Insert a CSV file…', ['tsv', 'import', 'paste file'], (c) => insertCsv(c), { own: true }),
  cmd('import', 'Import a file as a new spreadsheet…', ['excel', 'xlsx', 'open file', 'ods', 'csv'], (c) => importAsSpreadsheet(c.workbookId), { own: true }),
  cmd('exportExcel', 'Export to Excel…', ['xlsx', 'download', 'save as'], (c) => exportSheet(c, 'xlsx'), { own: true, searchOnly: false }),
  cmd('exportCsv', 'Export as CSV…', ['download', 'save as'], (c) => exportSheet(c, 'csv'), { own: true }),

  // Sheets
  cmd('add', 'Add a sheet', ['new tab'], (c) => c.addSheet()),
  cmd('rename', 'Rename this sheet', ['tab name'], (_c, g) => window.setTimeout(g.ui.renameTab, 0), { own: true }),
  cmd('moveLeft', 'Move this sheet left', ['reorder tab'], (c) => moveSheet(c, c.sheetId, -1), { disabled: () => (sheets(activeGrid()?.ctrl)[0]?.id === activeGrid()?.ctrl.sheetId ? 'It is the first one' : null) }),
  cmd('moveRight', 'Move this sheet right', ['reorder tab'], (c) => moveSheet(c, c.sheetId, 1), { disabled: () => (sheets(activeGrid()?.ctrl).at(-1)?.id === activeGrid()?.ctrl.sheetId ? 'It is the last one' : null) }),
  cmd('tabColor', 'Color this sheet’s tab…', ['tab color', 'colour'], (_c, g) => openTool(g, '.emp-sheet-tab-more'), { own: true }),
  cmd('hide', 'Hide this sheet', ['tab'], (c) => c.hideSheet(c.sheetId, true), { disabled: () => (sheets(activeGrid()?.ctrl).length > 1 ? null : 'One sheet has to stay visible') }),
  cmd('delete', (c) => `Delete the sheet${c.sheets ? ` “${current(c)?.name ?? ''}”` : ''}…`, ['remove tab'], (_c, g) => openTool(g, '.emp-sheet-tab-more'), { own: true, danger: true, disabled: () => ((activeGrid()?.ctrl.sheets.length ?? 0) > 1 ? null : 'It is the only sheet') }),
  cmd('next', 'Go to the next sheet', ['tab'], (c) => step(c, 1), { shortcut: 'ctrl+pagedown', when: () => open() && sheets(activeGrid()?.ctrl).length > 1 }),
  cmd('allSheets', 'Show the hidden sheets', ['unhide sheet', 'hidden tab'], (c) => Promise.all(c.sheets.filter((s) => s.hidden).map((s) => c.hideSheet(s.id, false))), { when: () => open() && !!activeGrid()!.ctrl.sheets.some((s) => s.hidden) }),
  cmd('everyTool', (_c) => (allTools() ? 'Show fewer tools' : 'Show every tool'), ['toolbar', 'all tools', 'compact'], () => setAllTools(!allTools())),
];

/** Opens a menu of the toolbar or the tabs the way its key does. */
function openTool(g: OpenGrid, selector: string): void {
  window.setTimeout(() => {
    const host = [...document.querySelectorAll<HTMLElement>('.emp-sheet-host')].find((h) => h.dataset.page === g.pageId) ?? document;
    const key = host.querySelector<HTMLElement>(selector);
    key?.focus();
    key?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  }, 0);
}

function focusName(g: OpenGrid): void {
  window.setTimeout(() => {
    const host = [...document.querySelectorAll<HTMLElement>('.emp-sheet-host')].find((h) => h.dataset.page === g.pageId) ?? document;
    const box = host.querySelector<HTMLInputElement>('.emp-namebox-input');
    box?.focus();
    box?.select();
  }, 0);
}

/** The values at the top of the selection go on into its empty cells (what dragging the corner does). */
function continueSeries(c: GridController): unknown {
  const p = c.primary;
  if (p.r1 >= MAX_ROWS - 1) return;
  let last = p.r0;
  while (last < p.r1 && (c.cell(last + 1, p.c0)?.k ?? 0) !== 0) last++;
  return c.fill({ ...p, r1: last }, p, 'series');
}

function step(c: GridController, by: 1 | -1): unknown {
  const list = sheets(c);
  const i = list.findIndex((s) => s.id === c.sheetId);
  const to = list[(i + by + list.length) % list.length];
  return to && c.setSheet(to.id);
}

export const cellLabel = cellName;
