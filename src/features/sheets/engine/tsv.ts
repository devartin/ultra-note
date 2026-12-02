/**
 * Tab-separated text for the clipboard. Kept apart from `ops.ts` (which needs the mock formula engine) so the desktop
 * grid's copy doesn't pull the TypeScript engine into the sheet page's bundle.
 */
export function toTSV(rows: string[][]): string {
  return rows.map((row) => row.map((v) => (/[\t\n\r"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\t')).join('\r\n');
}
