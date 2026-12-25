/** Device + vault settings storage for the mock (defaults match Rust; device appearance follows the boot cache). */
import { DEFAULT_BOOT, readBootPrefs } from '@/lib/bootPrefs';
import type { DeviceSettings, VaultSettings } from '../../types';
import type { MockCtx } from '../ctx';
import type { TableRules } from '@/features/databases/engine/tableImport';

export function defaultDeviceSettings(): DeviceSettings {
  // Seed theme/accent/motion/density/textSize from the boot cache so a reload never flips the appearance.
  let boot = DEFAULT_BOOT;
  try {
    if (typeof window !== 'undefined') boot = readBootPrefs();
  } catch {
    boot = DEFAULT_BOOT;
  }
  return {
    theme: boot.theme,
    accent: boot.accent,
    density: boot.density,
    textSize: boot.textSize,
    motion: boot.motion,
    effects: 'auto',
    contrast: 'system',
    numberColors: 'standard',
    readableFont: false,
    letterSpacing: false,
    updates: 'off',
    language: 'en',
  };
}

/** Same as Rust's `VaultSettings::default()`; the region is detected and applied by `settings_detect_region`. */
export function defaultVaultSettings(): VaultSettings {
  return {
    profileName: '',
    baseCurrency: 'USD',
    locale: 'en-US',
    timezone: 'UTC',
    weekStart: 0,
    dateFormat: 'full',
    clock: 12,
    spellcheck: true,
    typography: true,
    markdownShortcuts: true,
    stripImageLocation: true,
    remoteImages: 'ask',
    trashRetentionDays: 30,
    hideNumbersOnLaunch: false,
    blurWhenInactive: false,
    clipboardClearSeconds: 30,
    celebrations: true,
    startPage: 'home',
    snapshots: { enabled: true, keepDaily: 7, keepWeekly: 4, keepMonthly: 6 },
    marketProviders: { order: ['frankfurter', 'stooq', 'coingecko'], refreshSeconds: 60 },
    offline: false,
  };
}

export function deviceSettings(ctx: MockCtx): DeviceSettings {
  const cur = ctx.db.meta<DeviceSettings>('settings.device');
  if (cur) return cur;
  const d = defaultDeviceSettings();
  ctx.db.setMeta('settings.device', d);
  return d;
}

export function vaultSettings(ctx: MockCtx): VaultSettings {
  const cur = ctx.db.meta<VaultSettings>('settings.vault');
  if (cur) return cur;
  const d = defaultVaultSettings();
  ctx.db.setMeta('settings.vault', d);
  return d;
}

export function patchDeviceSettings(ctx: MockCtx, patch: Partial<DeviceSettings>): DeviceSettings {
  const next = { ...deviceSettings(ctx), ...patch };
  ctx.db.setMeta('settings.device', next);
  return next;
}

export function patchVaultSettings(ctx: MockCtx, patch: Partial<VaultSettings>): VaultSettings {
  const cur = vaultSettings(ctx);
  const next: VaultSettings = {
    ...cur,
    ...patch,
    snapshots: { ...cur.snapshots, ...(patch.snapshots ?? {}) },
    marketProviders: { ...cur.marketProviders, ...(patch.marketProviders ?? {}) },
  };
  ctx.db.setMeta('settings.vault', next);
  return next;
}

/** How a table's text is read in this workspace, before its columns are looked at (Rust `Store::table_rules`). */
export function mockTableRules(ctx: MockCtx): TableRules {
  const v = vaultSettings(ctx);
  let decimalComma = false;
  try {
    decimalComma = new Intl.NumberFormat(v.locale || 'en-US').formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ',';
  } catch {
    // an unknown locale: a decimal point
  }
  return { dayFirst: mockDayFirst(ctx), decimalComma, tz: v.timezone, currency: (v.baseCurrency || 'USD').toUpperCase() };
}

/** Whether "3/12/2026" is day first (3 December), as Rust's `VaultSettings::day_first`: the date format setting when
 *  it says so, otherwise the locale's region. */
export function mockDayFirst(ctx: MockCtx): boolean {
  const v = vaultSettings(ctx);
  if (v.dateFormat === 'dmy') return true;
  if (v.dateFormat === 'mdy') return false;
  try {
    const parts = new Intl.DateTimeFormat(v.locale || 'en-US', { day: 'numeric', month: 'numeric' }).formatToParts(new Date(2026, 11, 25));
    return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month');
  } catch {
    return false;
  }
}
