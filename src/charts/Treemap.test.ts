/** Treemap heat map labels (wave 3c): a holding without today's price reads "—", never a made-up "0.0%". */
import { describe, expect, it } from 'vitest';
import { changeLabel } from './Treemap';
import { divergingColor } from './theme';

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
