/**
 * The sidebar's per-device choices (localStorage `emp.sb.*`): which sections are closed, which show every row, and
 * how each section is ordered. One small store, so a section and whatever depends on it (rows leave their own section
 * only while Favorites is open) always agree.
 */
import { useSyncExternalStore } from "react";

const cache = new Map<string, string | null>();
const listeners = new Set<() => void>();

export function sidebarPref(key: string): string | null {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let v: string | null = null;
  try {
    v = localStorage.getItem(key);
  } catch {
    /* storage unavailable: defaults, for this session */
  }
  cache.set(key, v);
  return v;
}

export function setSidebarPref(key: string, value: string): void {
  if (cache.get(key) === value) return;
  cache.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the choice lasts for this session */
  }
  for (const f of listeners) f();
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export function useSidebarPref(key: string): string | null {
  return useSyncExternalStore(subscribe, () => sidebarPref(key));
}

/** Whether a section is open (remembered per device; open unless it was closed). */
export function useSectionOpen(id: string): [boolean, () => void] {
  const key = `emp.sb.${id}`;
  const open = useSidebarPref(key) !== "0";
  return [open, () => setSidebarPref(key, open ? "0" : "1")];
}
