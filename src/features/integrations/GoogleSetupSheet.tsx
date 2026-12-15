/**
 * Connect Google (1.0 brief §2.4 Connections). People bring their own OAuth client: two plain sentences and a link
 * explain it, then the client ID and secret are saved (`google_set_client`) and the sign-in runs in the system browser
 * (`google_connect`, a job with real progress and Cancel). Every way it can stop is said in plain words with a next
 * step: offline mode (with a button to turn it off), no internet, consent refused, nothing heard back from the browser,
 * no browser at all (the sign-in link is offered to copy), and the password on an encrypted workspace.
 * Calendar, the Tasks setup step, Docs/Sheets import and export and Settings all open this one dialog. Settings shows
 * it as a step inside its own dialog instead (`inline`: a back link, the same content and buttons), so two dialogs
 * never stack (VIS-12).
 *
 *   <GoogleSetupSheet open={open} onOpenChange={setOpen} feature="calendar" onConnected={(a) => …} />
 *   <GoogleSetupSheet inline open onOpenChange={(o) => !o && back()} backLabel="Connections" />
 */
import { ArrowLeft, CheckCircle2, ExternalLink, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, backendMode, errorMessage, hasCode, type JobHandle } from "@/backend";
import type { GoogleAccount, GoogleFeature } from "@/backend/types";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { SecretField } from "@/ui/SecretField";
import { Spinner } from "@/ui/Spinner";
import { keyStorageNote, useKeyStorage } from "./keyStorage";
import { grantedLabel, hasScope, signInLinkOf } from "./links";
import { confirmPassword, PasswordStep, SignInLinkBox } from "./steps";
import { openExternal, primaryAccount, useGoogleStatus, useOfflineMode } from "./useGoogle";
import { useRunGuard } from "./runGuard";
import "./integrations.css";

/** Google's own guide to creating a Desktop app OAuth client, and the Cloud Console page where it is done. */
export const CLIENT_GUIDE_URL = "https://developers.google.com/workspace/guides/create-credentials#desktop-app";
export const CLIENT_CONSOLE_URL = "https://console.cloud.google.com/apis/credentials";

const PURPOSE: Record<GoogleFeature, string> = {
  calendar: "See your Google Calendar next to your tasks.",
  docs_import: "Bring Google Docs into Ultranote.",
  sheets_import: "Bring Google Sheets into Ultranote.",
  export: "Send pages and spreadsheets to Google Docs and Google Sheets.",
};

const ALLOW_LABEL: Record<GoogleFeature, string> = {
  calendar: "Allow Calendar access",
  docs_import: "Allow Docs access",
  sheets_import: "Allow Sheets access",
  export: "Allow access to Drive",
};

export interface GoogleSetupSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The feature that asked for Google: its permission is requested now (scopes are incremental). */
  feature?: GoogleFeature;
  /** Opens on the client form even when a client is saved (Settings, "Change client"). */
  changeClient?: boolean;
  /** After a successful connect (or when the account already allows `feature`). */
  onConnected?: (account: GoogleAccount) => void;
  /**
   * Render as a step inside the surface that opened it (Settings, Connections) rather than as a second dialog on top
   * of it: a back link named `backLabel`, the title, the same content, and the buttons at the foot.
   */
  inline?: boolean;
  backLabel?: string;
}

type Phase = { t: "form" } | { t: "password"; then: "save" | "connect"; error?: string } | { t: "connecting"; label: string } | { t: "done"; account: GoogleAccount } | { t: "error"; message: string };

/**
 * Runs the browser sign-in for `feature` and resolves with the account. Shared by this dialog and by import/export
 * when the account still lacks a permission.
 */
export async function connectGoogle(feature: GoogleFeature, accountId: string | undefined, onLabel: (label: string) => void, onJob?: (job: JobHandle<GoogleAccount>) => void): Promise<GoogleAccount> {
  const job = await api.google.connect({
    feature,
    accountId,
    onEvent: (e) => {
      if (e.kind === "progress" && e.label) onLabel(e.label);
    },
  });
  onJob?.(job);
  return job.result;
}

