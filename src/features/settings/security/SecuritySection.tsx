/**
 * Privacy & security (1.0 brief §2.4): a plain status with at most one next action, then password, recovery key,
 * lock when idle and lock now (all of which come with encryption), hide numbers on launch and offline mode.
 *
 * More options, a fold each: locking and screen, encryption and checks, the security checklist, the security and request
 * logs, and what stays visible on disk; the logs load when they are opened. An unencrypted workspace is a choice: the
 * status is neutral, never red, and nothing is scored.
 */
import { CheckCircle2, Circle, Lock, LockOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { api, errorMessage } from "@/backend";
import type { AutoLock, JobEvent, KdfBenchmark, KdfInfo, VaultSettings } from "@/backend/types";
import { NetworkLog } from "@/features/integrations/NetworkLog";
import { formatRelative } from "@/lib/dates";
import { shortcutLabel } from "@/lib/platform";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useVault } from "@/stores/vault";
import { Button } from "@/ui/Button";
import { Kbd } from "@/ui/Kbd";
import { Ring } from "@/ui/Ring";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { Fold, Group, Hint, MoreOptions, Row, SectionHeader, Status } from "../parts";
import { ensureReauth } from "../reauth";
import { ChangePasswordDialog, DisableEncryptionDialog, EnableEncryptionDialog, RecoveryKeyDialog, StrengthenDialog } from "./dialogs";
import { DiskDisclosure, SecurityLog } from "./panels";
import { useChecklist, useSecurityInfo } from "./score";

const IDLE = [
  { value: "1", label: "After 1 minute" },
  { value: "5", label: "After 5 minutes" },
  { value: "15", label: "After 15 minutes" },
  { value: "30", label: "After 30 minutes" },
  { value: "60", label: "After 1 hour" },
  { value: "240", label: "After 4 hours" },
  { value: "never", label: "Never" },
];
const BLUR = [
  { value: "off", label: "Off" },
  { value: "0", label: "Right away" },
  { value: "1", label: "After 1 minute" },
  { value: "5", label: "After 5 minutes" },
];
const SESSION = [
  { value: "off", label: "No limit" },
  { value: "8", label: "After 8 hours" },
  { value: "24", label: "After 24 hours" },
  { value: "72", label: "After 3 days" },
];
const CLIP = [10, 20, 30, 60, 120];

type DialogId = "enable" | "disable" | "password" | "view" | "regen" | "strengthen" | null;

async function setAutoLock(next: AutoLock): Promise<void> {
  try {
    if (next.idleMinutes === null && !(await ensureReauth("turn off locking when idle"))) return;
    const st = await api.vault.setAutoLock(next);
    useVault.getState().setStatus(st);
  } catch (e) {
    notify.fromError(e, "Couldn’t change auto-lock");
  }
}

