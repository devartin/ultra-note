/**
 * Closing the window keeps the last words typed (ED-04). With a `tauri://close-requested` listener Tauri holds the
 * close and leaves it to the page: pending saves (every registered flusher: editors, spreadsheets) get up to 1.5 s,
 * then the listener is removed and the window closes for real. Installed once, by the first editor that autosaves.
 */
import { flushAll } from '@/app/boot';
import { isTauri } from '@/lib/platform';

let installed = false;

export function installCloseFlush(): void {
  if (installed || !isTauri) return;
  installed = true;
  void (async () => {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      let closing = false;
      const off = await win.listen('tauri://close-requested', () => {
        if (closing) return;
        closing = true;
        void (async () => {
          try {
            await flushAll(1500);
          } finally {
            // Without a listener Tauri closes the window itself when asked again.
            // (UnlistenFn is typed void but returns the unlisten call's promise; wait for it before closing.)
            await Promise.resolve(off() as unknown).catch(() => undefined);
            await win.close().catch(() => undefined);
          }
        })();
      });
    } catch {
      installed = false;
    }
  })();
}
