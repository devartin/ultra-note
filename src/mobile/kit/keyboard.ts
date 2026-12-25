/**
 * The keyboard (IPHONE.md §3.1). WebKit does not resize the page for it. In the app iOS says how much it covers
 * (`phone:keyboard`), because an app's web view tells the page nothing; in Safari the visual viewport shrinks. Either may
 * scroll the document. Here the height becomes `--kb` on <html> (screens, sheets and the toaster pad by it), the document
 * scroll is undone so bars never move, and the focused field is brought 16 px clear of it.
 *
 * iOS opens the keyboard only for a focus made inside a tap. When the field mounts after the tap, call
 * `primeKeyboard()` in the handler: a hidden field takes the focus and the keyboard, and the real field takes over.
 */
import { useSyncExternalStore } from 'react';
import { listen } from '@/backend';
import { PHONE_PREVIEW } from '@/lib/phone';

export interface KeyboardState {
  /** Pixels of the layout viewport the keyboard covers; 0 when it is down. */
  height: number;
  open: boolean;
}

/** Smaller differences are browser bars and rounding, not a keyboard. */
const MIN_HEIGHT = 80;
const CLEARANCE = 16;
const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="file"]):not([type="range"]), textarea, [contenteditable="true"], [contenteditable=""]';

let state: KeyboardState = { height: 0, open: false };
const listeners = new Set<() => void>();

function publish(height: number): void {
  if (height === state.height) return;
  state = { height, open: height > 0 };
  const root = document.documentElement;
  root.style.setProperty('--kb', `${height}px`);
  root.toggleAttribute('data-kb', height > 0);
  for (const l of listeners) l();
  if (height > 0) requestAnimationFrame(revealFocused);
}

export const isEditable = (el: Element | null): el is HTMLElement => !!el && el.matches(EDITABLE);

/** Scroll the nearest scroller so the focused field sits clear of the keyboard and of anything riding on it. */
export function revealFocused(): void {
  const el = document.activeElement;
  if (!isEditable(el)) return;
  const scroller = el.closest<HTMLElement>('[data-ph-scroll]');
  // A document is taller than the space above the keyboard: its editor keeps the caret in view.
  if (!scroller || el.isContentEditable) return;
  const box = el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const over = box.bottom + CLEARANCE - view.bottom;
  const under = view.top + CLEARANCE - box.top;
  if (over > 0) scroller.scrollTop += Math.min(over, box.top - view.top - CLEARANCE);
  else if (under > 0) scroller.scrollTop -= under;
}

/** Once iOS has spoken its word counts: the visual viewport of the app's web view does not know the keyboard. */
let told = false;

const unscroll = (): void => {
  if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
};

/** `phone:keyboard`. Sent before the keyboard moves, so the page moves with it. */
export function keyboardSays(height: number): void {
  told = true;
  const covered = Math.round(height);
  publish(covered < MIN_HEIGHT ? 0 : covered);
  unscroll();
}

function measure(): void {
  const vv = window.visualViewport;
  if (!vv || told) return unscroll();
  const covered = Math.round(window.innerHeight - vv.height - vv.offsetTop);
  // A pinch-zoomed viewport is smaller too; the app does not zoom, but iOS accessibility zoom can.
  publish(vv.scale > 1.01 || covered < MIN_HEIGHT ? 0 : covered);
  unscroll();
}

function simulate(height: number): () => void {
  const onIn = () => isEditable(document.activeElement) && publish(height);
  // The next field takes the focus in the same task: the keyboard stays up, as on the phone.
  const onOut = () => setTimeout(() => !isEditable(document.activeElement) && publish(0), 0);
  document.addEventListener('focusin', onIn);
  document.addEventListener('focusout', onOut);
  return () => {
    document.removeEventListener('focusin', onIn);
    document.removeEventListener('focusout', onOut);
  };
}

/** Follow the keyboard for as long as the app runs. */
export function installKeyboard(): () => void {
  const wanted = PHONE_PREVIEW ? Number(new URLSearchParams(location.search).get('kb')) : 0;
  if (wanted > 0) {
    document.documentElement.setAttribute('data-kb-preview', '');
    return simulate(wanted);
  }
  const quiet = listen('phone:keyboard', (e) => keyboardSays(e.height));
  const vv = window.visualViewport;
  if (!vv) return quiet;
  vv.addEventListener('resize', measure);
  vv.addEventListener('scroll', measure);
  measure();
  return () => {
    quiet();
    vv.removeEventListener('resize', measure);
    vv.removeEventListener('scroll', measure);
  };
}

export function useKeyboard(): KeyboardState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

export const keyboardOpen = (): boolean => state.open;
export const keyboardHeight = (): number => state.height;

/** Put the keyboard away. */
export function dismissKeyboard(): void {
  const el = document.activeElement;
  if (isEditable(el)) el.blur();
}

let primer: HTMLInputElement | null = null;
/** Longest the hidden field keeps the keyboard up for a field that never came. */
const PRIMER_MAX_MS = 1500;

/** Focus a hidden field inside the tap, so iOS raises the keyboard now; the field that mounts next takes it over. */
export function primeKeyboard(): void {
  if (typeof document === 'undefined') return;
  if (!primer) {
    primer = document.createElement('input');
    primer.className = 'ph-primer';
    primer.setAttribute('aria-hidden', 'true');
    primer.tabIndex = -1;
    primer.autocomplete = 'off';
    document.body.appendChild(primer);
  }
  const el = primer;
  el.focus({ preventScroll: true });
  setTimeout(() => document.activeElement === el && el.blur(), PRIMER_MAX_MS);
}