export function SecuritySection() {
  const status = useVault((s) => s.status);
  const vault = useSettings((s) => s.vault) as VaultSettings;
  const setVault = useSettings((s) => s.setVault);
  const [dialog, setDialog] = useState<DialogId>(null);

  useEffect(() => {
    void useVault.getState().refresh().catch(() => undefined);
    void useSecurityInfo.getState().load();
  }, []);
  // The sleep and screen-lock watchers start with the app; if they are still starting, ask again a little later (a
  // few times at most) so the switches say whether they work here (fv-ee#1).
  const checking = status?.lockTriggers?.sleep === "checking" || status?.lockTriggers?.screenLock === "checking";
  const rechecks = useRef(0);
  useEffect(() => {
    if (!checking || rechecks.current >= 3) return;
    rechecks.current += 1;
    const t = window.setTimeout(() => void useVault.getState().refresh().catch(() => undefined), 1500);
    return () => window.clearTimeout(t);
  }, [checking, status]);

  const lastCheck = useSecurityInfo((i) => i.lastIntegrity);

  if (!status) return null;
  const enc = status.encrypted;
  const a = status.autoLock;
  // A trigger this computer never reports can't lock: its switch shows off and says why (the setting is kept).
  const noSleep = status.lockTriggers?.sleep === "unavailable";
  const noScreen = status.lockTriggers?.screenLock === "unavailable";

  // One next action at most: turn on encryption, or confirm the recovery key.
  const next = !enc ? { label: "Turn on encryption", run: () => setDialog("enable") } : !status.recoveryConfirmed ? { label: "Confirm recovery key", run: () => setDialog("view") } : null;

  const locksOn = [a.onSleep && !noSleep ? "sleep" : "", a.onScreenLock && !noScreen ? "screen lock" : ""].filter(Boolean).join(" and ");
  const checked = lastCheck ? `Checked ${formatRelative(lastCheck)}` : undefined;

  return (
    <div>
      <SectionHeader title="Privacy & security" />

      <Status
        id="encryption"
        icon={enc ? Lock : LockOpen}
        title={enc ? (status.recoveryConfirmed ? "Your workspace is encrypted." : "Your workspace is encrypted. Your recovery key isn’t confirmed yet.") : "Your workspace isn’t encrypted."}
        description={enc ? "Only your password or your recovery key can open it." : "It’s stored as plain files on this computer. Encryption adds a password, a recovery key and locking."}
      >
        {next ? (
          <Button variant={enc ? "secondary" : "primary"} onClick={next.run}>
            {next.label}
          </Button>
        ) : null}
      </Status>

      <Group>
        {enc ? (
          <>
            <Row id="change-password" label="Password" description="It never leaves this computer. Nobody can reset it.">
              <Button onClick={() => setDialog("password")}>Change password…</Button>
            </Row>
            <Row id="recovery-key" label="Recovery key" description={status.recoveryConfirmed ? "24 words that open your workspace if you forget your password." : "24 words that open your workspace if you forget your password. Confirm you saved them."}>
              {!status.recoveryConfirmed ? <Button onClick={() => setDialog("view")}>View and confirm…</Button> : null}
              <Button variant={status.recoveryConfirmed ? "secondary" : "ghost"} onClick={() => setDialog("regen")}>
                Create a new key…
              </Button>
            </Row>
            <Row id="auto-lock" label="Lock when idle">
              <Select value={a.idleMinutes === null ? "never" : String(a.idleMinutes)} onValueChange={(v) => void setAutoLock({ ...a, idleMinutes: v === "never" ? null : Number(v) })} options={IDLE} aria-label="Lock when idle" className="st-control-sm" />
              <Button onClick={() => void useVault.getState().lock().catch((e) => notify.fromError(e, "Couldn’t lock"))}>
                Lock now <Kbd keys="mod+shift+l" size="xs" className="ml-1" />
              </Button>
            </Row>
          </>
        ) : null}
        <Row id="hide-numbers" label="Hide numbers on launch" description={`${shortcutLabel("mod+shift+h")} shows them.`}>
          <Switch checked={vault.hideNumbersOnLaunch} onCheckedChange={(v) => void setVault({ hideNumbersOnLaunch: v })} aria-label="Hide numbers on launch" />
        </Row>
        <OfflineRow />
      </Group>

      <MoreOptions section="security" hint="locking, checks, logs">
        <Fold id="locking" title="Locking and screen" summary={enc && locksOn ? `Locks on ${locksOn}` : undefined}>
          {enc ? (
            <>
              <Row id="lock-triggers" label="Lock when your computer sleeps" description={noSleep ? "Not available on this computer: it doesn’t tell Ultranote when it goes to sleep. Lock when idle still works." : undefined}>
                <Switch checked={a.onSleep && !noSleep} disabled={noSleep} onCheckedChange={(v) => void setAutoLock({ ...a, onSleep: v })} aria-label="Lock when your computer sleeps" />
              </Row>
              <Row id="lock-screen" label="Lock when the screen locks" description={noScreen ? "Not available on this computer: it doesn’t tell Ultranote when the screen locks. Lock when idle still works." : "Or when you switch users."}>
                <Switch checked={a.onScreenLock && !noScreen} disabled={noScreen} onCheckedChange={(v) => void setAutoLock({ ...a, onScreenLock: v })} aria-label="Lock when you lock your screen" />
              </Row>
              <Row id="lock-background" label="Lock in the background" description="While another app is in front.">
                <Select value={a.onBlurMinutes === null ? "off" : String(a.onBlurMinutes)} onValueChange={(v) => void setAutoLock({ ...a, onBlurMinutes: v === "off" ? null : Number(v) })} options={BLUR} aria-label="Lock in the background" className="st-control-sm" />
              </Row>
              <Row id="lock-session" label="Lock after a long session" description="Even while you’re working.">
                <Select value={a.maxSessionHours === null ? "off" : String(a.maxSessionHours)} onValueChange={(v) => void setAutoLock({ ...a, maxSessionHours: v === "off" ? null : Number(v) })} options={SESSION} aria-label="Longest session" className="st-control-sm" />
              </Row>
            </>
          ) : null}
          <Row id="blur-inactive" label="Blur when inactive" description="Money, Investments and Taxes always do.">
            <Switch checked={vault.blurWhenInactive} onCheckedChange={(v) => void setVault({ blurWhenInactive: v })} aria-label="Blur when inactive" />
          </Row>
          <Row id="clipboard" label="Clear copied secrets" description="Passwords, recovery words and keys you copied.">
            <Select
              value={String(vault.clipboardClearSeconds)}
              onValueChange={(v) => void setVault({ clipboardClearSeconds: Number(v) })}
              options={(CLIP.includes(vault.clipboardClearSeconds) ? CLIP : [...CLIP, vault.clipboardClearSeconds].sort((x, y) => x - y)).map((n) => ({ value: String(n), label: n >= 60 ? `After ${n / 60} min` : `After ${n} seconds` }))}
              className="st-control-sm"
              aria-label="Clear copied secrets after"
            />
          </Row>
          <Row id="remote-images" label="Images from the web" description="Loading one tells its site when you looked.">
            <Select
              value={vault.remoteImages}
              onValueChange={(v) => void setVault({ remoteImages: v })}
              options={[
                { value: "ask", label: "Ask each time" },
                { value: "allow", label: "Always load" },
                { value: "block", label: "Never load" },
              ]}
              className="st-control-sm"
              aria-label="Images from the web"
            />
          </Row>
        </Fold>

        <Fold id="checks" title="Encryption and checks" summary={checked}>
          {enc && status.kdf ? <KeyStrengthRow kdf={status.kdf} onStrengthen={() => setDialog("strengthen")} /> : null}
          <IntegrityRow />
          {enc ? (
            <Row id="encryption-off" label="Turn off encryption" description="Stores everything as plain files again.">
              <Button variant="destructive-ghost" onClick={() => setDialog("disable")}>
                Turn off…
              </Button>
            </Row>
          ) : null}
        </Fold>

        <Checklist onEnable={() => setDialog("enable")} onConfirmKey={() => setDialog("view")} />

        <Fold id="security-log" title="Security log" anchor="security-log">
          <SecurityLog />
        </Fold>

        <Fold id="request-log" title="Request log" anchor="network-log">
          <Hint>Every request Ultranote made, newest first. Addresses only, never what was in them.</Hint>
          <NetworkLog limit={1000} height={300} />
        </Fold>

        <Fold id="disk" title="What’s visible on disk" anchor="disk-visibility">
          <DiskDisclosure />
        </Fold>
      </MoreOptions>

      <EnableEncryptionDialog open={dialog === "enable"} onOpenChange={(o) => !o && setDialog(null)} />
      <DisableEncryptionDialog open={dialog === "disable"} onOpenChange={(o) => !o && setDialog(null)} />
      <ChangePasswordDialog open={dialog === "password"} onOpenChange={(o) => !o && setDialog(null)} />
      <RecoveryKeyDialog open={dialog === "view" || dialog === "regen"} mode={dialog === "regen" ? "regenerate" : "view"} onOpenChange={(o) => !o && setDialog(null)} />
      <StrengthenDialog open={dialog === "strengthen"} onOpenChange={(o) => !o && setDialog(null)} />
    </div>
  );
}

