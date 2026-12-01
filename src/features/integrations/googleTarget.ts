/**
 * What Google can take for a page kind: a doc goes to Google Docs; a spreadsheet or a database to Google Sheets. Its
 * own module (no UI) so the shell's Export menu can ask without loading the export dialog (bundle budget).
 */
import type { PageMeta } from "@/backend/types";

export function googleTarget(kind: PageMeta["kind"]): "docs" | "sheets" | null {
  if (kind === "doc") return "docs";
  if (kind === "sheet" || kind === "database") return "sheets";
  return null;
}
