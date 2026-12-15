/** Grid keys: app shortcuts with Shift or Alt reach the app instead of changing cells (review r2 #5). */
import { describe, expect, it, vi } from 'vitest';
import type { GridController } from './GridController';
import { handleGridKey } from './keys';

vi.mock('@/lib/platform', () => ({ isMac: false }));

function press(key: string, opts: { shift?: boolean; alt?: boolean } = {}) {
  const calls: string[] = [];
  const ctrl = new Proxy(
    { active: { r: 3, c: 1 }, filter: undefined, sheets: [], frozen: { rows: 0, cols: 0 } },
    {
      get(t, p: string) {
        if (p in t) return (t as Record<string, unknown>)[p];
        return (...args: unknown[]) => {
          calls.push(args.length ? `${p}:${String(args[0])}` : p);
          return Promise.resolve();
        };
      },
    },
  ) as unknown as GridController;
  const e = { key, ctrlKey: true, metaKey: false, shiftKey: !!opts.shift, altKey: !!opts.alt, nativeEvent: { isComposing: false } } as unknown as React.KeyboardEvent;
  const handled = handleGridKey(e, ctrl, { openFind: (r) => calls.push(`find:${!!r}`) });
  return { handled, calls };
}

describe('grid keys', () => {
  it('fills down, toggles the filter and undoes with Ctrl', () => {
    expect(press('d')).toEqual({ handled: true, calls: ['fillDown'] });
    expect(press('F', { shift: true })).toEqual({ handled: true, calls: ['toggleFilter'] });
    expect(press('Z', { shift: true })).toEqual({ handled: true, calls: ['redo'] });
    expect(press('b')).toEqual({ handled: true, calls: ['toggleFont:b'] });
  });

  it('leaves the app’s Shift and Alt shortcuts alone (theme, hide numbers, parent page, today’s note)', () => {
    for (const k of ['D', 'H', 'U', 'L', 'R', 'B', 'A']) expect(press(k, { shift: true })).toEqual({ handled: false, calls: [] });
    expect(press('d', { alt: true })).toEqual({ handled: false, calls: [] });
    expect(press('f', { alt: true })).toEqual({ handled: false, calls: [] });
  });
});
