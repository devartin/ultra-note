/// <reference types="node" />
/**
 * Token contrast test (docs/design/LOOK.md §2): resolve the tokens for light, dark and midnight (× every accent where the
 * pair involves the accent) and check WCAG 2.x ratios. ALL text (quiet text too) is ≥ 4.5:1 on every surface it can
 * sit on: ink, accent, the seven content colours (on the page, in the sidebar, in a well, on a menu and on their own wash)
 * and what is late; marks and UI boundaries (focus ring, strong border, checked fills, bars, a calendar's square) ≥ 3:1. The allowlist is empty: a new failure fails CI.
 */
import { describe, expect, test } from 'vitest';
import { cssFiles, read, tsFiles } from './files';
import { contrast, hex, over, type Rgba } from './color';
import { collectRootDecls, evalColor, resolveTokens, substitute, type Appearance } from './tokens';
import { CONTRAST_ALLOWLIST } from './contrast-allowlist';

const SHEETS = ['src/styles/tokens.css', 'src/styles/material.css', 'src/styles/theme.css'];
const THEMES: Appearance['theme'][] = ['light', 'dark', 'midnight'];
const ACCENTS = ['graphite', 'iris', 'ocean', 'jade', 'amber', 'ruby', 'orchid'];

const SURFACES = ['--bg-window', '--bg-canvas', '--bg-surface-1', '--bg-surface-2', '--bg-surface-3', '--bg-overlay', '--panel-top', '--well-bg'];
/** Where tertiary text (hints, axis labels, placeholders) is used: everything but the darkest track. */
const TERTIARY_SURFACES = ['--bg-window', '--bg-canvas', '--bg-surface-1', '--bg-surface-2', '--bg-overlay', '--panel-top', '--well-bg'];
/** The content colours (LOOK.md §2): a person's own things. */
const HUES = ['blue', 'teal', 'green', 'amber', 'coral', 'rose', 'slate'];
const READING_SURFACES = ['--bg-canvas', '--bg-surface-1', '--panel-top'];

interface Pair {
  fg: string;
  bg: string;
  min: number;
  /** Depends on the accent: checked for every accent, otherwise only for graphite. */
  accent?: boolean;
}

const PAIRS: Pair[] = [
  ...['--text-primary', '--text-secondary'].flatMap((fg) => SURFACES.map((bg) => ({ fg, bg, min: 4.5 }))),
  ...TERTIARY_SURFACES.map((bg) => ({ fg: '--text-tertiary', bg, min: 4.5 })),
  { fg: '--text-tertiary', bg: '--bg-surface-3', min: 3 },
  // content colours: words in them (a tag, an event's name, "2 days late") and their marks (a square, a bar, a dot)
  ...HUES.flatMap((h) => [
    ...['--bg-canvas', '--bg-window', '--bg-well', '--bg-overlay', `--c-${h}-wash`].map((bg) => ({ fg: `--c-${h}-text`, bg, min: 4.5 })),
    { fg: '--text-primary', bg: `--c-${h}-wash`, min: 4.5 },
    { fg: '--text-secondary', bg: `--c-${h}-wash`, min: 4.5 },
    ...['--bg-canvas', '--bg-overlay'].map((bg) => ({ fg: `--c-${h}`, bg, min: 3 })),
  ]),
  // places have no colour of their own: the old roles are ink and the accent
  { fg: '--area-text', bg: '--bg-canvas', min: 4.5 },
  { fg: '--area-text', bg: '--area-wash', min: 4.5 },
  { fg: '--on-area', bg: '--area', min: 4.5 },
  // late or over
  ...['--bg-canvas', '--bg-window', '--bg-well', '--bg-overlay', '--late-wash'].map((bg) => ({ fg: '--late-text', bg, min: 4.5 })),
  { fg: '--late', bg: '--bg-canvas', min: 3 },
  ...['--bg-canvas', '--bg-window', '--bg-surface-2', '--bg-overlay', '--now-wash'].map((bg) => ({ fg: '--now-text', bg, min: 4.5 })),
  { fg: '--text-primary', bg: '--now-wash', min: 4.5 },
  { fg: '--on-now', bg: '--now', min: 4.5 },
  { fg: '--now', bg: '--bg-surface-3', min: 3 },
  // keys and checked fills
  { fg: '--slab-p-fg', bg: '--slab-p-face-b', min: 4.5, accent: true },
  { fg: '--slab-d-fg', bg: '--btn-destructive', min: 4.5 },
  { fg: '--lit-fg', bg: '--lit-a', min: 4.5, accent: true },
  ...['--gain-text', '--loss-text', '--warning-text', '--info-text'].flatMap((fg) => READING_SURFACES.map((bg) => ({ fg, bg, min: 4.5 }))),
  ...READING_SURFACES.map((bg) => ({ fg: '--accent-text', bg, min: 4.5, accent: true })),
  { fg: '--accent-contrast', bg: '--accent-solid', min: 4.5, accent: true },
  { fg: '--text-on-inverse', bg: '--bg-inverse', min: 4.5 },
  { fg: '--tooltip-fg', bg: '--tooltip-bg', min: 4.5 },
  ...['--bg-canvas', '--bg-surface-1', '--panel-top'].map((bg) => ({ fg: '--ring', bg, min: 3, accent: true })),
  ...['--bg-canvas', '--bg-surface-1', '--bg-overlay'].map((bg) => ({ fg: '--border-strong', bg, min: 3 })),
];

