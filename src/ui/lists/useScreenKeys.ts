/**
 * Keys for a whole screen ("n" for new, "/" to search, "alt+shift+s"): they work from the moment it opens, wherever the
 * focus is, also still on the sidebar row that opened it. Not while typing, not while a dialog, a menu, a list or the
 * palette is open, and not for keys pressed in a page open at the side. A handler returns false to let the key through.
 */
import { useEffect, useRef } from "react";
import { isEditableTarget, overlayOpen } from "@/app/shortcuts";
import { pressedIn } from "./keys";

export type ScreenKeys = Readonly<Record<string, (e: KeyboardEvent) => unknown>>;

export function useScreenKeys(keys: ScreenKeys, { enabled = true, peek = false }: { enabled?: boolean; peek?: boolean } = {}): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || isEditableTarget(e.target)) return;
      const run = pressedIn(e, latest.current);
      if (!run || (!peek && e.target instanceof Element && e.target.closest(".emp-peek")) || overlayOpen()) return;
      if (run(e) !== false) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, peek]);
}
