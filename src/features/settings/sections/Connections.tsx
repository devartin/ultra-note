/**
 * Connections (1.0 brief §2.4): one Google row (connect / connected as <email> / disconnect, with the two choices),
 * calendar events kept from a disconnected account, Google Docs and Sheets import by link (sending a document,
 * spreadsheet or database to Google is in the Export menu at the top of its page), and market data in one line. More options: the Google client, the
 * calendars to show, the market data sources and their keys (EE-N06: no fallback order, rate limits or terms on the
 * first screen), and every saved key.
 */
import { FileSpreadsheet, FileText, KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/backend";
import type { GoogleAccount, GoogleCalendarInfo, GoogleFeature, ProviderInfo, SecretInfo } from "@/backend/types";
import { GoogleImportDialog } from "@/features/integrations/GoogleImport";
import { GoogleSetupSheet } from "@/features/integrations/GoogleSetupSheet";
import { grantedFeature, grantedLabel, hasScope, type LinkKind } from "@/features/integrations/links";
import { ProvidersPanel } from "@/features/integrations/ProvidersPanel";
import { useStepBack } from "@/features/integrations/useStepBack";
import { primaryAccount, useGoogleStatus } from "@/features/integrations/useGoogle";
import { formatRelative } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useVault } from "@/stores/vault";
import { connectionsLine } from "../security/score";
import { AlertDialog } from "@/ui/AlertDialog";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Skeleton } from "@/ui/Skeleton";
import { motionMs } from "@/ui/motion/register";
import { isReducedMotion } from "@/ui/motion/useReducedEffects";
import { Block, Group, MoreOptions, Row, SectionHeader, useSettingsUi } from "../parts";

const KIND: Record<SecretInfo["kind"], string> = {
  api_key: "Key",
  oauth: "Google account",
  client: "Google client",
  field: "Secret",
};

/** Which sources give prices right now, in one sentence. */
function marketLine(list: ProviderInfo[] | null): string {
  if (!list) return "Checking…";
  const usable = list.filter((p) => p.enabled && (!p.needsKey || p.configured));
  if (!usable.length) return "All sources are off, so prices don’t update.";
  const names = usable.map((p) => (p.needsKey ? `${p.name} (your key)` : p.name));
  const joined = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return usable.some((p) => p.needsKey) ? `Prices come from ${joined}.` : `Prices come from ${joined}. Free, no key needed.`;
}

/** Connect Google and Import from Google open as a step in place of this section (VIS-12), never as a second dialog on
 * Settings; Escape and the Connections nav item go back to the section. */
type SetupStep = { feature: GoogleFeature; changeClient: boolean };

export function ConnectionsSection() {
  const vault = useVault((s) => s.status);
  const [rev, setRev] = useState(0);
  const [setup, setStep] = useState<SetupStep | null>(null);
  const [importKind, setImportStep] = useState<LinkKind | null>(null);
  useStepBack(!!setup || !!importKind, "connections");
  // Back from a step, focus returns to the button that opened it (the row it is in, then its label).
  const returnTo = useRef<{ row: string; label: RegExp } | null>(null);
  const setSetup = useCallback((s: SetupStep | null) => {
    if (s) returnTo.current = { row: s.changeClient ? "google-client" : "google", label: s.changeClient ? /^Change client/ : /Google/ };
    setStep(s);
  }, []);
  const setImportKind = useCallback((k: LinkKind | null) => {
    if (k) returnTo.current = { row: "google-docs-sheets", label: k === "doc" ? /^Import a document/ : /^Import a spreadsheet/ };
    setImportStep(k);
  }, []);
  useEffect(() => {
    const r = returnTo.current;
    if (setup || importKind || !r) return;
    returnTo.current = null;
    const row = document.querySelector(`.st-pane [data-setting="${r.row}"]`);
    const b = [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => r.label.test(x.textContent?.trim() ?? ""));
    b?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [setup, importKind]);
  const { status, refresh } = useGoogleStatus(true);
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const moreOpen = useSettingsUi((s) => !!s.more.connections);
  useEffect(() => {
    api.market
      .providers()
      .then(setProviders)
      .catch(() => setProviders([]));
  }, [rev, moreOpen]);
  const changed = () => {
    void refresh();
    setRev((r) => r + 1);
  };

  if (setup) {
    return (
      <GoogleSetupSheet
        inline
        backLabel="Connections"
        open
        onOpenChange={(o) => {
          if (o) return;
          setSetup(null);
          changed();
        }}
        feature={setup.feature}
        changeClient={setup.changeClient}
      />
    );
  }
  if (importKind) {
    return (
      <GoogleImportDialog
        inline
        backLabel="Connections"
        open
        kind={importKind}
        onOpenChange={(o) => {
          if (o) return;
          setImportKind(null);
          changed();
        }}
      />
    );
  }

  return (
    <div>
      <SectionHeader title="Connections" description={connectionsLine(vault)} />

      <Group>
        <GoogleRow status={status} onChanged={changed} onSetup={setSetup} />
        {(status?.kept ?? []).map((k) => (
          <KeptEventsRow key={k.accountId} kept={k} onChanged={changed} />
        ))}
        <DocsSheetsRow onImport={setImportKind} />
        <Row id="market-data" label="Market data" description={marketLine(providers)}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              useSettingsUi.getState().setMore("connections", true);
              // Once More options has opened (its 160ms expand, register sectionExpand), bring the sources into view
              // at once: a programmatic jump never smooth-scrolls (brief §4 C0; CRT-13).
              window.setTimeout(
                () =>
                  requestAnimationFrame(() =>
                    document.querySelector('.st-pane [data-setting="market-providers"]')?.scrollIntoView({ block: "start", behavior: "auto" }),
                  ),
                motionMs("sectionExpand", isReducedMotion()),
              );
            }}
          >
            Sources and keys
          </Button>
        </Row>
      </Group>

      <MoreOptions section="connections">
        <GoogleMore status={status} onSetup={setSetup} />
        <Group id="market-providers" title="Market data sources" description="Free sources work without a key. A free Finnhub or Tiingo key adds live stock prices, search and dividends.">
          <Block>
            <ProvidersPanel compact onChange={() => setRev((r) => r + 1)} />
          </Block>
        </Group>
        <SavedKeys key={rev} hidden={(status?.kept ?? []).map((k) => k.accountId)} onChanged={changed} />
      </MoreOptions>
    </div>
  );
}

