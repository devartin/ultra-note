/**
 * Whether the Mac's traffic lights are drawn over the window's top-left corner (the overlay title bar): the sidebar,
 * or the top bar while the sidebar is hidden, leaves room for them. In full screen they are gone, and so is the room.
 */
import { useSyncExternalStore } from "react";
import { isMac, isTauri } from "@/lib/platform";

let fullscreen = false;
const listeners = new Set<() => void>();
let asking = false;

async function read() {
  if (asking) return;
  asking = true;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const next = await getCurrentWindow().isFullscreen();
    if (next !== fullscreen) {
      fullscreen = next;
      for (const f of listeners) f();
    }
  } catch {
    /* not allowed or not available: keep the room for the lights */
  } finally {
    asking = false;
  }
}

function subscribe(f: () => void): () => void {
  if (!isTauri || !isMac) return () => undefined;
  if (!listeners.size) {
    window.addEventListener("resize", read);
    void read();
  }
  listeners.add(f);
  return () => {
    listeners.delete(f);
    if (!listeners.size) window.removeEventListener("resize", read);
  };
}

export function useTrafficLights(): boolean {
  return useSyncExternalStore(subscribe, () => isTauri && isMac && !fullscreen);
}
