/**
 * Backups & data (1.0 brief §2.4). First the answer to "is my work safe?": when the last backup was made, how big, where, and
 * Back up now. Then automatic backups, restore, Import… (the one shared import dialog) and Export everything. More options, a
 * fold each: the folder and how many to keep, the history with Verify, a backup file to move to another computer and the
 * backup password, Trash, and maintenance (search index, background jobs, window layout).
 *
 * Automatic backups are snapshots (`.empsnap`) taken daily and when you quit. They are always sealed: with the
 * workspace key when it is encrypted, otherwise with a backup password the person sets here (never written as plain
 * files, since they often sit in a synced folder). The folder is chosen in the native folder dialog (Rust). Backups
 * in the data folder or a folder chosen earlier stay where they are and stay in the history; retention only prunes
 * where new backups go.
 *
 * A restore opens the backup as a new workspace and restarts into it; the workspace that was open stays on this
 * computer, and "Other workspaces on this computer" (shown once there is more than one) switches back.
 *
 * Every backup password (automatic backups, a backup file) follows the workspace password rule (useNewPassword). In a
 * workspace without a password one is made and shown, so nobody has to invent it to be safe.
 */
import { Archive, ArchiveRestore, CheckCircle2, Download, HardDriveDownload, Lock, LockOpen, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api, backendMode, errorMessage, hasCode } from "@/backend";
import type { ExportEverythingResult, FileGrant, JobEvent, SnapshotInfo, VaultDirInfo, VaultSettings } from "@/backend/types";
import { navigate } from "@/app/router";
import { formatDate, formatRelative, formatTime, isoDay } from "@/lib/dates";
import { formatBytes } from "@/lib/format";
import { selectRunningJobs, useJobs } from "@/stores/jobs";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { SIDEBAR_DEFAULT, useUi } from "@/stores/ui";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { useShallow } from "zustand/react/shallow";
import { AlertDialog } from "@/ui/AlertDialog";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { Progress } from "@/ui/Progress";
import { Ring } from "@/ui/Ring";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { Textarea } from "@/ui/Textarea";
import { NewPasswordFields } from "@/features/vault/NewPasswordFields";
import { useNewPassword } from "@/features/vault/newPassword";
import { PasswordField } from "@/features/vault/PasswordField";
import { JobProgress, useJob } from "../JobProgress";
import { Block, Fold, Group, Hint, MoreOptions, Row, SectionHeader, Status } from "../parts";
import { closeSettings } from "../close";
import { ensureReauth, withReauth } from "../reauth";
import { useSecurityInfo } from "../security/score";
import "../settings.css";

/** Backups are looked after: ticks "Keep a safe copy" in Getting started (kv `ui.gettingStarted/backup`). */
const markBackedUp = () =>
  void api.kv
    .set({ ns: "ui.gettingStarted", key: "backup", value: true })
    .then(() => window.dispatchEvent(new Event("emp:backed-up")))
    .catch(() => undefined);

const emptyReq = <T,>(r: { onEvent: (e: JobEvent) => void }) => r as unknown as T;
const TRASH_DAYS = [7, 14, 30, 60, 90, 180, 365];
const trashLabel = (days: number) => (days === 365 ? "1 year" : `${days} days`);
const BACKUP_FILTERS = [{ name: "Ultranote backups", extensions: ["empbackup", "empsnap"] }];

/** "How many" as one choice: the three retention counts behind it. */
const KEEP = [
  { value: "week", label: "About a week", daily: 7, weekly: 0, monthly: 0 },
  { value: "month", label: "About a month", daily: 7, weekly: 4, monthly: 0 },
  { value: "half", label: "About six months", daily: 7, weekly: 4, monthly: 6 },
  { value: "year", label: "About a year", daily: 7, weekly: 4, monthly: 12 },
] as const;

function keepValue(s: VaultSettings["snapshots"]): string {
  return KEEP.find((k) => k.daily === s.keepDaily && k.weekly === s.keepWeekly && k.monthly === s.keepMonthly)?.value ?? "custom";
}

