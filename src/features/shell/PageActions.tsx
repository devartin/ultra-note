/**
 * Top-bar page controls (§6.1): Favorite, the Export menu (print / PDF, Markdown, CSV, XLSX, Google Docs / Google
 * Sheets — HTML is P1) and the `…` page menu (page actions plus display options: font, small text, full width, lock
 * page).
 */
import "@/features/editor/print.css";
import { Ellipsis, FileJson, FileSpreadsheet, FileText, LockKeyhole, Printer, Share, Star, Table } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { api, hasCode, type JobHandle } from "@/backend";
import type { FileFilter, PageMeta } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { googleTarget } from "@/features/integrations/googleTarget";
import { ensureReauth, withReauth } from "@/features/settings/reauthStore";
import { PageMenuItems, pageActions } from "./PageMenu";

export function FavoriteButton({ meta }: { meta: PageMeta }) {
  const fav = useWorkspace((s) => !!s.workspace?.favorites.includes(meta.id));
  return (
    <IconButton
      size="sm"
      icon={<Star size={16} aria-hidden fill={fav ? "currentColor" : "none"} className={fav ? "text-primary" : "text-tertiary"} />}
      label={fav ? "Remove from Favorites" : "Add to Favorites"}
      active={fav}
      onClick={() => useWorkspace.getState().toggleFavorite(meta.id)}
    />
  );
}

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
  for (const el of document.querySelectorAll("[data-print-root]")) el.removeAttribute("data-print-root");
  document.querySelector("main .emp-route, .emp-route")?.setAttribute("data-print-root", "");
  const appTitle = document.title;
  document.title = meta.title.trim() || "Untitled";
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

// The Google export dialog (integrations/GoogleExport.tsx) loads the first time it is asked for, so it stays out of
// the shell's first paint (bundle budget); `googleTarget` is a tiny module of its own for the same reason.
const GoogleExportDialog = lazy(() => import("@/features/integrations/GoogleExport"));

