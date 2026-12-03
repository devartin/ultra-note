/** Treemap heat map labels (wave 3c): a holding without today's price reads "—", never a made-up "0.0%". */
import { describe, expect, it } from 'vitest';
import { changeLabel } from './Treemap';
import { readFileSync } from 'node:fs';
import { contrastRatio, divergingColor, inkOn, parseRgb } from './theme';

describe('Treemap change labels', () => {
  it('says "—" for an unknown change and a signed percent otherwise', () => {
    expect(changeLabel(undefined)).toBe('—');
    expect(changeLabel(Number.NaN)).toBe('—');
    expect(changeLabel(0.0123)).toMatch(/^\+1\.2\d?%$/);
    expect(changeLabel(-0.05)).toMatch(/^[−-]5(\.0+)?%$/);
    expect(changeLabel(0)).not.toBe('—');
  });

  it('gives an unknown change the neutral fill', () => {
    const t = { surface2: 'NEUTRAL', gain: 'G', loss: 'L' } as unknown as Parameters<typeof divergingColor>[0];
    expect(divergingColor(t, Number.NaN)).toBe('NEUTRAL');
    expect(divergingColor(t, 1)).not.toBe('NEUTRAL');
  });
});

/** fix1 walk-enc#11: allocation tile labels must read at 4.5:1 on every categorical hue, in every theme. */
describe('Treemap tile ink', () => {
  const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  const all = (name: string) => [...css.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`, 'g'))].map((m) => m[1]);
  const surfaces = all('bg-surface-1'); // light, dark, midnight
  const inks = [all('chart-ink-light')[0], all('chart-ink-dark')[0]] as [string, string]; // one pair for every theme
  const cats = (k: number) => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => all(`cat-${i}`)[k]).concat(all('cat-other')[k]);
  const themes: [string, string[], string][] = [
    ['light', cats(0), surfaces[0]],
    ['dark', cats(1), surfaces[1]],
    ['midnight', cats(1), surfaces[2]],
  ];

  it.each(themes)('%s: every hue at 0.88 over the card gets an ink at ≥ 4.5:1', (_name, hues, surface) => {
    expect(hues).toHaveLength(9);
    expect(surface).toMatch(/^#/);
    expect(inks.every((c) => /^#/.test(c))).toBe(true);
    for (const hue of hues) {
      const f = parseRgb(hue)!;
      const u = parseRgb(surface)!;
      const mixed = f.map((c, i) => c * 0.88 + u[i] * 0.12) as [number, number, number];
      const ink = parseRgb(inkOn(hue, surface, 0.88, inks))!;
      expect(contrastRatio(mixed, ink), `${hue} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('parses the colour forms the theme hands out and falls back to the light ink otherwise', () => {
    expect(parseRgb('#fff')).toEqual([255, 255, 255]);
    expect(parseRgb('rgb(1, 2, 3)')).toEqual([1, 2, 3]);
    expect(parseRgb('color-mix(in oklab, red 30%, transparent)')).toBeUndefined();
    expect(inkOn('color-mix(in oklab, red 30%, transparent)', '#000', 1, inks)).toBe(inks[0]);
    expect(inkOn('#000000', '#ffffff', 1, inks)).toBe(inks[0]);
    expect(inkOn('#ffffff', '#000000', 1, inks)).toBe(inks[1]);
  });
});
