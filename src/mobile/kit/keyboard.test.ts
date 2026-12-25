/** The keyboard of the app: iOS says how much it covers, the web view of an app does not (found in the simulator). */
import { beforeEach, describe, expect, test, vi } from 'vitest';

const style = new Map<string, string>();
const attributes = new Set<string>();
const vv = { height: 800, offsetTop: 0, scale: 1, on: new Map<string, () => void>(), addEventListener: (k: string, f: () => void) => void vv.on.set(k, f), removeEventListener: (k: string) => void vv.on.delete(k) };
const heard = vi.hoisted(() => ({ keyboard: null as null | ((e: { height: number }) => void) }));
vi.mock('@/backend', () => ({ listen: (_: string, f: (e: { height: number }) => void) => ((heard.keyboard = f), () => void (heard.keyboard = null)) }));
vi.stubGlobal('window', { visualViewport: vv, innerHeight: 800, scrollX: 0, scrollY: 0, scrollTo: () => undefined });
vi.stubGlobal('location', { search: '' });
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('document', {
  activeElement: null,
  documentElement: {
    style: { setProperty: (k: string, v: string) => void style.set(k, v) },
    setAttribute: () => undefined,
    toggleAttribute: (k: string, on: boolean) => void (on ? attributes.add(k) : attributes.delete(k)),
  },
});

const load = async () => {
  vi.resetModules();
  const m = await import('./keyboard');
  m.installKeyboard();
  return m;
};

beforeEach(() => {
  style.clear();
  attributes.clear();
  vv.height = 800;
});

describe('the keyboard', () => {
  test('covers what iOS says, though the web view keeps its size', async () => {
    const kb = await load();
    heard.keyboard?.({ height: 335.6 });
    expect(style.get('--kb')).toBe('336px');
    expect(attributes.has('data-kb')).toBe(true);
    // The web view reports its unchanged viewport afterwards: that must not put the sheet back under the keys.
    vv.on.get('resize')?.();
    expect(kb.keyboardHeight()).toBe(336);
    heard.keyboard?.({ height: 0 });
    expect(style.get('--kb')).toBe('0px');
    expect(kb.keyboardOpen()).toBe(false);
  });

  test('is read from the viewport where nobody says so (Safari)', async () => {
    const kb = await load();
    vv.height = 480;
    vv.on.get('resize')?.();
    expect(kb.keyboardHeight()).toBe(320);
  });

  test('a bar of a hardware keyboard is not a keyboard', async () => {
    const kb = await load();
    heard.keyboard?.({ height: 55 });
    expect(kb.keyboardOpen()).toBe(false);
  });
});
