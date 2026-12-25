/** On a Mac the desktop app turns `window.print()` into a call its own security filter refuses, so nothing happens: a screen prints with `printView` (shell/pageExport), which asks the backend. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

test('no screen calls window.print() itself', () => {
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  // The browser preview has no backend to ask.
  const calls = files('src').filter((f) => !f.includes('backend/mock') && !/\.test\./.test(f) && /\bwindow\s*\.\s*print\s*\(/.test(code(f)));
  expect(calls).toEqual([]);
});