/** Connect, connected as <email>, reconnect, disconnect. */
function GoogleRow({ status, onChanged, onSetup }: { status: ReturnType<typeof useGoogleStatus>["status"]; onChanged: () => void; onSetup: (s: SetupStep) => void }) {
  const [disconnecting, setDisconnecting] = useState<GoogleAccount | null>(null);
  if (!status) {
    return (
      <Block id="google">
        <Skeleton height={40} radius={10} />
      </Block>
    );
  }
  const account = primaryAccount(status);
  // A reconnect asks again for what the account already allows, nothing new.
  const connect = () => onSetup({ feature: grantedFeature(account), changeClient: false });
  let description: string;
  let actions;
  if (account && !status.clientConfigured) {
    // The client was deleted under Saved keys: the account can't reach Google until it is added again.
    description = `Signed in as ${account.email || "your Google account"}, but Google’s sign-in client was deleted, so Ultranote can’t reach Google. Add the client again to keep using it.`;
    actions = (
      <>
        <Button size="sm" variant="secondary" onClick={connect}>
          Add client…
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDisconnecting(account)}>
          Disconnect…
        </Button>
      </>
    );
  } else if (account) {
    const granted = grantedLabel(account);
    description = account.status === "ok" ? `Connected as ${account.email || "your Google account"}${granted ? `. Ultranote can use ${granted}.` : "."}` : `${account.email || "Your Google account"} needs to sign in again.`;
    actions = (
      <>
        {account.status !== "ok" ? (
          <Button size="sm" variant="secondary" onClick={connect}>
            Reconnect
          </Button>
        ) : null}
        <Button size="sm" variant={account.status !== "ok" ? "ghost" : "secondary"} onClick={() => setDisconnecting(account)}>
          Disconnect…
        </Button>
      </>
    );
  } else {
    description = status.clientConfigured ? "Your Google client is saved. Connect to sign in with your Google account." : "See your Google Calendar next to your tasks, and bring Google Docs and Sheets in and out of Ultranote.";
    actions = (
      <Button size="sm" variant="secondary" onClick={connect}>
        {status.clientConfigured ? "Connect" : "Connect Google…"}
      </Button>
    );
  }
  return (
    <>
      <Row id="google" label="Google" description={description}>
        <div className="flex items-center gap-2">{actions}</div>
      </Row>
      <DisconnectDialog account={disconnecting} onClose={() => setDisconnecting(null)} onDone={onChanged} />
    </>
  );
}

/**
 * Disconnect with the two choices: revoke at Google, and delete the calendar events saved here. Kept events stay in
 * Calendar, no longer updated, until they are deleted from the row that then appears here (Rust `disconnect_local`).
 */