export function ExportMenu({ meta }: { meta: PageMeta }) {
  const [open, setOpen] = useState(false);
  const isDb = meta.kind === "database";
  const isSheet = meta.kind === "sheet";
  // Sub-pages, spreadsheets and a database's rows are separate files: those exports are saved as one .zip.
  const manyFiles = isDb || meta.hasChildren;
  // Google Docs (pages) / Google Sheets (spreadsheets and databases): this one entry covers all three kinds. The item
  // lives in the menu; the dialog lives beside it because the menu unmounts on select.
  const google = googleTarget(meta.kind);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [googleUsed, setGoogleUsed] = useState(false);
  return (
    <>
      <Menu open={open} onOpenChange={setOpen}>
        <MenuTrigger asChild>
          <span>
            <IconButton size="sm" icon={Share} label="Export" active={open} />
          </span>
        </MenuTrigger>
        <MenuContent align="end" width={240}>
          <MenuLabel>Export</MenuLabel>
          {/* The system print dialog: "Save as PDF" / "Print to file" is how a page becomes a PDF. */}
          <MenuItem icon={Printer} onSelect={() => window.setTimeout(() => printPage(meta), 80)}>
            Print or save as PDF…
          </MenuItem>
          {!isSheet ? (
            <MenuItem
              icon={FileText}
              onSelect={() =>
                void exportWith(
                  meta,
                  manyFiles ? "zip" : "md",
                  manyFiles ? ZIP : { name: "Markdown", extensions: ["md"] },
                  (grantId) => api.export.pages({ pageIds: [meta.id], format: "markdown", includeChildren: true, includeAssets: true, grantId }),
                  (r) => `${(r as { files?: number }).files ?? 1} file${(r as { files?: number }).files === 1 ? "" : "s"}`,
                )
              }
            >
              {isDb ? "Markdown (.zip)" : meta.hasChildren ? "Markdown with sub-pages (.zip)" : "Markdown"}
            </MenuItem>
          ) : null}
          {!isSheet && !isDb ? (
            <MenuItem
              icon={FileJson}
              onSelect={() =>
                void exportWith(
                  meta,
                  "json",
                  { name: "JSON", extensions: ["json"] },
                  (grantId) => api.export.pages({ pageIds: [meta.id], format: "json", includeChildren: true, includeAssets: false, grantId }),
                  () => "Page data",
                )
              }
            >
              JSON
            </MenuItem>
          ) : null}
          {isDb ? (
            <>
              <MenuItem
                icon={Table}
                onSelect={() =>
                  void exportWith(
                    meta,
                    "csv",
                    { name: "CSV", extensions: ["csv"] },
                    (grantId) => api.db.export({ databaseId: meta.id, format: "csv", grantId }),
                    (r) => `${(r as { rows?: number }).rows ?? 0} rows`,
                  )
                }
              >
                CSV
              </MenuItem>
              <MenuItem
                icon={FileSpreadsheet}
                onSelect={() =>
                  void exportWith(
                    meta,
                    "xlsx",
                    { name: "Excel spreadsheet", extensions: ["xlsx"] },
                    (grantId) => api.db.export({ databaseId: meta.id, format: "xlsx", grantId }),
                    (r) => `${(r as { rows?: number }).rows ?? 0} rows`,
                  )
                }
              >
                XLSX
              </MenuItem>
            </>
          ) : null}
          {isSheet ? (
            <>
              <MenuItem
                icon={FileSpreadsheet}
                onSelect={() =>
                  void exportWith(meta, "xlsx", { name: "Excel spreadsheet", extensions: ["xlsx"] }, (grantId) => api.sheet.export({ workbookId: meta.id, format: "xlsx", grantId }), () => "Spreadsheet")
                }
              >
                XLSX
              </MenuItem>
              <MenuItem
                icon={Table}
                onSelect={() => void exportWith(meta, "csv", { name: "CSV", extensions: ["csv"] }, (grantId) => api.sheet.export({ workbookId: meta.id, format: "csv", grantId }), () => "Sheet")}
              >
                CSV
              </MenuItem>
            </>
          ) : null}
          {google ? (
            <MenuItem
              icon={google === "docs" ? FileText : FileSpreadsheet}
              onSelect={() =>
                // The menu closes on select; the dialog opens after it has gone so focus lands in the dialog.
                window.setTimeout(() => {
                  setGoogleUsed(true);
                  setGoogleOpen(true);
                }, 0)
              }
            >
              {google === "docs" ? "Google Docs…" : "Google Sheets…"}
            </MenuItem>
          ) : null}
        </MenuContent>
      </Menu>
      {google && googleUsed ? (
        <Suspense fallback={null}>
          <GoogleExportDialog open={googleOpen} onOpenChange={setGoogleOpen} meta={meta} />
        </Suspense>
      ) : null}
    </>
  );
}

export function PageMoreMenu({ meta }: { meta: PageMeta }) {
  const [open, setOpen] = useState(false);
  const flags = meta.flags;
  const setFlag = (patch: Partial<PageMeta["flags"]>) => void useTree.getState().updateMeta(meta.id, { flags: patch });
  const isDoc = meta.kind === "doc";
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <span>
          <IconButton size="sm" icon={Ellipsis} label="Page options" active={open} />
        </span>
      </MenuTrigger>
      {open ? (
        <MenuContent align="end" width={260}>
          {isDoc ? (
            <>
              <MenuLabel>Font</MenuLabel>
              <MenuRadioGroup value={flags.font ?? "sans"} onValueChange={(v) => setFlag({ font: v as "sans" | "serif" | "mono" })}>
                <MenuRadioItem value="sans">Default</MenuRadioItem>
                <MenuRadioItem value="serif">Serif</MenuRadioItem>
                <MenuRadioItem value="mono">Mono</MenuRadioItem>
              </MenuRadioGroup>
              <MenuSeparator />
              <MenuCheckboxItem checked={!!flags.smallText} onCheckedChange={(v) => setFlag({ smallText: v })}>
                Small text
              </MenuCheckboxItem>
              <MenuCheckboxItem checked={!!flags.fullWidth} onCheckedChange={(v) => setFlag({ fullWidth: v })}>
                Full width
              </MenuCheckboxItem>
              <MenuCheckboxItem checked={!!flags.locked} onCheckedChange={(v) => setFlag({ locked: v })} icon={LockKeyhole}>
                Lock page
              </MenuCheckboxItem>
              <MenuSeparator />
            </>
          ) : null}
          <PageMenuItems actions={pageActions(meta, { current: true })} />
        </MenuContent>
      ) : null}
    </Menu>
  );
}
