/**
 * Settings (1.0 brief §2.4): section ids and aliases, deep links into More options, and the browser mock matching
 * Rust for region detection, validation, backup passwords and update checks.
 */
import { describe, expect, test } from 'vitest';
import { normalizeLocale, regionFormats } from '@/backend/mock/lib/region';
import { expectCode, mockApi } from '@/test/helpers';
import { FOLD_TITLES, landingFor, placeOf, resolveSection, resolveTarget, SECTIONS, SETTING_ENTRIES, settingAvailable } from './meta';

describe('settings sections', () => {
  test('five sections and About at the foot', () => {
    expect(SECTIONS.filter((s) => !s.foot).map((s) => s.title)).toEqual(['General', 'Appearance', 'Privacy & security', 'Backups & data', 'Connections']);
    expect(SECTIONS.filter((s) => s.foot).map((s) => s.id)).toEqual(['about']);
  });

  test('old section ids still resolve', () => {
    expect(resolveSection('privacy')).toBe('security');
    expect(resolveSection('network')).toBe('security');
    expect(resolveSection('backups')).toBe('data');
    expect(resolveSection('import')).toBe('data');
    expect(resolveSection('advanced')).toBe('data');
    expect(resolveSection('integrations')).toBe('connections');
    expect(resolveSection('market-data')).toBe('connections');
    expect(resolveSection('editor')).toBe('appearance');
    expect(resolveSection('nonsense')).toBe('general');
  });

  test('deep links open More options for rows that live there', () => {
    expect(resolveTarget('appearance:density')).toMatchObject({ section: 'appearance', anchor: 'density', more: true });
    expect(resolveTarget('general:timezone')).toMatchObject({ section: 'general', anchor: 'timezone', more: true });
    // A pre-1.0 link to a row in another section lands on the row's new home.
    expect(resolveTarget('privacy:network-log')).toMatchObject({ section: 'security', anchor: 'network-log', more: true });
    expect(resolveTarget('backups:snapshots')).toMatchObject({ section: 'data', anchor: 'snapshots', more: false });
    expect(resolveTarget('security:security-score').anchor).toBe('security-checklist');
    // A bare row id finds its section.
    expect(resolveTarget('timezone')).toMatchObject({ section: 'general', anchor: 'timezone' });
    expect(resolveTarget('shortcuts').shortcuts).toBe(true);
  });

  test('a setting inside a fold says so, opens it, and every fold has something in it', () => {
    // Full width and Small text are rows of their own now: their old aliases would hide them.
    for (const id of ['full-width', 'small-text']) expect(resolveTarget(`appearance:${id}`)).toMatchObject({ anchor: id, more: true, fold: 'new-pages' });
    expect(resolveTarget('data:trash-retention')).toMatchObject({ anchor: 'trash-retention', more: true, fold: 'trash' });
    // About has no More options: its folds stand in the section itself.
    expect(resolveTarget('about:licences')).toMatchObject({ section: 'about', more: false, fold: 'licences' });
    const log = SETTING_ENTRIES.find((e) => e.id === 'network-log');
    expect(log && placeOf(log)).toBe('Privacy & security, Request log');
    const used = new Set(SETTING_ENTRIES.map((e) => e.fold).filter(Boolean));
    expect(Object.keys(FOLD_TITLES).filter((f) => !used.has(f as never))).toEqual([]);
  });

  test('every entry names a real section and ids are unique', () => {
    const ids = new Set<string>();
    for (const e of SETTING_ENTRIES) {
      expect(SECTIONS.some((s) => s.id === e.section), e.id).toBe(true);
      expect(ids.has(e.id), e.id).toBe(false);
      ids.add(e.id);
    }
    // The removed glass / effects / image-location controls are gone from search.
    for (const gone of ['transparency', 'effects', 'image-location']) expect(ids.has(gone)).toBe(false);
  });

  test('rows that come with encryption land on the Encryption status when it is off', () => {
    const needs = SETTING_ENTRIES.filter((e) => e.needs === 'encryption').map((e) => e.id);
    expect(needs.sort()).toEqual(['auto-lock', 'change-password', 'encryption-off', 'key-strength', 'lock-background', 'lock-screen', 'lock-session', 'lock-triggers', 'recovery-key']);
    const autoLock = resolveTarget('security:auto-lock').entry;
    expect(autoLock).toBeDefined();
    if (!autoLock) return;
    expect(landingFor(autoLock, false)).toEqual({ anchor: 'encryption', more: false });
    expect(landingFor(autoLock, true)).toEqual({ anchor: 'auto-lock', more: false });
    const keys = resolveTarget('security:key-strength').entry;
    if (keys) expect(landingFor(keys, true)).toEqual({ anchor: 'key-strength', more: true, fold: 'checks' });
    expect(settingAvailable(autoLock, false)).toBe(false);
    expect(settingAvailable(autoLock, true)).toBe(true);
    // Rows shown only sometimes name where to land instead, and that row always exists.
    for (const e of SETTING_ENTRIES.filter((x) => x.fallback)) expect(SETTING_ENTRIES.some((x) => x.id === e.fallback && !x.needs && !x.fallback), e.id).toBe(true);
  });
});

