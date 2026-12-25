/** Give the focus back to where it was when a sheet closes (screen readers, keyboards). */
import { isEditable } from './keyboard';

/** Call before the sheet takes the focus; run the result once the app is no longer inert. */
export function rememberFocus(): () => void {
  const was: Element | null = typeof document === 'undefined' ? null : document.activeElement;
  return () => {
    // Something else has it already, or it was a field: focusing that again would bring the keyboard back up.
    if (document.activeElement && document.activeElement !== document.body) return;
    if (was instanceof HTMLElement && was !== document.body && was.isConnected && !isEditable(was)) (was as HTMLElement).focus({ preventScroll: true });
  };
}