export function BackupsSection() {
  const vault = useSettings((s) => s.vault) as VaultSettings;
  const setVault = useSettings((s) => s.setVault);
  const snapshots = useSecurityInfo((s) => s.snapshots);
  const status = useSecurityInfo((s) => s.snapStatus);
  const snapJob = useJob<{ id: string }>();
  // Why the backup password is being asked for: turning automatic backups on, backing up now, or changing it.
  const [pwDialog, setPwDialog] = useState<null | PasswordPurpose>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [restoreGrant, setRestoreGrant] = useState<FileGrant | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const s = vault.snapshots;
  const refresh = () => useSecurityInfo.getState().refreshSnapshots();

  useEffect(() => {
    void refresh();
  }, []);

  const encrypted = status?.encrypted ?? !!useVault.getState().status?.encrypted;
  const automatic = !!status?.automatic;

  const snapshotNow = async () => {
    // Read the latest status: this also runs right after the backup password was saved.
    const st = useSecurityInfo.getState().snapStatus;
    if (!(st?.encrypted || st?.backupPasswordSet)) return setPwDialog("now");
    try {
      await snapJob.start((onEvent) => api.snapshot.now(emptyReq<Parameters<typeof api.snapshot.now>[0]>({ onEvent })));
      await refresh();
      markBackedUp();
    } catch (e) {
      notify.fromError(e, "Couldn’t back up");
    }
  };

  const setAutomatic = async (on: boolean) => {
    const st = useSecurityInfo.getState().snapStatus;
    if (on && !(st?.encrypted || st?.backupPasswordSet)) return setPwDialog("on");
    await setVault({ snapshots: { ...s, enabled: on } });
    await refresh();
    if (on) markBackedUp();
  };

  const chooseFolder = async () => {
    try {
      const st = await api.snapshot.chooseFolder();
      if (!st) return;
      await useSettings.getState().load();
      await refresh();
      notify.success("New backups go to that folder", { description: "Earlier backups stay where they are and still show here." });
    } catch (e) {
      notify.fromError(e, "Couldn’t use that folder");
    }
  };

  const useDefaultFolder = async () => {
    try {
      await api.snapshot.setFolder({ grantId: null });
      await useSettings.getState().load();
      await refresh();
      notify.success("New backups go to Ultranote’s data folder", { description: "Earlier backups stay where they are and still show here." });
    } catch (e) {
      notify.fromError(e, "Couldn’t change the folder");
    }
  };

  const reveal = async () => {
    try {
      await api.snapshot.reveal();
    } catch (e) {
      if (hasCode(e, "UNSUPPORTED")) notify.info("Not available here", { description: errorMessage(e) });
      else notify.fromError(e, "Couldn’t open the folder");
    }
  };

  const pickRestore = async () => {
    try {
      const [g] = await api.file.pick({ purpose: "restore", filters: BACKUP_FILTERS, multiple: false });
      if (g) setRestoreGrant(g);
    } catch (e) {
      notify.fromError(e, "Couldn’t open the file");
    }
  };

  const latest = snapshots?.[0];
  const where = s.folderGrantLabel ? s.folderGrantLabel : "Ultranote’s data folder";
  const keep = keepValue(s);
  const lastDay = latest ? (isoDay(latest.at) === isoDay() ? `today at ${formatTime(latest.at)}` : `${formatDate(latest.at)} at ${formatTime(latest.at)}`) : "";

  return (
    <div>
      <SectionHeader title="Backups & data" />

      <Status
        id="backup-now"
        icon={Archive}
        title={snapshots === null ? "\u00a0" : latest ? `Backed up ${lastDay}` : "No backups yet"}
        description={
          snapshots === null ? (
            "\u00a0"
          ) : status?.folderUnavailable ? (
            `${where} can’t be reached right now, so backups go to Ultranote’s data folder until it’s back.`
          ) : latest ? (
            <span title={status?.folderPath}>{`${formatBytes(latest.bytes)}, in ${latest.location === "folder" ? where : latest.location === "earlier" ? "a folder chosen before" : "Ultranote’s data folder"}`}</span>
          ) : (
            automatic ? "The first one is made within a day, or when you quit." : "Your work is only on this computer."
          )
        }
      >
        <Button variant={snapshots && !latest && !automatic ? "primary" : "secondary"} loading={snapJob.state.phase === "running"} onClick={() => void snapshotNow()}>
          Back up now
        </Button>
      </Status>
      {snapJob.state.phase === "running" ? (
        <Block className="st-progress">
          <JobProgress state={snapJob.state} title="Backing up" onCancel={snapJob.cancel} />
        </Block>
      ) : null}
      {/* A first copy beside the original protects from a mistake, not from a lost computer: said once, right then. */}
      {snapJob.state.phase === "done" && status && !status.customFolder ? (
        <Block className="st-offer">
          <p className="st-offer-text" role="status">
            This copy is on the same computer. In a synced folder or on another drive it is safer.
          </p>
          <div className="st-offer-actions">
            <Button size="sm" onClick={() => void chooseFolder()}>
              Choose folder…
            </Button>
          </div>
        </Block>
      ) : null}

      <Group>
        <Row id="snapshots" label="Automatic backups" description={automatic ? "Every day and when you quit." : "A copy every day and when you quit."}>
          <Switch checked={automatic} disabled={!status} onCheckedChange={(v) => void setAutomatic(v)} aria-label="Automatic backups" />
        </Row>
        <Row id="restore" label="Restore from a backup" description="Opens as a new workspace. Nothing here is overwritten.">
          <Button onClick={() => void pickRestore()}>Choose file…</Button>
        </Row>
        <OtherWorkspaces />
        <Row id="import" label="Import" description="From Notion, Markdown, Excel, calendars and banks.">
          <Button
            onClick={() => {
              closeSettings();
              useUi.getState().setImportOpen(true);
            }}
          >
            Import…
          </Button>
        </Row>
        <Row id="export-everything" label="Export everything" description="Open formats, in a folder you choose.">
          <Button onClick={() => setExportOpen(true)}>Export…</Button>
        </Row>
      </Group>

      <MoreOptions section="data" hint="folder, history, backup file, Trash">
        <Fold id="backup-folder" title="Folder and how many to keep" summary={`${s.folderGrantLabel || "Data folder"}, ${KEEP.find((k) => k.value === keep)?.label.toLowerCase() ?? `${s.keepDaily} daily`}`}>
          <Row
            id="backup-location"
            label="Folder"
            description={status?.customFolder ? <span className="st-mono st-path">{status.folderPath}</span> : <span title={status?.folderPath}>Ultranote’s data folder. A synced folder keeps a copy off this computer.</span>}
          >
            {status?.customFolder ? (
              <Button variant="ghost" onClick={() => void useDefaultFolder()}>
                Use default
              </Button>
            ) : null}
            {backendMode === "tauri" ? (
              <Button variant="ghost" onClick={() => void reveal()}>
                Show
              </Button>
            ) : null}
            <Button onClick={() => void chooseFolder()}>Choose folder…</Button>
          </Row>
          <Row id="backup-keep" label="How many to keep" description="Older ones are removed as new ones arrive.">
            <Select
              value={keep}
              onValueChange={(v) => {
                const k = KEEP.find((x) => x.value === v);
                if (k) void setVault({ snapshots: { ...s, keepDaily: k.daily, keepWeekly: k.weekly, keepMonthly: k.monthly } });
              }}
              options={[...KEEP.map((k) => ({ value: k.value, label: k.label, description: `${k.daily} daily${k.weekly ? `, ${k.weekly} weekly` : ""}${k.monthly ? `, ${k.monthly} monthly` : ""}` })), ...(keep === "custom" ? [{ value: "custom", label: `${s.keepDaily} daily, ${s.keepWeekly} weekly, ${s.keepMonthly} monthly` }] : [])]}
              className="st-control-sm"
              aria-label="How many backups to keep"
            />
          </Row>
        </Fold>
        <Fold id="backup-history" title="Backup history" anchor="snapshot-list" summary={snapshots?.length ? `${snapshots.length} ${snapshots.length === 1 ? "backup" : "backups"}` : undefined}>
          <SnapshotHistory snapshots={snapshots} onRestore={setRestoreGrant} />
        </Fold>
        <Fold id="backup-file" title="Backup file and password">
          <Row id="backup-file" label="Save a backup file" description="Everything in one file. On a new computer, open it from the welcome screen.">
            <Button onClick={() => setBackupOpen(true)}>Save backup file…</Button>
          </Row>
          {!encrypted && status?.backupPasswordSet ? (
            <Row id="backup-password" label="Backup password" description="Locks your automatic backups. Removing it stops them.">
              <Button variant="ghost" onClick={() => setPwDialog("change")}>
                Change…
              </Button>
              <Button
                variant="destructive-ghost"
                onClick={async () => {
                  try {
                    useSecurityInfo.setState({ snapStatus: await api.snapshot.setBackupPassword({ password: null }) });
                    notify.info("Backup password removed", { description: "Automatic backups are off." });
                  } catch (e) {
                    notify.fromError(e, "Couldn’t remove it");
                  }
                }}
              >
                Remove
              </Button>
            </Row>
          ) : null}
        </Fold>
        <Fold id="trash" title="Trash" summary={trashLabel(vault.trashRetentionDays)}>
          <Row id="trash-retention" label="Keep items in Trash" description="Then they are deleted for good.">
            <Select value={String(vault.trashRetentionDays)} onValueChange={(v) => void setVault({ trashRetentionDays: Number(v) })} options={(TRASH_DAYS.includes(vault.trashRetentionDays) ? TRASH_DAYS : [...TRASH_DAYS, vault.trashRetentionDays].sort((x, y) => x - y)).map((n) => ({ value: String(n), label: trashLabel(n) }))} className="st-control-sm" aria-label="Keep items in Trash" />
          </Row>
        </Fold>
        <Maintenance />
      </MoreOptions>

      <BackupPasswordDialog
        purpose={pwDialog}
        onClose={() => setPwDialog(null)}
        onSaved={async (turnedOn) => {
          const purpose = pwDialog;
          setPwDialog(null);
          await refresh();
          await useSettings.getState().load();
          if (turnedOn) markBackedUp();
          if (purpose === "change") notify.success("Backup password changed", { description: "New backups use it. Earlier ones still open with the password they were made with." });
          else if (turnedOn) notify.success("Automatic backups are on", { description: "Every day and when you quit, sealed with your backup password." });
          if (purpose === "now") void snapshotNow();
        }}
      />
      <CreateBackupDialog open={backupOpen} onOpenChange={setBackupOpen} encrypted={encrypted} />
      <RestoreDialog grant={restoreGrant} onClose={() => setRestoreGrant(null)} />
      <ExportEverythingDialog open={exportOpen} onOpenChange={setExportOpen} encrypted={encrypted} />
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── history

function SnapshotHistory({ snapshots, onRestore }: { snapshots: SnapshotInfo[] | null; onRestore: (g: FileGrant) => void }) {
  return (
    <>
      {snapshots && snapshots.length ? (
        <ol className="st-snaps">
          {snapshots.map((sn, i) => (
            <li key={sn.id}>
              <SnapshotRow sn={sn} latest={i === 0} onRestore={onRestore} />
            </li>
          ))}
        </ol>
      ) : (
        <Hint>No backups yet. Turn on automatic backups, or back up now.</Hint>
      )}
      {snapshots?.length ? <Hint className="st-after">Verify checks a backup without restoring it. Restore opens it as a new workspace.</Hint> : null}
    </>
  );
}

function SnapshotRow({ sn, latest, onRestore }: { sn: SnapshotInfo; latest: boolean; onRestore: (g: FileGrant) => void }) {
  const [verify, setVerify] = useState<{ p: number } | { ok: boolean } | null>(null);
  const run = async () => {
    setVerify({ p: 0 });
    try {
      const job = await api.snapshot.verify({ id: sn.id, onEvent: (e) => e.kind === "progress" && e.total > 0 && setVerify({ p: e.done / e.total }) });
      const r = await job.result;
      setVerify({ ok: r.ok });
      if (!r.ok) notify.error("This backup failed the check", { description: "It may have been changed outside Ultranote. Don’t restore from it." });
    } catch (e) {
      setVerify(null);
      notify.fromError(e, "Couldn’t check the backup");
    }
  };
  const today = isoDay(sn.at) === isoDay();
  return (
    <div className="st-snap" data-latest={latest ? "" : undefined}>
      <div className="min-w-0 flex-1">
        <div className="st-snap-title">
          {today ? `Today, ${formatTime(sn.at)}` : `${formatDate(sn.at)}, ${formatTime(sn.at)}`}
          {latest ? <span className="st-tag">Latest</span> : null}
        </div>
        <div className="st-snap-meta tabular">
          {formatBytes(sn.bytes)} · {sn.location === "folder" ? "chosen folder" : sn.location === "earlier" ? "a folder chosen before" : "data folder"}
        </div>
      </div>
      {verify && "p" in verify ? (
        <span className="flex items-center gap-2 text-caption text-tertiary">
          <Ring value={verify.p} size={24} aria-label="Checking" /> Checking
        </span>
      ) : verify && "ok" in verify ? (
        <span className="st-verify" data-ok={verify.ok ? "" : undefined}>
          {verify.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {verify.ok ? "Verified" : "Failed"}
        </span>
      ) : (
        <Button size="sm" variant="ghost" className="st-snap-act" onClick={() => void run()}>
          Verify
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="st-snap-act"
        onClick={async () => {
          try {
            onRestore(await api.snapshot.grant({ id: sn.id }));
          } catch (e) {
            notify.fromError(e, "Couldn’t open this backup");
          }
        }}
      >
        Restore
      </Button>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── other workspaces

function vaultLabel(v: VaultDirInfo): string {
  if (v.restoredAt) return `Restored from a backup ${formatDate(v.restoredAt)}, ${formatTime(v.restoredAt)}`;
  if (v.createdDay) {
    const [y, m, d] = v.createdDay.split("-").map(Number);
    return `Workspace created ${formatDate(new Date(y, m - 1, d).getTime())}`;
  }
  return "Workspace";
}

/**
 * Every workspace on this computer beside the open one (restores add one). Shown only when there is another one;
 * Open makes it the one Ultranote opens and restarts into it. Names live inside each (encrypted) workspace, so rows
 * are told apart by when they were created or restored and last used.
 */
function OtherWorkspaces() {
  const [list, setList] = useState<VaultDirInfo[] | null>(null);
  const [confirm, setConfirm] = useState<VaultDirInfo | null>(null);
  useEffect(() => {
    let live = true;
    api.backup
      .vaults()
      .then((l) => live && setList(l))
      .catch(() => live && setList(null));
    return () => {
      live = false;
    };
  }, []);
  const others = (list ?? []).filter((v) => !v.current);
  if (!others.length) return null;
  const open = async (v: VaultDirInfo) => {
    try {
      await api.backup.vaultOpen({ dir: v.dir });
      notify.info("Restarting…");
    } catch (e) {
      notify.fromError(e, "Couldn’t switch workspaces");
    }
  };
  return (
    <>
      <Row id="other-workspaces" label="Other workspaces on this computer" description="Opening one restarts Ultranote. This one stays here." />
      {others.map((v) => (
        <Block key={v.dir} className="st-vault">
          <span className="st-vault-icon" aria-hidden>
            {v.encrypted ? <Lock size={14} /> : <LockOpen size={14} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="st-snap-title">{vaultLabel(v)}</div>
            <div className="st-snap-meta">
              {v.encrypted ? "Encrypted" : "Not encrypted"}
              {v.modifiedAt ? ` · last changed ${formatRelative(v.modifiedAt)}` : ""}
            </div>
          </div>
          <Button onClick={() => setConfirm(v)}>Open</Button>
        </Block>
      ))}
      <AlertDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Switch to this workspace?"
        description={`Ultranote restarts and opens it${confirm?.encrypted ? ", asking for its password" : ""}. This workspace isn’t changed and stays listed here.`}
        confirmLabel="Switch and restart"
        onConfirm={() => (confirm ? open(confirm) : undefined)}
      />
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── maintenance

const JOB_LABEL: Record<string, string> = {
  search_reindex: "Rebuilding the search index",
  snapshot_now: "Backing up",
  snapshot_verify: "Checking a backup",
  backup_create: "Saving a backup file",
  backup_restore: "Restoring a backup",
  export_pages: "Exporting pages",
  export_everything: "Exporting everything",
  import_markdown: "Importing Markdown",
  import_notion: "Importing from Notion",
  import_ics: "Importing a calendar",
  vault_integrity_check: "Running the integrity check",
  vault_enable_encryption: "Encrypting",
  vault_disable_encryption: "Decrypting",
};

function Maintenance() {
  const running = useJobs(useShallow(selectRunningJobs));
  return (
    <Fold id="maintenance" title="Maintenance" summary={running.length ? (JOB_LABEL[running[0].command] ?? "Working") : undefined}>
      <MaintenanceRows />
    </Fold>
  );
}

/** Asks for the index only once the fold is open. */
function MaintenanceRows() {
  const [index, setIndex] = useState<{ ready: boolean; docs: number; building: boolean } | null>(null);
  const reindex = useJob<void>();
  const running = useJobs(useShallow(selectRunningJobs));
  const loadIndex = () => api.search.status().then(setIndex).catch(() => setIndex(null));
  useEffect(() => {
    void loadIndex();
  }, []);
  const rebuild = async () => {
    try {
      await reindex.start((onEvent: (e: JobEvent) => void) => api.search.reindex({ onEvent } as unknown as Parameters<typeof api.search.reindex>[0]));
      await loadIndex();
    } catch (e) {
      notify.fromError(e, "Couldn’t rebuild the index");
    }
  };
  return (
    <>
      <Row id="search-index" label="Search index" description={index ? (index.ready ? `${index.docs.toLocaleString()} pages. Rebuild it if search misses something.` : "Building…") : "Checking…"}>
        <Button loading={reindex.state.phase === "running"} onClick={() => void rebuild()}>
          Rebuild
        </Button>
      </Row>
      {reindex.state.phase !== "idle" ? (
        <Block>
          <JobProgress state={reindex.state} title="Rebuilding the search index" doneTitle="Search index rebuilt" doneLabel="Search covers everything again." />
        </Block>
      ) : null}
      {running.length ? <Row id="jobs" label="Background jobs" /> : null}
      {running.map((j) => (
        <Block key={j.jobId} className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-body-sm font-medium text-primary">{JOB_LABEL[j.command] ?? j.command.replace(/_/g, " ")}</div>
            <div className="mt-1.5">
              <Progress value={j.progress ?? 0} indeterminate={j.progress === null} size={2} aria-label="Job progress" />
            </div>
            <div className="mt-1 text-caption text-tertiary">
              {j.label ?? "Working"} · started {formatRelative(j.startedAt)}
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => void useJobs.getState().cancel(j.jobId).catch(() => undefined)}>
            Cancel
          </Button>
        </Block>
      ))}
      <Row id="reset-layout" label="Reset window layout" description="Sidebar width, side panel and zoom.">
        <Button
          onClick={() => {
            const ui = useUi.getState();
            ui.setSidebarWidth(SIDEBAR_DEFAULT);
            ui.setSidebarCollapsed(false);
            ui.zoomReset();
            if (ui.rightPanelOpen) ui.toggleRightPanel();
            notify.success("Layout reset");
          }}
        >
          Reset
        </Button>
      </Row>
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── dialogs

/** Said to someone who chose no password for the app and is now shown one (newcomer: "I did not see what it protects"). */
const BACKUP_PASSWORD_WHY = "A backup is a file that can end up anywhere, so a password locks it. You need it only to open a backup again, never to open Ultranote.";

/** Unencrypted workspaces: the password automatic backups are sealed with. */
type PasswordPurpose = "on" | "now" | "change";

/**
 * The backup password of an unencrypted workspace: one is made and shown, so going on is a single press and nobody has to
 * invent it; "Type my own" is beside it. Turning automatic backups on sets it and turns them on; "Back up
 * now" sets it and asks, with a box ticked by default, whether to back up automatically too (never silently); Change
 * replaces it and leaves automatic backups as they are.
 */
function BackupPasswordDialog({ purpose, onClose, onSaved }: { purpose: PasswordPurpose | null; onClose: () => void; onSaved: (turnedOn: boolean) => void | Promise<void> }) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Keep the last purpose while the dialog animates out.
  const [shown, setShown] = useState<PasswordPurpose>("on");
  const open = purpose !== null;
  useEffect(() => {
    if (purpose) {
      setShown(purpose);
      setPw("");
      setConfirm("");
      setAutomatic(true);
      setError(null);
    }
  }, [purpose]);
  const chosen = useNewPassword(pw, confirm);
  const turnOn = shown === "on" || (shown === "now" && automatic);
  const save = async () => {
    if (!pw || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await chosen.check())) return;
      useSecurityInfo.setState({ snapStatus: await api.snapshot.setBackupPassword({ password: pw, turnOn }) });
      setPw("");
      setConfirm("");
      await onSaved(turnOn);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = {
    on: {
      title: "Turn on automatic backups",
      description: BACKUP_PASSWORD_WHY,
      action: "Turn on",
    },
    now: {
      title: "Back up now",
      description: BACKUP_PASSWORD_WHY,
      action: "Back up now",
    },
    change: {
      title: "Change the backup password",
      description: "New backups are sealed with this password. Backups made before still open with the password they were made with. Ultranote can’t recover either.",
      action: "Change password",
    },
  }[shown];
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      size="md"
      title={copy.title}
      description={copy.description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!pw} loading={busy} onClick={() => void save()}>
            {copy.action}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <NewPasswordFields
          password={pw}
          confirm={confirm}
          onChange={(v) => {
            if (v.password !== undefined) setPw(v.password);
            if (v.confirm !== undefined) setConfirm(v.confirm);
          }}
          chosen={chosen}
          onEnter={() => void save()}
          label={shown === "change" ? "New backup password" : "Backup password"}
          size="lg"
          suggestFirst
        />
        {shown === "now" ? (
          <Checkbox checked={automatic} onCheckedChange={setAutomatic} label="Also back up automatically" description="Every day and when you quit. You can turn it off any time." />
        ) : null}
        {error ? (
          <Banner tone="danger" inline>
            {error}
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

function CreateBackupDialog({ open, onOpenChange, encrypted }: { open: boolean; onOpenChange: (o: boolean) => void; encrypted: boolean }) {
  const [usePw, setUsePw] = useState(!encrypted);
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const job = useJob<{ bytes: number }>();
  const [file, setFile] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUsePw(!encrypted);
      setPw("");
      setConfirm("");
      setFile(null);
      job.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const running = job.state.phase === "running";
  const done = job.state.phase === "done";
  // Rust refuses unprotected backup files of an unencrypted workspace, so a password is required there.
  const needsPw = !encrypted || usePw;
  const ready = !needsPw || !!pw;
  const chosen = useNewPassword(pw, confirm);

  const run = async () => {
    try {
      if (needsPw && !(await chosen.check())) return;
      const g = await api.file.saveGrant({ purpose: "backup", suggestedName: `Ultranote Backup ${isoDay()}.empbackup`, filters: [{ name: "Ultranote backup", extensions: ["empbackup"] }] });
      if (!g) return;
      setFile(g.displayName);
      await job.start((onEvent) => api.backup.create({ grantId: g.grantId, password: needsPw && pw ? pw : undefined, onEvent }));
      setPw("");
      setConfirm("");
    } catch (e) {
      notify.fromError(e, "Couldn’t save the backup");
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !running && onOpenChange(o)}
      dismissible={!running}
      size="md"
      title="Save a backup file"
      description={done ? undefined : "Everything in this workspace, including attachments and settings, in one file."}
      footer={
        done ? (
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={running}>
              Cancel
            </Button>
            <Button variant="primary" icon={HardDriveDownload} disabled={!ready || running} loading={running} onClick={() => void run()}>
              Save…
            </Button>
          </>
        )
      }
    >
      {running || done ? (
        <div className="flex flex-col gap-4 py-1">
          <JobProgress state={job.state} title={file ?? "Backup"} doneLabel={job.state.result ? `Saved ${formatBytes(job.state.result.bytes)}` : "Saved"} />
          {done ? <p className="st-hint">The file is protected. Keep it somewhere other than this computer.</p> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {encrypted ? (
            <>
              <div className="st-protect">
                <Lock size={14} aria-hidden /> Protected by your workspace password and recovery key.
              </div>
              <Checkbox checked={usePw} onCheckedChange={setUsePw} label="Also add a separate password" description="Useful if someone you trust will restore it." />
            </>
          ) : (
            <p className="st-hint">A backup is a file that can end up anywhere, so a password locks it. You need it only to open the file again.</p>
          )}
          {needsPw ? (
            <div className="flex flex-col gap-3">
              <NewPasswordFields
                password={pw}
                confirm={confirm}
                onChange={(v) => {
                  if (v.password !== undefined) setPw(v.password);
                  if (v.confirm !== undefined) setConfirm(v.confirm);
                }}
                chosen={chosen}
                onEnter={() => void run()}
                label="Backup password"
                size="lg"
                suggestFirst={!encrypted}
              />
            </div>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

/** Also used by first run (`fresh`: there is no workspace yet) and by the screen of one that did not open (vault/OpenFailed). */
export function RestoreDialog({ grant, onClose, fresh }: { grant: FileGrant | null; onClose: () => void; fresh?: boolean }) {
  const [mode, setMode] = useState<"password" | "recovery">("password");
  const [pw, setPw] = useState("");
  const [words, setWords] = useState("");
  const [error, setError] = useState<string | null>(null);
  const job = useJob<{ vaultId: string; pages: number }>();
  const [g, setG] = useState<FileGrant | null>(null);

  useEffect(() => {
    if (grant) {
      setG(grant);
      setPw("");
      setWords("");
      setError(null);
      setMode("password");
      job.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grant]);

  const running = job.state.phase === "running";
  const done = job.state.phase === "done";
  const list = words.trim().split(/\s+/).filter(Boolean);

  const run = async () => {
    if (!g) return;
    setError(null);
    try {
      await job.start((onEvent) => api.backup.restore({ grantId: g.grantId, password: mode === "password" && pw ? pw : undefined, recoveryWords: mode === "recovery" ? list : undefined, onEvent }));
      setPw("");
      setWords("");
    } catch (e) {
      // A wrong password keeps the chosen file (Rust redeems the grant only on success); anything else asks for it again.
      const retry = hasCode(e, "BAD_PASSWORD", "CRYPTO", "AUTH_REQUIRED");
      if (!retry) setG(null);
      setError(hasCode(e, "BAD_PASSWORD", "CRYPTO") ? "That password or recovery key doesn’t open this backup." : hasCode(e, "AUTH_REQUIRED") ? "This backup is protected. Enter its password or recovery key." : errorMessage(e));
    }
  };

  const repick = async () => {
    try {
      const [ng] = await api.file.pick({ purpose: "restore", filters: BACKUP_FILTERS, multiple: false });
      if (ng) {
        setG(ng);
        setError(null);
        job.reset();
      }
    } catch (e) {
      notify.fromError(e, "Couldn’t open the file");
    }
  };

  const openRestored = async () => {
    onClose();
    // The desktop app restarts into the restored workspace by itself.
    if (backendMode === "tauri") return;
    await Promise.all([useVault.getState().refresh(), useSettings.getState().load()]);
    await useWorkspace.getState().openDefault();
    navigate({ t: "home" }, { replace: true });
    notify.success("Opened the restored workspace");
  };

  return (
    <Dialog
      open={!!grant}
      onOpenChange={(o) => !o && !running && onClose()}
      dismissible={!running}
      size="md"
      title={fresh ? "Open a backup" : "Restore from a backup"}
      description={done ? undefined : fresh ? "Everything in it comes back, on this computer. Ultranote then restarts and opens it." : "It opens as a new workspace, and Ultranote restarts into it. This one isn’t changed: switch back any time in Backups & data."}
      footer={
        done ? (
          <Button variant="primary" onClick={() => void openRestored()}>
            {backendMode === "tauri" ? "Restarting…" : "Open restored workspace"}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={running}>
              Cancel
            </Button>
            {g ? (
              <Button variant="primary" icon={ArchiveRestore} loading={running} disabled={running || (mode === "recovery" && list.length !== 24) || (mode === "password" && !pw)} onClick={() => void run()}>
                Restore
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void repick()}>
                Choose the file again…
              </Button>
            )}
          </>
        )
      }
    >
      {running || done ? (
        <JobProgress state={job.state} title={g?.displayName ?? "Restore"} doneLabel={job.state.result ? `Restored ${job.state.result.pages} pages into a new workspace` : "Restored"} />
      ) : (
        <div className="flex flex-col gap-4">
          {g ? (
            <div className="st-file">
              <Archive size={18} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-body font-medium text-primary">{g.displayName}</div>
                <div className="text-caption text-tertiary">{formatBytes(g.size)}</div>
              </div>
            </div>
          ) : null}
          <Segmented size="sm" value={mode} onValueChange={setMode} options={[{ value: "password", label: "Password" }, { value: "recovery", label: "Recovery key" }]} aria-label="Open with" />
          {mode === "password" ? (
            <PasswordField value={pw} onChange={setPw} label="Password" size="lg" purpose="current" helper="The workspace password when the backup was made, or its backup password." onEnter={() => void run()} />
          ) : (
            <Textarea label="24 recovery words" value={words} onChange={(e) => setWords(e.currentTarget.value)} minRows={3} maxRows={5} placeholder="word1 word2 word3 …" spellCheck={false} helper={`${list.length} of 24 words`} className="st-mono" />
          )}
          {error ? (
            <Banner tone="danger" inline>
              {error}
            </Banner>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

/** "75 pages, 6 databases with 412 rows, 4 files and 12 events": what an export holds, so a gap is seen at once. */
function exportedWords(n: ExportEverythingResult["counts"]): string {
  const some = (count: number, one: string, many = `${one}s`) => (count ? `${count.toLocaleString()} ${count === 1 ? one : many}` : "");
  const list = [some(n.pages, "page"), n.databases ? `${some(n.databases, "database")} with ${some(n.rows, "row") || "no rows"}` : "", some(n.spreadsheets, "spreadsheet"), some(n.files, "file"), some(n.events, "calendar event")].filter(Boolean);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : (list[0] ?? "nothing yet");
}

function ExportEverythingDialog({ open, onOpenChange, encrypted }: { open: boolean; onOpenChange: (o: boolean) => void; encrypted: boolean }) {
  const byId = useTree((s) => s.byId);
  const [ack, setAck] = useState(false);
  const job = useJob<ExportEverythingResult>();
  const [file, setFile] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setAck(false);
      setFile(null);
      job.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  let pages = 0;
  let dbs = 0;
  let sheets = 0;
  for (const p of byId.values()) {
    if (p.deletedAt || p.flags.template) continue;
    if (p.kind === "database") dbs++;
    else if (p.kind === "sheet") sheets++;
    else pages++;
  }
  const running = job.state.phase === "running";
  const done = job.state.phase === "done";
  const run = async () => {
    try {
      // The password comes first, then the folder (docs-x-encexport). Rust checks the 5-minute window before it takes
      // the grant, so a window that runs out while the save dialog is open asks again and keeps the folder chosen.
      if (!(await ensureReauth("export everything"))) return;
      // Rust writes a new folder with this name (Markdown, CSV, Excel and calendar files plus a list that counts them).
      const g = await api.file.saveGrant({ purpose: "export", suggestedName: `Ultranote Export ${isoDay()}`, filters: [] });
      if (!g) return;
      setFile(g.displayName);
      await withReauth("export everything", () => job.start((onEvent) => api.export.everything({ grantId: g.grantId, onEvent })));
    } catch (e) {
      if (!hasCode(e, "CANCELLED")) notify.error("The export didn’t finish", { description: errorMessage(e) });
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !running && onOpenChange(o)}
      dismissible={!running}
      size="md"
      title="Export everything"
      description={done ? undefined : `${pages} ${pages === 1 ? "page" : "pages"}, ${dbs} ${dbs === 1 ? "database" : "databases"} and ${sheets} ${sheets === 1 ? "spreadsheet" : "spreadsheets"} as Markdown, CSV, Excel and calendar files in a new folder, with every attached file.`}
      footer={
        done ? (
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={running}>
              Cancel
            </Button>
            <Button variant="primary" icon={Download} disabled={(encrypted && !ack) || running} loading={running} onClick={() => void run()}>
              Export…
            </Button>
          </>
        )
      }
    >
      {running || done ? (
        <div className="flex flex-col gap-3">
          <JobProgress state={job.state} title={file ?? "Export"} onCancel={job.cancel} doneLabel={job.state.result ? `Saved ${formatBytes(job.state.result.bytes)}` : "Saved"} />
          {job.state.result ? <p className="st-hint">{`In it: ${exportedWords(job.state.result.counts)}.`}</p> : null}
        </div>
      ) : encrypted ? (
        <Checkbox checked={ack} onCheckedChange={setAck} label="I understand the export isn’t encrypted" description="Anyone with the folder can read it. You’ll confirm your password." />
      ) : (
        <p className="st-hint">The export isn’t encrypted. Keep it somewhere private.</p>
      )}
    </Dialog>
  );
}

