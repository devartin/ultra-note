/**
 * Where the phone is: four tabs, each with its own stack of screens (IPHONE.md §2). This store is the source of truth;
 * `bridge.ts` keeps the desktop router in step, so shared code keeps calling `navigate(route)`.
 *
 *   usePhoneNav.getState().open(route)    go to a place: selects its tab, goes back to it, or pushes it
 *   usePhoneNav.getState().push(route)    always one screen deeper on this tab
 *   usePhoneNav.getState().pop()          back
 *   openCapture('expense')                the capture sheet, keyboard up
 *   openSheet((close) => <PhoneSheet open onClose={close} title="…">…</PhoneSheet>)
 */
import { create } from 'zustand';
import { useWorkspace } from '@/stores/workspace';
import { normalise, phoneKey, rootOf, sameRoute, sameScreen, tabsFor, type PhoneRoute, type TabId } from './routes';
import { forgetScroll } from './scrollMemory';

export type { FolderId, PhoneRoute, TabId } from './routes';
export { openCapture, openSheet } from '../kit/overlays';
export { useScreen, type ScreenInfo } from './screenContext';

export interface Move {
  kind: 'push' | 'pop' | 'swap';
  /** False when the finger already did the moving (swipe back) or nothing should move. */
  animate: boolean;
}

interface PhoneNavState {
  tabs: TabId[];
  tab: TabId;
  /** `stacks[tab][0]` is the tab's root. */
  stacks: Record<TabId, PhoneRoute[]>;
  /** How the last change happened (Stack.tsx animates by it). */
  move: Move;
  open(r: PhoneRoute, opts?: { replace?: boolean }): void;
  push(r: PhoneRoute): void;
  pop(opts?: { animate?: boolean }): void;
  popToRoot(): void;
  select(tab: TabId): void;
  /** Back to Today with every stack at its root (unlock, a new workspace). `then` opens on top of it. */
  start(then?: PhoneRoute | null): void;
  /** The installed apps changed: the tabs follow, and a stack whose root is gone starts over. */
  syncTabs(): void;
}

const ALL: TabId[] = ['today', 'tasks', 'calendar', 'money', 'habits', 'search', 'browse'];
const NOWHERE = new Set<PhoneRoute['t']>(['lock', 'onboarding']);

function freshStacks(): Record<TabId, PhoneRoute[]> {
  const tabs = tabsFor(useWorkspace.getState().lifeapps);
  return Object.fromEntries(ALL.map((t) => [t, tabs.includes(t) ? [rootOf(t)] : []])) as unknown as Record<TabId, PhoneRoute[]>;
}

/** What the last action was on the tab that is already selected: tapping it again at its root scrolls to the top. */
const topListeners = new Set<(tab: TabId) => void>();
export function onTabToTop(fn: (tab: TabId) => void): () => void {
  topListeners.add(fn);
  return () => topListeners.delete(fn);
}

export const usePhoneNav = create<PhoneNavState>()((set, get) => {
  const setStack = (tab: TabId, stack: PhoneRoute[], move: Move) => {
    const s = get();
    // Screens that are gone start at the top the next time they open.
    const old = s.stacks[tab];
    for (let i = stack.length; i < old.length; i++) forgetScroll(tab, i, old[i]);
    set({ tab, stacks: { ...s.stacks, [tab]: stack }, move });
  };

  return {
    tabs: tabsFor([]),
    tab: 'today',
    stacks: freshStacks(),
    move: { kind: 'swap', animate: false },

    open(route, opts = {}) {
      if (NOWHERE.has(route.t)) return;
      const r = normalise(route);
      const { tab, tabs, stacks } = get();
      const stack = stacks[tab];
      const top = stack[stack.length - 1];
      if (sameRoute(top, r)) return;
      // The same screen with another target (a block of this note, a list of Tasks): it stays and gets the new props.
      if (sameScreen(top, r)) return setStack(tab, [...stack.slice(0, -1), r], { kind: 'swap', animate: false });
      const home = tabs.find((t) => sameScreen(stacks[t][0], r));
      if (home) {
        if (home === tab) return setStack(tab, [r], { kind: 'pop', animate: true });
        return setStack(home, [r], { kind: 'swap', animate: false });
      }
      if (opts.replace && stack.length > 1) return setStack(tab, [...stack.slice(0, -1), r], { kind: 'swap', animate: false });
      if (stack.length > 1 && sameScreen(stack[stack.length - 2], r)) {
        return setStack(tab, [...stack.slice(0, -2), r], { kind: 'pop', animate: true });
      }
      get().push(r);
    },

    push(route) {
      if (NOWHERE.has(route.t)) return;
      const r = normalise(route);
      const { tab, stacks } = get();
      const stack = stacks[tab];
      // Two quick taps on a row are one push.
      if (sameScreen(stack[stack.length - 1], r)) return;
      forgetScroll(tab, stack.length, r);
      setStack(tab, [...stack, r], { kind: 'push', animate: true });
    },

    pop(opts = {}) {
      const { tab, stacks } = get();
      if (stacks[tab].length < 2) return;
      setStack(tab, stacks[tab].slice(0, -1), { kind: 'pop', animate: opts.animate !== false });
    },

    popToRoot() {
      const { tab, stacks } = get();
      if (stacks[tab].length < 2) return;
      setStack(tab, stacks[tab].slice(0, 1), { kind: 'pop', animate: true });
    },

    select(tab) {
      const s = get();
      if (!s.tabs.includes(tab)) return;
      if (tab !== s.tab) set({ tab, move: { kind: 'swap', animate: false } });
      else if (s.stacks[tab].length > 1) s.popToRoot();
      else for (const fn of topListeners) fn(tab);
    },

    start(then) {
      set({ tabs: tabsFor(useWorkspace.getState().lifeapps), tab: 'today', stacks: freshStacks(), move: { kind: 'swap', animate: false } });
      if (!then || then.t === 'home') return;
      get().open(then);
      // Where the app opens is not a journey: nothing slides.
      set({ move: { kind: 'swap', animate: false } });
    },

    syncTabs() {
      const s = get();
      const tabs = tabsFor(useWorkspace.getState().lifeapps);
      let changed = tabs.length !== s.tabs.length || tabs.some((t, i) => t !== s.tabs[i]);
      const stacks = { ...s.stacks };
      for (const t of ALL) {
        const on = tabs.includes(t);
        const root = on ? rootOf(t) : null;
        const old = stacks[t];
        if (!root) {
          if (old.length) {
            stacks[t] = [];
            changed = true;
          }
        } else if (!old.length || phoneKey(old[0]) !== phoneKey(root)) {
          stacks[t] = [root];
          changed = true;
        }
      }
      if (!changed) return;
      set({ tabs, stacks, tab: tabs.includes(s.tab) ? s.tab : 'today', move: { kind: 'swap', animate: false } });
    },
  };
});

/** The screen in front. */
export function topRoute(s: Pick<PhoneNavState, 'tab' | 'stacks'> = usePhoneNav.getState()): PhoneRoute {
  const stack = s.stacks[s.tab];
  return stack[stack.length - 1] ?? { t: 'home' };
}
