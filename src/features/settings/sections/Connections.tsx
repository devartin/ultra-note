/**
 * Connections (1.0 brief §2.4): Google in one row (connect; then the account, what it may do, Import… by link, and "…" for the
 * rare things) and market data in one line. Sending a document or spreadsheet to Google is in the Export menu of its page.
 * Calendar events kept from a disconnected account have a row of their own while there are any. More options, a fold each:
 * the calendars to download and the Google client, the market data sources and their keys (EE-N06: no fallback order, rate
 * limits or terms on the first screen), and every saved key. That keys are not protected is said in sight, never folded away.
 */
import { CalendarDays, Ellipsis, FileSpreadsheet, FileText, KeyRound, ListChecks, Trash2, Unplug } from "lucide-react";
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
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { keyStorageOf } from "@/features/integrations/keyStorage";
import type { FoldId } from "../meta";
import { Block, Fold, Group, Hint, MoreOptions, Row, SectionHeader, useSettingsUi } from "../parts";

const KIND: Record<SecretInfo["kind"], string> = {
  api_key: "Key",
  oauth: "Google account",
  client: "Google client ID",
  field: "Secret",
};

const usableSources = (list: ProviderInfo[]) => list.filter((p) => p.enabled && (!p.needsKey || p.configured));
const andList = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Whether prices come in right now, in one sentence. */
function marketLine(list: ProviderInfo[] | null): string {
  if (!list) return "Checking…";
  const usable = usableSources(list);
  if (!usable.length) return "All sources are off, so prices don’t update.";
  return usable.some((p) => p.needsKey) ? "Live stock prices are on." : "Free prices are on. A key adds live stock prices.";
}

/** Opens a fold in place and brings it into view once both levels have opened (a programmatic jump never smooth-scrolls). */
function openFold(fold: FoldId, anchor: string) {
  const ui = useSettingsUi.getState();
  ui.setMore("connections", true);
  ui.setFold(fold, true);
  window.setTimeout(() => requestAnimationFrame(() => document.querySelector(`.st-pane [data-setting="${anchor}"]`)?.scrollIntoView({ block: "start", behavior: "auto" })), motionMs("sectionExpand", isReducedMotion()));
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
    if (s) returnTo.current = { row: "google", label: /^(Connect|Reconnect|Add client|Import|More)/ };
    setStep(s);
  }, []);
  const setImportKind = useCallback((k: LinkKind | null) => {
    if (k) returnTo.current = { row: "google", label: /^(Import|More)/ };
    setImportStep(k);
  }, []);
  useEffect(() => {
    const r = returnTo.current;
    if (setup || importKind || !r) return;
    returnTo.current = null;
    const row = document.querySelector(`.st-pane [data-setting="${r.row}"]`);
    const b = [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => r.label.test(x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""));
    b?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [setup, importKind]);
  const storage = keyStorageOf(vault);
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
      <SectionHeader title="Connections" />

      <Group>
        <GoogleRow status={status} onChanged={changed} onSetup={setSetup} onImport={setImportKind} />
        {(status?.kept ?? []).map((k) => (
          <KeptEventsRow key={k.accountId} kept={k} onChanged={changed} />
        ))}
        <Row id="market-data" label="Market data" description={marketLine(providers)}>
          <Button onClick={() => openFold("sources", "market-providers")}>Sources and keys</Button>
        </Row>
      </Group>
      {storage === "obfuscated" ? <Hint className="st-warn">{connectionsLine(vault)}</Hint> : null}

      <MoreOptions section="connections" hint={status && (status.clientConfigured || primaryAccount(status)) ? "calendars to download, price sources, saved keys" : "price sources, saved keys"}>
        <GoogleMore status={status} onSetup={setSetup} />
        <Fold id="sources" title="Market data sources" anchor="market-providers" summary={providers ? andList(usableSources(providers).map((p) => p.name)) || "All off" : undefined}>
          <ProvidersPanel compact onChange={() => setRev((r) => r + 1)} />
        </Fold>
        <Fold id="keys" title="Saved keys" anchor="api-keys">
          <SavedKeys key={rev} hidden={(status?.kept ?? []).map((k) => k.accountId)} onChanged={changed} />
          {storage && storage !== "obfuscated" ? <Hint className="st-after">{connectionsLine(vault)}</Hint> : null}
        </Fold>
      </MoreOptions>
    </div>
  );
}

