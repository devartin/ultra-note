/**
 * Every way a page leaves the app as a file: print or PDF, Markdown, JSON, CSV, Excel. One list per kind of page,
 * shown in the page's More menu (PageActions.tsx) and run by name from the command palette (app/commands.ts).
 */
import "@/features/editor/print.css";
import { FileJson, FileSpreadsheet, FileText, Printer, Table } from "lucide-react";
import { openSheetOf } from "@/features/sheets/openGrids";
import { api, hasCode, type JobHandle } from "@/backend";
import type { FileFilter, PageMeta } from "@/backend/types";
import { ensureReauth, withReauth } from "@/features/settings/reauthStore";
import { notify } from "@/stores/toasts";
import type { IconComponent } from "@/ui/Button";

const ZIP: FileFilter = { name: "Zip archive", extensions: ["zip"] };

const safeName = (s: string) => (s || "Untitled").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 120) || "Untitled";

/** What the re-auth dialog asks for ("Enter your password to save an unencrypted copy of this page."). */
const reauthReason = (meta: PageMeta) => `save an unencrypted copy of this ${meta.kind === "database" ? "database" : meta.kind === "sheet" ? "spreadsheet" : "page"}`;

/**
 * Every export from the Export menu. In an encrypted workspace the files written are not encrypted, so the password
 * is asked first ("Confirm it’s you", once per 5 minutes), then the save dialog opens and the file is written; should
 * the 5 minutes run out while the save dialog is up, it is asked again and the same file is written (docs-x-encexport).
 */
async function exportWith(
  meta: PageMeta,
  ext: string,
  filter: FileFilter,
  run: (grantId: string) => Promise<JobHandle<unknown>>,
  describe: (res: unknown) => string,
) {
  try {
    if (!(await ensureReauth(reauthReason(meta)))) return;
    const grant = await api.file.saveGrant({ purpose: "export", suggestedName: `${safeName(meta.title)}.${ext}`, filters: [filter] });
    if (!grant) return;
    const id = notify.info(`Exporting “${meta.title || "Untitled"}”…`, { duration: Infinity });
    try {
      const job = await withReauth(reauthReason(meta), () => run(grant.grantId));
      if (!job) {
        notify.dismiss(id);
        return;
      }
      const res = await job.result;
      notify.dismiss(id);
      notify.success("Export complete", { description: `${describe(res)} saved to ${grant.displayName}.` });
    } catch (e) {
      notify.dismiss(id);
      throw e;
    }
  } catch (e) {
    if (hasCode(e, "REAUTH_REQUIRED")) {
      notify.warning("Confirm your password to export", { description: "Exported files aren’t encrypted, so Ultranote asks for your password first. Try the export again." });
      return;
    }
    notify.fromError(e, "Couldn’t export");
  }
}

/**
 * Opens the system print dialog for the current page ("Save as PDF" / "Print to File" is how a page becomes a PDF).
 * The main route's view is marked as the print root (editor/print.css leaves the app chrome out), and the document
 * title is the page's while the dialog is up, so the job and the PDF are named after the page.
 */
function printPage(meta: PageMeta) {
  printView(meta.title.trim() || "Untitled");
}

/**
 * The same for a part of a screen (`root`), such as the investing rules. Never `window.print()`: on a Mac the desktop app
 * turns it into a call its own security filter refuses, so nothing happened.
 */
export function printView(title: string, root: Element | null = document.querySelector("main .emp-route, .emp-route")) {
  for (const el of document.querySelectorAll("[data-print-root]")) el.removeAttribute("data-print-root");
  root?.setAttribute("data-print-root", "");
  const appTitle = document.title;
  document.title = title;
  let blurred = false;
  let restored = false;
  const onBlur = () => void (blurred = true);
  const onFocus = () => void (blurred && window.setTimeout(restore, 1500));
  function restore() {
    if (restored) return;
    restored = true;
    document.title = appTitle;
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("afterprint", restore);
  }
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  window.addEventListener("afterprint", restore);
  window.setTimeout(restore, 120_000);
  void api.page.print().catch((e) => {
    restore();
    notify.fromError(e, "Couldn’t open the print dialog");
  });
}

export type ExportId = "print" | "markdown" | "json" | "csv" | "xlsx";

export interface ExportOption {
  id: ExportId;
  label: string;
  icon: IconComponent;
  run: () => void;
}

const CSV: FileFilter = { name: "CSV", extensions: ["csv"] };
const XLSX: FileFilter = { name: "Excel spreadsheet", extensions: ["xlsx"] };

/** What `meta` can be saved as, in menu order. */
export function exportOptions(meta: PageMeta): ExportOption[] {
  // The system print dialog: "Save as PDF" / "Print to file" is how a page becomes a PDF. The menu closes first.
  const out: ExportOption[] = [{ id: "print", label: "Print or save as PDF…", icon: Printer, run: () => void window.setTimeout(() => printPage(meta), 80) }];
  const save = (id: ExportId, label: string, icon: IconComponent, ext: string, filter: FileFilter, run: (grantId: string) => Promise<JobHandle<unknown>>, describe: (res: unknown) => string) =>
    out.push({ id, label, icon, run: () => void exportWith(meta, ext, filter, run, describe) });
  const rows = (r: unknown) => `${(r as { rows?: number }).rows ?? 0} rows`;
  if (meta.kind === "sheet") {
    // The sheet in view, when the spreadsheet is open: a CSV holds one sheet, and the menu says which.
    const shown = openSheetOf(meta.id);
    const excel = async (grantId: string) => {
      const job = await api.sheet.export({ workbookId: meta.id, format: "xlsx", grantId });
      // Ticks Spreadsheet Studio's "Export to Excel" step, as the export in the spreadsheet's own menu does.
      void job.result.then(() => api.lifeapp.event({ event: "sheet.exported", data: { format: "xlsx" } })).catch(() => undefined);
      return job;
    };
    save("xlsx", "Excel (.xlsx)", FileSpreadsheet, "xlsx", XLSX, excel, () => "Spreadsheet");
    save("csv", shown ? `“${shown.name}” as CSV` : "CSV", Table, "csv", CSV, (grantId) => api.sheet.export({ workbookId: meta.id, format: "csv", sheetId: shown?.sheetId, grantId }), () => "Sheet");
    return out;
  }
  const isDb = meta.kind === "database";
  // Sub-pages and a database's rows are separate files: those exports are saved as one .zip.
  const many = isDb || meta.hasChildren;
  save(
    "markdown",
    isDb ? "Markdown (.zip)" : meta.hasChildren ? "Markdown with sub-pages (.zip)" : "Markdown",
    FileText,
    many ? "zip" : "md",
    many ? ZIP : { name: "Markdown", extensions: ["md"] },
    (grantId) => api.export.pages({ pageIds: [meta.id], format: "markdown", includeChildren: true, includeAssets: true, grantId }),
    (r) => {
      const n = (r as { files?: number }).files ?? 1;
      return `${n} file${n === 1 ? "" : "s"}`;
    },
  );
  if (isDb) {
    save("csv", "CSV", Table, "csv", CSV, (grantId) => api.db.export({ databaseId: meta.id, format: "csv", grantId }), rows);
    save("xlsx", "Excel (.xlsx)", FileSpreadsheet, "xlsx", XLSX, (grantId) => api.db.export({ databaseId: meta.id, format: "xlsx", grantId }), rows);
  } else {
    save("json", "JSON", FileJson, "json", { name: "JSON", extensions: ["json"] }, (grantId) => api.export.pages({ pageIds: [meta.id], format: "json", includeChildren: true, includeAssets: false, grantId }), () => "Page data");
  }
  return out;
}
