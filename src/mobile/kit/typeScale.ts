/**
 * Dynamic Type (IPHONE.md §3): the iPhone's text size becomes `--type-scale` on <html>. Every size in mobile.css is
 * `calc(Npx * var(--type-scale))`. From 1.35 `html[data-type="large"]` stacks what sits side by side.
 */
import { useSyncExternalStore } from 'react';
import { PHONE_PREVIEW } from '@/lib/phone';

const BODY = 17;
const MIN = 0.85;
const MAX = 1.6;
export const LARGE = 1.35;

let scale = 1;
const listeners = new Set<() => void>();

function read(): number {
  if (PHONE_PREVIEW) {
    const v = Number(new URLSearchParams(location.search).get('type'));
    if (v > 0) return v;
  }
  // Only WebKit on Apple platforms knows this font; anywhere else the body size is 17.
  if (!window.CSS?.supports('font', '-apple-system-body') || !/iPhone|iPad|iPod/.test(navigator.userAgent)) return 1;
  const probe = document.createElement('span');
  probe.className = 'ph-type-probe';
  probe.textContent = 'x';
  document.body.appendChild(probe);
  const size = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return Number.isFinite(size) && size > 0 ? size / BODY : 1;
}

/** Measure again (at start, and on every return to the app: the size is changed in the iPhone's Settings). */
export function measureType(): void {
  const next = Math.round(Math.min(MAX, Math.max(MIN, read())) * 100) / 100;
  const root = document.documentElement;
  root.style.setProperty('--type-scale', String(next));
  if (next >= LARGE) root.setAttribute('data-type', 'large');
  else root.removeAttribute('data-type');
  if (next === scale) return;
  scale = next;
  for (const l of listeners) l();
}

export function useTypeScale(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => scale,
    () => scale,
  );
}
