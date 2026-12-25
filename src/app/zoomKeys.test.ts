/** Zoom works on every keyboard: plus and minus are matched by what the key prints, not by where it is. */
import { expect, test } from 'vitest';
import { matchesCombo, parseCombo } from './shortcuts';

const press = (key: string, code: string, more: Partial<KeyboardEvent> = {}) => ({ key, code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...more }) as KeyboardEvent;
const zoomIn = parseCombo('mod+=');
const zoomOut = parseCombo('mod+-');

test.each([
  ['US', press('=', 'Equal'), press('-', 'Minus')],
  ['German', press('+', 'BracketRight'), press('-', 'Slash')],
  ['French', press('=', 'Equal'), press('-', 'Digit6')],
  ['number pad', press('+', 'NumpadAdd'), press('-', 'NumpadSubtract')],
])('%s', (_, plus, minus) => {
  expect(matchesCombo(plus, zoomIn, true)).toBe(true);
  expect(matchesCombo(minus, zoomOut, true)).toBe(true);
});

test('Cmd and shift and the US plus key too, and the German plus key is not also "]"', () => {
  expect(matchesCombo(press('+', 'Equal', { shiftKey: true }), parseCombo('mod+shift+='), true)).toBe(true);
  expect(matchesCombo(press('+', 'BracketRight'), parseCombo('mod+]'), true)).toBe(false);
  expect(matchesCombo(press(']', 'BracketRight'), parseCombo('mod+]'), true)).toBe(true);
  expect(matchesCombo(press('k', 'KeyK'), parseCombo('mod+k'), true)).toBe(true);
});
