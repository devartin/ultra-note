import { describe, expect, it } from 'vitest';
import { adaptFill, adaptText } from './GridCanvas';

/** Saturation in percent of the hsl() a stored colour becomes. */
const sat = (css: string) => Number(/hsl\(\d+ (\d+)%/.exec(css)?.[1] ?? NaN);

describe('colours stored in a sheet, drawn for the theme', () => {
  it('draws the fill-in cells of ready-made sheets in the accent wash, in both themes', () => {
    for (const dark of [true, false]) {
      expect(adaptFill('#E8F0FE', dark)).toBe('var(--accent-soft)');
      expect(adaptText('#1A56DB', dark)).toBe('var(--accent-text)');
      expect(adaptFill('#e8f0fe', dark)).toBe('var(--accent-soft)');
    }
  });

  it('draws the good and bad marks of ready-made sheets in the content tints', () => {
    expect(adaptFill('#DCFCE7', true)).toBe('var(--c-green-wash)');
    expect(adaptText('#166534', false)).toBe('var(--c-green-text)');
    expect(adaptFill('#FDE2E1', false)).toBe('var(--c-coral-wash)');
    expect(adaptText('#B91C1C', true)).toBe('var(--c-coral-text)');
  });

  it('keeps a color scale quiet on the dark sheet and still apart', () => {
    const [bad, mid, good] = ['#F8B4B4', '#FBE7A1', '#A7DDB9'].map((c) => adaptFill(c, true));
    for (const c of [bad, mid, good]) expect(sat(c)).toBeLessThanOrEqual(22);
    expect(new Set([bad, mid, good]).size).toBe(3);
  });

  it('leaves the other colours a person or a file chose alone in the light theme', () => {
    expect(adaptFill('#FFFF00', false)).toBe('#FFFF00');
    expect(adaptText('#7E4FA8', false)).toBe('#7E4FA8');
  });
});
