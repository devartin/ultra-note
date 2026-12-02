/**
 * The re-auth dialog ("Confirm it’s you", §9.10). The flow itself (`ensureReauth`, `withReauth`, …) lives in
 * `reauthStore.ts` and is re-exported here; any number of hosts may be mounted (the shell's, the settings dialog's)
 * and only the most recently mounted one shows the dialog.
 */
import { LockKeyhole } from "lucide-react";
import { m, useAnimationControls } from "motion/react";
import { useEffect, useState } from "react";
import { errorMessage, hasCode } from "@/backend";
import { PasswordField } from "@/features/vault/PasswordField";
import { useVault } from "@/stores/vault";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { shake } from "@/ui/motion/presets";
import { useReauthStore } from "./reauthStore";

export { ensureReauth, reauthActive, reauthWith, useReauthStore, withReauth } from "./reauthStore";

let hostSeq = 0;

/** Live "confirmed for m:ss" countdown, or null when not in sudo mode. */
export function useReauthRemaining(): number | null {
  const until = useVault((s) => (s.status?.encrypted ? (s.status.reauthValidUntil ?? null) : null));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [until]);
  if (!until || until <= now) return null;
  return until - now;
}

export function ReauthHost() {
  const [hostId] = useState(() => ++hostSeq);
  useEffect(() => {
    useReauthStore.getState().addHost(hostId);
    return () => useReauthStore.getState().removeHost(hostId);
  }, [hostId]);
  const top = useReauthStore((s) => s.hosts[s.hosts.length - 1] === hostId);
  const pending = useReauthStore((s) => (top ? s.pending : null));
  const settle = useReauthStore((s) => s.settle);
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitMs, setWaitMs] = useState(0);
  const controls = useAnimationControls();

  useEffect(() => {
    if (pending) {
      setPw("");
      setError(null);
    }
  }, [pending]);

  useEffect(() => {
    if (waitMs <= 0) return;
    const t = window.setTimeout(() => setWaitMs((w) => Math.max(0, w - 1000)), 1000);
    return () => window.clearTimeout(t);
  }, [waitMs]);

  const submit = async () => {
    if (!pw || busy || waitMs > 0) return;
    setBusy(true);
    setError(null);
    try {
      await useVault.getState().reauth(pw);
      setPw("");
      settle(true);
    } catch (e) {
      setPw("");
      if (hasCode(e, "RATE_LIMITED", "BAD_PASSWORD")) {
        const retry = (e as { details?: { retryAfterMs?: number } }).details?.retryAfterMs ?? 0;
        if (retry) setWaitMs(retry);
      }
      setError(hasCode(e, "BAD_PASSWORD") ? "Incorrect password" : errorMessage(e));
      void controls.start(shake);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!pending}
      onOpenChange={(o) => !o && !busy && settle(false)}
      size="sm"
      title="Confirm it’s you"
      description={pending ? `Enter your password to ${pending.reason}. You won’t be asked again for 5 minutes.` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => settle(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} loading={busy} disabled={!pw || waitMs > 0}>
            {waitMs > 0 ? `Try again in ${Math.ceil(waitMs / 1000)} s` : "Confirm"}
          </Button>
        </>
      }
    >
      <m.div animate={controls} className="flex flex-col gap-3">
        <div className="st-reauth-badge" aria-hidden>
          <LockKeyhole size={16} />
          Encrypted workspace
        </div>
        <PasswordField value={pw} onChange={setPw} size="lg" autoFocus purpose="current" placeholder="Password" error={error ?? undefined} onEnter={() => void submit()} aria-label="Password" />
      </m.div>
    </Dialog>
  );
}
