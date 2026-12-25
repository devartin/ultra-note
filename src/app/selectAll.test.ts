/** ⌘A outside a field, a list or a sheet must not paint the whole window like a web page (newcomer on Home). */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { isMac } from '@/lib/platform';

class El {
  isContentEditable = false;
  constructor(public tagName: string) {}
  closest = () => null;
}

beforeAll(() => void vi.stubGlobal('HTMLElement', El).stubGlobal('Element', El));
afterAll(() => void vi.unstubAllGlobals());

const press = async (target: El, over: object = {}) => {
  const { handleKeydown } = await import('./shortcuts');
  const e = { key: 'a', code: 'KeyA', metaKey: isMac, ctrlKey: !isMac, shiftKey: false, altKey: false, isComposing: false, defaultPrevented: false, target, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over };
  handleKeydown(e as unknown as KeyboardEvent);
  return e.preventDefault.mock.calls.length > 0;
};

it('selects nothing outside a field', async () => {
  expect(await press(new El('BODY'))).toBe(true);
  expect(await press(new El('BUTTON'))).toBe(true);
});

it('is left to a field, an editor and a list that has its own', async () => {
  expect(await press(new El('INPUT'))).toBe(false);
  expect(await press(new El('TEXTAREA'))).toBe(false);
  expect(await press(Object.assign(new El('DIV'), { isContentEditable: true }))).toBe(false);
  expect(await press(new El('BODY'), { defaultPrevented: true })).toBe(false);
  expect(await press(new El('BODY'), { metaKey: false, ctrlKey: false })).toBe(false);
});