export function GoogleSetupSheet({ open, onOpenChange, feature = "calendar", changeClient = false, onConnected, inline = false, backLabel = "Back" }: GoogleSetupSheetProps) {
  const { status, refresh } = useGoogleStatus(open);
  const { offline, turnOff } = useOfflineMode();
  const storage = keyStorageNote(useKeyStorage());
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [fieldErr, setFieldErr] = useState<{
    field?: string;
    message: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editClient, setEditClient] = useState(changeClient);
  const [phase, setPhase] = useState<Phase>({ t: "form" });
  const [password, setPassword] = useState("");
  // The sign-in's job arrives only once Google is opening; Cancel works before that too (r3-x-gcancel).
  const run = useRunGuard();
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!open) return;
    setPhase({ t: "form" });
    setFieldErr(null);
    setSecret("");
    setEditClient(changeClient);
  }, [open, changeClient]);
  // The step takes the place of the section: focus moves to its heading, so it is announced and Tab goes on from there.
  useEffect(() => {
    if (open && inline) titleRef.current?.focus({ preventScroll: true });
  }, [open, inline]);

  const account = primaryAccount(status);
  const configured = !!status?.clientConfigured;
  const allowed = !!account && account.status === "ok" && hasScope(account, feature);
  const showClientForm = !!status && (!configured || editClient);

  const connect = async () => {
    const t = run.start();
    setPhase({ t: "connecting", label: "Opening Google in your browser" });
    try {
      const a = await connectGoogle(
        feature,
        account?.id,
        (label) => run.alive(t) && setPhase({ t: "connecting", label }),
        (j) => run.hold(t, j as JobHandle<unknown>),
      );
      if (!run.alive(t)) {
        // Cancelled as the sign-in finished: it went through, so the account shows as connected.
        await refresh();
        return;
      }
      await refresh();
      setPhase({ t: "done", account: a });
      onConnected?.(a);
    } catch (e) {
      if (!run.alive(t)) return;
      if (hasCode(e, "CANCELLED")) return setPhase({ t: "form" });
      // Connecting a service is a confirm-it's-you action on an encrypted workspace.
      if (hasCode(e, "REAUTH_REQUIRED")) return setPhase({ t: "password", then: "connect" });
      setPhase({
        t: "error",
        message: errorMessage(e) || "Google didn’t finish connecting. Try again.",
      });
    }
  };

  const saveAndConnect = async () => {
    setSaving(true);
    setFieldErr(null);
    try {
      await api.google.setClient({
        clientId: clientId.trim(),
        clientSecret: secret.trim() || undefined,
      });
    } catch (e) {
      setSaving(false);
      if (hasCode(e, "REAUTH_REQUIRED")) return setPhase({ t: "password", then: "save" });
      const d = (e as { details?: { field?: string } }).details;
      setFieldErr({ field: d?.field, message: errorMessage(e) });
      return;
    }
    setSecret("");
    setEditClient(false);
    await refresh();
    setSaving(false);
    if (offline) setPhase({ t: "form" });
    else await connect();
  };

  const submitPassword = async () => {
    if (phase.t !== "password" || !password) return;
    const then = phase.then;
    const why = await confirmPassword(password);
    setPassword("");
    if (why) return setPhase({ t: "password", then, error: why });
    setPhase({ t: "form" });
    if (then === "save") await saveAndConnect();
    else await connect();
  };

  const busy = phase.t === "connecting" || saving;
  const close = () => {
    run.cancel();
    onOpenChange(false);
  };
  /** Cancel while Google is opening or waiting: back to the form at once; the sign-in stops as soon as it can. */
  const cancelSignIn = () => {
    run.cancel();
    setPhase({ t: "form" });
  };

  let footer;
  if (phase.t === "password") {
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
  } else if (phase.t === "done" || (phase.t === "form" && allowed && !showClientForm)) {
    footer = (
      <Button variant="primary" onClick={close}>
        Done
      </Button>
    );
  } else if (phase.t === "connecting") {
    footer = (
      <Button variant="ghost" onClick={cancelSignIn}>
        Cancel
      </Button>
    );
  } else if (showClientForm) {
    footer = (
      <>
        <Button variant="ghost" onClick={close}>
          Not now
        </Button>
        <Button variant="primary" onClick={() => void saveAndConnect()} loading={saving} disabled={!clientId.trim() || saving}>
          {offline ? "Save" : "Save and connect"}
        </Button>
      </>
    );
  } else {
    footer = (
      <>
        <Button variant="ghost" onClick={close}>
          Not now
        </Button>
        <Button variant="primary" onClick={() => void connect()} disabled={offline || !status}>
          {phase.t === "error" ? "Try again" : account && account.status === "ok" ? ALLOW_LABEL[feature] : account ? "Reconnect" : "Connect"}
        </Button>
      </>
    );
  }

  const content = (
    <div className="ig-connect" data-phase={phase.t}>
      {backendMode === "mock" ? (
        <Banner tone="info" inline>
          Browser preview: Google is simulated here and nothing leaves this tab. The desktop app connects for real.
        </Banner>
      ) : null}
      {offline && phase.t !== "done" ? (
        <Banner
          tone="warning"
          inline
          icon={WifiOff}
          action={
            <Button size="sm" variant="secondary" onClick={() => void turnOff()}>
              Turn off offline mode
            </Button>
          }
        >
          Offline mode is on, so Ultranote can’t reach Google.
        </Banner>
      ) : null}

      {!status ? (
        <div className="flex items-center gap-2 py-4 text-body-sm text-secondary">
          <Spinner size={14} /> Checking your Google connection
        </div>
      ) : phase.t === "password" ? (
        <PasswordStep value={password} onChange={setPassword} onEnter={() => void submitPassword()} error={phase.error} />
      ) : phase.t === "done" ? (
        <div className="ig-result" role="status">
          <CheckCircle2 size={20} className="flex-none text-gain-text" aria-hidden />
          <div className="min-w-0">
            <p className="text-body font-medium text-primary">Connected as {phase.account.email || "your Google account"}</p>
            <p className="text-body-sm text-secondary">
              {feature === "calendar" ? "Your calendars sync to this device and show up in Calendar." : `Ultranote can use ${grantedLabel(phase.account) || "Google"}. Access stays on this device.`}
            </p>
          </div>
        </div>
      ) : phase.t === "connecting" && signInLinkOf(phase.label) ? (
        <SignInLinkBox url={signInLinkOf(phase.label) ?? ""} />
      ) : phase.t === "connecting" ? (
        <div className="ig-result" role="status" aria-live="polite">
          <Spinner size={16} />
          <div className="min-w-0">
            <p className="text-body font-medium text-primary">{phase.label}</p>
            <p className="text-body-sm text-secondary">Sign in to Google in your browser and allow access, then come back here.</p>
          </div>
        </div>
      ) : showClientForm ? (
        <div className="flex flex-col gap-4">
          <p className="text-body-sm text-secondary">
            Ultranote connects to Google with a sign-in client you create in your own Google Cloud account, so your data goes straight between Google and this computer. Create an OAuth client of type Desktop app there, then paste its
            client ID and secret here.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" iconRight={ExternalLink} onClick={() => openExternal(CLIENT_GUIDE_URL)}>
              How to create a client
            </Button>
            <Button size="sm" variant="ghost" iconRight={ExternalLink} onClick={() => openExternal(CLIENT_CONSOLE_URL)}>
              Open Cloud Console
            </Button>
          </div>
          <Input
            label="Client ID"
            placeholder="1234567890-abc.apps.googleusercontent.com"
            value={clientId}
            onChange={(e) => setClientId(e.currentTarget.value)}
            error={fieldErr?.field === "clientId" ? fieldErr.message : undefined}
            spellCheck={false}
            autoComplete="off"
          />
          <SecretField
            label="Client secret"
            placeholder={configured ? "Leave empty to keep the saved one" : "GOCSPX-…"}
            value={secret}
            onChange={(e) => setSecret(e.currentTarget.value)}
            error={fieldErr?.field === "clientSecret" ? fieldErr.message : undefined}
            helper={configured ? `${storage ? `${storage} ` : ""}Empty keeps the saved secret when the client ID stays the same.` : storage || undefined}
          />
          {fieldErr && fieldErr.field !== "clientId" && fieldErr.field !== "clientSecret" ? (
            <Banner tone="danger" inline>
              {fieldErr.message}
            </Banner>
          ) : null}
          {configured ? (
            <button type="button" className="ig-link self-start" onClick={() => setEditClient(false)}>
              Keep the client I saved before
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {phase.t === "error" ? (
            <Banner tone="danger" inline>
              {phase.message}
            </Banner>
          ) : null}
          {allowed && account ? (
            <div className="ig-result" role="status">
              <CheckCircle2 size={20} className="flex-none text-gain-text" aria-hidden />
              <p className="text-body text-primary">Connected as {account.email || "your Google account"}</p>
            </div>
          ) : account?.status === "reauth_required" ? (
            <p className="text-body-sm text-secondary">Google needs you to sign in to {account.email} again. Your browser opens to do that.</p>
          ) : account ? (
            <p className="text-body-sm text-secondary">
              Google opens in your browser to ask whether Ultranote may{" "}
              {feature === "calendar" ? "see your calendars" : feature === "export" ? "create files in your Drive" : feature === "docs_import" ? "read your documents" : "read your spreadsheets"}. Nothing else changes.
            </p>
          ) : (
            <p className="text-body-sm text-secondary">Google opens in your browser. Sign in, allow access, then come back here.</p>
          )}
          <button type="button" className="ig-link self-start" onClick={() => setEditClient(true)}>
            Use a different Google client
          </button>
        </div>
      )}
      <p className="text-caption text-tertiary">Ultranote asks only for what each feature needs. You can disconnect in Settings, Connections, or at myaccount.google.com.</p>
    </div>
  );

  if (inline) {
    if (!open) return null;
    return (
      <section className="ig-step" aria-labelledby="ig-step-title">
        <button type="button" className="ig-step-back" onClick={close} disabled={saving}>
          <ArrowLeft size={14} aria-hidden />
          {backLabel}
        </button>
        <header className="ig-step-head">
          <h2 ref={titleRef} id="ig-step-title" className="ig-step-title" tabIndex={-1}>
            Connect Google
          </h2>
          <p className="ig-step-desc">{PURPOSE[feature]}</p>
        </header>
        {content}
        <div className="ig-step-foot">{footer}</div>
      </section>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())} dismissible={!busy} size="md" title="Connect Google" description={PURPOSE[feature]} footer={footer}>
      {content}
    </Dialog>
  );
}

export default GoogleSetupSheet;
