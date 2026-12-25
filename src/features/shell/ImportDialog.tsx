/**
 * Import (New → Import…, palette "Import…", Home's Start here). Picks a file through a grant (§9.14), detects what it
 * is (`import_detect`) and runs the right importer as a job with progress (importRun.ts): Markdown / folders, Notion
 * export zips, ICS, CSV (new database) and Excel / OpenDocument (.xlsx, .xls, .ods: a new spreadsheet). Bank files go to
 * Money's import wizard, one after the other, and backups to Settings, Backups. Several files are one list with one
 * Import, one progress line, one result and one Undo. With a project open, what is imported goes into it, and says so.
 *
 * Desktop drag and drop: the webview never sees dropped files (Tauri takes the drop and sends `file:dropped` with
 * read grants). This module routes each drop: to the Import dialog when it is open, else to the innermost drop target
 * under the pointer registered with `useDesktopDrop` (a page, a database import), else to a `FileDropZone` under the
 * pointer (its desktop path is "click to choose": that file picker is answered with the dropped files, so Money's
 * statement import and a life app's file step take drops without their own wiring), else into the Import dialog.
 */
import { CalendarDays, CheckCircle2, FileArchive, FileSpreadsheet, FileText, FileUp, FolderOpen, Landmark, RotateCcw, Table } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { navigate, routePageId, useRoute } from "@/app/router";
import { openFinanceImport } from "@/features/finance/ImportWizard/request";
import { api } from "@/backend";
import type { FileGrant, Id, ImportKind } from "@/backend/types";
import { formatBytes } from "@/lib/format";
import { notify } from "@/stores/toasts";
import { projectOf, selectProjects, useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { GoogleImportEntries } from "@/features/integrations/GoogleImport";
import { identity } from "@/features/lifeapps/identity";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { FileDropZone } from "@/ui/FileDropZone";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Progress } from "@/ui/Progress";
import { Spinner } from "@/ui/Spinner";
import { count, fateOf, findOut, importAll, listed, summaryOf, undoAll, type Found, type Outcome } from "./importRun";

type Phase =
  | { t: "pick" }
  | { t: "detecting"; name: string }
  | { t: "ready"; files: Found[] }
  | { t: "running"; name: string; at: number; of: number; done: number; total: number; label?: string }
  | { t: "done"; outcome: Outcome; bank: Found[] }
  | { t: "error"; message: string };

const KIND: Partial<Record<ImportKind, { label: string; icon: typeof FileText; note: string }>> = {
  markdown: { label: "Markdown file", icon: FileText, note: "Becomes a page. Front matter, tables, tasks and images are kept." },
  document: { label: "Document", icon: FileText, note: "Becomes a page. Headings, lists, tables, links and pictures are kept." },
  markdown_folder: { label: "Folder", icon: FileArchive, note: "Notes become pages, CSV files databases and Excel files spreadsheets. Folders become parent pages." },
  notion_zip: { label: "Notion export", icon: FileArchive, note: "Pages and simple databases come across. Relations and formulas may not survive." },
  ics: { label: "Calendar file", icon: CalendarDays, note: "Events are added to your Ultranote calendar." },
  csv: { label: "CSV file", icon: Table, note: "Becomes a new database. Column types are detected from the values." },
  xlsx: { label: "Spreadsheet", icon: FileSpreadsheet, note: "Becomes a new spreadsheet. Excel files keep their formulas and formatting; .xls files keep formulas and number formats; .ods files bring their values and dates." },
};

const ACCEPT = ["md", "markdown", "txt", "docx", "html", "htm", "zip", "csv", "tsv", "xlsx", "xlsm", "xls", "ods", "ics", "ofx", "qfx", "qif", "empbackup"];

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

/** The project that is open, or that the open page is in: where an import belongs (everything-else#10). */
function useOpenProject(): Id | null {
  const pageId = routePageId(useRoute());
  return useTree((s) => (pageId ? (projectOf(s, pageId)?.id ?? null) : null));
}

