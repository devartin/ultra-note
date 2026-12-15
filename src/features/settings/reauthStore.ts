/**
 * Re-auth ("sudo mode", §9.10) without its dialog: sensitive actions ask for the password once and stay confirmed for
 * 5 minutes. Light enough for the shell's first load (page exports ask through it); `reauth.tsx` holds the dialog.
 *
 *   if (!(await ensureReauth("view your recovery key"))) return;
 *   await withReauth("export unencrypted data", () => api.export.everything(...));
 *
 * `withReauth` also recovers when the backend answers REAUTH_REQUIRED (window expired mid-flow). Unencrypted vaults
 * need no re-auth. A `<ReauthHost/>` renders the dialog: the shell mounts one the first time it is wanted, the settings
 * dialog its own; only the most recently mounted host shows it.
 */
import { create } from "zustand";
import { hasCode } from "@/backend";
import { useVault } from "@/stores/vault";

interface ReauthState {
  pending: { reason: string; resolve: (ok: boolean) => void } | null;
  /** Mounted hosts, oldest first; the last one shows the dialog. */
  hosts: number[];
  ask(reason: string): Promise<boolean>;
  settle(ok: boolean): void;
  addHost(id: number): void;
  removeHost(id: number): void;
}

export const useReauthStore = create<ReauthState>()((set, get) => ({
  pending: null,
  hosts: [],
  ask(reason) {
    get().pending?.resolve(false);
    return new Promise<boolean>((resolve) => set({ pending: { reason, resolve } }));
  },
  settle(ok) {
    const p = get().pending;
    set({ pending: null });
    p?.resolve(ok);
  },
  addHost: (id) => set((s) => ({ hosts: [...s.hosts.filter((h) => h !== id), id] })),
  removeHost: (id) => set((s) => ({ hosts: s.hosts.filter((h) => h !== id) })),
}));

export function reauthActive(): boolean {
  return useVault.getState().reauthValid();
}

/** Resolves true when the vault is unencrypted or re-auth is (now) valid. */
export async function ensureReauth(reason: string): Promise<boolean> {
  if (!useVault.getState().status?.encrypted) return true;
  if (useVault.getState().reauthValid()) return true;
  return useReauthStore.getState().ask(reason);
}

/**
 * Confirm with a password the person has just typed in the same dialog (change password, turn off encryption), so
 * they are not asked for it a second time. Rejects with BAD_PASSWORD when it is wrong.
 */
export async function reauthWith(password: string): Promise<void> {
  const v = useVault.getState();
  if (!v.status?.encrypted || v.reauthValid()) return;
  await v.reauth(password);
}

/** Runs `fn` with re-auth, asking again once if the backend says the window expired. */
export async function withReauth<T>(reason: string, fn: () => Promise<T>): Promise<T | null> {
  if (!(await ensureReauth(reason))) return null;
  try {
    return await fn();
  } catch (e) {
    if (!hasCode(e, "REAUTH_REQUIRED")) throw e;
    const s = useVault.getState().status;
    if (s) useVault.getState().setStatus({ ...s, reauthValidUntil: undefined });
    if (!(await useReauthStore.getState().ask(reason))) return null;
    return await fn();
  }
}
