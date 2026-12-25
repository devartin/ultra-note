/**
 * The screen of a workspace that is on this computer but did not open (`VaultStatus.state = 'unavailable'`): what
 * happened in plain words, that nothing was deleted, and every way on. Never Welcome (as if nothing had ever existed)
 * and never a password field for a workspace that has no password.
 */
import { FolderOpen, RotateCcw } from "lucide-react";
import { m } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { retryOpen } from "@/app/boot";
import { api, errorMessage } from "@/backend";
import type { FileGrant, VaultOpenOptions } from "@/backend/types";
import { WindowControls } from "@/features/shell/WindowControls";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatBytes } from "@/lib/format";
import { isPhone } from "@/lib/phone";
import { isMac, isWindows } from "@/lib/platform";
import { useVault } from "@/stores/vault";
import { AlertDialog } from "@/ui/AlertDialog";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { motionOutMs } from "@/ui/motion/register";
import { AppMark } from "./AppMark";
import "./vault.css";

const RestoreDialog = lazy(() => import("@/features/settings/sections/Backups").then((mod) => ({ default: mod.RestoreDialog })));

const system = isPhone ? "Your iPhone" : isMac ? "macOS" : isWindows ? "Windows" : "Your system";
const folder = isMac ? "Show in Finder" : isWindows ? "Show in File Explorer" : "Show the files";

/** Why it did not open, and what to do, for an error code. */
export function openFailureText(code: string | undefined): { why: string; keyReset?: boolean; backups: boolean } {
  switch (code) {
    case "SCHEMA_TOO_NEW":
      return { why: "It was last used with a newer version of Ultranote. Update the app, then open it again. Your pages are safe.", backups: false };
    case "KEY_UNAVAILABLE":
      return {
        why: `${system} didn’t let Ultranote read the key that opens it. Try again, and allow access if you are asked. Your pages are safe.`,
        keyReset: true,
        backups: false,
      };
    case "MISSING":
      return { why: "The file with your pages isn’t in its folder any more. If you moved it, or the folder is still syncing, put it back and try again.", backups: true };
    case "QUOTA":
      return { why: "This computer has no free space left. Make some room, then try again. Your pages are safe.", backups: false };
    case "IO":
      return { why: "The file with your pages couldn’t be read. Another app may be using it, or the disk may be full. Nothing was deleted.", backups: true };
    default:
      return { why: "The file with your pages is damaged. Nothing was deleted: it is still on this computer, and you can go back to a backup.", backups: true };
  }
}

export default function OpenFailed() {
  const code = useVault((s) => s.status?.openError);
  const { why, keyReset, backups } = openFailureText(code);
  const [options, setOptions] = useState<VaultOpenOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [grant, setGrant] = useState<FileGrant | null>(null);
  const [confirm, setConfirm] = useState<"new" | "key" | null>(null);

  useEffect(() => {
    let alive = true;
    api.vault
      .openOptions({})
      .then((o) => alive && setOptions(o))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [code]);

  const attempt = async (what: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await what();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const retry = (resetKey: boolean) =>
    attempt(async () => {
      if ((await retryOpen(resetKey)) === "unavailable") setError("That didn’t work yet. Nothing was changed.");
    });

  const snapshots = options?.snapshots.slice(0, 3) ?? [];
  const vaults = options?.vaults ?? [];

  return (
    <m.div className="emp-stage emp-lock-stage" initial={false} exit={{ opacity: 0, transition: { duration: motionOutMs("dialog") / 1000 } }}>
      <div className="emp-stage-drag drag-region" data-tauri-drag-region />
      <WindowControls className="absolute right-0 top-0" />
      <main className="emp-openfail" aria-labelledby="openfail-title">
        <AppMark size={40} animate={false} />
        <h1 id="openfail-title" className="emp-lock-heading">
          Ultranote couldn’t open your workspace
        </h1>
        <p className="emp-lock-lede">{why}</p>
        {error ? (
          <Banner tone="danger" inline className="mt-4">
            {error}
          </Banner>
        ) : null}
        <div className="emp-openfail-actions">
          <Button variant="primary" loading={busy} onClick={() => void retry(false)} autoFocus>
            Try again
          </Button>
          {keyReset ? (
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm("key")}>
              Open without the key
            </Button>
          ) : null}
        </div>

        {backups ? (
          <section aria-labelledby="openfail-backups">
            <h2 id="openfail-backups">Go back to a backup</h2>
            <ul>
              {snapshots.map((s) => (
                <li key={s.id}>
                  <button type="button" disabled={busy} onClick={() => void attempt(async () => setGrant(await api.snapshot.grant({ id: s.id })))}>
                    <RotateCcw size={16} aria-hidden />
                    <span>{formatDateTime(s.at)}</span>
                    <small className="tabular">{formatBytes(s.bytes)}</small>
                  </button>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void attempt(async () => {
                      const [g] = await api.file.pick({ purpose: "restore", filters: [{ name: "Ultranote backup", extensions: ["empbackup", "empsnap"] }], multiple: false });
                      if (g) setGrant(g);
                    })
                  }
                >
                  <FolderOpen size={16} aria-hidden />
                  <span>Choose a backup file…</span>
                </button>
              </li>
            </ul>
          </section>
        ) : null}

        {vaults.length ? (
          <section aria-labelledby="openfail-others">
            <h2 id="openfail-others">Other workspaces on this computer</h2>
            <ul>
              {vaults.map((v) => (
                <li key={v.dir}>
                  <button type="button" disabled={busy} onClick={() => void attempt(() => api.backup.vaultOpen({ dir: v.dir }))}>
                    <FolderOpen size={16} aria-hidden />
                    <span>{v.modifiedAt ? `Last used ${formatDate(v.modifiedAt)}` : "Workspace"}</span>
                    <small>{v.encrypted ? "With a password" : v.createdDay ? `Made ${formatDate(v.createdDay)}` : ""}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <footer>
          {isPhone ? null : (
            <Button variant="link" onClick={() => void attempt(() => api.app.revealDataDir({}))}>
              {folder}
            </Button>
          )}
          <Button variant="link" onClick={() => setConfirm("new")}>
            Start a new workspace
          </Button>
        </footer>
      </main>

      <AlertDialog
        open={confirm === "key"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Open without the key?"
        description="Your pages, databases and files all stay. Saved API keys and connected accounts can’t be read any more, so you would add them again."
        confirmLabel="Open workspace"
        onConfirm={() => retry(true)}
      />
      <AlertDialog
        open={confirm === "new"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Start a new workspace?"
        description="You begin with an empty one. The workspace that didn’t open stays on this computer, and you can try it again later in Settings, under Backups."
        confirmLabel="Start new"
        onConfirm={() => useVault.getState().setPhase("onboarding")}
      />
      <Suspense fallback={null}>{grant ? <RestoreDialog grant={grant} onClose={() => setGrant(null)} /> : null}</Suspense>
    </m.div>
  );
}
