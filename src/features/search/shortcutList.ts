/**
 * Every shortcut, for the lists that show them (the shortcuts dialog and `?` in search): the ones that work everywhere
 * (app/shortcuts.ts) and those of each screen, which the screen handles itself. shortcutList.test.ts checks that none
 * takes a key that an open screen, macOS or Windows already uses. Loaded with those lists, not at start.
 */
import { SHORTCUTS, keysOf, type ShortcutDef, type ShortcutScope } from '@/app/shortcuts';
import { isMac, shortcutLabel } from '@/lib/platform';

/** The groups as the shortcut lists show them; `where` says which screen a row belongs to. */
export const SHORTCUT_SCOPES: { id: ShortcutScope; title: string; where: string }[] = [
  { id: 'app', title: 'Everywhere', where: 'Everywhere' },
  { id: 'home', title: 'Home', where: 'On Home' },
  { id: 'lists', title: 'Lists and sidebar', where: 'In lists' },
  { id: 'formatting', title: 'Text', where: 'In a document' },
  { id: 'blocks', title: 'Blocks', where: 'In a document' },
  { id: 'database', title: 'Databases', where: 'In a database' },
  { id: 'sheets', title: 'Spreadsheets', where: 'In a spreadsheet' },
  { id: 'calendar', title: 'Calendar', where: 'In the Calendar' },
  { id: 'tasks', title: 'Tasks and Habits', where: 'In Tasks and Habits' },
  { id: 'money', title: 'Money', where: 'In Money' },
  { id: 'invest', title: 'Investments and Markets', where: 'In Investments' },
];

