/**
 * Small shared state for the Google surfaces (Connections, the connect dialog, Docs and Sheets import and export):
 * the connection status, the account to use and offline mode.
 */
import { useCallback, useEffect, useState } from "react";
import { api } from "@/backend";
import type { GoogleAccount } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { useSettings } from "@/stores/settings";

export interface GoogleStatus {
  clientConfigured: boolean;
  accounts: GoogleAccount[];
  /** Accounts disconnected with their calendar events kept (still shown in Calendar until deleted). */
  kept?: { accountId: string; email: string }[];
}

/** `google_status`, loaded while `active` (a closed dialog doesn't ask). `null` until the first answer. */
export function useGoogleStatus(active = true): {
  status: GoogleStatus | null;
  refresh: () => Promise<GoogleStatus>;
} {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const refresh = useCallback(async () => {
    const s = await api.google.status().catch((): GoogleStatus => ({ clientConfigured: false, accounts: [] }));
    setStatus(s);
    return s;
  }, []);
  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);
  return { status, refresh };
}

/** The account Docs, Sheets and Calendar use: the first one that needs no reconnect, else the first. */
export function primaryAccount(status: GoogleStatus | null): GoogleAccount | null {
  if (!status?.accounts.length) return null;
  return status.accounts.find((a) => a.status === "ok") ?? status.accounts[0];
}

/** Offline mode (Settings, Privacy & security), and a way to turn it off from where it gets in the way. */
export function useOfflineMode(): {
  offline: boolean;
  turnOff: () => Promise<void>;
} {
  const offline = useSettings((s) => s.vault?.offline ?? false);
  const turnOff = useCallback(async () => {
    try {
      await api.network.setOffline({ offline: false });
      const v = useSettings.getState().vault;
      if (v) useSettings.setState({ vault: { ...v, offline: false } });
      notify.info("Offline mode is off");
    } catch (e) {
      notify.fromError(e, "Couldn’t turn off offline mode");
    }
  }, []);
  return { offline, turnOff };
}

/** Opens a link in the system browser (the desktop app never navigates its own window away). */
export function openExternal(url: string): void {
  api.open.external({ url }).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
}
