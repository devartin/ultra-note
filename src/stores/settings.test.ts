/**
 * Settings store: changes made in quick succession (a theme, then an accent) are sent one at a time in that order,
 * the screen never flashes back to a state in between, and a change that fails is undone on its own.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { DeviceSettings, VaultSettings } from '@/backend/types';

type Pending = { patch: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const calls: Pending[] = [];

vi.mock('@/backend', async (orig) => {
  const real = await orig<typeof import('@/backend')>();
  const later = (patch: Record<string, unknown>) =>
    new Promise((resolve, reject) => {
      calls.push({ patch, resolve, reject });
    });
  return {
    ...real,
    api: {
      ...real.api,
      settings: {
        setDevice: ({ patch }: { patch: Record<string, unknown> }) => later(patch),
        setVault: ({ patch }: { patch: Record<string, unknown> }) => later(patch),
      },
    },
  };
});

const { useSettings } = await import('./settings');

const DEVICE = { theme: 'light', accent: 'graphite', motion: 'system', density: 'comfortable', textSize: 'm' } as DeviceSettings;
const VAULT = { profileName: 'Alex', baseCurrency: 'USD', locale: 'en-US', dateFormat: 'mdy', clock: 12, weekStart: 0 } as VaultSettings;

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('settings store', () => {
  beforeEach(() => {
    calls.length = 0;
    useSettings.setState({ device: { ...DEVICE }, vault: { ...VAULT } });
  });

  test('quick device changes go out one at a time and the newest answer wins', async () => {
    const a = useSettings.getState().setDevice({ theme: 'dark' });
    const b = useSettings.getState().setDevice({ accent: 'jade' });
    await tick();
    // The accent waits for the theme to be saved.
    expect(calls.map((c) => c.patch)).toEqual([{ theme: 'dark' }]);
    expect(useSettings.getState().device).toMatchObject({ theme: 'dark', accent: 'jade' });
    // The theme's answer (saved before the accent) must not put the old accent back on screen.
    calls[0].resolve({ ...DEVICE, theme: 'dark' });
    await tick();
    expect(useSettings.getState().device).toMatchObject({ theme: 'dark', accent: 'jade' });
    expect(calls.map((c) => c.patch)).toEqual([{ theme: 'dark' }, { accent: 'jade' }]);
    calls[1].resolve({ ...DEVICE, theme: 'dark', accent: 'jade' });
    await Promise.all([a, b]);
    expect(useSettings.getState().device).toMatchObject({ theme: 'dark', accent: 'jade' });
  });

  test('a failed change is undone without undoing the others', async () => {
    const a = useSettings.getState().setVault({ profileName: 'Robin' });
    const b = useSettings.getState().setVault({ baseCurrency: 'EUR' });
    await tick();
    calls[0].reject(new Error('disk full'));
    await tick();
    expect(useSettings.getState().vault).toMatchObject({ profileName: 'Alex', baseCurrency: 'EUR' });
    // The next change is still sent after the failed one.
    expect(calls.map((c) => c.patch)).toEqual([{ profileName: 'Robin' }, { baseCurrency: 'EUR' }]);
    calls[1].resolve({ ...VAULT, baseCurrency: 'EUR' });
    await Promise.all([a, b]);
    expect(useSettings.getState().vault).toMatchObject({ profileName: 'Alex', baseCurrency: 'EUR' });
  });
});