function DisconnectDialog({ account, onClose, onDone }: { account: GoogleAccount | null; onClose: () => void; onDone: () => void }) {
  const [revoke, setRevoke] = useState(true);
  const [deleteCache, setDeleteCache] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (account) {
      setRevoke(true);
      setDeleteCache(false);
    }
  }, [account]);
  const calendar = !!account && hasScope(account, "calendar");
  const run = async () => {
    if (!account) return;
    setBusy(true);
    try {
      const keep = calendar && !deleteCache;
      await api.google.disconnect({
        accountId: account.id,
        revoke,
        deleteCache: !keep,
      });
      notify.success("Google disconnected", {
        description: keep ? "Your calendar events stay in Calendar until you delete them in Settings, Connections." : revoke ? "Ultranote was removed from your Google account too." : "Access was removed from this device.",
      });
      onClose();
      onDone();
    } catch (e) {
      notify.fromError(e, "Couldn’t disconnect Google");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!account}
      onOpenChange={(o) => !o && !busy && onClose()}
      size="sm"
      title={`Disconnect ${account?.email || "Google"}?`}
      description="Ultranote stops syncing your calendars and can’t reach your Google Docs or Sheets until you connect again. Pages and spreadsheets you imported stay."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void run()} loading={busy}>
            Disconnect
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Checkbox checked={revoke} onCheckedChange={setRevoke} label="Also remove access in your Google account" description="Ultranote leaves the list of apps that can use your Google account." />
        {calendar ? (
          <Checkbox checked={deleteCache} onCheckedChange={setDeleteCache} label="Delete the calendar events saved here" description="Otherwise they stay in Calendar, no longer updated, until you delete them in Settings, Connections." />
        ) : null}
      </div>
    </Dialog>
  );
}

/** Import a document or a spreadsheet by its link (sending one to Google is on its page: Export, Google Docs/Sheets). */
function DocsSheetsRow({ onImport: open }: { onImport: (k: LinkKind) => void }) {
  return (
    <>
      {/* Stacked: actions beside the label left it a few words wide at the 800 px minimum window. */}
      <Row id="google-docs-sheets" stacked label="Google Docs and Google Sheets" description="Bring a document or spreadsheet in by its link. To send one of yours to Google, open it and choose Export at the top.">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" icon={FileText} onClick={() => open("doc")}>
            Import a document
          </Button>
          <Button size="sm" variant="secondary" icon={FileSpreadsheet} onClick={() => open("sheet")}>
            Import a spreadsheet
          </Button>
        </div>
      </Row>
    </>
  );
}

/** Calendar events kept from a disconnected account: still in Calendar, no longer updated, deleted from here. */
function KeptEventsRow({ kept, onChanged }: { kept: { accountId: string; email: string }; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Row id="google-kept" label="Saved Google Calendar events" description={`From ${kept.email || "a Google account you disconnected"}. They show in Calendar but no longer update. Connect this Google account again to update them.`}>
      <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>
        Delete…
      </Button>
      <AlertDialog
        open={confirm}
        onOpenChange={setConfirm}
        tone="danger"
        title="Delete the saved calendar events?"
        description="They leave Calendar and search on this device. Your Google Calendar isn’t changed."
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await api.google.disconnect({
              accountId: kept.accountId,
              revoke: false,
              deleteCache: true,
            });
            notify.success("Saved calendar events deleted");
            onChanged();
          } catch (e) {
            notify.fromError(e, "Couldn’t delete the saved events");
          }
        }}
      />
    </Row>
  );
}

/** More options: the Google client and the calendars to show. */
function GoogleMore({ status, onSetup }: { status: ReturnType<typeof useGoogleStatus>["status"]; onSetup: (s: SetupStep) => void }) {
  const account = primaryAccount(status);
  if (!status || (!status.clientConfigured && !account)) return null;
  return (
    <Group id="google-more" title="Google">
      <Row id="google-client" label="Google client" description="The sign-in details you made in your Google account so Ultranote can connect to it.">
        <Button size="sm" variant="secondary" onClick={() => onSetup({ feature: grantedFeature(account), changeClient: true })}>
          Change client…
        </Button>
      </Row>
      {account && account.status === "ok" && hasScope(account, "calendar") ? <Calendars account={account} /> : null}
    </Group>
  );
}

