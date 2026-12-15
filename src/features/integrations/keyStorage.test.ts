import { describe, expect, it } from 'vitest';
import { connectionsLine } from '@/features/settings/security/score';
import { keyStorageFaq, keyStorageNote, keyStorageOf } from './keyStorage';

describe('key fields say how keys are kept (walk-plain#3)', () => {
  it('follows the workspace: encrypted, keychain, or only obfuscated', () => {
    const enc = { encrypted: true, keychainAvailable: false };
    const chain = { encrypted: false, keychainAvailable: true };
    const plain = { encrypted: false, keychainAvailable: false };
    expect(keyStorageNote(keyStorageOf(enc))).toBe('Stored encrypted on this computer.');
    expect(keyStorageNote(keyStorageOf(chain))).toBe('Protected by this computer’s keychain.');
    expect(keyStorageNote(keyStorageOf(plain))).toBe('Obfuscated on this computer, not protected.');
    expect(keyStorageNote(keyStorageOf(null))).toBe('');
    // The field never contradicts the Connections header above it.
    expect(connectionsLine(plain)).toMatch(/obfuscated, not protected/);
    expect(keyStorageNote(keyStorageOf(plain))).not.toMatch(/encrypted/i);
    expect(connectionsLine(chain)).toMatch(/keychain/);
    expect(connectionsLine(enc)).toMatch(/stored encrypted/);
  });
});

describe('the About FAQ says how keys are kept on this workspace (review fix1-shell r2 #4)', () => {
  it('never says "encrypted" where Connections says obfuscated', () => {
    const plain = keyStorageFaq(keyStorageOf({ encrypted: false, keychainAvailable: false }));
    expect(plain).toMatch(/obfuscated on this computer, not protected/);
    expect(plain).not.toMatch(/always|stored encrypted/i);
    expect(keyStorageFaq(keyStorageOf({ encrypted: false, keychainAvailable: true }))).toMatch(/keychain/);
    expect(keyStorageFaq(keyStorageOf({ encrypted: true, keychainAvailable: false }))).toMatch(/sealed with your workspace key, so they work only while Ultranote is unlocked/);
    // Not known yet: all three cases, none promised.
    expect(keyStorageFaq(null)).toMatch(/With encryption on, .* only obfuscated when there is no keychain/);
  });
});
