/**
 * Moving a workspace between the Mac and this iPhone (IPHONE.md §6.1). There is no sync: one encrypted `.empbackup` file
 * carries the whole workspace, and what arrives opens as a new workspace beside the one that is here. The words people
 * read about that are in this file, so the send and the bring sheet cannot drift apart.
 */
import { api, backendMode, errorMessage, hasCode } from '@/backend';
import { enterShell, resetSessionStores } from '@/app/boot';
import type { FileGrant, Id, VaultDirInfo } from '@/backend/types';
import { writeLockIdentity } from '@/features/vault/identity';
import { formatDate, formatTime, isoDay } from '@/lib/dates';
import { PHONE_PREVIEW } from '@/lib/phone';
import { useSettings } from '@/stores/settings';
import { useVault } from '@/stores/vault';
import { native } from '../native';
import { phoneKv } from '../nav/bridge';

/** Said before a copy is made or brought in, and nowhere else. */
export const TWO_COPIES = 'This copies your whole workspace. After that, the two copies change separately. Work on one device at a time, then send it back.';

/** A backup password is as long as a workspace password (Rust enforces the same). */
export const BACKUP_PASSWORD_MIN = 10;

const FILTERS = [{ name: 'Ultranote backups', extensions: ['empbackup', 'empsnap'] }];

export const backupFileName = (day: string = isoDay()): string => `Ultranote Backup ${day}.empbackup`;

/** Where the backup is written before it is shared. The real backend in a browser has no share sheet: it asks where. */
export async function sendGrant(): Promise<{ grantId: Id; share: boolean } | null> {
  const name = backupFileName();
  try {
    return { grantId: (await native.exportGrant('backup', name)).grantId, share: true };
  } catch (e) {
    // The bridge to the real backend (a preview) refuses the phone's own commands in its own words.
    if (!hasCode(e, 'UNSUPPORTED') && !PHONE_PREVIEW) throw e;
    const g = await api.file.saveGrant({ purpose: 'backup', suggestedName: name, filters: [{ name: 'Ultranote backup', extensions: ['empbackup'] }] });
    return g ? { grantId: g.grantId, share: false } : null;
  }
}

export async function pickBackup(): Promise<FileGrant | null> {
  const [g] = await api.file.pick({ purpose: 'restore', filters: FILTERS, multiple: false });
  return g ?? null;
}

/** Automatic backups keep their attachments in a folder beside the file, which a phone never gets to see. */
export const isAutomaticBackup = (name: string): boolean => /\.empsnap$/i.test(name.trim());

export const AUTOMATIC_BACKUP = 'This is one of your Mac’s automatic backups, and its attachments are in another folder. On your Mac, save a backup file and send that.';

export type BringProblem = { kind: 'secret' | 'file'; text: string };

/** What went wrong, in one sentence, and whether the file is still good for another try. */
export function bringProblem(e: unknown, with_: 'password' | 'words'): BringProblem {
  if (hasCode(e, 'BAD_PASSWORD', 'CRYPTO')) {
    return { kind: 'secret', text: with_ === 'words' ? 'Those words don’t open this backup. Check their order and spelling.' : 'That password doesn’t open this backup. Use the one it had when the backup was made.' };
  }
  if (hasCode(e, 'AUTH_REQUIRED')) return { kind: 'secret', text: 'This backup needs its password.' };
  if (hasCode(e, 'RATE_LIMITED')) return { kind: 'secret', text: 'Too many tries. Wait a moment, then try again.' };
  if (hasCode(e, 'SCHEMA_TOO_NEW')) return { kind: 'file', text: 'This backup comes from a newer Ultranote. Update Ultranote on this iPhone, then try again.' };
  if (hasCode(e, 'INTEGRITY')) return { kind: 'file', text: 'This file is damaged, so nothing was brought over. Save a new backup file on your Mac.' };
  if (hasCode(e, 'INVALID')) return { kind: 'file', text: 'This isn’t an Ultranote backup file. Choose the one that ends in .empbackup.' };
  const m = errorMessage(e);
  return { kind: 'file', text: m ? `${m[0].toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? '' : '.'}` : 'That did not work. Nothing was changed.' };
}

/**
 * The workspace that opens next is another one. On the phone Rust swaps it in the same process and loads the page again;
 * the browser preview has no second workspace, so it starts the app over by hand.
 */
export async function openArrived(): Promise<void> {
  // The lock screen shows the name of the workspace that was open last; it is not this one's.
  writeLockIdentity(null);
  if (backendMode === 'tauri') {
    window.setTimeout(() => window.location.reload(), RELOAD_FALLBACK_MS);
    return;
  }
  useVault.getState().setPhase('booting');
  resetSessionStores();
  await Promise.all([useVault.getState().refresh(), useSettings.getState().load()]);
  await enterShell({ route: { t: 'home' } });
}

/** How long the page waits for Rust to load it afresh before it does that itself. */
const RELOAD_FALLBACK_MS = 10_000;

/** "Dec 24, 2:02 PM" */
export const when = (at: number): string => `${formatDate(at)}, ${formatTime(at)}`;

const LAST_SENT = 'lastSent';

export async function lastSent(): Promise<number | null> {
  const v = await phoneKv.get(LAST_SENT).catch(() => null);
  const at = (v as { at?: unknown } | null)?.at;
  return typeof at === 'number' ? at : null;
}

export const markSent = (at: number = Date.now()): Promise<void> => phoneKv.set(LAST_SENT, { at }).catch(() => undefined);

/** The one quiet line under the two keys: whichever happened last. */
export function movedLine(sentAt: number | null, vaults: readonly VaultDirInfo[]): string | null {
  const arrived = vaults.find((v) => v.current)?.restoredAt ?? null;
  if (sentAt && sentAt > (arrived ?? 0)) return `Last sent ${when(sentAt)}`;
  return arrived ? `This workspace was brought here ${when(arrived)}` : null;
}

/** Names are inside each workspace, which may be encrypted; from outside they differ by when they came. */
export function vaultTitle(v: VaultDirInfo): string {
  if (v.restoredAt) return `Brought here ${formatDate(v.restoredAt)}`;
  if (!v.createdDay) return 'Workspace';
  const [y, m, d] = v.createdDay.split('-').map(Number);
  return `Made ${formatDate(new Date(y, m - 1, d))}`;
}