/** Connect; then who is signed in and what Ultranote may use, Import…, and "…" for what is rarely needed. */
function GoogleRow({ status, onChanged, onSetup, onImport }: { status: ReturnType<typeof useGoogleStatus>["status"]; onChanged: () => void; onSetup: (s: SetupStep) => void; onImport: (k: LinkKind) => void }) {
  const [disconnecting, setDisconnecting] = useState<GoogleAccount | null>(null);
  if (!status) {
    return (
      <Block id="google">
        <Skeleton height={32} />
      </Block>
    );
  }
  const account = primaryAccount(status);
  // A reconnect asks again for what the account already allows, nothing new.
  const connect = () => onSetup({ feature: grantedFeature(account), changeClient: false });
  const email = account?.email || "your Google account";
  let description: string;
  let main;
  const works = !!account && account.status === "ok" && status.clientConfigured;
  if (account && !status.clientConfigured) {
    // The client was deleted under Saved keys: the account can't reach Google until it is added again.
    description = `Signed in as ${email}, but Google’s client ID was deleted, so Ultranote can’t reach Google. Add it again to keep using it.`;
    main = <Button onClick={connect}>Add client ID…</Button>;
  } else if (account && account.status !== "ok") {
    description = `${account.email || "Your Google account"} needs to sign in again.`;
    main = <Button onClick={connect}>Reconnect…</Button>;
  } else if (account) {
    const granted = grantedLabel(account);
    description = granted ? `${email}, ${granted}` : email;
    main = (
      <Menu>
        <MenuTrigger asChild>
          <Button>Import…</Button>
        </MenuTrigger>
        <MenuContent width={264} align="end">
          <ImportItems onImport={onImport} />
          <MenuSeparator />
          <MenuLabel>To send one to Google, use “Export” on its page</MenuLabel>
        </MenuContent>
      </Menu>
    );
  } else {
    description = "Your calendar beside your tasks, and Google Docs and Sheets.";
    main = <Button onClick={connect}>Connect Google…</Button>;
  }
  return (
    <>
      <Row id="google" label="Google" description={description}>
        {main}
        <Menu>
          <MenuTrigger asChild>
            <IconButton icon={Ellipsis} label="More for Google" noTooltip />
          </MenuTrigger>
          <MenuContent width={264} align="end">
            {works ? null : (
              <>
                <MenuLabel>Import from Google</MenuLabel>
                <ImportItems onImport={onImport} />
              </>
            )}
            {works && !hasScope(account, "calendar") ? (
              <MenuItem icon={CalendarDays} onSelect={() => onSetup({ feature: "calendar", changeClient: false })}>
                Allow Google Calendar…
              </MenuItem>
            ) : null}
            {works && hasScope(account, "calendar") ? (
              <MenuItem icon={ListChecks} onSelect={() => openFold("calendars", "google-calendars")}>
                Calendars to download
              </MenuItem>
            ) : null}
            {status.clientConfigured ? (
              <MenuItem icon={KeyRound} onSelect={() => onSetup({ feature: grantedFeature(account), changeClient: true })}>
                Change client ID…
              </MenuItem>
            ) : null}
            {account ? (
              <>
                <MenuSeparator />
                <MenuItem icon={Unplug} destructive onSelect={() => setDisconnecting(account)}>
                  Disconnect…
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      </Row>
      <DisconnectDialog account={disconnecting} onClose={() => setDisconnecting(null)} onDone={onChanged} />
    </>
  );
}

/** Both work by a link; without an account the import asks to connect, for that one thing only. */
function ImportItems({ onImport }: { onImport: (k: LinkKind) => void }) {
  return (
    <>
      <MenuItem icon={FileText} onSelect={() => onImport("doc")}>
        A document from a link
      </MenuItem>
      <MenuItem icon={FileSpreadsheet} onSelect={() => onImport("sheet")}>
        A spreadsheet from a link
      </MenuItem>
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

/** Calendar events kept from a disconnected account: still in Calendar, no longer updated, deleted from here. */
function KeptEventsRow({ kept, onChanged }: { kept: { accountId: string; email: string }; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Row id="google-kept" label="Saved Google Calendar events" description={`From ${kept.email || "a Google account you disconnected"}. They no longer update.`}>
      <Button onClick={() => setConfirm(true)}>Delete…</Button>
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

/** More options: the calendars to download, and the Google client ID. */
function GoogleMore({ status, onSetup }: { status: ReturnType<typeof useGoogleStatus>["status"]; onSetup: (s: SetupStep) => void }) {
  const account = primaryAccount(status);
  if (!status || (!status.clientConfigured && !account)) return null;
  return (
    <Fold id="calendars" title="Google calendars to download">
      {account && account.status === "ok" && hasScope(account, "calendar") ? <Calendars account={account} /> : null}
      <Row id="google-client" label="Google client ID" description="What you made at Google so Ultranote can connect.">
        <Button variant="ghost" onClick={() => onSetup({ feature: grantedFeature(account), changeClient: true })}>
          Change…
        </Button>
      </Row>
    </Fold>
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
    <Block id="google-calendars">
      <div className="st-cals">
        {!cals ? (
          <Skeleton height={32} />
        ) : !cals.length ? (
          <Hint>No calendars yet. They appear after the first sync.</Hint>
        ) : (
          cals.map((c) => <Checkbox key={c.id} checked={c.selected} onCheckedChange={(v) => void toggle(c.id, v)} label={c.summary} description={c.primary ? "Your main calendar" : undefined} />)
        )}
        <div className="st-cals-foot">
          <Hint>Unticked calendars are not downloaded.</Hint>
          <Button size="sm" loading={syncing} onClick={() => void syncNow()}>
            Sync now
          </Button>
        </div>
      </div>
    </Block>
  );
}

/** What deleting a saved key does, in words. */
function deleteWhat(s: SecretInfo | null): string {
  if (s?.provider === "google-client") return "Google stops working in Ultranote until you add the client ID again.";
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
    <>
      {!list ? (
        <Block>
          <Skeleton height={32} />
        </Block>
      ) : !list.filter((s) => !hidden.includes(s.id)).length ? (
        <Hint>Keys you add for market data, and your Google connection, show here.</Hint>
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
    </>
  );
}
