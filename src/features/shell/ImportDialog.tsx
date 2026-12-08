/**
 * Import (New → Import…, palette "Import…", Home's Start here). Picks a file through a grant (§9.14), detects what it
 * is (`import_detect`) and runs the right importer as a job with progress: Markdown / folders, Notion export zips,
 * ICS, CSV (new database) and Excel / OpenDocument (.xlsx, .xls, .ods: a new spreadsheet). Bank files go to Money's
 * import wizard and backups to Settings, Backups. Finished imports offer Undo.
 *
 * Desktop drag and drop: the webview never sees dropped files (Tauri takes the drop and sends `file:dropped` with
 * read grants). This module routes each drop: to the Import dialog when it is open, else to the innermost drop target
 * under the pointer registered with `useDesktopDrop` (a page, a database import), else to a `FileDropZone` under the
 * pointer (its desktop path is "click to choose": that file picker is answered with the dropped files, so Money's
 * statement import and a life app's file step take drops without their own wiring), else into the Import dialog.
 */
import { CalendarDays, CheckCircle2, FileArchive, FileSpreadsheet, FileText, FileUp, FolderOpen, Landmark, RotateCcw, Table, UploadCloud } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { navigate } from "@/app/router";
import { openFinanceImport } from "@/features/finance/ImportWizard/request";
import { api, errorMessage, hasCode } from "@/backend";
import type { FileGrant, ImportKind } from "@/backend/types";
import { formatBytes } from "@/lib/format";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { GoogleImportEntries } from "@/features/integrations/GoogleImport";
import { identity } from "@/features/lifeapps/identity";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { FileDropZone } from "@/ui/FileDropZone";
import { Progress } from "@/ui/Progress";
import { Spinner } from "@/ui/Spinner";

type Phase =
  | { t: "pick" }
  | { t: "detecting"; grant: FileGrant }
  | { t: "ready"; grant: FileGrant; kind: ImportKind; details?: Record<string, unknown> }
  | { t: "running"; grant: FileGrant; kind: ImportKind; done: number; total: number; label?: string }
  | { t: "done"; summary: string; warnings: string[]; jobId?: string; openId?: string }
  | { t: "error"; message: string; grant?: FileGrant };

const KIND: Partial<Record<ImportKind, { label: string; icon: typeof FileText; note: string }>> = {
  markdown: { label: "Markdown file", icon: FileText, note: "Becomes a page. Front matter, tables, tasks and images are kept." },
  markdown_folder: { label: "Markdown folder", icon: FileArchive, note: "Each file becomes a page; folders become parent pages." },
  notion_zip: { label: "Notion export", icon: FileArchive, note: "Pages and simple databases come across. Relations and formulas may not survive." },
  ics: { label: "Calendar file", icon: CalendarDays, note: "Events are added to your Ultranote calendar." },
  csv: { label: "CSV file", icon: Table, note: "Becomes a new database. Column types are detected from the values." },
  xlsx: { label: "Spreadsheet", icon: FileSpreadsheet, note: "Becomes a new spreadsheet. Excel files keep their formulas and formatting; .xls files keep formulas and number formats; .ods files bring their values and dates." },
};

const ACCEPT = ["md", "markdown", "zip", "csv", "tsv", "xlsx", "xlsm", "xls", "ods", "ics", "ofx", "qfx", "qif", "empbackup"];

// ───────────────────────────────────────────────────────────────────────────── desktop drops

interface DropTarget {
  el: () => HTMLElement | null;
  onGrants: (grants: FileGrant[], at: { x: number; y: number }) => void;
}
const dropTargets = new Set<DropTarget>();

/**
 * Receive files dropped from the OS on `ref` in the desktop app (the innermost registered element under the pointer
 * wins; drops anywhere else open the Import dialog).
 */
export function useDesktopDrop(ref: RefObject<HTMLElement | null>, onGrants: ((grants: FileGrant[], at: { x: number; y: number }) => void) | null): void {
  const cb = useRef(onGrants);
  cb.current = onGrants;
  const enabled = !!onGrants;
  useEffect(() => {
    if (!enabled) return;
    const t: DropTarget = { el: () => ref.current, onGrants: (g, at) => cb.current?.(g, at) };
    dropTargets.add(t);
    return () => void dropTargets.delete(t);
  }, [ref, enabled]);
}

/** The topmost open modal dialog (portals stack in opening order), if any. */
function topModal(): Element | null {
  const all = document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');
  return all.length ? all[all.length - 1] : null;
}

