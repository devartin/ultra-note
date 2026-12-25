/**
 * What the phone sets up once around the interface: `[data-phone]` styles, safe areas, the keyboard, the text size, and
 * what happens when iOS puts the app away and brings it back (IPHONE.md §3.1, §5.2). Used by MobileRoot, MobileLock
 * and MobileOnboarding, whichever comes first.
 */
import { useEffect } from 'react';
import { PHONE_PREVIEW } from '@/lib/phone';
import { flushAll } from '@/stores/flush';
import { installKeyboard } from './kit/keyboard';
import { measureType } from './kit/typeScale';
import './mobile.css';

let installed = false;

export function installPhone(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const root = document.documentElement;
  root.setAttribute('data-phone', '');
  if (PHONE_PREVIEW && new URLSearchParams(location.search).get('safe') === '1') {
    // Dynamic Island and home indicator of an iPhone 16, for the browser preview.
    root.style.setProperty('--sat', '59px');
    root.style.setProperty('--sab', '34px');
  }
  measureType();
  installKeyboard();
  // iOS gives `:active` only to pages that listen for touches.
  document.addEventListener('touchstart', () => undefined, { passive: true });
  document.addEventListener('visibilitychange', () => {
    // iOS may end the app at any time once it is out of sight.
    if (document.visibilityState === 'hidden') void flushAll();
    else measureType();
  });
}

/** For the first screen of a phase (lock, first run, the app itself). */
export function usePhoneEnv(): void {
  useEffect(installPhone, []);
}
installPhone();
