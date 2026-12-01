/**
 * Export to Google Docs (pages) and Google Sheets (spreadsheets and databases): SPEC §11.3 `gdocs_export`,
 * `gsheets_export`. The export runs as a job with progress and Cancel and ends with "Open in Google Docs/Sheets".
 * Exporting a page again updates the same Google Doc. Without a connected account it explains the one step to
 * connect; a missing Drive permission is asked for on the way (after the password on an encrypted workspace; when no
 * browser opens, the sign-in link is offered to copy).
 *
 * For an Export menu (the item must live inside the menu, the dialog outside it, because the menu unmounts on select):
 *
 *   const google = useGoogleExport(meta);           // in the component that renders <Menu>
 *   <MenuContent>… {google.item} …</MenuContent>     // null for kinds Google can't take
 *   {google.dialog}                                  // next to the <Menu>
 *
 * `GoogleExportPicker` is the way in from Settings, Connections: pick a document, spreadsheet or database, then the
 * same dialog.
 */
import { CheckCircle2, Database, ExternalLink, FileSpreadsheet, FileText, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, hasCode, type JobHandle } from "@/backend";
import type { GoogleExportResult, Id, PageMeta } from "@/backend/types";
import { Banner } from "@/ui/Banner";
import { Button } from "@/ui/Button";
import { useTree } from "@/stores/tree";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MenuItem } from "@/ui/Menu";
import { Progress } from "@/ui/Progress";
import { Spinner } from "@/ui/Spinner";
import { connectGoogle, GoogleSetupSheet } from "./GoogleSetupSheet";
import { hasScope, signInLinkOf } from "./links";
import { confirmPassword, needsPassword, PasswordStep, SignInLinkBox } from "./steps";
import { openExternal, primaryAccount, useGoogleStatus, useOfflineMode } from "./useGoogle";
import "./integrations.css";

/** What Google can take for a page kind: a doc goes to Google Docs; a spreadsheet or a database to Google Sheets. */
export function googleTarget(kind: PageMeta["kind"]): "docs" | "sheets" | null {
  if (kind === "doc") return "docs";
  if (kind === "sheet" || kind === "database") return "sheets";
  return null;
}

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
  const job = useRef<JobHandle<unknown> | null>(null);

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
            (label) => setPhase({ t: "running", done: 0, total: 0, label }),
            (j) => (job.current = j as JobHandle<unknown>),
          );
        } catch (e) {
          // The 5-minute password window ran out between the check and the request.
          if (hasCode(e, "REAUTH_REQUIRED")) return setPhase({ t: "password" });
          throw e;
        }
        await refresh();
      }
      setPhase({ t: "running", done: 0, total: 0, label: "Starting" });
      const onEvent = (e: { kind: string; done?: number; total?: number; label?: string }) => {
        if (e.kind === "progress")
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
      job.current = h as JobHandle<unknown>;
      const result = await h.result;
      job.current = null;
      setPhase({ t: "done", result });
    } catch (e) {
      job.current = null;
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
            ? `Add your Google Cloud client again; the next screen explains it in two sentences. Then “${title}” goes to ${app}.`
            : status.clientConfigured || account
              ? `Google opens in your browser to ask whether Ultranote may create files in your Drive. Then “${title}” goes to ${app}.`
              : `You set up Google once with your own Google Cloud client; the next screen explains it in two sentences. Then “${title}” goes to ${app}.`}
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
      <Button variant="ghost" onClick={() => void job.current?.cancel().catch(() => undefined)}>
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

/**
 * The menu item and dialog for an Export menu (see the module comment). `item` is null for kinds Google can't take.
 * The item reads "Google Docs…" / "Google Sheets…" (under an "Export" label); pass `label` where the menu's other items
 * are full sentences ("Export to Google Sheets…").
 */
export function useGoogleExport(meta: Pick<PageMeta, "id" | "kind" | "title">, opts: { viewId?: Id; label?: string } = {}): { item: ReactNode; dialog: ReactNode } {
  const [open, setOpen] = useState(false);
  const target = googleTarget(meta.kind);
  if (!target) return { item: null, dialog: null };
  return {
    item: (
      // The menu closes on select; the dialog opens after it has gone so focus lands in the dialog.
      <MenuItem icon={target === "docs" ? FileText : FileSpreadsheet} onSelect={() => window.setTimeout(() => setOpen(true), 0)}>
        {opts.label ?? (target === "docs" ? "Google Docs…" : "Google Sheets…")}
      </MenuItem>
    ),
    dialog: <GoogleExportDialog open={open} onOpenChange={setOpen} meta={meta} viewId={opts.viewId} />,
  };
}

const KIND_WORD: Record<"doc" | "sheet" | "database", string> = {
  doc: "Document",
  sheet: "Spreadsheet",
  database: "Database",
};
const KIND_ICON = {
  doc: FileText,
  sheet: FileSpreadsheet,
  database: Database,
} as const;

/** Documents, spreadsheets and databases of this workspace, most recently changed first (templates left out). */
function useExportable(query: string): PageMeta[] {
  const byId = useTree((s) => s.byId);
  return useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...byId.values()]
      .filter((p) => googleTarget(p.kind) && !p.deletedAt && !p.flags.template && !p.flags.inline && (!q || (p.title || "Untitled").toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 50);
  }, [byId, query]);
}

/** Pick a document, spreadsheet or database to send to Google, then export it (Settings, Connections). */
export function GoogleExportPicker({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<PageMeta | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const list = useExportable(query);
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        size="md"
        title="Send to Google"
        description="Documents go to Google Docs; spreadsheets and databases go to Google Sheets."
        footer={
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        }
      >
        <div className="flex flex-col gap-3" data-google-export-picker="">
          <Input icon={Search} label="Find" placeholder="Search by name" value={query} onChange={(e) => setQuery(e.currentTarget.value)} autoFocus spellCheck={false} autoComplete="off" />
          {list.length ? (
            <div className="ig-pick-list" role="list">
              {list.map((p) => {
                const kind = p.kind as "doc" | "sheet" | "database";
                const Icon = KIND_ICON[kind];
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="listitem"
                    className="ig-pick"
                    onClick={() => {
                      onOpenChange(false);
                      setPicked(p);
                      // The picker closes first so focus lands in the export dialog.
                      window.setTimeout(() => setExportOpen(true), 0);
                    }}
                  >
                    <Icon size={16} className="flex-none text-tertiary" aria-hidden />
                    <span className="min-w-0 truncate text-body-sm">{p.title || "Untitled"}</span>
                    <span className="ig-pick-kind">{KIND_WORD[kind]}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="py-3 text-body-sm text-secondary">{query.trim() ? "Nothing here has that name." : "There are no documents, spreadsheets or databases to send yet."}</p>
          )}
        </div>
      </Dialog>
      {picked ? <GoogleExportDialog open={exportOpen} onOpenChange={setExportOpen} meta={picked} /> : null}
    </>
  );
}

export default GoogleExportDialog;
