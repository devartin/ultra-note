/**
 * The iPhone app after unlocking (IPHONE.md §7.1): four stacks, the tab bar, and whatever sheet is open. It replaces the
 * desktop Shell; everything under it calls the same `api`, stores and `navigate()`.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { ROUTE_READY_EVENT } from '@/app/routeReady';
import { requestIdle } from '@/lib/idle';
import { useNav } from '@/stores/nav';
import { useWorkspace } from '@/stores/workspace';
import { usePhoneEnv } from './env';
import { PhoneHost } from './kit/PhoneHost';
import { clearOverlays, setCaptureRenderer, useOverlays } from './kit/overlays';
import { installBridge } from './nav/bridge';
import { comingApps, comingId } from './nav/coming';
import { rootOf, type TabId } from './nav/routes';
import { NoteScreen, preloadScreen } from './nav/screens';
import { Stack } from './nav/Stack';
import { usePhoneNav } from './nav/store';
import { TabBar } from './nav/TabBar';
import { useOpenBackup } from './settings/openBackup';

const loadCapture = () => import('./capture/CaptureSheet');
const CaptureSheet = lazy(loadCapture);

/** How long fingers must have been still before the next chunk loads. */
const STILL_MS = 1200;

/**
 * After Today is on screen, and only while nothing else happens: the capture sheet with its date parser (one press
 * away from everywhere), the other tabs, then the editor, which is the biggest.
 */
function warmAtIdle(): () => void {
  let live = true;
  const steps: (() => unknown)[] = [
    loadCapture,
    () => {
      for (const t of usePhoneNav.getState().tabs) preloadScreen(rootOf(t));
    },
    // Pulling a list down opens it at once.
    () => preloadScreen({ t: 'search' }),
    () => NoteScreen.load(),
  ];
  // Evaluating a big chunk holds the main thread, so it waits until fingers have been still for a moment: a gesture that
  // lands in the middle of it would be lost.
  let touched = 0;
  const onTouch = () => (touched = performance.now());
  window.addEventListener('pointerdown', onTouch, { capture: true, passive: true });
  window.addEventListener('pointermove', onTouch, { capture: true, passive: true });
  const next = () => {
    if (!live) return;
    if (performance.now() - touched < STILL_MS && touched) return void window.setTimeout(() => requestIdle(next), STILL_MS);
    const step = steps.shift();
    if (!step) return;
    void Promise.resolve(step())
      .catch(() => undefined)
      .then(() => requestIdle(next, { timeout: 2000 }));
  };
  const go = () => {
    window.removeEventListener(ROUTE_READY_EVENT, go);
    requestIdle(next, { timeout: 2000 });
  };
  window.addEventListener(ROUTE_READY_EVENT, go);
  return () => {
    live = false;
    window.removeEventListener(ROUTE_READY_EVENT, go);
    window.removeEventListener('pointerdown', onTouch, { capture: true });
    window.removeEventListener('pointermove', onTouch, { capture: true });
  };
}

export default function MobileRoot() {
  usePhoneEnv();
  useOpenBackup();
  const tabs = usePhoneNav((s) => s.tabs);
  const tab = usePhoneNav((s) => s.tab);
  const modal = useOverlays((s) => s.open > 0);
  // The stacks start before the first render, from where boot opened the workspace.
  useState(() => usePhoneNav.getState().start(useNav.getState().route));

  // A tab is built the first time it is opened and kept from then on.
  const [visited, setVisited] = useState<TabId[]>([tab]);
  if (!visited.includes(tab)) setVisited([...visited, tab]);

  useEffect(() => {
    setCaptureRenderer((p) => (
      <Suspense fallback={null}>
        <CaptureSheet {...p} />
      </Suspense>
    ));
    const off = installBridge();
    // While first run still sets apps up, their tabs can be pressed already: what they show then is loaded at once.
    const [coming] = comingApps(useWorkspace.getState().lifeapps);
    if (coming) preloadScreen({ t: 'app', instanceId: comingId(coming) });
    const cool = warmAtIdle();
    return () => {
      cool();
      off();
      clearOverlays();
      setCaptureRenderer(null);
    };
  }, []);

  return (
    <>
      <main className="ph-app" inert={modal}>
        {visited
          .filter((t) => tabs.includes(t))
          .map((t) => (
            <Stack key={t} tab={t} active={t === tab} />
          ))}
        <TabBar />
      </main>
      <PhoneHost />
      <div className="ph-kb-preview" aria-hidden />
    </>
  );
}
