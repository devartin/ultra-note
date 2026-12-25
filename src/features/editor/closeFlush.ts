/**
 * Closing the window keeps the last words typed (ED-04). With a `tauri://close-requested` listener Tauri holds the
 * close and leaves it to the page: pending saves (every registered flusher: editors, spreadsheets) get up to 1.5 s,
 * then the listener is removed and the window closes for real. Installed once per page, by the first editor that
 * autosaves.
 *
 * Tauri forgets a page's JS listeners only when the webview is destroyed, not when it reloads (the lock reload in
 * state.rs `reload_webview`). A listener left behind by the previous page would hold every later close for a callback
 * that no longer exists, so the window could not be closed at all. Hence:
 * - the listener lets go as soon as the vault locks (the reload follows 250 ms later) and on `pagehide`;
 * - its id is kept in sessionStorage (which survives the reload), and the next page removes any id still there before
 *   it registers its own.
 */
import { flushAll } from '@/stores/flush';
import { listen } from '@/backend';
import { isMac, isTauri } from '@/lib/platform';

const CLOSE_EVENT = 'tauri://close-requested';
const STALE_KEY = 'emp.closeFlush.listenerIds';

let installed = false;

function readIds(): number[] {
  try {
    const v: unknown = JSON.parse(window.sessionStorage.getItem(STALE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
}

function writeIds(ids: number[]): void {
  try {
    if (ids.length) window.sessionStorage.setItem(STALE_KEY, JSON.stringify(ids));
    else window.sessionStorage.removeItem(STALE_KEY);
  } catch {
    /* storage blocked: the lock-time release still covers the reload */
  }
}

export function installCloseFlush(): void {
  // On a Mac the window only hides (lib.rs `hide_window`): the page lives on and saves as it loses the focus.
  if (installed || !isTauri || isMac) return;
  installed = true;
  void (async () => {
    try {
      const [{ invoke, transformCallback }, { getCurrentWindow }] = await Promise.all([
        import('@tauri-apps/api/core'),
        import('@tauri-apps/api/window'),
      ]);
      const win = getCurrentWindow();
      const unlisten = (eventId: number) => invoke('plugin:event|unlisten', { event: CLOSE_EVENT, eventId }).catch(() => undefined);

      // Listeners an earlier page of this window left behind.
      const stale = readIds();
      if (stale.length) {
        await Promise.all(stale.map(unlisten));
        writeIds([]);
      }

      let id: number | null = null;
      let closing = false;
      const release = async () => {
        if (id === null) return;
        const was = id;
        id = null;
        writeIds([]);
        await unlisten(was);
      };
      const handler = transformCallback(() => {
        if (closing) return;
        closing = true;
        void (async () => {
          try {
            await flushAll(1500);
          } finally {
            // Without a listener Tauri closes the window itself when asked again.
            await release();
            await win.close().catch(() => undefined);
          }
        })();
      });
      id = await invoke<number>('plugin:event|listen', { event: CLOSE_EVENT, target: { kind: 'Window', label: win.label }, handler });
      writeIds([id]);

      // The page is about to be replaced: a lock reloads the webview 250 ms after `vault:locked`.
      const offLocked = listen('vault:locked', () => {
        offLocked();
        void release();
      });
      window.addEventListener('pagehide', () => void release(), { once: true });
    } catch {
      installed = false;
    }
  })();
}
