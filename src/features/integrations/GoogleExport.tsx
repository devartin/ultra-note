/**
 * Export to Google Docs (pages) and Google Sheets (spreadsheets and databases): SPEC §11.3 `gdocs_export`,
 * `gsheets_export`. The export runs as a job with progress and Cancel and ends with "Open in Google Docs/Sheets".
 * Exporting a page again updates the same Google Doc. Without a connected account it explains the one step to
 * connect; a missing Drive permission is asked for on the way (after the password on an encrypted workspace; when no
 * browser opens, the sign-in link is offered to copy).
 *
 * The way in is a page's Export menu (shell/PageActions.tsx): "Google Docs…" for a document, "Google Sheets…" for a
 * spreadsheet or a database, which opens this dialog (loaded on first use). `googleTarget` (./googleTarget.ts) says
 * which, without loading this module.
 */
import { CheckCircle2, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, errorMessage, hasCode, type JobHandle } from "@/backend";
import type { GoogleExportResult, Id, PageMeta } from "@/backend/types";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Progress } from "@/ui/Progress";
import { Spinner } from "@/ui/Spinner";
import { connectGoogle, GoogleSetupSheet } from "./GoogleSetupSheet";
import { useRunGuard } from "./runGuard";
import { googleTarget } from "./googleTarget";
import { hasScope, signInLinkOf } from "./links";
import { confirmPassword, needsPassword, PasswordStep, SignInLinkBox } from "./steps";
import { openExternal, primaryAccount, useGoogleStatus, useOfflineMode } from "./useGoogle";
import "./integrations.css";

export { googleTarget };

type Phase = { t: "ready" } | { t: "password"; error?: string } | { t: "running"; done: number; total: number; label: string } | { t: "done"; result: GoogleExportResult } | { t: "error"; message: string; permission?: boolean };

export interface GoogleExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meta: Pick<PageMeta, "id" | "kind" | "title">;
  /** A database view to export through (its filters, sorts and visible columns). */
  viewId?: Id;
}

