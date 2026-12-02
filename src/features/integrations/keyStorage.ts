/**
 * How a key or client secret saved in Connections is kept, in the words Settings uses everywhere else (the
 * Connections header, `connectionsLine`, the security checklist's "API keys" and the About FAQ): sealed with the workspace key when
 * encryption is on; otherwise protected by this computer's keychain, or only obfuscated when there is no keychain
 * (walk-plain#3: a field never says "Stored encrypted" under a header that says keys are obfuscated).
 */
import type { VaultStatus } from "@/backend/types";
import { useVault } from "@/stores/vault";

export type KeyStorage = "encrypted" | "keychain" | "obfuscated";

export function keyStorageOf(status: Pick<VaultStatus, "encrypted" | "keychainAvailable"> | null | undefined): KeyStorage | null {
  if (!status) return null;
  if (status.encrypted) return "encrypted";
  return status.keychainAvailable ? "keychain" : "obfuscated";
}

export function useKeyStorage(): KeyStorage | null {
  return useVault((s) => keyStorageOf(s.status));
}

/** The first sentence under a key field: how the saved key is kept on this computer. Empty while it isn't known. */
export function keyStorageNote(storage: KeyStorage | null): string {
  switch (storage) {
    case "encrypted":
      return "Stored encrypted on this computer.";
    case "keychain":
      return "Protected by this computer’s keychain.";
    case "obfuscated":
      return "Obfuscated on this computer, not protected.";
    default:
      return "";
  }
}

/**
 * The About FAQ's answer on keys (review fix1-shell r2 #4: it said "always stored encrypted" on a workspace whose
 * Connections say obfuscated). While the workspace isn't known it explains all three cases.
 */
export function keyStorageFaq(storage: KeyStorage | null): string {
  switch (storage) {
    case "encrypted":
      return "API keys and account connections are sealed with your workspace key, so they work only while Ultranote is unlocked.";
    case "keychain":
      return "API keys and account connections are protected by this computer’s keychain. Turn on encryption in Privacy & security to seal them with your workspace key.";
    case "obfuscated":
      return "API keys and account connections are obfuscated on this computer, not protected: someone who can read your files could recover them. Turn on encryption in Privacy & security to protect them.";
    default:
      return "With encryption on, API keys and account connections are sealed with your workspace key. Without it, they are protected by this computer’s keychain, or only obfuscated when there is no keychain.";
  }
}
