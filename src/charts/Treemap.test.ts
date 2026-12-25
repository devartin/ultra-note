/// <reference types="node" />
/** Treemap: labels that never invent a number, tones that always leave the words readable, a layout that adds up. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast, mix, type Rgba } from '@/test/guards/color';
import { collectRootDecls, evalColor, resolveTokens, substitute } from '@/test/guards/tokens';
import { changeLabel, squarify, TILE_INK, tileByChange } from './Treemap';

describe('Treemap change labels', () => {
  it('says "—" for an unknown change and a signed percent otherwise', () => {
    expect(changeLabel(undefined)).toBe('—');
    expect(changeLabel(Number.NaN)).toBe('—');
    expect(changeLabel(0.0123)).toMatch(/^\+1\.2\d?%$/);
    expect(changeLabel(-0.05)).toMatch(/^[−-]5(\.0+)?%$/);
    expect(changeLabel(0)).not.toBe('—');
  });

  it('gives an unknown change and a flat day the neutral tile, and more ink to a bigger move', () => {
    expect(tileByChange(Number.NaN)).toBe(0);
    expect(tileByChange(0.01)).toBe(0);
    const steps = [0.1, 0.5, 1, 3].map(tileByChange);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(tileByChange(-0.5)).toBe(tileByChange(0.5));
  });
});

/** Every tile label reads at 4.5:1, for every content colour, for gain and loss, in every theme (fix1 walk-enc#11). */
describe('Treemap tile colours', () => {
  const sheet = (f: string) => readFileSync(new URL(`../styles/${f}`, import.meta.url), 'utf8');
  const decls = collectRootDecls(['tokens.css', 'material.css', 'theme.css'].map(sheet));
  it.each(['light', 'dark', 'midnight'] as const)('%s: words are readable on every step', (theme) => {
    const tokens = resolveTokens(decls, { theme, accent: 'graphite' });
    const color = (name: string): Rgba => {
      const c = evalColor(substitute(`var(${name})`, tokens));
      expect(c, name).not.toBeNull();
      return c!;
    };
    const paper = color('--bg-canvas');
    // The second line is ink at 86%; measured here at 80% to keep some room.
    const ink = mix('srgb', color('--text-primary'), 80, paper, 20);
    for (const mark of ['blue', 'teal', 'green', 'amber', 'coral', 'rose', 'slate'].map((h) => `--c-${h}`).concat('--gain', '--loss'))
      for (const step of TILE_INK) {
        const tile = mix('srgb', color(mark), step, paper, 100 - step);
        expect(contrast(ink, tile), `${theme}: ${mark} at ${step}%`).toBeGreaterThanOrEqual(4.5);
      }
  });
});

describe('squarify', () => {
  const area = (t: { w: number; h: number }) => t.w * t.h;
  it('gives every value its share of the box and overlaps nothing', () => {
    const values = [31, 18, 13, 10, 8, 6, 5, 3];
    const tiles = squarify(values, 600, 240);
    const total = values.reduce((a, b) => a + b, 0);
    tiles.forEach((t, i) => expect(area(t)).toBeCloseTo((values[i] / total) * 600 * 240, 3));
    for (let a = 0; a < tiles.length; a++)
      for (let b = a + 1; b < tiles.length; b++) {
        const A = tiles[a];
        const B = tiles[b];
        const w = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
        const h = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
        expect(w < 1e-6 || h < 1e-6).toBe(true);
      }
  });
  it('handles one value, none, and one that dwarfs the rest', () => {
    expect(squarify([5], 100, 50)).toEqual([{ x: 0, y: 0, w: 100, h: 50 }]);
    expect(squarify([], 100, 50)).toEqual([]);
    expect(squarify([1e6, 1, 1], 300, 200)).toHaveLength(3);
  });
});
