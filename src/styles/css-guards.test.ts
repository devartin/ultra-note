import { describe, expect, test } from 'vitest';
import { scanCss } from '@/test/guards/css';
import { cssFiles, read } from '@/test/guards/files';

/**
 * Static guards for selector mistakes the CSS pipeline silently drops (Lightning CSS discards a whole rule when one
 * selector in it is invalid, so the bug ships without a build error).
 */
// Read from disk: the test runner hands out empty strings for imported stylesheets, and every check below would pass.
const sheets: Record<string, string> = Object.fromEntries(cssFiles().map((f) => [`/${f}`, read(f)]));

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('CSS guards', () => {
  test('found the stylesheets', () => {
    expect(Object.keys(sheets).length).toBeGreaterThan(5);
    expect(sheets['/src/styles/components.css'].length).toBeGreaterThan(10_000);
  });

  test('no pseudo-element inside :is() / :where() / :not() / :has() (invalid → the whole rule is dropped)', () => {
    const bad: string[] = [];
    for (const [file, raw] of Object.entries(sheets)) {
      const css = stripComments(raw);
      const re = /:(?:is|where|not|has)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g;
      for (let m = re.exec(css); m; m = re.exec(css)) {
        if (/::[a-z-]/i.test(m[1])) {
          const line = css.slice(0, m.index).split('\n').length;
          bad.push(`${file}:${line} ${m[0].slice(0, 120)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test('labels never catch the pointer: a tooltip, a chart readout and a ghost let clicks through', () => {
    const through = new Set(
      Object.values(sheets)
        .flatMap((raw) => scanCss(raw).decls)
        .filter((d) => d.prop === 'pointer-events' && d.value === 'none')
        .flatMap((d) => d.selector.split(',').map((x) => x.trim())),
    );
    // The popper wrapper has the tooltip's own box, so it has to let clicks through as well.
    for (const s of ['.emp-tip', '[data-radix-popper-content-wrapper]:has(> .emp-tip)', '.ch-tip', '.emp-input-ghost']) expect(through.has(s), s).toBe(true);
  });

  test('dark tokens never reach paper: every dark or midnight value sits in @media not print', () => {
    const bad = Object.entries(sheets).flatMap(([file, raw]) =>
      scanCss(raw)
        .decls.filter((d) => (d.prop.startsWith('--') || d.prop === 'color-scheme') && /^(?::root|\[data-theme-preview)/.test(d.selector) && /data-theme(?:-preview)?="(?:dark|midnight)"/.test(d.selector) && !/["\])]\s+[.#[]/.test(d.selector.replace(/,\s*/g, ',')) && !d.atRules.includes('@media not print'))
        .map((d) => `${file}:${d.line} ${d.selector.slice(0, 60)} ${d.prop}`),
    );
    expect(bad).toEqual([]);
  });
});
