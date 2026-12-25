/**
 * What only the iPhone can do (IPHONE.md §5.4, SPEC §11.5). The one file that calls the phone's own commands, so a
 * different name is a change here only. A phone without a feature answers `UNSUPPORTED`; these say "not there" instead
 * of failing. In the browser preview the mock answers (`backend/mock/commands/phone.ts`).
 */
import { hasCode, listen, type FileGrant, type Id, type VaultStatus } from '@/backend';
import type { BiometricStatus, HapticKind, PhoneCommandName, PhoneCommands } from '@/backend/contract';
import { toBackendError } from '@/backend/errors';
import { getTransport } from '@/backend/runtime';

export type { BiometricStatus, HapticKind } from '@/backend/contract';

async function call<K extends PhoneCommandName>(command: K, req: PhoneCommands[K]['req']): Promise<PhoneCommands[K]['res']> {
  try {
    const t = await getTransport();
    return (await t.call(command, req as Record<string, unknown>)) as PhoneCommands[K]['res'];
  } catch (e) {
    throw toBackendError(e, command);
  }
}

/** A light touch (IPHONE.md §3): `press` the capture key and sheet stops, `tick` something ticked, `success`, `warning`. */
export function haptic(kind: HapticKind): void {
  void call('phone_haptic', { kind }).catch(() => undefined);
}

const NO_FACE: BiometricStatus = { kind: 'none', enabled: false };

export const native = {
  /** Face ID or Touch ID, and whether it opens this workspace. Never asks for a face; works while locked. */
  biometric: (): Promise<BiometricStatus> => call('vault_biometric', {}).catch(() => NO_FACE),

  /** Turn it on (needs the workspace password: `BAD_PASSWORD`, `RATE_LIMITED`) or off. */
  setBiometric: (enabled: boolean, password?: string): Promise<BiometricStatus> => call('vault_biometric_set', password === undefined ? { enabled } : { enabled, password }),

  /** Ask for a face now. Null when the person backed out; `AUTH_REQUIRED` when the password has to be typed. */
  unlockBiometric: (): Promise<VaultStatus | null> =>
    call('vault_unlock_biometric', {}).catch((e: unknown) => {
      if (hasCode(e, 'CANCELLED')) return null;
      throw e;
    }),

  /** Where `backup_create` or an export may write. When that job is done, `share(grantId)`. */
  exportGrant: (purpose: 'backup' | 'export', suggestedName: string): Promise<FileGrant> => call('phone_export_grant', { purpose, suggestedName }),

  /** The share sheet for a finished export. False when it was closed without choosing; export again to retry. */
  share: (grantId: Id): Promise<boolean> => call('phone_share', { grantId }).then((r) => r.shared),

  /** A backup was opened from AirDrop or Files. The grant is for `api.backup.restore`. */
  onOpenBackup: (fn: (grant: FileGrant) => void): (() => void) => listen('phone:open-backup', fn),
};