function targetAt(x: number, y: number): DropTarget | null {
  // What is actually under the pointer decides: overlays, dialogs and popovers on top win over what they cover.
  const hit = document.elementFromPoint(x, y);
  let best: { t: DropTarget; area: number } | null = null;
  for (const t of dropTargets) {
    const el = t.el();
    if (!el || !el.isConnected) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    if (hit) {
      if (!el.contains(hit)) continue;
    } else {
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const modal = topModal();
      if (modal && !modal.contains(el)) continue;
    }
    const area = r.width * r.height;
    if (!best || area < best.area) best = { t, area };
  }
  return best?.t ?? null;
}

/** A `FileDropZone` under the pointer that is not registered with `useDesktopDrop`. */
function dropZoneAt(x: number, y: number): HTMLElement | null {
  const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>(".emp-dropzone") ?? null;
  if (!zone || zone.getAttribute("aria-disabled") === "true") return null;
  return zone;
}

/**
 * Runs `fn` (a drop zone's click) with `file_pick` answered by `grants` instead of the native dialog: only for the one
 * call made synchronously inside it, filtered by that picker's extensions. Returns whether a picker was answered.
 */
function answeringPick(grants: FileGrant[], fn: () => void): boolean {
  const ns = api.file as { pick: typeof api.file.pick };
  const native = ns.pick;
  let answered = false;
  ns.pick = (req) => {
    if (answered) return native(req);
    answered = true;
    const exts = (req.filters ?? []).flatMap((f) => f.extensions.map((e) => e.toLowerCase()));
    const fits = grants.filter((g) => !exts.length || exts.some((e) => g.displayName.toLowerCase().endsWith(`.${e}`)));
    if (!fits.length) notify.error("That file can’t be used here", { description: exts.length ? `Choose a ${exts.map((e) => `.${e}`).join(", ")} file.` : undefined });
    return Promise.resolve(req.multiple ? fits : fits.slice(0, 1));
  };
  try {
    fn();
  } finally {
    ns.pick = native;
  }
  return answered;
}