function Calendars({ account }: { account: GoogleAccount }) {
  const [cals, setCals] = useState<GoogleCalendarInfo[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  useEffect(() => {
    api.gcal
      .calendars({ accountId: account.id })
      .then(setCals)
      .catch(() => setCals([]));
  }, [account.id]);
  const toggle = async (id: string, on: boolean) => {
    const list = cals ?? [];
    const next = list.map((c) => (c.id === id ? { ...c, selected: on } : c));
    setCals(next);
    try {
      await api.gcal.setSync({
        accountId: account.id,
        calendarIds: next.filter((c) => c.selected).map((c) => c.id),
        intervalMin: 5,
      });
    } catch (e) {
      setCals(list);
      notify.fromError(e, "Couldn’t change which calendars show");
    }
  };
  const syncNow = async () => {
    setSyncing(true);
    try {
      const r = await (await api.gcal.syncNow({ accountId: account.id })).result;
      notify.success("Google Calendar synced", {
        description: r.added ? `${r.added} new ${r.added === 1 ? "event" : "events"}.` : "Everything was up to date.",
      });
    } catch (e) {
      notify.fromError(e, "Couldn’t sync Google Calendar");
    } finally {
      setSyncing(false);
    }
  };
  return (
    <Row id="google-calendars" stacked label="Calendars to show" description="Shown in Calendar and on Home. Read-only, saved on this device.">
      <div className="flex w-full flex-col gap-1">
        {!cals ? (
          <Skeleton height={32} radius={10} />
        ) : !cals.length ? (
          <p className="text-caption text-tertiary">No calendars yet. They appear after the first sync.</p>
        ) : (
          cals.map((c) => <Checkbox key={c.id} checked={c.selected} onCheckedChange={(v) => void toggle(c.id, v)} label={c.summary} description={c.primary ? "Your main calendar" : undefined} />)
        )}
        <div>
          <Button size="sm" variant="secondary" icon={RefreshCw} loading={syncing} onClick={() => void syncNow()}>
            Sync now
          </Button>
        </div>
      </div>
    </Row>
  );
}

/** What deleting a saved key does, in words. */
function deleteWhat(s: SecretInfo | null): string {
  if (s?.provider === "google-client") return "Google stops working in Ultranote until you add the client again.";
  if (s?.provider === "google" && s.kind === "oauth") return "Ultranote disconnects from this Google account and deletes its saved calendar events.";
  return "Anything using it stops working until you add it again.";
}

/**
 * Every saved key. `hidden`: secrets shown elsewhere (kept calendar events have their own row). Deleting a Google
 * account goes through disconnect so its saved events don't stay behind; any delete refreshes the Google row.
 */
function SavedKeys({ hidden, onChanged }: { hidden: string[]; onChanged: () => void }) {
  const [list, setList] = useState<SecretInfo[] | null>(null);
  const [confirm, setConfirm] = useState<SecretInfo | null>(null);
  const load = useCallback(() => {
    api.secret
      .list()
      .then(setList)
      .catch(() => setList([]));
  }, []);
  useEffect(() => load(), [load]);
  return (
    <Group id="api-keys" title="Saved keys and connections" description="A saved key is never shown again, only its last four characters.">
      {!list ? (
        <Block>
          <Skeleton height={40} radius={10} />
        </Block>
      ) : !list.filter((s) => !hidden.includes(s.id)).length ? (
        <Row label="No keys saved" description="Keys you add for market data, and your Google connection, show here." />
      ) : (
        list
          .filter((s) => !hidden.includes(s.id))
          .map((s) => (
            <Row
              key={s.id}
              label={
                <span className="inline-flex items-center gap-2">
                  <KeyRound size={14} className="text-tertiary" aria-hidden />
                  {s.label || s.provider}
                </span>
              }
              badge={<span className="st-tag">{KIND[s.kind]}</span>}
              description={
                <>
                  {s.last4 ? <span className="st-mono">••••{s.last4} · </span> : null}
                  added {formatRelative(s.createdAt)}
                  {s.lastUsedAt ? ` · used ${formatRelative(s.lastUsedAt)}` : " · not used yet"}
                </>
              }
            >
              <IconButton icon={Trash2} label="Delete key" size="sm" variant="destructive-ghost" onClick={() => setConfirm(s)} />
            </Row>
          ))
      )}
      <AlertDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        tone="danger"
        title={`Delete “${confirm?.label || confirm?.provider}”?`}
        description={deleteWhat(confirm)}
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!confirm) return;
          try {
            if (confirm.provider === "google" && confirm.kind === "oauth")
              await api.google.disconnect({
                accountId: confirm.id,
                revoke: false,
                deleteCache: true,
              });
            else await api.secret.delete({ id: confirm.id });
            notify.success("Deleted");
            load();
            onChanged();
          } catch (e) {
            notify.fromError(e, "Couldn’t delete it");
          }
        }}
      />
    </Group>
  );
}
