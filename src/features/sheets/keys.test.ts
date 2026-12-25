/** Grid keys: app shortcuts with Shift or Alt reach the app instead of changing cells (review r2 #5). */
import { describe, expect, it, vi } from 'vitest';
import type { GridController } from './GridController';
import { handleGridKey } from './keys';

vi.mock('@/lib/platform', () => ({ isMac: false }));

function press(key: string, opts: { shift?: boolean; alt?: boolean; ctrl?: boolean; code?: string } = {}) {
  const calls: string[] = [];
  const ctrl = new Proxy(
    {
      active: { r: 3, c: 1 },
      primary: { r0: 3, c0: 1, r1: 3, c1: 1 },
      sel: { anchor: { r: 3, c: 1 } },
      sheet: { maxRow: 9, maxCol: 4 },
      moneyFormat: '"€"#,##0.00',
      filter: undefined,
      sheets: [],
      frozen: { rows: 0, cols: 0 },
    },
    {
      get(t, p: string) {
        if (p in t) return (t as Record<string, unknown>)[p];
        return (...args: unknown[]) => {
          calls.push(args.length ? `${p}:${args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(',')}` : p);
          if (p === 'autoSumFormula') return '=SUM(B1:B3)';
          return Promise.resolve();
        };
      },
    },
  ) as unknown as GridController;
  const e = { key, code: opts.code, ctrlKey: opts.ctrl ?? true, metaKey: false, shiftKey: !!opts.shift, altKey: !!opts.alt, nativeEvent: { isComposing: false } } as unknown as React.KeyboardEvent;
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

  it('Shift extends Home and End, with and without Ctrl', () => {
    expect(press('Home', { ctrl: false, shift: true }).calls).toEqual(['select:{"r":3,"c":0},{"extend":true}']);
    expect(press('Home', { ctrl: false }).calls).toEqual(['select:{"r":3,"c":0},{"extend":false}']);
    expect(press('Home', { shift: true }).calls).toEqual(['select:{"r":0,"c":0},{"extend":true}']);
    expect(press('End', { shift: true }).calls).toEqual(['select:{"r":9,"c":4},{"extend":true}']);
  });

  it('pastes values, starts a sum, and formats in the workspace’s currency', () => {
    expect(press('V', { shift: true })).toEqual({ handled: true, calls: ['pasteValues'] });
    expect(press('v')).toEqual({ handled: false, calls: [] });
    expect(press('≠', { ctrl: false, alt: true, code: 'Equal' }).calls).toEqual(['autoSum']);
    expect(press('$', { shift: true, code: 'Digit4' }).calls).toEqual(['setNumFmt:"€"#,##0.00']);
    expect(press('%', { shift: true }).calls).toEqual(['setNumFmt:0.00%']);
    expect(press('S', { shift: true }).calls).toEqual(['toggleFont:s']);
    expect(press('s')).toEqual({ handled: false, calls: [] });
  });
});
