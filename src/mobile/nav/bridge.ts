/**
 * Keeps shared code working on the phone (IPHONE.md §2.3). Features call `navigate(route)`, `useUi.openPeek(route)`,
 * `openPalette()`; the phone answers all three with its own stacks.
 *
 * While the phone is on screen the router store's `navigate`, `goBack` and `goForward` go to `usePhoneNav`. They are
 * replaced rather than watched, because `navigate` to the route the router already has changes nothing, and on the phone
 * that can still be a journey (from Browse, which the router does not know, back to Today). Every move is mirrored back
 * with `{ replace: true }`, so `useRoute()`, the URL and links in documents stay right.
 */
import { useSetup } from '@/features/vault/Onboarding/setup';
import { api, listen } from '@/backend';
import type { AppRoute } from '@/app/router';
import { useNav } from '@/stores/nav';
import { notify } from '@/stores/toasts';
import { useUi } from '@/stores/ui';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet } from '../kit/overlays';
import { isPhoneOnly, normalise, sameRoute, type PhoneRoute } from './routes';
import { topRoute, usePhoneNav } from './store';

/** Undo `installBridge` (lock, and tests). */
export function installBridge(): () => void {
  const desktop = useNav.getState();
  const { navigate, goBack, goForward } = desktop;
  /** Set while the phone writes the router store, so its own change does not come back. */
  let mirroring = false;

  const mirror = (r: PhoneRoute) => {
    if (isPhoneOnly(r)) return;
    mirroring = true;
    navigate(r, { replace: true });
    mirroring = false;
  };

  const back = (): boolean => {
    const s = usePhoneNav.getState();
    if (s.stacks[s.tab].length < 2) return false;
    s.pop();
    return true;
  };

  useNav.setState({
    navigate: (route: AppRoute, opts) => usePhoneNav.getState().open(route, { replace: opts?.replace }),
    goBack: back,
    goForward: () => false,
  });

  const offs = [
    usePhoneNav.subscribe((s, prev) => {
      const top = topRoute(s);
      if (sameRoute(top, topRoute(prev))) return;
      mirror(top);
    }),
    // Anything that writes the store without its actions (`reset`).
    useNav.subscribe((s, prev) => {
      if (mirroring || s.route === prev.route) return;
      if (s.route.t === 'lock' || s.route.t === 'onboarding') return;
      if (!sameRoute(normalise(s.route), topRoute())) usePhoneNav.getState().open(s.route);
    }),
    useUi.subscribe((s, prev) => {
      if (s.peek && s.peek !== prev.peek) {
        const to = s.peek;
        s.closePeek();
        usePhoneNav.getState().open(to);
      }
      if (s.paletteOpen && !prev.paletteOpen) {
        const q = s.paletteQuery;
        s.closePalette();
        usePhoneNav.getState().open(q ? { t: 'search', q } : { t: 'search' });
      }
      if (s.importOpen && !prev.importOpen) {
        s.setImportOpen(false);
        notify.info('Import files on your Mac', { description: 'Then send the workspace to this iPhone.' });
      }
      if (s.openExternal.length && s.openExternal !== prev.openExternal) askExternal();
    }),
    listen('reminder:due', (e) => void import('../calendar/Banner').then((m) => m.showBanner(e))),
    useWorkspace.subscribe((s, prev) => {
      if (s.lifeapps !== prev.lifeapps) usePhoneNav.getState().syncTabs();
    }),
    // First run that goes on after a restart: its apps get their tabs together, not one by one.
    useSetup.subscribe((s, prev) => {
      if (s.rows.length && !prev.rows.length) usePhoneNav.getState().syncTabs();
    }),
  ];

  let asking: string | null = null;
  function askExternal(): void {
    const p = useUi.getState().openExternal[0];
    if (!p || asking === p.requestId) return;
    asking = p.requestId;
    const answer = (allow: boolean, remember = false) => {
      asking = null;
      void useUi.getState().answerOpenExternal(p.requestId, allow, remember).catch(() => undefined);
    };
    actionSheet({
      title: `Open ${p.host} in your browser?`,
      message: p.punycode && p.punycode !== p.host ? `${p.url}\nThe real address is ${p.punycode}` : p.url,
      actions: [
        { label: 'Open', onPress: () => answer(true) },
        { label: 'Always open this site', onPress: () => answer(true, true) },
      ],
      onCancel: () => answer(false),
    });
  }

  mirror(topRoute());
  return () => {
    for (const off of offs) off();
    useNav.setState({ navigate, goBack, goForward });
  };
}

/** The phone's own settings (IPHONE.md: kv `ui.phone`). */
export const PHONE_NS = 'ui.phone' as const;
export const phoneKv = {
  get: (key: string): Promise<unknown> => api.kv.get({ ns: PHONE_NS, key }),
  set: (key: string, value: unknown): Promise<void> => api.kv.set({ ns: PHONE_NS, key, value }),
};