export function ImportDialog() {
  const open = useUi((s) => s.importOpen);
  const setOpen = useUi((s) => s.setImportOpen);
  const dropped = useUi((s) => s.droppedFiles);
  const wsId = useWorkspace((s) => s.workspace?.id);
  const [phase, setPhase] = useState<Phase>({ t: "pick" });
  const pending = useRef<FileGrant | null>(null);

  useEffect(() => {
    if (!open) return;
    const g = pending.current;
    pending.current = null;
    if (g) void detect(g);
    else setPhase({ t: "pick" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Desktop drag and drop arrives as grants via `file:dropped` (this dialog is always mounted, so it dispatches).
  useEffect(() => {
    if (!dropped?.grants.length) return;
    useUi.getState().setDroppedFiles(null);
    if (open) {
      if (phase.t === "pick" || phase.t === "ready" || phase.t === "error" || phase.t === "done") void detect(dropped.grants[0]);
      return;
    }
    const target = targetAt(dropped.x, dropped.y);
    if (target) {
      target.onGrants(dropped.grants, { x: dropped.x, y: dropped.y });
      return;
    }
    const zone = dropZoneAt(dropped.x, dropped.y);
    if (zone && answeringPick(dropped.grants, () => zone.click())) return;
    pending.current = dropped.grants[0];
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped]);

  const detect = async (grant: FileGrant) => {
    setPhase({ t: "detecting", grant });
    try {
      const r = await api.import.detect({ grantId: grant.grantId });
      setPhase({ t: "ready", grant, kind: r.kind, details: r.details });
    } catch (e) {
      setPhase({ t: "error", message: errorMessage(e) || "Couldn’t read that file", grant });
    }
  };

  const pick = async () => {
    try {
      const grants = await api.file.pick({ purpose: "import", filters: [{ name: "Importable files", extensions: ACCEPT }], multiple: false });
      if (grants[0]) await detect(grants[0]);
    } catch (e) {
      notify.fromError(e, "Couldn’t open the file");
    }
  };

  // An Obsidian vault or any folder of Markdown files: the native folder dialog, then the same detect → import path
  // (Rust reports `markdown_folder`; each file becomes a page and sub-folders become parent pages).
  const pickFolder = async () => {
    try {
      const grants = await api.file.pick({ purpose: "import", filters: [], multiple: false, folder: true });
      if (grants[0]) await detect(grants[0]);
    } catch (e) {
      notify.fromError(e, "Couldn’t open the folder");
    }
  };

  const run = async (grant: FileGrant, kind: ImportKind) => {
    if (!wsId) return;
    const onEvent = (e: { kind: string; done?: number; total?: number; label?: string }) => {
      if (e.kind === "progress") setPhase({ t: "running", grant, kind, done: e.done ?? 0, total: e.total ?? 0, label: e.label });
    };
    setPhase({ t: "running", grant, kind, done: 0, total: 0 });
    try {
      if (kind === "markdown" || kind === "markdown_folder") {
        const job = await api.import.markdown({ grantId: grant.grantId, workspaceId: wsId, parentId: null, onEvent });
        const r = await job.result;
        // One file makes one page: offer to open it (its name comes from the file's first heading).
        const only = r.rootIds?.length === 1 ? r.rootIds[0] : undefined;
        const title = only ? await api.page.getMeta({ ids: [only] }).then((m) => m[0]?.title, () => undefined) : undefined;
        const summary = only && title ? `Imported “${title}”.` : `Imported ${count(r.pages, "page", "pages")}.`;
        setPhase({ t: "done", summary, warnings: r.warnings, jobId: job.jobId, openId: only });
      } else if (kind === "notion_zip") {
        const job = await api.import.notion({ grantId: grant.grantId, workspaceId: wsId, parentId: null, onEvent });
        const r = await job.result;
        const parts = [count(r.pages, "page", "pages"), r.databases ? `${count(r.databases, "database", "databases")} (${count(r.rows, "row", "rows")})` : null, r.assets ? count(r.assets, "attachment", "attachments") : null].filter(Boolean);
        const unresolved = r.unresolved.length ? [`${count(r.unresolved.length, "link", "links")} couldn’t be matched: ${r.unresolved.slice(0, 3).map((u) => u.title).join(", ")}${r.unresolved.length > 3 ? "…" : ""}`] : [];
        setPhase({ t: "done", summary: `Imported ${parts.join(", ")}.`, warnings: [...unresolved, ...r.warnings], jobId: job.jobId });
      } else if (kind === "ics") {
        const job = await api.import.ics({ grantId: grant.grantId, target: "calendar", onEvent });
        const r = await job.result;
        setPhase({ t: "done", summary: `Added ${count(r.events, "event", "events")} to your calendar.`, warnings: [], jobId: job.jobId });
      } else if (kind === "csv") {
        const title = grant.displayName.replace(/\.[^.]+$/, "") || "Imported data";
        const job = await api.db.importCsv({ grantId: grant.grantId, target: { workspaceId: wsId, parentId: null, title }, onEvent });
        const r = await job.result;
        // Rust's warnings as worded ("2 values couldn’t be converted and were left empty."), r4-sh-csvwarn.
        setPhase({ t: "done", summary: `Created “${title}” with ${count(r.inserted, "row", "rows")}.`, warnings: r.warnings ?? [], openId: r.databaseId });
      } else if (kind === "xlsx") {
        const job = await api.sheet.importFile({ grantId: grant.grantId, workspaceId: wsId, parentId: null, asDatabase: false, onEvent });
        const r = await job.result;
        useTree.getState().upsert([r.page]);
        setPhase({ t: "done", summary: `Created “${r.page.title || "Untitled"}”.`, warnings: r.warnings, openId: r.page.id });
      }
    } catch (e) {
      if (hasCode(e, "CANCELLED")) return setPhase({ t: "ready", grant, kind });
      setPhase({ t: "error", message: errorMessage(e) || "The import didn’t finish", grant });
    }
  };

  // Home's "Get started" list ticks "Import pages or a bank file" once anything has been imported.
  useEffect(() => {
    if (phase.t === "done") void api.kv.set({ ns: "ui.gettingStarted", key: "import", value: Date.now() }).catch(() => undefined);
  }, [phase.t]);

  const undo = async (jobId: string) => {
    try {
      const { removed } = await api.import.undo({ importJobId: jobId });
      notify.success("Import undone", { description: `Removed ${removed} ${removed === 1 ? "item" : "items"}.` });
      setOpen(false);
    } catch (e) {
      notify.fromError(e, "Couldn’t undo the import");
    }
  };

  const busy = phase.t === "running" || phase.t === "detecting";

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)} dismissible={!busy} size="md" title="Import" description="Bring in notes, exports and data. Files are read on this device; nothing is uploaded.">
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={phase.t} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.16 } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
          {phase.t === "pick" ? (
            <div className="flex flex-col gap-4">
              <FileDropZone
                onBrowse={() => void pick()}
                onFiles={() => void pick()}
                icon={UploadCloud}
                title="Drop a file here or click to choose"
                hint="Markdown, Notion export (.zip), CSV, Excel (.xlsx, .xls), OpenDocument (.ods), calendar (.ics), bank files (OFX, QFX, QIF)"
                accept={ACCEPT.map((e) => `.${e}`)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2" data-import-folder="">
                <span className="text-body-sm text-secondary">An Obsidian vault or a folder of Markdown files?</span>
                <Button size="sm" variant="secondary" icon={FolderOpen} onClick={() => void pickFolder()}>
                  Choose a folder…
                </Button>
              </div>
              <ul className="grid grid-cols-3 gap-2 text-caption text-tertiary" style={{ fontWeight: 400 }}>
                <li className="flex items-center gap-1.5"><FileArchive size={13} aria-hidden /> Notion workspaces</li>
                <li className="flex items-center gap-1.5"><FileText size={13} aria-hidden /> Markdown and Obsidian</li>
                <li className="flex items-center gap-1.5"><Table size={13} aria-hidden /> CSV and Excel</li>
              </ul>
              <GoogleImportEntries />
            </div>
          ) : null}
          {phase.t === "detecting" ? (
            <div className="flex items-center gap-3 py-6 text-body text-secondary">
              <Spinner /> Reading {phase.grant.displayName}…
            </div>
          ) : null}
          {phase.t === "ready" ? <Ready grant={phase.grant} kind={phase.kind} details={phase.details} onRun={() => void run(phase.grant, phase.kind)} onPickAgain={() => setPhase({ t: "pick" })} onPickFile={() => void pick()} onPickFolder={() => void pickFolder()} onClose={() => setOpen(false)} /> : null}
          {phase.t === "running" ? (
            <div className="flex flex-col gap-3 py-2">
              <div className="flex items-center gap-3">
                <FileUp size={18} className="text-tertiary" aria-hidden />
                <span className="flex-1 truncate text-body text-primary">{phase.grant.displayName}</span>
                <span className="text-caption text-tertiary tabular">{phase.total ? `${phase.done} / ${phase.total}` : ""}</span>
              </div>
              <Progress value={phase.total ? phase.done / phase.total : 0} indeterminate={!phase.total} aria-label="Import progress" />
              <p className="truncate text-caption text-tertiary" style={{ fontWeight: 400 }}>
                {phase.label ?? "Importing…"}
              </p>
            </div>
          ) : null}
          {phase.t === "done" ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 size={20} className="mt-0.5 flex-none text-gain-text" aria-hidden />
                <p className="text-body text-primary">{phase.summary}</p>
              </div>
              {phase.warnings.length ? (
                <Banner tone="warning" inline>
                  {phase.warnings.slice(0, 4).join(" · ")}
                </Banner>
              ) : null}
              <div className="flex justify-end gap-2">
                {phase.jobId ? (
                  <Button variant="ghost" icon={RotateCcw} onClick={() => undo(phase.jobId as string)}>
                    Undo import
                  </Button>
                ) : null}
                {phase.openId ? (
                  <Button
                    onClick={() => {
                      setOpen(false);
                      navigate({ t: "page", id: phase.openId as string });
                    }}
                  >
                    Open
                  </Button>
                ) : null}
                <Button variant="primary" onClick={() => setOpen(false)}>
                  Done
                </Button>
              </div>
            </div>
          ) : null}
          {phase.t === "error" ? (
            <div className="flex flex-col gap-4">
              <Banner tone="danger" inline>
                {phase.message}
              </Banner>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setOpen(false)}>
                  Close
                </Button>
                <Button variant="primary" onClick={() => setPhase({ t: "pick" })}>
                  Choose another file
                </Button>
              </div>
            </div>
          ) : null}
        </m.div>
      </AnimatePresence>
    </Dialog>
  );
}

