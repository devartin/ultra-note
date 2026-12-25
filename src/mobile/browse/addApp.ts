/**
 * Adding an app the way first run does: with its defaults, and nothing asked. It goes on while you look at something
 * else, so its progress lives here and not in the screen. Each app is one step in the store: it is there or it is not.
 */
import { create } from 'zustand';
import { api, errorMessage, hasCode } from '@/backend';
import { firstAnswers } from '@/features/vault/Onboarding/firstAnswers';
import { useSetup } from '@/features/vault/Onboarding/setup';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';
import { haptic } from '../native';

export interface Adding {
  state: 'building' | 'failed';
  /** 0 to 1 */
  progress: number;
  error?: string;
}

const useOwn = create<Record<string, Adding>>(() => ({}));
const put = (appId: string, a: Adding | undefined) => useOwn.setState((s) => ({ ...s, [appId]: a }) as Record<string, Adding>);

/** What is happening with an app that is not there yet: added here, or by first run. */
export function useAdding(appId: string): Adding | undefined {
  const own = useOwn((s) => s[appId]);
  const first = useSetup((s) => s.rows.find((r) => r.appId === appId));
  if (own) return own;
  if (!first || first.state === 'done') return undefined;
  return first.state === 'error' ? { state: 'failed', progress: 0, error: first.error } : { state: 'building', progress: first.progress };
}

/** One at a time: they write to the same tables. */
let queue: Promise<unknown> = Promise.resolve();

export function addApp(appId: string): Promise<void> {
  const workspaceId = useWorkspace.getState().workspace?.id;
  if (!workspaceId || useOwn.getState()[appId]?.state === 'building') return Promise.resolve();
  put(appId, { state: 'building', progress: 0 });
  const run = queue.then(async () => {
    try {
      const vault = useSettings.getState().vault ?? (await api.settings.get()).vault ?? null;
      const { answers, disabledKeys } = await firstAnswers(appId, vault);
      const job = await api.lifeapp.install({
        appId,
        answers,
        mode: 'quick',
        disabledKeys,
        workspaceId,
        sampleData: false,
        onEvent: (e: { kind: string; done?: number; total?: number }) => {
          if (e.kind === 'progress' && e.total) put(appId, { state: 'building', progress: Math.min(1, (e.done ?? 0) / e.total) });
        },
      });
      const res = await job.result;
      // Tune up on the Mac starts from what the app was made with.
      if (Object.keys(answers).length) await api.kv.set({ ns: 'ui.lifeapps', key: `answers:${res.instanceId}`, value: answers }).catch(() => undefined);
    } catch (e) {
      // Already there: that is what was asked for.
      if (!hasCode(e, 'CONFLICT')) {
        put(appId, { state: 'failed', progress: 0, error: errorMessage(e) });
        haptic('warning');
        return;
      }
    }
    await useWorkspace.getState().refreshLifeapps();
    put(appId, undefined);
    haptic('success');
  });
  queue = run;
  return run;
}
