/**
 * Apps that were asked for and are not there yet: what was ticked on the welcome screen, and first run's own list when it
 * goes on after a restart. The tab bar counts them from its first frame, so no tab changes under a thumb while they are
 * being set up.
 */
import { create } from 'zustand';
import type { LifeAppInstance } from '@/backend/types';
import { useSetup } from '@/features/vault/Onboarding/setup';

const useAsked = create<{ apps: readonly string[] }>(() => ({ apps: [] }));

/** First run is about to set these up. */
export const expectApps = (apps: readonly string[]): void => useAsked.setState({ apps });

/** The apps still on their way, given the installed ones. */
export function comingApps(installed: readonly Pick<LifeAppInstance, 'appId' | 'detached'>[]): string[] {
  const there = new Set(installed.filter((a) => !a.detached).map((a) => a.appId));
  const { apps } = useAsked.getState();
  // Once an app has come it is no longer expected: taking it off later takes its tab off too.
  if (apps.some((a) => there.has(a))) useAsked.setState({ apps: apps.filter((a) => !there.has(a)) });
  const rows = useSetup.getState().rows.filter((r) => r.state !== 'done').map((r) => r.appId);
  return [...new Set([...apps, ...rows])].filter((a) => !there.has(a));
}

const PREFIX = 'setup:';
/** The place of an app that has no instance yet. */
export const comingId = (appId: string): string => PREFIX + appId;
export const comingAppOf = (instanceId: string): string | null => (instanceId.startsWith(PREFIX) ? instanceId.slice(PREFIX.length) : null);
