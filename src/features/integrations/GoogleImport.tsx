/**
 * Import from Google Docs or Google Sheets by link (1.0 brief §2.4; SPEC §11.3 `gdocs_import`, `gsheets_import`).
 *
 * - `GoogleImportEntries`: the two entries for the shared Import dialog ("Google Docs", "Google Sheets"). It hosts its
 *   own dialog, so mounting it is one line in the pick step: `<GoogleImportEntries />`.
 * - `GoogleImportDialog`: paste a link (checked as you type, with the same rules and words as Rust), optionally make a
 *   sheet a database, run the import as a job with progress and Cancel, then open the result. Without a connected
 *   account it explains the one step to connect and opens the connect dialog; a missing permission is asked for on
 *   the way (`google_connect({ feature })`), after the password on an encrypted workspace, and when no browser opens
 *   the sign-in link is offered to copy. Settings shows it as a step inside its own dialog (`inline`: a back link, the
 *   same content and buttons, and Connect Google as the next step in place), so two dialogs never stack (VIS-12).
 */
import { ArrowLeft, CheckCircle2, FileSpreadsheet, FileText, Link2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { api, errorMessage, hasCode, type JobHandle } from "@/backend";
import type { Id, ImportedPageResult } from "@/backend/types";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { Progress } from "@/ui/Progress";
import { Spinner } from "@/ui/Spinner";
import { Switch } from "@/ui/Switch";
import { connectGoogle, GoogleSetupSheet } from "./GoogleSetupSheet";
import { useRunGuard } from "./runGuard";
import { checkGoogleLink, hasScope, signInLinkOf, type LinkKind } from "./links";
import { confirmPassword, needsPassword, PasswordStep, SignInLinkBox } from "./steps";
import { primaryAccount, useGoogleStatus, useOfflineMode } from "./useGoogle";
import "./integrations.css";

const COPY: Record<
  LinkKind,
  {
    title: string;
    what: string;
    label: string;
    placeholder: string;
    feature: "docs_import" | "sheets_import";
  }
> = {
  doc: {
    title: "Import from Google Docs",
    what: "document",
    label: "Document link",
    placeholder: "https://docs.google.com/document/d/…",
    feature: "docs_import",
  },
  sheet: {
    title: "Import from Google Sheets",
    what: "spreadsheet",
    label: "Spreadsheet link",
    placeholder: "https://docs.google.com/spreadsheets/d/…",
    feature: "sheets_import",
  },
};

type Phase = { t: "form" } | { t: "password"; error?: string } | { t: "running"; done: number; total: number; label: string } | { t: "done"; result: ImportedPageResult } | { t: "error"; message: string; permission?: boolean };

export interface GoogleImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: LinkKind;
  /** Where the new page goes (a project, an app's hub); top level when omitted. */
  parentId?: Id | null;
  /** Called with the new page after a successful import (before the person chooses Open or Done). */
  onImported?: (result: ImportedPageResult) => void;
  /** Called after Open navigates to the result (the Import dialog closes itself then). */
  onOpened?: () => void;
  /** Render as a step inside the host dialog (Settings) with a back link named `backLabel`, not as a dialog. */
  inline?: boolean;
  backLabel?: string;
}

