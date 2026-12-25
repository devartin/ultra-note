/** Tab-separated text, as spreadsheets put it on the clipboard: a value with a tab, a line break or a quote is quoted. */
export function toTsv(rows: readonly (readonly string[])[]): string {
  return rows.map((r) => r.map((v) => (/[\t\n\r]|^"/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\t')).join('\n');
}

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let v = '';
  let quoted = false;
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const endValue = () => {
    row.push(v);
    v = '';
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') v += c;
      else if (s[i + 1] === '"') {
        v += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && v === '' && closes(s, i)) quoted = true;
    else if (c === '\t') endValue();
    else if (c === '\n') {
      endValue();
      rows.push(row);
      row = [];
    } else v += c;
  }
  endValue();
  rows.push(row);
  return rows;
}

/**
 * Which copied line goes to which of `rows` selected rows, and how many lines have no row: one value fills them all,
 * otherwise line by line from the first. A selection is never pasted past its end.
 */
export function linesForSelection(height: number, width: number, rows: number): { line: (row: number) => number; used: number; leftOut: number } {
  if (height === 1 && width === 1) return { line: () => 0, used: rows, leftOut: 0 };
  return { line: (row) => row, used: Math.min(rows, height), leftOut: Math.max(0, height - rows) };
}

/** A quote opens a quoted value only when it is closed again right before a tab, a line break or the end ("5" disk). */
function closes(s: string, at: number): boolean {
  for (let i = at + 1; i < s.length; i++) {
    if (s[i] !== '"') continue;
    if (s[i + 1] === '"') i++;
    else return i + 1 >= s.length || s[i + 1] === '\t' || s[i + 1] === '\n';
  }
  return false;
}