function Ready({ grant, kind, details, onRun, onPickAgain, onPickFile, onPickFolder, onClose }: { grant: FileGrant; kind: ImportKind; details?: Record<string, unknown>; onRun: () => void; onPickAgain: () => void; onPickFile: () => void; onPickFolder: () => void; onClose: () => void }) {
  const info = KIND[kind];
  const hasMoney = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "money-hq" && !a.detached));
  // The app's display name comes from the one identity map (1.0 brief §1), not a literal.
  const money = identity("money-hq").name;
  if (kind === "ofx" || kind === "qfx" || kind === "qif") {
    return (
      <Redirect
        icon={Landmark}
        title="Bank statement"
        body={hasMoney ? `Bank files go into ${money}: pick the account, then review each transaction.` : `Bank files go into ${money}. Add the ${money} app first, then import this file there.`}
        action={hasMoney ? "Import the statement" : `Add ${money}`}
        onAction={() => {
          onClose();
          openFinanceImport({ grantId: grant.grantId, displayName: grant.displayName });
        }}
        onPickAgain={onPickAgain}
      />
    );
  }
  if (kind === "empbackup") {
    return <Redirect icon={FileArchive} title="Ultranote backup" body="Backups are restored from Settings, Backups and data. A restore always opens as a new workspace, so nothing here is overwritten." action="Open Backups" onAction={() => (onClose(), navigate({ t: "settings", section: "backups" }))} onPickAgain={onPickAgain} />;
  }
  const zipped = details?.zip === true;
  // A folder or zip without a single Markdown file (Rust counts them in `markdownFiles`): say so, and offer both ways
  // forward, another of the same kind first (r3-sh-zipretry).
  if (!info && typeof details?.markdownFiles === "number") {
    return zipped ? (
      <Redirect
        icon={FolderOpen}
        title="No Markdown files in this zip"
        body={`Ultranote imports the Markdown (.md) files in a zip or a folder, and ${grant.displayName} has none. Choose another file, or a folder such as an Obsidian vault.`}
        action="Choose another file…"
        onAction={onPickFile}
        again="Choose a folder…"
        onPickAgain={onPickFolder}
      />
    ) : (
      <Redirect
        icon={FolderOpen}
        title="No Markdown files in this folder"
        body={`Ultranote imports the Markdown (.md) files in a folder, and ${grant.displayName} has none. Choose another folder, such as an Obsidian vault, or a single file.`}
        action="Choose another folder…"
        onAction={onPickFolder}
        again="Choose a file…"
        onPickAgain={onPickFile}
      />
    );
  }
  if (!info) {
    return <Redirect icon={FileText} title="Unsupported file" body={`Ultranote can’t import ${grant.displayName}. Try Markdown, a Notion export zip, CSV, an Excel or OpenDocument spreadsheet, or an .ics calendar.`} onPickAgain={onPickAgain} />;
  }
  const Icon = info.icon;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3 rounded-xl border border-subtle bg-surface-2 p-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-subtle bg-surface-1">
          <Icon size={20} className="text-secondary" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium text-primary">{grant.displayName}</p>
          <p className="text-caption text-tertiary">
            {/* A folder's grant size is the directory entry, not its contents: show only what it is. A zipped folder
                says how many Markdown files it holds. */}
            {kind === "markdown_folder" ? (zipped ? `${mdCount(details)} in a zip · ${formatBytes(grant.size)}` : info.label) : `${info.label} · ${formatBytes(grant.size)}`}
          </p>
        </div>
      </div>
      <p className="text-body-sm text-secondary">
        {kind === "markdown_folder" && zipped ? "Each Markdown file becomes a page; folders in the zip become parent pages." : info.note}
        {kind === "csv" && hasMoney ? ` A bank statement exported as CSV can go into ${money} instead.` : null}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onPickAgain}>
          Choose another
        </Button>
        {kind === "csv" && hasMoney ? (
          <Button
            variant="secondary"
            icon={Landmark}
            onClick={() => {
              onClose();
              openFinanceImport({ grantId: grant.grantId, displayName: grant.displayName });
            }}
          >
            Use as a bank statement
          </Button>
        ) : null}
        <Button variant="primary" onClick={onRun} autoFocus>
          Import
        </Button>
      </div>
    </div>
  );
}

/** "1 row", "3 rows". */
function count(k: number, one: string, many: string): string {
  return `${k} ${k === 1 ? one : many}`;
}

const mdCount = (details?: Record<string, unknown>) => (typeof details?.markdownFiles === "number" ? count(details.markdownFiles, "Markdown file", "Markdown files") : "Markdown files");

function Redirect({ icon: Icon, title, body, action, onAction, onPickAgain, again = "Choose another" }: { icon: typeof FileText; title: string; body: string; action?: string; onAction?: () => void; onPickAgain: () => void; again?: string }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <Icon size={20} className="mt-0.5 flex-none text-tertiary" aria-hidden />
        <div>
          <p className="text-body font-medium text-primary">{title}</p>
          <p className="mt-1 text-body-sm text-secondary">{body}</p>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant={action ? "ghost" : "secondary"} onClick={onPickAgain}>
          {again}
        </Button>
        {action ? (
          <Button variant="primary" onClick={onAction}>
            {action}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export default ImportDialog;
