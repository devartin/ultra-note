/**
 * The iPhone app's own commands (SPEC §11.5, IPHONE.md §5.4) for the browser preview (`?phone=1`):
 *   Face ID   this iPhone "has" one. It opens the workspace once it is turned on in Settings, or from the start with
 *             `&face=on` (with `&encrypted=1`, `&locked=1`). The demo never asks for a face: it just works after a beat.
 *   haptics   nothing
 *   sharing   the export grant downloads the file when it is written, which is what a browser can do; the share sheet
 *             then says it was shared
 */
import { BackendError } from '../../errors';
import type { MockCtx, MockHandlers } from '../ctx';
import { vaultRecord } from '../lib/vault';
import { handlers as vault } from './vault';

let faceOn: boolean | null = null;

const startsOn = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('face') === 'on';
const status = (ctx: MockCtx) => ({ kind: 'face' as const, enabled: (faceOn ?? startsOn()) && vaultRecord(ctx).encrypted });

export const handlers: MockHandlers = {
  vault_biometric: (_req, ctx) => status(ctx),

  vault_biometric_set: async (req, ctx) => {
    if (!req.enabled) {
      faceOn = false;
      return status(ctx);
    }
    if (!vaultRecord(ctx).encrypted) throw new BackendError('UNSUPPORTED', 'Set a password first');
    if (!req.password) throw new BackendError('INVALID', 'Enter your password', { field: 'password' });
    // Checked the way re-authentication is, wrong tries included.
    await vault.vault_reauth?.({ password: req.password }, ctx);
    faceOn = true;
    return status(ctx);
  },

  vault_unlock_biometric: async (_req, ctx) => {
    if (!status(ctx).enabled) throw new BackendError('UNSUPPORTED', 'Biometric unlock is off');
    const unlocked = await vault.vault_unlock?.({ password: vaultRecord(ctx).password ?? '' }, ctx);
    if (!unlocked) throw new BackendError('INTERNAL', 'The preview could not unlock');
    return unlocked;
  },

  phone_haptic: () => undefined,
  phone_export_grant: (req, ctx) => ctx.grants.saveGrant(req.purpose, req.suggestedName),
  phone_share: () => ({ shared: true }),
};