function OfflineRow() {
  const offline = useSettings((s) => s.vault?.offline ?? false);
  const [busy, setBusy] = useState(false);
  const set = async (on: boolean) => {
    setBusy(true);
    try {
      await api.network.setOffline({ offline: on });
      const v = useSettings.getState().vault;
      if (v) useSettings.setState({ vault: { ...v, offline: on } });
      notify.info(on ? "Offline mode is on" : "Offline mode is off", { description: on ? "Ultranote won’t make any network requests, including update checks." : undefined });
    } catch (e) {
      notify.fromError(e, "Couldn’t change offline mode");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row id="offline" label="Offline mode" description={offline ? "Every request is refused: Google, market data and update checks." : "Ultranote only contacts services you connect."}>
      <Switch checked={offline} disabled={busy} onCheckedChange={(v) => void set(v)} aria-label="Offline mode" />
    </Row>
  );
}

function Checklist({ onEnable, onConfirmKey }: { onEnable: () => void; onConfirmKey: () => void }) {
  const items = useChecklist();
  if (!items) return null;
  const action = (id: string) => {
    if (id === "encryption") return { label: "Turn on", run: onEnable };
    if (id === "recovery") return { label: "Confirm", run: onConfirmKey };
    if (id === "backups") return { label: "Open backups", run: () => navigate({ t: "settings", section: "data:snapshots" }, { replace: true }) };
    return null;
  };
  const enc = !!useVault.getState().status?.encrypted;
  // First what can be done now, then what is; what comes with encryption is one line, not a row of empty circles.
  const shown = [...items.filter((i) => !i.done && (enc || !i.needsEncryption)), ...items.filter((i) => i.done)];
  const todo = shown.filter((i) => !i.done).length;
  return (
    <Fold id="checklist" title="Security checklist" anchor="security-checklist" summary={todo ? `${todo} ${todo === 1 ? "suggestion" : "suggestions"}` : undefined}>
      <ul className="st-checklist">
        {shown.map((it) => {
          const act = it.done ? null : action(it.id);
          return (
            <li key={it.id} className="st-check" data-done={it.done ? "" : undefined}>
              {it.done ? <CheckCircle2 className="st-check-mark" aria-label="Done" /> : <Circle className="st-check-mark" aria-label="Suggested" />}
              <div className="min-w-0 flex-1">
                <div className="st-check-title">{it.title}</div>
                <div className="st-check-detail">{it.detail}</div>
              </div>
              {act ? (
                <Button size="sm" onClick={act.run}>
                  {act.label}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {enc ? null : <Hint className="st-after">A recovery key and locking come with encryption.</Hint>}
    </Fold>
  );
}

function KeyStrengthRow({ kdf, onStrengthen }: { kdf: KdfInfo; onStrengthen: () => void }) {
  const [bench, setBench] = useState<KdfBenchmark | null>(null);
  const [busy, setBusy] = useState(false);
  const secs = ((bench?.ms ?? kdf.estMs) / 1000).toFixed(1);
  return (
    <Row id="key-strength" label="Key strength" description={`${kdf.belowStandard ? "Lighter than today’s standard. " : ""}Unlocking takes ${secs} seconds on purpose: so does every guess.`}>
      <Button
        variant="ghost"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setBench(await api.vault.benchmarkKdf());
          } catch (e) {
            notify.fromError(e, "Couldn’t measure it");
          } finally {
            setBusy(false);
          }
        }}
      >
        Measure
      </Button>
      {kdf.belowStandard ? (
        <Button onClick={onStrengthen}>
          Strengthen
        </Button>
      ) : null}
    </Row>
  );
}

function IntegrityRow() {
  const integrity = useVault((s) => s.status?.integrity ?? "unchecked");
  const last = useSecurityInfo((s) => s.lastIntegrity);
  const [progress, setProgress] = useState<number | null>(null);
  const run = async () => {
    setProgress(0);
    try {
      const onEvent = (e: JobEvent) => {
        if (e.kind === "progress" && e.total > 0) setProgress(e.done / e.total);
      };
      const job = await api.vault.integrityCheck({ onEvent } as unknown as Parameters<typeof api.vault.integrityCheck>[0]);
      const r = await job.result;
      useSecurityInfo.getState().markIntegrity(Date.now());
      await useVault.getState().refresh();
      if (r.ok) notify.success("Nothing changed outside Ultranote");
      else notify.error("The check found problems", { description: `${r.damaged.length} damaged ${r.damaged.length === 1 ? "record" : "records"}.` });
    } catch (e) {
      notify.fromError(e, "Couldn’t run the check");
    } finally {
      setProgress(null);
    }
  };
  return (
    <Row
      id="integrity"
      label="Integrity check"
      description={progress !== null ? "Checking…" : integrity === "ok" ? `Nothing changed outside Ultranote${last ? ` · checked ${formatRelative(last)}` : ""}.` : integrity === "warning" ? "Something changed outside Ultranote." : "Checks that nothing was changed outside Ultranote."}
    >
      {progress !== null ? <Ring value={progress} size={24} aria-label="Integrity check progress" /> : null}
      {integrity === "warning" ? (
        <Button
          onClick={async () => {
            if (!(await ensureReauth("accept these changes"))) return;
            try {
              await api.vault.integrityReseal();
              await useVault.getState().refresh();
              notify.success("Changes accepted");
            } catch (e) {
              notify.error("Couldn’t accept the changes", { description: errorMessage(e) });
            }
          }}
        >
          Accept changes
        </Button>
      ) : null}
      <Button loading={progress !== null} onClick={() => void run()}>
        Run now
      </Button>
    </Row>
  );
}
