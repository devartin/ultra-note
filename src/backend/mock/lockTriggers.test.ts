/**
 * The browser mock can show every lock-trigger state Rust reports (`vault_status.lockTriggers`, r3-sh-mocklock):
 * `?locktriggers=unavailable|sleep|screen|checking`; without the flag both signals are heard, as on a desktop with them.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import { parseLockTriggers, parseMockOptions } from './options';

describe('mock lock triggers', () => {
  it('reads the URL flag, defaulting to both heard', () => {
    expect(parseMockOptions('?seed=demo').lockTriggers).toEqual({ sleep: 'available', screenLock: 'available' });
    expect(parseMockOptions('?locktriggers=unavailable').lockTriggers).toEqual({ sleep: 'unavailable', screenLock: 'unavailable' });
    expect(parseMockOptions('?locktriggers=sleep').lockTriggers).toEqual({ sleep: 'available', screenLock: 'unavailable' });
    expect(parseMockOptions('?locktriggers=screen').lockTriggers).toEqual({ sleep: 'unavailable', screenLock: 'available' });
    expect(parseMockOptions('?locktriggers=checking').lockTriggers).toEqual({ sleep: 'checking', screenLock: 'checking' });
    expect(parseLockTriggers('nonsense')).toEqual({ sleep: 'available', screenLock: 'available' });
  });

  it('vault_status reports what the flag says, and keeps the person’s auto-lock choices as they are', async () => {
    const { api } = await mockApi({ encrypted: true, lockTriggers: parseLockTriggers('unavailable') });
    const status = await api.vault.status({});
    expect(status.lockTriggers).toEqual({ sleep: 'unavailable', screenLock: 'unavailable' });
    expect(status.autoLock.onSleep).toBe(true);
    const plain = await (await mockApi({})).api.vault.status({});
    expect(plain.lockTriggers).toEqual({ sleep: 'available', screenLock: 'available' });
  });
});