const pairId = (app: Appearance, p: Pair) => `${app.theme}/${app.accent}: ${p.fg} on ${p.bg}`;

interface Result {
  id: string;
  ratio: number;
  min: number;
  detail: string;
}

function evaluate(): { results: Result[]; unresolved: string[] } {
  const decls = collectRootDecls(SHEETS.map(read));
  const results: Result[] = [];
  const unresolved: string[] = [];
  for (const theme of THEMES) {
    for (const accent of ACCENTS) {
      const app = { theme, accent };
      const tokens = resolveTokens(decls, app);
      const color = (name: string): Rgba | null => {
        const raw = tokens.get(name);
        return raw === undefined ? null : evalColor(substitute(raw, tokens));
      };
      const window = color('--bg-window');
      for (const p of PAIRS) {
        if (!p.accent && accent !== 'graphite') continue;
        const fg = color(p.fg);
        let bg = color(p.bg);
        if (!fg || !bg || !window) {
          unresolved.push(pairId(app, p));
          continue;
        }
        if (bg.a < 1) bg = over(bg, window);
        const ratio = contrast(fg, bg);
        results.push({ id: pairId(app, p), ratio, min: p.min, detail: `${hex(fg)} on ${hex(bg)} = ${ratio.toFixed(2)}:1 (needs ${p.min}:1)` });
      }
    }
  }
  return { results, unresolved };
}

describe('token contrast', () => {
  const { results, unresolved } = evaluate();
  const allow = new Set(CONTRAST_ALLOWLIST);

  test('every token pair resolves to a colour', () => {
    expect(unresolved).toEqual([]);
    expect(results.length).toBeGreaterThan(100);
  });

  test('all text ≥ 4.5:1 (content colours and late included), marks and UI boundaries ≥ 3:1', () => {
    const failing = results.filter((r) => r.ratio + 1e-9 < r.min);
    const regressions = failing.filter((r) => !allow.has(r.id)).map((r) => `${r.id}  ${r.detail}`);
    const nowPassing = [...allow].filter((id) => results.some((r) => r.id === id && r.ratio + 1e-9 >= r.min));
    if (nowPassing.length) console.info(`[contrast] these allowlisted pairs pass now; delete them from contrast-allowlist.ts:\n  ${nowPassing.join('\n  ')}`);
    if (process.env.GUARDS_REPORT === '1') console.info(`[contrast] ${results.length} pairs, ${failing.length} below target:\n  ${failing.map((r) => `${r.id}  ${r.detail}`).join('\n  ')}`);
    expect(regressions, 'New contrast failures (fix the token, do not extend the allowlist)').toEqual([]);
  });

  test('places have no colour (LOOK.md §1): no [data-area] rule sets one, and nothing reads an area ink', () => {
    const css = read('src/styles/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect([...css.matchAll(/\[data-area[^{]*\{[^}]*\}/g)].map((m) => m[0])).toEqual([]);
    expect([...cssFiles(), ...tsFiles()].filter((f) => /--ink-(writing|money|doing|on-area)/.test(read(f)))).toEqual([]);
  });

  test('neutrals are neutral, never warm: no surface, text or border leans yellow or red', () => {
    const decls = collectRootDecls(SHEETS.map(read));
    const NEUTRALS = [...SURFACES, '--bg-inverse', '--text-primary', '--text-secondary', '--text-tertiary', '--text-disabled', '--border-subtle', '--border', '--border-strong', '--border-field', '--border-field-hover', '--state-hover', '--state-active', '--state-selected', '--ring-warm', '--key-ink-a', '--key-ink-b', '--key-paper', '--tooltip-bg', '--tooltip-fg', '--block-gray-text', '--block-gray-bg', '--cat-7', '--cat-8', '--cat-other', '--accent-swatch-graphite'];
    const warm: string[] = [];
    for (const theme of THEMES) {
      const tokens = resolveTokens(decls, { theme, accent: 'graphite' });
      for (const name of NEUTRALS) {
        const c = evalColor(substitute(tokens.get(name) ?? '', tokens));
        if (!c || c.r > c.b + 0.5) warm.push(`${theme}: ${name} ${c ? hex(c) : 'unresolved'}`);
      }
    }
    expect(warm).toEqual([]);
  });

  test('the allowlist only names real pairs', () => {
    const ids = new Set(results.map((r) => r.id));
    expect(CONTRAST_ALLOWLIST.filter((id) => !ids.has(id))).toEqual([]);
  });
});
