/**
 * The one message Today may show, above the list: the first of these that applies. A reminder that came while you were
 * away, apps still being set up (or one that failed), a recovery key that was never saved, and, for a workspace that was
 * just made here, bringing the one from your Mac.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/backend';
import type { Reminder } from '@/backend/types';
import { appName } from '@/features/lifeapps/identity';
import { retrySetup, useSetup } from '@/features/vault/Onboarding/setup';
import { useVault } from '@/stores/vault';
import { done, openReminded, rules, snooze } from '../calendar/remind';
import { phoneKv } from '../nav/bridge';
import { usePhoneNav } from '../nav/store';
import { openBring } from '../settings/openBackup';

const DAY = 86_400_000;
/** How long a reminder's banner stands (calendar/Banner.tsx). */
const BANNER_MS = 30_000;
/** kv `ui.phone`: "Not now" on bringing the Mac's workspace. */
const BRING = 'noBring';

/** The newest reminder that fired in the last day and was not answered. */
function useMissed(active: boolean): [Reminder | null, () => void] {
  const [missed, setMissed] = useState<Reminder | null>(null);
  const again = useRef(0);
  const load = useCallback(() => {
    const now = Date.now();
    window.clearTimeout(again.current);
    api.reminder.list({ from: now - DAY, to: now }).then(
      (list) => {
        const came = list.filter((r) => r.fired && !r.recurring).sort((a, b) => b.fireAt - a.fireAt);
        // One that came just now is on the banner: it moves here when the banner has gone.
        const old = came.filter((r) => now - r.fireAt >= BANNER_MS);
        if (old.length < came.length) again.current = window.setTimeout(load, BANNER_MS);
        setMissed(old[0] ?? null);
      },
      () => setMissed(null),
    );
  }, []);
  useEffect(() => () => window.clearTimeout(again.current), []);
  useEffect(() => {
    if (!active) return;
    load();
    const shown = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', shown);
    let off: (() => void) | null = null;
    let live = true;
    void rules().then((m) => {
      if (!live) return;
      window.addEventListener(m.REMINDERS_CHANGED, load);
      off = () => window.removeEventListener(m.REMINDERS_CHANGED, load);
    });
    return () => {
      live = false;
      off?.();
      document.removeEventListener('visibilitychange', shown);
    };
  }, [active, load]);
  return [missed, load];
}

function Notice({ title, onPress, children }: { title: ReactNode; onPress?(): void; children?: ReactNode }) {
  return (
    <div className="ph-today-notice" role="status">
      {onPress ? (
        <button type="button" className="ph-today-notice-text" onClick={onPress}>
          {title}
        </button>
      ) : (
        <p className="ph-today-notice-text">{title}</p>
      )}
      {children}
    </div>
  );
}
const Act = ({ children, onPress, main }: { children: string; onPress(): void; main?: boolean }) => (
  <button type="button" className="ph-today-notice-act" data-main={main ? '' : undefined} onClick={onPress}>
    {children}
  </button>
);

/** `fresh`: the workspace was made on this iPhone and has little in it yet. */
export function useNotice({ active, fresh }: { active: boolean; fresh: boolean }): ReactNode {
  const [missed, reload] = useMissed(active);
  const rows = useSetup((s) => (s.active ? s.rows : NONE));
  const unsaved = useVault((s) => !!s.status?.encrypted && s.status.state === 'unlocked' && !s.status.recoveryConfirmed);
  const [bring, setBring] = useState(false);
  useEffect(() => {
    if (!fresh) return setBring(false);
    let live = true;
    phoneKv.get(BRING).then(
      (v) => live && setBring(v !== true),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [fresh]);

  if (missed)
    return (
      <Notice title={missed.text || 'Reminder'} onPress={() => void openReminded(missed)}>
        <Act onPress={() => snooze(missed.id, reload)}>Snooze</Act>
        <Act main onPress={() => void done(missed).then(reload)}>
          Done
        </Act>
      </Notice>
    );
  const failed = rows.find((r) => r.state === 'error');
  if (failed)
    return (
      <Notice title={`${appName(failed.appId)} did not finish setting up`}>
        <Act main onPress={() => void retrySetup()}>
          Try again
        </Act>
      </Notice>
    );
  const at = rows.findIndex((r) => r.state !== 'done');
  if (at >= 0) return <Notice title={`Setting up ${appName(rows[at].appId)}${rows.length > 1 ? `, ${at + 1} of ${rows.length}` : ''}`} />;
  if (unsaved)
    return (
      <Notice title="Save your recovery key. It is the only way in if you forget your password.">
        <Act main onPress={() => usePhoneNav.getState().open({ t: 'settings', section: 'privacy' })}>
          Save it
        </Act>
      </Notice>
    );
  if (bring)
    return (
      <Notice title="Already use it on a Mac?">
        <Act
          onPress={() => {
            setBring(false);
            void phoneKv.set(BRING, true).catch(() => undefined);
          }}
        >
          Not now
        </Act>
        <Act main onPress={() => openBring()}>
          Bring it
        </Act>
      </Notice>
    );
  return null;
}
const NONE: ReturnType<typeof useSetup.getState>['rows'] = [];