export function GoogleExportDialog({ open, onOpenChange, meta, viewId }: GoogleExportDialogProps) {
  const target = googleTarget(meta.kind);
  const app = target === "sheets" ? "Google Sheets" : "Google Docs";
  const { status, refresh } = useGoogleStatus(open);
  const { offline, turnOff } = useOfflineMode();
  const [phase, setPhase] = useState<Phase>({ t: "ready" });
  const [connectOpen, setConnectOpen] = useState(false);
  const [password, setPassword] = useState("");
  // The job handle arrives only after Google opens or the request returns; Cancel works before that too (r3-x-gcancel).
  const guard = useRunGuard();

  useEffect(() => {
    if (!open) return;
    setPhase({ t: "ready" });
    setPassword("");
  }, [open, meta.id]);

  const account = primaryAccount(status);
  // An account is no use without the client it signs in with (deleting it under Saved keys leaves the account).
  const clientMissing = !!account && !!status && !status.clientConfigured;
  const connected = !!account && account.status === "ok" && !clientMissing;
  const title = meta.title || "Untitled";

  const run = async () => {
    if (!account || !target) return;
    const t = guard.start();
    try {
      if (!hasScope(account, "export")) {
        // On an encrypted workspace allowing a new permission needs the password, asked for right here.
        if (needsPassword()) return setPhase({ t: "password" });
        setPhase({
          t: "running",
          done: 0,
          total: 0,
          label: "Waiting for you to allow access in your browser",
        });
        try {
          await connectGoogle(
            "export",
            account.id,
            (label) => guard.alive(t) && setPhase({ t: "running", done: 0, total: 0, label }),
            (j) => guard.hold(t, j as JobHandle<unknown>),
          );
        } catch (e) {
          if (!guard.alive(t)) return;
          // The 5-minute password window ran out between the check and the request.
          if (hasCode(e, "REAUTH_REQUIRED")) return setPhase({ t: "password" });
          throw e;
        }
        await refresh();
        if (!guard.alive(t)) return;
      }
      setPhase({ t: "running", done: 0, total: 0, label: "Starting" });
      const onEvent = (e: { kind: string; done?: number; total?: number; label?: string }) => {
        if (e.kind === "progress" && guard.alive(t))
          setPhase({
            t: "running",
            done: e.done ?? 0,
            total: e.total ?? 0,
            label: e.label ?? "Exporting",
          });
      };
      const h =
        target === "docs"
          ? await api.gdocs.export({
              accountId: account.id,
              pageId: meta.id,
              onEvent,
            })
          : await api.gsheets.export({
              accountId: account.id,
              source: meta.kind === "sheet" ? { workbookId: meta.id } : { databaseId: meta.id, viewId },
              onEvent,
            });
      if (!guard.hold(t, h as JobHandle<unknown>)) return;
      const result = await h.result;
      if (!guard.alive(t)) return;
      setPhase({ t: "done", result });
    } catch (e) {
      if (!guard.alive(t)) return;
      if (hasCode(e, "CANCELLED")) return setPhase({ t: "ready" });
      setPhase({
        t: "error",
        message: errorMessage(e) || "The export didn’t finish. Try again.",
        permission: hasCode(e, "AUTH_REQUIRED", "REAUTH_REQUIRED"),
      });
    }
  };

  const submitPassword = async () => {
    if (!password) return;
    const why = await confirmPassword(password);
    setPassword("");
    if (why) return setPhase({ t: "password", error: why });
    setPhase({ t: "ready" });
    await run();
  };

  const running = phase.t === "running";
  let body: ReactNode;
  let footer: ReactNode;
  if (!status) {
    body = (
      <div className="flex items-center gap-2 py-4 text-body-sm text-secondary">
        <Spinner size={14} /> Checking your Google connection
      </div>
    );
  } else if (!connected) {
    body = (
      <div className="flex flex-col gap-3" data-google-export="connect">
        <p className="text-body text-primary">{clientMissing ? "Google’s sign-in client was deleted from this device." : account ? `Google needs you to sign in to ${account.email} again first.` : "First, connect your Google account."}</p>
        <p className="text-body-sm text-secondary">
          {clientMissing
            ? `Set Google up again; the next screen walks you through it. Then “${title}” goes to ${app}.`
            : status.clientConfigured || account
              ? `Google opens in your browser to ask whether Ultranote may create files in your Drive. Then “${title}” goes to ${app}.`
              : `Connecting Google takes a one-time setup in your Google account; the next screen walks you through it. Then “${title}” goes to ${app}.`}
        </p>
      </div>
    );
    footer = (
      <>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Not now
        </Button>
        <Button variant="primary" onClick={() => setConnectOpen(true)}>
          {clientMissing ? "Set up Google" : account ? "Reconnect Google" : "Connect Google"}
        </Button>
      </>
    );
  } else if (phase.t === "password") {
    body = <PasswordStep value={password} onChange={setPassword} onEnter={() => void submitPassword()} error={phase.error} />;
    footer = (
      <>
        <Button variant="ghost" onClick={() => setPhase({ t: "ready" })}>
          Back
        </Button>
        <Button variant="primary" onClick={() => void submitPassword()} disabled={!password}>
          Continue
        </Button>
      </>
    );
  } else if (phase.t === "done") {
    body = (
      <div className="ig-result" role="status">
        <CheckCircle2 size={20} className="flex-none text-gain-text" aria-hidden />
        <div className="min-w-0">
          <p className="text-body font-medium text-primary">
            “{title}” is in {app}.
          </p>
          <p className="text-body-sm text-secondary">{target === "docs" ? "Export again any time to update the same document." : "It’s a new spreadsheet in your Google Drive."}</p>
        </div>
      </div>
    );
    footer = (
      <>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Done
        </Button>
        <Button variant="primary" iconRight={ExternalLink} autoFocus onClick={() => openExternal(phase.result.webViewLink)}>
          Open in {app}
        </Button>
      </>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {offline ? (
          <Banner
            tone="warning"
            inline
            action={
              <Button size="sm" variant="secondary" onClick={() => void turnOff()}>
                Turn off offline mode
              </Button>
            }
          >
            Offline mode is on, so Ultranote can’t reach Google.
          </Banner>
        ) : null}
        <p className="text-body-sm text-secondary">
          {target === "docs"
            ? `“${title}” becomes a Google Doc in your Google Drive${account?.email ? ` (${account.email})` : ""}. If you exported it before, that document is updated.`
            : `“${title}” becomes a new Google Sheet in your Google Drive${account?.email ? ` (${account.email})` : ""}, ${meta.kind === "database" ? "one row per entry" : "with its formulas"}.`}
        </p>
        {running && signInLinkOf(phase.label) ? (
          <SignInLinkBox url={signInLinkOf(phase.label) ?? ""} />
        ) : running ? (
          <div className="flex flex-col gap-2" role="status" aria-live="polite">
            <Progress value={phase.total ? phase.done / phase.total : 0} indeterminate={!phase.total} aria-label="Export progress" />
            <p className="truncate text-caption text-tertiary">{phase.label}</p>
          </div>
        ) : null}
        {phase.t === "error" ? (
          <Banner tone="danger" inline>
            {phase.message}
          </Banner>
        ) : null}
      </div>
    );
    footer = running ? (
      <Button
        variant="ghost"
        onClick={() => {
          // Back at once, even while Google is still opening; the job stops as soon as it can.
          guard.cancel();
          setPhase({ t: "ready" });
        }}
      >
        Cancel
      </Button>
    ) : (
      <>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        {phase.t === "error" && phase.permission ? (
          <Button variant="secondary" onClick={() => setConnectOpen(true)}>
            Reconnect Google
          </Button>
        ) : null}
        <Button variant="primary" onClick={() => void run()} disabled={offline}>
          {phase.t === "error" ? "Try again" : "Export"}
        </Button>
      </>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !running && onOpenChange(o)} dismissible={!running} size="sm" title={`Export to ${app}`} footer={footer}>
        <div data-google-export={target ?? ""}>{body}</div>
      </Dialog>
      <GoogleSetupSheet
        open={connectOpen}
        onOpenChange={setConnectOpen}
        feature="export"
        onConnected={() => {
          setConnectOpen(false);
          void refresh();
        }}
      />
    </>
  );
}

export default GoogleExportDialog;