const nameOfAll = (grants: readonly FileGrant[]) => (grants.length === 1 ? grants[0].displayName : `${grants.length} files`);

export function ImportDialog() {
  const open = useUi((s) => s.importOpen);
  const setOpen = useUi((s) => s.setImportOpen);
  const dropped = useUi((s) => s.droppedFiles);
  const wsId = useWorkspace((s) => s.workspace?.id);
  const project = useOpenProject();
  const [phase, setPhase] = useState<Phase>({ t: "pick" });
  /** Where it goes: the open project unless something else was chosen here. */
  const [parentId, setParentId] = useState<Id | null>(null);
  const pending = useRef<FileGrant[]>([]);
  /** Only the latest choice counts: files dropped while others are still being read replace them. */
  const turn = useRef(0);

  useEffect(() => {
    if (!open) return;
    setParentId(project);
    const g = pending.current;
    pending.current = [];
    if (g.length) void look(g);
    else setPhase({ t: "pick" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Desktop drag and drop arrives as grants via `file:dropped` (this dialog is always mounted, so it dispatches).
  useEffect(() => {
    if (!dropped?.grants.length) return;
    useUi.getState().setDroppedFiles(null);
    if (open) {
      if (phase.t !== "running") void look(dropped.grants);
      return;
    }
    // A folder can only be imported: a page or a picker under the pointer has no use for one.
    if (!dropped.grants.some((g) => g.folder)) {
      const target = targetAt(dropped.x, dropped.y);
      if (target) {
        target.onGrants(dropped.grants, { x: dropped.x, y: dropped.y });
        return;
      }
      const zone = dropZoneAt(dropped.x, dropped.y);
      if (zone && answeringPick(dropped.grants, () => zone.click())) return;
    }
    pending.current = dropped.grants;
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped]);

  const look = async (grants: FileGrant[]) => {
    const mine = ++turn.current;
    setPhase({ t: "detecting", name: nameOfAll(grants) });
    const files = await findOut(grants);
    if (turn.current !== mine) return;
    if (files.length === 1 && !files[0].kind) setPhase({ t: "error", message: files[0].why ?? "Couldn’t read that file" });
    else setPhase({ t: "ready", files });
  };

  const pick = async () => {
    try {
      const grants = await api.file.pick({ purpose: "import", filters: [{ name: "Importable files", extensions: ACCEPT }], multiple: true });
      if (grants.length) await look(grants);
    } catch (e) {
      notify.fromError(e, "Couldn’t open the file");
    }
  };

  // An Obsidian vault or any folder of Markdown files: the native folder dialog, then the same detect → import path
  // (Rust reports `markdown_folder`; each file becomes a page and sub-folders become parent pages).
  const pickFolder = async () => {
    try {
      const grants = await api.file.pick({ purpose: "import", filters: [], multiple: false, folder: true });
      if (grants[0]) await look([grants[0]]);
    } catch (e) {
      notify.fromError(e, "Couldn’t open the folder");
    }
  };

  const run = async (all: Found[]) => {
    if (!wsId) return;
    const files = all.filter((f) => fateOf(f) === "import");
    const show = (at: number, done: number, total: number, label?: string) => setPhase({ t: "running", name: files[at].grant.displayName, at, of: files.length, done, total, label });
    const outcome = await importAll(files, { workspaceId: wsId, parentId }, show);
    // Nothing went in: say why, or go back to the choice when it was stopped.
    if (!outcome.made.length && outcome.cancelled) return setPhase({ t: "ready", files: all });
    if (!outcome.made.length && outcome.failed.length === 1) return setPhase({ t: "error", message: outcome.failed[0].why });
    setPhase({ t: "done", outcome, bank: all.filter((f) => fateOf(f) === "money") });
  };

  const toMoney = (files: Found[]) => {
    const [first, ...next] = files.map((f) => ({ grantId: f.grant.grantId, displayName: f.grant.displayName }));
    if (!first) return;
    setOpen(false);
    openFinanceImport({ ...first, next });
  };

  // Home's "Get started" list ticks "Import pages or a bank file" once anything has been imported.
  useEffect(() => {
    if (phase.t === "done") void api.kv.set({ ns: "ui.gettingStarted", key: "import", value: Date.now() }).catch(() => undefined);
  }, [phase.t]);

  const undo = async (outcome: Outcome) => {
    try {
      const removed = await undoAll(outcome.made);
      notify.success("Import undone", { description: `Removed ${count(removed, "item", "items")}.` });
      setOpen(false);
    } catch (e) {
      notify.fromError(e, "Couldn’t undo the import");
    }
  };

  const busy = phase.t === "running" || phase.t === "detecting";
  const again = { onPickAgain: () => setPhase({ t: "pick" }), onPickFile: () => void pick(), onPickFolder: () => void pickFolder(), onClose: () => setOpen(false) };
  const place = <Into parentId={parentId} shown={project !== null || parentId !== null} onChange={setParentId} />;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)} dismissible={!busy} size="md" title="Import" description="Files are read on this computer. Nothing is uploaded.">
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={phase.t} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.16 } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
          {phase.t === "pick" ? (
            <div className="flex flex-col gap-4">
              <FileDropZone
                onBrowse={() => void pick()}
                onFiles={() => void pick()}
                title="Drop files here, or choose them"
                hint="Notion, Markdown, Word, Excel, CSV, calendar and bank files"
                accept={ACCEPT.map((e) => `.${e}`)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2" data-import-folder="">
                <span className="text-body-sm text-secondary">A folder of notes, like an Obsidian vault?</span>
                <Button size="sm" variant="secondary" icon={FolderOpen} onClick={() => void pickFolder()}>
                  Choose a folder…
                </Button>
              </div>
              <GoogleImportEntries />
            </div>
          ) : null}
          {phase.t === "detecting" ? (
            <div className="flex items-center gap-3 py-6 text-body text-secondary">
              <Spinner /> Reading {phase.name}…
            </div>
          ) : null}
          {phase.t === "ready" && phase.files.length === 1 && phase.files[0].kind ? (
            <Ready grant={phase.files[0].grant} kind={phase.files[0].kind} details={phase.files[0].details} place={place} onRun={() => void run(phase.files)} {...again} />
          ) : null}
          {phase.t === "ready" && phase.files.length > 1 ? <Several files={phase.files} place={place} onRun={() => void run(phase.files)} onMoney={toMoney} onPickAgain={again.onPickAgain} /> : null}
          {phase.t === "running" ? (
            <div className="flex flex-col gap-3 py-2">
              <div className="flex items-center gap-3">
                <FileUp size={18} className="text-tertiary" aria-hidden />
                <span className="flex-1 truncate text-body text-primary">{phase.name}</span>
                <span className="text-caption text-tertiary tabular">{phase.of > 1 ? `File ${phase.at + 1} of ${phase.of}` : phase.total ? `${phase.done} / ${phase.total}` : ""}</span>
              </div>
              <Progress
                value={(phase.at + (phase.total ? phase.done / phase.total : 0)) / phase.of}
                indeterminate={phase.of === 1 && !phase.total}
                aria-label="Import progress"
              />
              <p className="truncate text-caption text-tertiary">{phase.label ?? "Importing…"}</p>
            </div>
          ) : null}
          {phase.t === "done" ? <Done outcome={phase.outcome} bank={phase.bank} onUndo={() => void undo(phase.outcome)} onMoney={toMoney} onClose={() => setOpen(false)} /> : null}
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

/** "Goes into Kitchen renovation. Change": only when a project is open, or one was chosen here. */
function Into({ parentId, shown, onChange }: { parentId: Id | null; shown: boolean; onChange: (id: Id | null) => void }) {
  const parent = useTree((s) => (parentId ? s.byId.get(parentId) : undefined));
  const version = useTree((s) => s.version);
  const [open, setOpen] = useState(false);
  if (!shown) return null;
  void version;
  return (
    <p className="flex items-center gap-1 text-body-sm text-secondary" data-import-into="">
      <span className="min-w-0 truncate">{parent ? `Goes into ${parent.title || "Untitled"}.` : "Goes to the top level."}</span>
      <Menu open={open} onOpenChange={setOpen}>
        <MenuTrigger asChild>
          <button type="button" className="emp-link flex-none">
            Change
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="emp-import-places">
          {open
            ? selectProjects(useTree.getState()).map((p) => (
                <MenuItem key={p.id} onSelect={() => onChange(p.id)} disabled={p.id === parentId}>
                  {p.title || "Untitled"}
                </MenuItem>
              ))
            : null}
          <MenuItem onSelect={() => onChange(null)} disabled={!parentId}>
            Top level
          </MenuItem>
        </MenuContent>
      </Menu>
    </p>
  );
}

/** What each of several files becomes, in a few words at the end of its row. */
function becomes(f: Found): string {
  switch (fateOf(f)) {
    case "import":
      return { markdown: "Page", document: "Page", markdown_folder: "Pages", notion_zip: "Pages and databases", csv: "Database", xlsx: "Spreadsheet", ics: "Calendar events" }[f.kind as "csv"] ?? "";
    case "money":
      return `Into ${identity("money-hq").name}`;
    case "backup":
      return "Restore it in Settings";
    default:
      return "Can’t be imported";
  }
}

function Several({ files, place, onRun, onMoney, onPickAgain }: { files: Found[]; place: React.ReactNode; onRun: () => void; onMoney: (files: Found[]) => void; onPickAgain: () => void }) {
  const hasMoney = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "money-hq" && !a.detached));
  const here = files.filter((f) => fateOf(f) === "import");
  const bank = files.filter((f) => fateOf(f) === "money");
  const money = identity("money-hq").name;
  // A year of statements saved as CSV: offered to Money together, as one CSV is.
  const csv = hasMoney && here.length === files.length && here.every((f) => f.kind === "csv");
  return (
    <div className="flex flex-col gap-4">
      <ul className="emp-import-files" aria-label={`${files.length} files`}>
        {files.map((f) => {
          const Icon = (f.kind && KIND[f.kind]?.icon) || (fateOf(f) === "money" ? Landmark : FileText);
          const no = fateOf(f) === "no";
          return (
            <li key={f.grant.grantId} data-off={no ? "" : undefined} title={f.why}>
              <Icon size={16} aria-hidden />
              <span className="name">{f.grant.displayName}</span>
              <span className="what">{becomes(f)}</span>
            </li>
          );
        })}
      </ul>
      {here.some((f) => f.kind !== "ics") ? place : null}
      {bank.length && here.length ? <p className="text-body-sm text-secondary">{count(bank.length, "bank file goes", "bank files go")} into {money} afterwards, where you check the transactions.</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onPickAgain}>
          Choose others
        </Button>
        {csv ? (
          <Button variant="secondary" icon={Landmark} onClick={() => onMoney(files)}>
            Use as bank statements
          </Button>
        ) : null}
        {here.length ? (
          <Button variant="primary" onClick={onRun} autoFocus>
            Import {count(here.length, "file", "files")}
          </Button>
        ) : bank.length ? (
          <Button variant="primary" onClick={() => onMoney(bank)} autoFocus>
            {hasMoney ? `Import ${count(bank.length, "statement", "statements")}` : `Add ${money}`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Done({ outcome, bank, onUndo, onMoney, onClose }: { outcome: Outcome; bank: Found[]; onUndo: () => void; onMoney: (files: Found[]) => void; onClose: () => void }) {
  const { made, failed } = outcome;
  const openId = made.length === 1 ? made[0].openId : undefined;
  const warnings = made.flatMap((x) => (made.length > 1 && x.title ? x.warnings.map((w) => `${x.title}: ${w}`) : x.warnings));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <CheckCircle2 size={20} className="mt-0.5 flex-none text-accent-text" aria-hidden />
        <p className="text-body text-primary">
          {summaryOf(made)}
          {outcome.cancelled ? " The rest was left out." : ""}
        </p>
      </div>
      {failed.length ? (
        <Banner tone="danger" inline>
          {failed.slice(0, 4).map((f) => `${f.name}: ${f.why}`).join(" · ")}
          {failed.length > 4 ? ` · and ${failed.length - 4} more` : ""}
        </Banner>
      ) : null}
      {warnings.length ? (
        <Banner tone="warning" inline>
          {warnings.slice(0, 4).join(" · ")}
          {warnings.length > 4 ? ` · and ${warnings.length - 4} more` : ""}
        </Banner>
      ) : null}
      <div className="flex justify-end gap-2">
        {made.length ? (
          <Button variant="ghost" icon={RotateCcw} onClick={onUndo}>
            Undo import
          </Button>
        ) : null}
        {openId ? (
          <Button
            onClick={() => {
              onClose();
              navigate({ t: "page", id: openId });
            }}
          >
            Open
          </Button>
        ) : null}
        {bank.length ? (
          <>
            <Button onClick={onClose}>Not now</Button>
            <Button variant="primary" onClick={() => onMoney(bank)}>
              Continue with {count(bank.length, "bank file", "bank files")}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        )}
      </div>
    </div>
  );
}

function Ready({ grant, kind, details, place, onRun, onPickAgain, onPickFile, onPickFolder, onClose }: { grant: FileGrant; kind: ImportKind; details?: Record<string, unknown>; place: React.ReactNode; onRun: () => void; onPickAgain: () => void; onPickFile: () => void; onPickFolder: () => void; onClose: () => void }) {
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
        title="Nothing to import in this zip"
        body={`Ultranote imports the notes (Markdown, Word, text), CSV and Excel files in a zip or a folder, and ${grant.displayName} has none. Choose another file, or a folder such as an Obsidian vault.`}
        action="Choose another file…"
        onAction={onPickFile}
        again="Choose a folder…"
        onPickAgain={onPickFolder}
      />
    ) : (
      <Redirect
        icon={FolderOpen}
        title="Nothing to import in this folder"
        body={`Ultranote imports the notes (Markdown, Word, text), CSV and Excel files in a folder, and ${grant.displayName} has none. Choose another folder, such as an Obsidian vault, or a single file.`}
        action="Choose another folder…"
        onAction={onPickFolder}
        again="Choose a file…"
        onPickAgain={onPickFile}
      />
    );
  }
  if (!info) {
    return <Redirect icon={FileText} title="Unsupported file" body={`Ultranote can’t import ${grant.displayName}. Try Markdown, a Word document, a Notion export zip, CSV, an Excel or OpenDocument spreadsheet, or an .ics calendar.`} onPickAgain={onPickAgain} />;
  }
  const Icon = info.icon;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3 rounded-xl bg-well shadow-well p-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-raised shadow-raised">
          <Icon size={20} className="text-secondary" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium text-primary">{grant.displayName}</p>
          <p className="text-caption text-tertiary">
            {/* What is in it, by what it becomes. (A folder's grant size is the directory entry, not its contents.) */}
            {kind === "markdown_folder" ? (zipped ? `${insideOf(details)} in a zip · ${formatBytes(grant.size)}` : insideOf(details)) : `${info.label} · ${formatBytes(grant.size)}`}
          </p>
        </div>
      </div>
      <p className="text-body-sm text-secondary">
        {info.note}
        {kind === "csv" && hasMoney ? ` A bank statement exported as CSV can go into ${money} instead.` : null}
      </p>
      {kind === "ics" ? null : place}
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

/** "67 notes, 30 tables and 2 spreadsheets". */
function insideOf(details?: Record<string, unknown>): string {
  const n = (k: string) => (typeof details?.[k] === "number" ? (details[k] as number) : 0);
  const parts = [
    n("markdownFiles") ? count(n("markdownFiles"), "note", "notes") : "",
    n("tables") ? count(n("tables"), "table", "tables") : "",
    n("workbooks") ? count(n("workbooks"), "spreadsheet", "spreadsheets") : "",
  ].filter(Boolean);
  return parts.length ? listed(parts) : "Notes";
}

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
