/**
 * The phone's stacks and the bridge to the desktop router (IPHONE.md §2.3, §7.1): `navigate`, side peek, back, links in
 * documents, and the tabs a workspace gets.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LifeAppInstance, PageMeta } from '@/backend/types';
import { useNav } from '@/stores/nav';
import { useTree } from '@/stores/tree';
import { useUi } from '@/stores/ui';
import { useWorkspace } from '@/stores/workspace';
import { navigate } from '@/app/router';
import { installBridge } from './bridge';
import { expectApps } from './coming';
import { useSetup } from '@/features/vault/Onboarding/setup';
import { tabsFor, type PhoneRoute } from './routes';
import { onTabToTop, topRoute, usePhoneNav } from './store';
import { useOverlays } from '../kit/overlays';

vi.mock('@/backend', async (original) => ({
  ...(await original<typeof import('@/backend')>()),
  api: { kv: { set: () => Promise.resolve(), get: () => Promise.resolve(null) }, open: { externalConfirm: vi.fn(() => Promise.resolve()) } },
}));

const app = (appId: string, id = `i-${appId}`): LifeAppInstance => ({ id, appId, version: '1', rootPageId: `p-${appId}`, installedAt: 0, upgradeAvailable: false, detached: false, checklist: [] });
const ALL = [app('life-os'), app('habits'), app('money-hq'), app('portfolio')];
const TASKS: PhoneRoute = { t: 'app', instanceId: 'i-life-os' };
const MONEY: PhoneRoute = { t: 'app', instanceId: 'i-money-hq' };
const note = (id: string): PhoneRoute => ({ t: 'page', id });

const nav = () => usePhoneNav.getState();
const stack = () => nav().stacks[nav().tab];

function begin(apps = ALL, at?: PhoneRoute) {
  useWorkspace.setState({ lifeapps: apps });
  useNav.getState().reset({ t: 'home' });
  useUi.setState({ peek: null, paletteOpen: false, openExternal: [], importOpen: false });
  useOverlays.setState({ sheets: [], action: null });
  nav().start(at);
}

describe('tabs', () => {
  test('two are fixed and two are the first app installed of a fixed order', () => {
    expect(tabsFor(ALL)).toEqual(['today', 'tasks', 'money', 'browse']);
    expect(tabsFor([app('money-hq')])).toEqual(['today', 'calendar', 'money', 'browse']);
    expect(tabsFor([app('life-os'), app('habits')])).toEqual(['today', 'tasks', 'habits', 'browse']);
    expect(tabsFor([app('life-os')])).toEqual(['today', 'tasks', 'calendar', 'browse']);
    expect(tabsFor([])).toEqual(['today', 'calendar', 'search', 'browse']);
    expect(tabsFor([{ ...app('money-hq'), detached: true }])).toEqual(['today', 'calendar', 'search', 'browse']);
  });

  test('while the apps of a first run come in one by one, no tab moves', () => {
    expectApps(['life-os', 'habits', 'money-hq']);
    begin([]);
    const off = installBridge();
    const seen = [nav().tabs.join()];
    nav().select('money');
    expect(stack()).toEqual([{ t: 'app', instanceId: 'setup:money-hq' }]);
    for (const n of [1, 2, 3]) {
      useWorkspace.setState({ lifeapps: ALL.slice(0, n) });
      seen.push(nav().tabs.join());
    }
    expect(new Set(seen)).toEqual(new Set(['today,tasks,money,browse']));
    // Money is there now: the same tab, the real app.
    expect(nav().tab).toBe('money');
    expect(stack()).toEqual([MONEY]);
    // Taken off later, its tab goes.
    useWorkspace.setState({ lifeapps: [app('life-os')] });
    expect(nav().tabs).toEqual(['today', 'tasks', 'calendar', 'browse']);
    off();
  });

  test('a first run that goes on after a restart gives its tabs at once', () => {
    begin([]);
    const off = installBridge();
    useSetup.setState({ rows: ['life-os', 'habits', 'money-hq'].map((appId) => ({ appId, state: 'pending' as const, progress: 0 })) });
    expect(nav().tabs).toEqual(['today', 'tasks', 'money', 'browse']);
    useSetup.setState({ rows: [] });
    off();
  });

  test('an app that goes away takes its tab with it, and the person lands on Today', () => {
    begin();
    const off = installBridge();
    nav().select('money');
    useWorkspace.setState({ lifeapps: [app('life-os')] });
    expect(nav().tabs).toEqual(['today', 'tasks', 'calendar', 'browse']);
    expect(nav().tab).toBe('today');
    off();
  });

  test('the selected tab again: its first screen, then its top', () => {
    begin();
    const top = vi.fn();
    const off = onTabToTop(top);
    nav().push(note('a'));
    nav().push(note('b'));
    nav().select('today');
    expect(stack()).toEqual([{ t: 'home' }]);
    expect(top).not.toHaveBeenCalled();
    nav().select('today');
    expect(top).toHaveBeenCalledWith('today');
    off();
  });

  test('each tab keeps its own stack', () => {
    begin();
    nav().push(note('a'));
    nav().select('browse');
    nav().push({ t: 'folder', id: 'documents' });
    nav().select('today');
    expect(topRoute()).toEqual(note('a'));
    nav().select('browse');
    expect(topRoute()).toEqual({ t: 'folder', id: 'documents' });
  });
});

describe('open', () => {
  beforeEach(() => begin());

  test('a tab’s own place selects the tab; anything else is pushed where you are', () => {
    nav().open(MONEY);
    expect(nav().tab).toBe('money');
    nav().open({ ...MONEY, tab: 'transactions' } as PhoneRoute);
    expect(nav().tab).toBe('money');
    expect(stack()).toHaveLength(2);
    // An app's first tab by name is the app.
    nav().open({ ...MONEY, tab: 'overview' } as PhoneRoute);
    expect(stack()).toEqual([MONEY]);
    nav().open({ t: 'today' });
    expect(nav().tab).toBe('today');
  });

  test('the screen below is a step back, and a double press is one push', () => {
    nav().push(note('a'));
    nav().push(note('b'));
    nav().push(note('b'));
    expect(stack()).toHaveLength(3);
    nav().open(note('a'));
    expect(stack()).toEqual([{ t: 'home' }, note('a')]);
    expect(nav().move.kind).toBe('pop');
  });

  test('another target on the same screen keeps the screen', () => {
    nav().push(note('a'));
    nav().open({ t: 'page', id: 'a', blockId: 'x' });
    expect(stack()).toEqual([{ t: 'home' }, { t: 'page', id: 'a', blockId: 'x' }]);
    nav().open({ t: 'app', instanceId: 'i-life-os', tab: 'scheduled' });
    expect(nav().tab).toBe('tasks');
    expect(stack()).toEqual([{ t: 'app', instanceId: 'i-life-os', tab: 'scheduled' }]);
  });

  test('replace swaps the top screen, never a tab’s first', () => {
    nav().push(note('gone'));
    nav().open({ t: 'trash' }, { replace: true });
    expect(stack()).toEqual([{ t: 'home' }, { t: 'trash' }]);
    nav().popToRoot();
    nav().open(note('a'), { replace: true });
    expect(stack()).toEqual([{ t: 'home' }, note('a')]);
  });

  test('starting somewhere puts it on top of Today', () => {
    nav().start(note('a'));
    expect(stack()).toEqual([{ t: 'home' }, note('a')]);
    expect(nav().move.animate).toBe(false);
    nav().start(TASKS);
    expect(nav().tab).toBe('tasks');
  });
});

describe('bridge', () => {
  let off: () => void;
  beforeEach(() => {
    off?.();
    begin();
    off = installBridge();
  });

  test('navigate() pushes here, and the router store follows without a history of its own', () => {
    navigate({ t: 'page', id: 'a' });
    expect(stack()).toEqual([{ t: 'home' }, note('a')]);
    expect(useNav.getState().route).toEqual(note('a'));
    expect(useNav.getState().back).toEqual([]);
    expect(useNav.getState().lastChange).toBe('replace');
    nav().pop();
    expect(useNav.getState().route).toEqual({ t: 'home' });
    expect(stack()).toHaveLength(1);
  });

  test('back goes back one screen, and says no at a tab’s first', () => {
    navigate({ t: 'page', id: 'a' });
    expect(useNav.getState().goBack()).toBe(true);
    expect(stack()).toEqual([{ t: 'home' }]);
    expect(useNav.getState().goBack()).toBe(false);
  });

  test('Browse and Search are not the router’s, and navigate() still leaves them', () => {
    nav().select('browse');
    expect(useNav.getState().route).toEqual({ t: 'home' });
    navigate({ t: 'home' });
    expect(nav().tab).toBe('today');
  });

  test('a peek opens as a screen, the palette as Search', () => {
    useUi.getState().openPeek({ t: 'row', id: 'r1' });
    expect(topRoute()).toEqual({ t: 'row', id: 'r1' });
    expect(useUi.getState().peek).toBeNull();
    useUi.getState().openPalette('all', 'lisbon');
    expect(topRoute()).toEqual({ t: 'search', q: 'lisbon' });
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  test('a link in a document (the router’s hash change) is a push, and going back is a pop', () => {
    useNav.getState().navigate({ t: 'page', id: 'a' }, { fromBrowser: true });
    expect(stack()).toHaveLength(2);
    useNav.getState().navigate({ t: 'home' }, { fromBrowser: true });
    expect(stack()).toHaveLength(1);
  });

  test('an outside link asks first, and the answer goes to the backend', async () => {
    const { api } = await import('@/backend');
    useUi.getState().pushOpenExternal({ requestId: 'q', url: 'https://example.com/a', host: 'example.com', punycode: 'example.com' });
    const ask = useOverlays.getState().action;
    expect(ask?.title).toContain('example.com');
    ask?.actions[1].onPress();
    expect(api.open.externalConfirm).toHaveBeenCalledWith({ requestId: 'q', allow: true, rememberHost: true });
  });

  test('uninstalled, the router is the desktop’s again', () => {
    off();
    navigate({ t: 'page', id: 'z' });
    expect(useNav.getState().route).toEqual(note('z'));
    expect(stack()).toEqual([{ t: 'home' }]);
    expect(useNav.getState().back).toHaveLength(1);
  });
});

test('notes and spreadsheets cover the tab bar, databases do not', async () => {
  const { coversTabBar } = await import('./routes');
  const page = (id: string, kind: PageMeta['kind']) => [id, { id, kind, title: id, flags: {} } as unknown as PageMeta] as const;
  useTree.setState({ byId: new Map([page('d', 'doc'), page('db', 'database'), page('s', 'sheet')]) });
  expect([note('d'), note('db'), note('s'), { t: 'row', id: 'r' } as PhoneRoute, { t: 'settings', section: 'general' } as PhoneRoute].map(coversTabBar)).toEqual([true, false, true, true, false]);
});