const SCREEN_SHORTCUTS: ShortcutDef[] = [
  // Home
  { id: 'home.move', keys: ['j', 'k'], description: 'Next, previous row (or the arrows)', scope: 'home' },
  { id: 'home.add', keys: 'n', description: 'Go to the field at the top', scope: 'home', words: ['add', 'task', 'type'] },
  { id: 'home.tick', keys: 'x', description: 'Tick the to-do or habit', scope: 'home', words: ['check', 'done'] },
  { id: 'home.open', keys: 'enter', description: 'Open the row', scope: 'home' },
  // Lists and the sidebar
  { id: 'list.move', keys: ['arrowup', 'arrowdown'], description: 'Move through the rows', scope: 'lists' },
  { id: 'list.open', keys: 'enter', description: 'Open the row', scope: 'lists' },
  { id: 'list.peek', keys: 'shift+enter', description: 'Open at the side', scope: 'lists', words: ['side peek'] },
  { id: 'list.tick', keys: ['space', 'x'], description: 'Tick the row', scope: 'lists', words: ['check', 'done', 'complete'] },
  { id: 'list.menu', keys: 'shift+f10', description: 'The row’s menu', scope: 'lists', words: ['right click', 'context menu', 'options'] },
  { id: 'side.expand', keys: ['arrowright', 'arrowleft'], description: 'Open or close a page in the sidebar', scope: 'lists', words: ['expand', 'collapse'] },
  { id: 'side.rename', keys: 'f2', description: 'Rename in the sidebar', scope: 'lists' },
  { id: 'side.trash', keys: 'delete', mac: 'mod+backspace', description: 'Move to Trash from the sidebar', scope: 'lists', words: ['delete page'] },
  { id: 'side.move', keys: ['alt+arrowup', 'alt+arrowdown'], description: 'Move a page up or down in the sidebar', scope: 'lists', words: ['reorder'] },
  { id: 'search.account', keys: 'tab', description: 'Another account, while typing an expense in search', scope: 'lists' },
  // Text (editor)
  { id: 'fmt.bold', keys: 'mod+b', description: 'Bold', scope: 'formatting' },
  { id: 'fmt.italic', keys: 'mod+i', description: 'Italic', scope: 'formatting' },
  { id: 'fmt.underline', keys: 'mod+u', description: 'Underline', scope: 'formatting' },
  { id: 'fmt.strike', keys: 'mod+shift+s', description: 'Strikethrough', scope: 'formatting' },
  { id: 'fmt.code', keys: 'mod+e', description: 'Code', scope: 'formatting' },
  { id: 'fmt.math', keys: 'mod+shift+e', description: 'Equation in the text', scope: 'formatting' },
  { id: 'fmt.link', keys: 'mod+k', description: 'Link (with text selected)', scope: 'formatting' },
  { id: 'fmt.lastColor', keys: 'mod+alt+h', description: 'Apply the last color', scope: 'formatting' },
  { id: 'fmt.pastePlain', keys: 'mod+shift+v', description: 'Paste as plain text', scope: 'formatting' },
  { id: 'find.open', keys: 'mod+f', description: 'Find', scope: 'formatting' },
  { id: 'find.replace', keys: 'mod+alt+f', description: 'Find and replace', scope: 'formatting' },
  { id: 'fmt.linkHeading', keys: '@', description: 'Mention a page, a task or a date; # after the page for a heading', scope: 'formatting', words: ['link to a heading', 'link to a task', 'mention', 'wiki link'] },
  // Blocks (editor)
  { id: 'block.select', keys: 'esc', description: 'Select this block', scope: 'blocks' },
  { id: 'block.selectAll', keys: 'mod+a', description: 'Select the block’s text, then all blocks', scope: 'blocks' },
  { id: 'block.extend', keys: ['shift+arrowup', 'shift+arrowdown'], description: 'Select more blocks', scope: 'blocks' },
  { id: 'block.duplicate', keys: 'mod+d', description: 'Duplicate', scope: 'blocks' },
  { id: 'block.moveUp', keys: 'mod+shift+arrowup', description: 'Move the block up', scope: 'blocks' },
  { id: 'block.moveDown', keys: 'mod+shift+arrowdown', description: 'Move the block down', scope: 'blocks' },
  { id: 'block.indent', keys: ['tab', 'shift+tab'], description: 'Indent, outdent', scope: 'blocks' },
  { id: 'block.toggle', keys: 'mod+enter', description: 'Tick a to-do, open a toggle, open a link', scope: 'blocks' },
  { id: 'block.toggleAll', keys: 'mod+alt+t', description: 'Open or close all toggles', scope: 'blocks' },
  { id: 'block.menu', keys: 'mod+/', description: 'Block menu (block selected)', scope: 'blocks' },
  { id: 'block.turnInto', keys: 'mod+alt+0', description: 'Turn into (0 to 9)', scope: 'blocks' },
  { id: 'editor.undo', keys: ['mod+z', 'mod+shift+z'], description: 'Undo, redo', scope: 'blocks' },
  // Databases
  { id: 'db.find', keys: 'mod+f', description: 'Search or filter rows', scope: 'database' },
  { id: 'db.view', keys: 'alt+shift+v', description: 'View settings', scope: 'database', words: ['layout'] },
  { id: 'db.sort', keys: 'alt+shift+s', description: 'Sort', scope: 'database', words: ['order'] },
  { id: 'db.group', keys: 'alt+shift+g', description: 'Group', scope: 'database' },
  { id: 'db.properties', keys: 'alt+shift+p', description: 'Properties', scope: 'database', words: ['columns', 'fields'] },
  { id: 'db.newRow', keys: 'alt+shift+n', description: 'New row', scope: 'database' },
  { id: 'db.navigate', keys: ['arrowup', 'arrowdown', 'enter', 'esc', 'tab'], description: 'Move through the cells', scope: 'database' },
  { id: 'db.peek', keys: 'space', description: 'Open the selected row at the side', scope: 'database', words: ['side peek'] },
  { id: 'db.openRow', keys: 'mod+enter', description: 'Open the row (from its title)', scope: 'database' },
  { id: 'db.columnMenu', keys: 'alt+arrowdown', description: 'Menu of the column', scope: 'database', words: ['property settings'] },
  { id: 'db.rowMenu', keys: 'shift+f10', description: 'Menu of the row', scope: 'database' },
  { id: 'db.selectRow', keys: 'shift+space', description: 'Select the row', scope: 'database' },
  { id: 'db.duplicateRows', keys: 'mod+d', description: 'Duplicate the selected rows; in marked cells, fill down', scope: 'database', words: ['fill down', 'copy down'] },
  { id: 'db.markCells', keys: ['shift+arrowright', 'shift+arrowleft'], description: 'Mark cells (or drag, or Shift and click)', scope: 'database', words: ['select cells', 'range', 'block'] },
  { id: 'db.fillRight', keys: 'mod+r', description: 'Fill right, in marked cells', scope: 'database', words: ['copy right'] },
  { id: 'db.deleteRows', keys: 'mod+shift+backspace', description: 'Delete the selected rows', scope: 'database' },
  { id: 'db.moveRow', keys: ['mod+shift+arrowup', 'mod+shift+arrowdown'], description: 'Move the row (when nothing is sorted)', scope: 'database', words: ['reorder'] },
  { id: 'db.moveColumn', keys: ['mod+shift+arrowleft', 'mod+shift+arrowright'], description: 'Move the column', scope: 'database', words: ['reorder'] },
  { id: 'db.moveView', keys: ['alt+arrowleft', 'alt+arrowright'], description: 'Move the view (on its tab)', scope: 'database' },
  { id: 'db.nextRow', keys: ['alt+arrowup', 'alt+arrowdown'], description: 'Previous, next row, with one open at the side', scope: 'database' },
  // Spreadsheets
  { id: 'sheet.edit', keys: 'f2', description: 'Edit the cell', scope: 'sheets' },
  { id: 'sheet.newLine', keys: 'alt+enter', description: 'New line in a cell', scope: 'sheets' },
  { id: 'sheet.fixed', keys: 'f4', description: 'Fixed reference ($A$1)', scope: 'sheets', words: ['absolute reference', 'dollar'] },
  { id: 'sheet.fill', keys: 'mod+enter', description: 'Fill the selection', scope: 'sheets' },
  { id: 'sheet.fillDown', keys: 'mod+d', description: 'Fill down', scope: 'sheets' },
  { id: 'sheet.fillRight', keys: 'mod+r', description: 'Fill right', scope: 'sheets' },
  { id: 'sheet.today', keys: 'mod+;', description: 'Today’s date', scope: 'sheets' },
  { id: 'sheet.now', keys: 'mod+shift+;', description: 'The time now', scope: 'sheets' },
  { id: 'sheet.strike', keys: 'mod+shift+s', description: 'Strikethrough', scope: 'sheets' },
  { id: 'sheet.number', keys: 'mod+shift+1', mac: 'ctrl+shift+1', description: 'Number format', scope: 'sheets' },
  { id: 'sheet.currency', keys: 'mod+shift+4', mac: 'ctrl+shift+4', description: 'Currency format', scope: 'sheets', words: ['money'] },
  { id: 'sheet.percent', keys: 'mod+shift+5', mac: 'ctrl+shift+5', description: 'Percent format', scope: 'sheets' },
  { id: 'sheet.pasteValues', keys: 'mod+shift+v', description: 'Paste values only', scope: 'sheets' },
  { id: 'sheet.autosum', keys: 'alt+=', description: 'Sum of the numbers above', scope: 'sheets', words: ['autosum', 'total', 'add up'] },
  { id: 'sheet.find', keys: 'mod+f', description: 'Find', scope: 'sheets' },
  { id: 'sheet.replace', keys: ['mod+alt+f', 'mod+h'], mac: 'mod+alt+f', description: 'Find and replace', scope: 'sheets' },
  { id: 'sheet.filter', keys: 'mod+shift+f', description: 'Filter on or off', scope: 'sheets' },
  { id: 'sheet.columnFilter', keys: 'alt+arrowdown', description: 'Open a column’s filter, or a cell’s dropdown list', scope: 'sheets', words: ['data validation', 'choices'] },
  { id: 'sheet.edge', keys: ['mod+arrowup', 'mod+arrowdown'], description: 'Go to the edge of the data', scope: 'sheets' },
  { id: 'sheet.ends', keys: ['mod+home', 'mod+end'], description: 'First, last cell', scope: 'sheets' },
  { id: 'sheet.next', keys: ['ctrl+pagedown', 'ctrl+pageup'], description: 'Next, previous sheet', scope: 'sheets' },
  { id: 'sheet.row', keys: 'shift+space', description: 'Select the row', scope: 'sheets' },
  { id: 'sheet.column', keys: 'ctrl+space', description: 'Select the column', scope: 'sheets' },
  { id: 'sheet.menu', keys: 'shift+f10', description: 'Menu of the cell', scope: 'sheets' },
  { id: 'sheet.tools', keys: 'f10', description: 'Go to the tools', scope: 'sheets', words: ['toolbar'] },
  // Calendar
  { id: 'cal.new', keys: 'n', description: 'New event', scope: 'calendar' },
  { id: 'cal.today', keys: 't', description: 'Today', scope: 'calendar' },
  { id: 'cal.month', keys: 'm', description: 'Month', scope: 'calendar' },
  { id: 'cal.week', keys: 'w', description: 'Week', scope: 'calendar' },
  { id: 'cal.agenda', keys: 'a', description: 'Agenda', scope: 'calendar' },
  { id: 'cal.step', keys: ['j', 'k'], description: 'Next, previous month or week', scope: 'calendar' },
  { id: 'cal.goto', keys: 'g', description: 'Go to a date', scope: 'calendar' },
  { id: 'cal.panel', keys: 'c', description: 'Show or hide the list of calendars', scope: 'calendar' },
  { id: 'cal.days', keys: ['arrowleft', 'arrowright'], description: 'Move by day in the month', scope: 'calendar' },
  { id: 'cal.months', keys: ['pageup', 'pagedown'], description: 'Previous, next month in the month', scope: 'calendar' },
  { id: 'cal.open', keys: 'enter', description: 'Open the day or the event', scope: 'calendar' },
  // Tasks and Habits
  { id: 'task.new', keys: 'n', description: 'New task, list or habit', scope: 'tasks' },
  { id: 'task.lane', keys: '1', description: 'Today, Inbox, Next, Scheduled, Waiting, Someday, Done (1 to 7)', scope: 'tasks', words: ['lanes'] },
  { id: 'task.tick', keys: 'space', description: 'Tick the task or habit', scope: 'tasks', words: ['done', 'complete', 'check in'] },
  { id: 'task.open', keys: 'enter', description: 'Open', scope: 'tasks' },
  { id: 'task.today', keys: 't', description: 'Do it today', scope: 'tasks' },
  { id: 'task.tomorrow', keys: 'shift+t', description: 'Do it tomorrow', scope: 'tasks' },
  { id: 'task.nextWeek', keys: 'w', description: 'Do it next week', scope: 'tasks' },
  { id: 'task.date', keys: 'd', description: 'Pick a day', scope: 'tasks', words: ['due date', 'reschedule'] },
  { id: 'task.top', keys: 's', description: 'Top 3', scope: 'tasks', words: ['star', 'priority'] },
  { id: 'task.menu', keys: ['.', 'shift+f10'], description: 'More for this row', scope: 'tasks' },
  { id: 'task.delete', keys: 'delete', mac: 'backspace', description: 'Delete, with Undo', scope: 'tasks' },
  { id: 'habit.amount', keys: 'a', description: 'Type the amount of a habit', scope: 'tasks' },
  { id: 'habit.open', keys: ['arrowright', 'arrowleft'], description: 'Open or close a habit', scope: 'tasks' },
  // Money
  { id: 'money.new', keys: 'n', description: 'Add transaction', scope: 'money' },
  { id: 'money.open', keys: 'enter', description: 'Open or close the row', scope: 'money' },
  { id: 'money.select', keys: 'x', description: 'Select the row', scope: 'money' },
  // Investments and Markets
  { id: 'invest.new', keys: 'n', description: 'Add trade', scope: 'invest' },
  { id: 'invest.find', keys: '/', description: 'Find a symbol', scope: 'invest', words: ['ticker', 'stock'] },
  { id: 'invest.alert', keys: 'a', description: 'Price alert', scope: 'invest' },
  { id: 'invest.watch', keys: 'w', description: 'Watch or stop watching', scope: 'invest', words: ['watchlist'] },
  { id: 'invest.expand', keys: ['arrowright', 'arrowleft'], description: 'Open or close a holding', scope: 'invest', words: ['lots'] },
];

export const ALL_SHORTCUTS: ShortcutDef[] = [...SHORTCUTS, ...SCREEN_SHORTCUTS];

/** The keys as someone would write or say them, so "⌘K", "cmd k", "ctrl+k" and "command k" all find Search. */
export function keyWords(d: ShortcutDef): string[] {
  const out: string[] = [];
  for (const spec of keysOf(d)) {
    out.push(shortcutLabel(spec), shortcutLabel(spec).replace(/\+/g, ' '));
    const plain = spec.replace(/arrow/g, '');
    for (const mod of isMac ? ['cmd', 'command'] : ['ctrl', 'control'])
      for (const alt of isMac ? ['alt', 'option'] : ['alt']) {
        const words = plain.replace(/\bmod\b/g, mod).replace(/\balt\b/g, alt);
        out.push(words, words.replace(/\+/g, ' '));
      }
  }
  return Array.from(new Set(out.map((w) => w.toLowerCase())));
}