describe('mock region detection mirrors Rust', () => {
  test('locales normalise like normalize_locale', () => {
    expect(normalizeLocale('de_DE.UTF-8')).toBe('de-DE');
    expect(normalizeLocale('fr-ca')).toBe('fr-CA');
    expect(normalizeLocale('de')).toBe('de-DE');
    expect(normalizeLocale('zh-Hant-TW')).toBe('zh-TW');
    expect(normalizeLocale('C.UTF-8')).toBeNull();
  });

  test('regions imply week start, clock, date format and currency', () => {
    expect(regionFormats('en-US')).toEqual({ weekStart: 0, clock: 12, dateFormat: 'full', currency: 'USD' });
    expect(regionFormats('de-DE')).toEqual({ weekStart: 1, clock: 24, dateFormat: 'dmy', currency: 'EUR' });
    expect(regionFormats('fr-CA')).toMatchObject({ clock: 24, dateFormat: 'ymd', currency: 'CAD' });
    expect(regionFormats('xx-ZZ')).toEqual({ weekStart: 1, clock: 24, dateFormat: 'dmy' });
  });

  test('apply saves once, only over the built-in defaults', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const before = (await api.settings.get()).vault;
    expect(before?.timezone).toBe('UTC');
    const r = await api.settings.detectRegion({ locale: 'de-DE', apply: true });
    expect(r.applied).toBe(true);
    const after = (await api.settings.get()).vault;
    expect(after?.locale).toBe('de-DE');
    expect(after?.weekStart).toBe(1);
    expect(after?.baseCurrency).toBe('EUR');
    // A second call never overwrites what the person chose since.
    await api.settings.setVault({ patch: { weekStart: 6 } });
    expect((await api.settings.detectRegion({ locale: 'en-US', apply: true })).applied).toBe(false);
    expect((await api.settings.get()).vault?.weekStart).toBe(6);
  });

  test('validation follows Rust', async () => {
    const { api } = await mockApi();
    await expectCode(api.settings.setVault({ patch: { timezone: 'Mars/Olympus' } }), 'INVALID');
    await expectCode(api.settings.setVault({ patch: { clipboardClearSeconds: 2 } }), 'INVALID');
    await api.settings.setVault({ patch: { trashRetentionDays: 1000 } });
  });
});

describe('mock backups for an unencrypted workspace', () => {
  test('a backup password turns automatic backups on and lets Back up now work', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const st = await api.snapshot.status();
    expect(st).toMatchObject({ encrypted: false, backupPasswordSet: false, automatic: false });
    await expectCode(api.snapshot.now({}).then((j) => j.result), 'UNSUPPORTED');
    await expectCode(api.snapshot.setBackupPassword({ password: 'short' }), 'INVALID');
    const on = await api.snapshot.setBackupPassword({ password: 'a long backup password' });
    expect(on).toMatchObject({ backupPasswordSet: true, automatic: true });
    const { id } = await (await api.snapshot.now({})).result;
    expect((await api.snapshot.list()).map((s) => s.id)).toContain(id);
    // A listed snapshot can be handed to restore.
    const g = await api.snapshot.grant({ id });
    expect(g.grantId).toBeTruthy();
    const off = await api.snapshot.setBackupPassword({ password: null });
    expect(off.automatic).toBe(false);
  });

  test('"Back up now" with the box unticked sets a password without turning automatic backups on', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const once = await api.snapshot.setBackupPassword({ password: 'a long backup password', turnOn: false });
    expect(once).toMatchObject({ backupPasswordSet: true, automatic: false });
    const { id } = await (await api.snapshot.now({})).result;
    expect((await api.snapshot.list()).map((s) => s.id)).toContain(id);
    // Changing the password later keeps automatic backups as they are, on or off.
    expect(await api.snapshot.setBackupPassword({ password: 'another long password', turnOn: false })).toMatchObject({ automatic: false });
    const snaps = (await api.settings.get()).vault!.snapshots;
    await api.settings.setVault({ patch: { snapshots: { ...snaps, enabled: true } } });
    expect(await api.snapshot.setBackupPassword({ password: 'a third long password', turnOn: false })).toMatchObject({ automatic: true });
  });

  test('the update check never pretends', async () => {
    const { api } = await mockApi();
    await expectCode(api.app.checkUpdate(), 'UNSUPPORTED');
  });
});
