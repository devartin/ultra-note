/** The window's zoom (a11y-dark-security#1): the webview does it, on this device, never CSS on the page. */
import { beforeEach, describe, expect, test, vi } from 'vitest';

const setZoom = vi.fn((_: { factor: number }) => Promise.resolve());
const kv = { value: null as unknown };
const env = vi.hoisted(() => ({ isTauri: true }));
vi.mock('@/lib/platform', async (original) => ({ ...(await original<typeof import('@/lib/platform')>()), get isTauri() { return env.isTauri; } }));
vi.mock('@/backend', () => ({ api: { app: { setZoom }, kv: { get: () => Promise.resolve(kv.value), set: () => Promise.resolve() } } }));

// No DOM in these tests: just what the store touches.
const stored = new Map<string, string>();
const style = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) });
vi.stubGlobal('document', { documentElement: { style: { setProperty: (k: string, v: string) => void style.set(k, v), removeProperty: (k: string) => void style.delete(k) } } });

const load = async () => {
  vi.resetModules();
  return (await import('./ui')).useUi;
};
const last = () => setZoom.mock.calls.at(-1)?.[0].factor;

beforeEach(() => {
  setZoom.mockClear();
  stored.clear();
  style.clear();
  kv.value = null;
  env.isTauri = true;
});

describe('zoom', () => {
  test('steps through the webview, ends at 200% and 80%, and never zooms the page with CSS', async () => {
    const ui = await load();
    ui.getState().zoomIn();
    expect(last()).toBe(1.1);
    for (let i = 0; i < 20; i++) ui.getState().zoomIn();
    expect(last()).toBe(2);
    for (let i = 0; i < 20; i++) ui.getState().zoomOut();
    expect(last()).toBe(0.8);
    expect([...style]).toEqual([['--app-zoom', '0.8']]);
    ui.getState().zoomReset();
    expect(last()).toBe(1);
  });

  test('is kept on this device and set before anything is drawn', async () => {
    (await load()).getState().zoomIn();
    setZoom.mockClear();
    const again = await load();
    expect(again.getState().zoom).toBe(1.1);
    expect(last()).toBe(1.1);
  });

  test('takes over the zoom older versions kept in the workspace, once', async () => {
    kv.value = { zoom: 1.4 };
    const ui = await load();
    await ui.getState().loadPrefs();
    expect(ui.getState().zoom).toBe(1.4);
    ui.getState().zoomReset();
    const again = await load();
    await again.getState().loadPrefs();
    expect(again.getState().zoom).toBe(1);
  });

  test('a browser zooms by itself', async () => {
    env.isTauri = false;
    (await load()).getState().zoomIn();
    expect(setZoom).not.toHaveBeenCalled();
  });
});