export function GoogleImportDialog({ open, onOpenChange, kind, parentId = null, onImported, onOpened, inline = false, backLabel = "Back" }: GoogleImportDialogProps) {
  const c = COPY[kind];
  const { status, refresh } = useGoogleStatus(open);
  const { offline, turnOff } = useOfflineMode();
  const wsId = useWorkspace((s) => s.workspace?.id);
  const [url, setUrl] = useState("");
  const [touched, setTouched] = useState(false);
  const [asDatabase, setAsDatabase] = useState(false);
  const [phase, setPhase] = useState<Phase>({ t: "form" });
  const [connectOpen, setConnectOpen] = useState(false);
  const [password, setPassword] = useState("");
  // The job handle arrives only after Google opens or the request returns; Cancel works before that too (r3-x-gcancel).
  const guard = useRunGuard();
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Each opening starts empty: the last link would otherwise import the same file again with one click.
  useEffect(() => {
    if (!open) return;
    setPhase({ t: "form" });
    setTouched(false);
    setUrl("");
    setAsDatabase(false);
    setPassword("");
    setConnectOpen(false);
  }, [open, kind]);
  // As a step it takes the place of the section: focus moves to its heading, so it is announced and Tab goes on.
  useEffect(() => {
    if (open && inline && !connectOpen) titleRef.current?.focus({ preventScroll: true });
  }, [open, inline, connectOpen]);

  const account = primaryAccount(status);
  // An account is no use without the client it signs in with (deleting it under Saved keys leaves the account).
  const clientMissing = !!account && !!status && !status.clientConfigured;
  const connected = !!account && account.status === "ok" && !clientMissing;
  const linkError = useMemo(() => (url.trim() ? checkGoogleLink(url, kind) : null), [url, kind]);
  const showLinkError = touched && !!linkError;

  const run = async () => {
    setTouched(true);
    const why = checkGoogleLink(url, kind);
    if (why || !wsId || !account) return;
    const t = guard.start();
    try {
      // A permission this account hasn't given yet is asked for first (Google opens in the browser); on an encrypted
      // workspace that needs the password, asked for right here.
      if (!hasScope(account, c.feature)) {
        if (needsPassword()) return setPhase({ t: "password" });
        setPhase({
          t: "running",
          done: 0,
          total: 0,
          label: "Waiting for you to allow access in your browser",
        });
        try {
          await connectGoogle(
            c.feature,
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
            label: e.label ?? "Importing",
          });
      };
      const h =
        kind === "doc"
          ? await api.gdocs.import({
              accountId: account.id,
              url: url.trim(),
              workspaceId: wsId,
              parentId,
              onEvent,
            })
          : await api.gsheets.import({
              accountId: account.id,
              url: url.trim(),
              workspaceId: wsId,
              parentId,
              asDatabase,
              onEvent,
            });
      if (!guard.hold(t, h as JobHandle<unknown>)) return;
      const result = await h.result;
      if (!guard.alive(t)) return;
      useTree.getState().upsert([result.page]);
      setPhase({ t: "done", result });
      onImported?.(result);
    } catch (e) {
      if (!guard.alive(t)) return;
      if (hasCode(e, "CANCELLED")) return setPhase({ t: "form" });
      setPhase({
        t: "error",
        message: errorMessage(e) || "The import didn’t finish. Try again.",
        permission: hasCode(e, "AUTH_REQUIRED", "REAUTH_REQUIRED"),
      });
    }
  };

  const submitPassword = async () => {
    if (!password) return;
    const why = await confirmPassword(password);
    setPassword("");
    if (why) return setPhase({ t: "password", error: why });
    setPhase({ t: "form" });
    await run();
  };

  const running = phase.t === "running";
  const close = () => {
    if (running) return;
    onOpenChange(false);
  };

  let body;
  let footer;
  if (!status) {
    body = (
      <div className="flex items-center gap-2 py-4 text-body-sm text-secondary">
        <Spinner size={14} /> Checking your Google connection
      </div>
    );
  } else if (!connected && phase.t !== "done") {
    // Not connected: one clear step, then straight back here.
    body = (
      <div className="flex flex-col gap-3" data-google-import="connect">
        <p className="text-body text-primary">{clientMissing ? "Google’s sign-in client was deleted from this device." : account ? `Google needs you to sign in to ${account.email} again first.` : "First, connect your Google account."}</p>
        <p className="text-body-sm text-secondary">
          {clientMissing
            ? `Set Google up again; the next screen walks you through it. Then you can paste the ${c.what}’s link here.`
            : status.clientConfigured || account
              ? `Google opens in your browser to ask whether Ultranote may read the ${c.what}. Then you can paste its link here.`
              : `Connecting Google takes a one-time setup in your Google account; the next screen walks you through it. Then you can paste the ${c.what}’s link here.`}
        </p>
      </div>
    );
    footer = (
      <>
        <Button variant="ghost" onClick={close}>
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
        <Button variant="ghost" onClick={() => setPhase({ t: "form" })}>
          Back
        </Button>
        <Button variant="primary" onClick={() => void submitPassword()} disabled={!password}>
          Continue
        </Button>
      </>
    );
  } else if (phase.t === "done") {
    const { page, warnings } = phase.result;
    body = (
      <div className="flex flex-col gap-4">
        <div className="ig-result" role="status">
          <CheckCircle2 size={20} className="flex-none text-gain-text" aria-hidden />
          <p className="text-body text-primary">Imported “{page.title || "Untitled"}”.</p>
        </div>
        {warnings.length ? (
          <Banner tone="warning" inline>
            {warnings.slice(0, 4).join(" ")}
          </Banner>
        ) : null}
      </div>
    );
    footer = (
      <>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Done
        </Button>
        <Button
          variant="primary"
          autoFocus
          onClick={() => {
            onOpenChange(false);
            navigate({ t: "page", id: page.id });
            onOpened?.();
          }}
        >
          Open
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
        <Input
          label={c.label}
          icon={Link2}
          placeholder={c.placeholder}
          value={url}
          disabled={running}
          onChange={(e) => {
            setUrl(e.currentTarget.value);
            if (phase.t === "error") setPhase({ t: "form" });
          }}
          onBlur={() => setTouched(!!url.trim())}
          onKeyDown={(e) => {
            if (e.key === "Enter") void run();
          }}
          error={showLinkError ? linkError : undefined}
          helper={showLinkError ? undefined : `Open the ${c.what} in Google and copy the address from the address bar. Signed in as ${account?.email ?? "your Google account"}.`}
          spellCheck={false}
          autoComplete="off"
          autoFocus
        />
        {kind === "sheet" ? (
          <label className="ig-option">
            <span className="min-w-0 flex-1">
              <span className="block text-body-sm font-medium text-primary">Import as a database</span>
              <span className="block text-caption text-tertiary">Each row becomes an entry you can sort and filter. Only the first sheet comes across.</span>
            </span>
            <Switch checked={asDatabase} disabled={running} onCheckedChange={setAsDatabase} aria-label="Import as a database" />
          </label>
        ) : null}
        {running && signInLinkOf(phase.label) ? (
          <SignInLinkBox url={signInLinkOf(phase.label) ?? ""} />
        ) : running ? (
          <div className="flex flex-col gap-2" role="status" aria-live="polite">
            <Progress value={phase.total ? phase.done / phase.total : 0} indeterminate={!phase.total} aria-label="Import progress" />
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
          setPhase({ t: "form" });
        }}
      >
        Cancel
      </Button>
    ) : (
      <>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        {phase.t === "error" && phase.permission ? (
          <Button variant="secondary" onClick={() => setConnectOpen(true)}>
            Reconnect Google
          </Button>
        ) : null}
        <Button variant="primary" onClick={() => void run()} disabled={!url.trim() || offline}>
          {phase.t === "error" ? "Try again" : "Import"}
        </Button>
      </>
    );
  }

  const description = kind === "doc" ? "The document becomes a page in this workspace. Headings, lists, tables and links come across." : "The spreadsheet comes across with its sheets and the formulas Ultranote supports.";
  const onConnected = () => {
    setConnectOpen(false);
    setPhase({ t: "form" });
    void refresh();
  };

  if (inline) {
    if (!open) return null;
    // Connect Google is the next step in the same place; its back link returns here.
    if (connectOpen) return <GoogleSetupSheet inline open backLabel={c.title} onOpenChange={(o) => !o && setConnectOpen(false)} feature={c.feature} onConnected={onConnected} />;
    return (
      <section className="ig-step" aria-labelledby="ig-step-title">
        <button type="button" className="ig-step-back" onClick={close} disabled={running}>
          <ArrowLeft size={14} aria-hidden />
          {backLabel}
        </button>
        <header className="ig-step-head">
          <h2 ref={titleRef} id="ig-step-title" className="ig-step-title" tabIndex={-1}>
            {c.title}
          </h2>
          <p className="ig-step-desc">{description}</p>
        </header>
        <div data-google-import={kind}>{body}</div>
        <div className="ig-step-foot">{footer}</div>
      </section>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())} dismissible={!running} size="md" title={c.title} description={description} footer={footer}>
        <div data-google-import={kind}>{body}</div>
      </Dialog>
      <GoogleSetupSheet open={connectOpen} onOpenChange={setConnectOpen} feature={c.feature} onConnected={onConnected} />
    </>
  );
}

/**
 * The Import dialog's Google entries (mounted by the shared Import dialog's pick step). Opening a result closes the
 * Import dialog too.
 */
export function GoogleImportEntries({ parentId = null }: { parentId?: Id | null }) {
  const [kind, setKind] = useState<LinkKind | null>(null);
  const [last, setLast] = useState<LinkKind>("doc");
  return (
    <div className="ig-entries" data-google-entries="">
      <span className="text-caption text-tertiary">From Google</span>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={FileText}
          onClick={() => {
            setLast("doc");
            setKind("doc");
          }}
        >
          Google Docs
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon={FileSpreadsheet}
          onClick={() => {
            setLast("sheet");
            setKind("sheet");
          }}
        >
          Google Sheets
        </Button>
      </div>
      <GoogleImportDialog open={!!kind} onOpenChange={(o) => !o && setKind(null)} kind={kind ?? last} parentId={parentId} onOpened={() => useUi.getState().setImportOpen(false)} />
    </div>
  );
}

export default GoogleImportDialog;
