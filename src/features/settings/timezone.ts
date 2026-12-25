/**
 * The time zone "today" follows (Settings, General). Most people's is "Same as this computer": after a flight, or when the
 * computer's clock changes zone, Ultranote changes with it, so the day and the time on screen never disagree. Somebody who
 * keeps one zone on purpose is asked once per place; not answering keeps it.
 *
 *   kv ui.timezone/follow   true: same as this computer · false: the zone in the workspace settings, whatever the computer says
 *   kv ui.timezone/kept     the computer's zone in which it was kept
 *
 * The workspace setting itself always holds a real zone (Rust's "today" reads it), so nothing else changes.
 */
import { useSyncExternalStore } from "react";
import { api } from "@/backend";
import { zoneMoved } from "@/lib/dates";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";

/** The choice in the list that stands for this computer's zone. */
export const SAME_ZONE = "same";
const NS = "ui.timezone" as const;

export function systemZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** "America/New_York" → "New York". */
export function zoneName(zone: string): string {
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}

/** The wall clock of `zone` at an instant, to the minute. */
function wall(zone: string, at: number): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(at);
  } catch {
    return null;
  }
}

/** Two names for the same clock, now and half a year away ("Europe/Kyiv" and "Europe/Kiev", "UTC" and "Etc/UTC"). */
export function sameClock(a: string, b: string, now = Date.now()): boolean {
  if (a === b) return true;
  return [now, now + 182 * 86_400_000].every((at) => {
    const w = wall(a, at);
    return w !== null && w === wall(b, at);
  });
}

export type ZoneStep = "nothing" | "remember" | "follow" | "ask";

/** What to do about the two zones. `follow` is what the person chose, or undefined when they never did. */
export function zoneStep(i: { saved: string; here: string; follow?: boolean; kept?: string; now?: number }): ZoneStep {
  if (sameClock(i.saved, i.here, i.now)) return i.follow === undefined ? "remember" : "nothing";
  if (i.follow) return "follow";
  return i.kept === i.here ? "nothing" : "ask";
}

// ───────────────────────────────────────────────────────────────────────────── the choice

/** Saves the zone, then has every open screen read its dates again (once the backend's "today" is in it too). */
async function moveTo(zone: string): Promise<void> {
  if (useSettings.getState().vault?.timezone === zone) return;
  await useSettings.getState().setVault({ timezone: zone });
  zoneMoved();
}

let follow: boolean | undefined;
const listeners = new Set<() => void>();
function setFollow(v: boolean | undefined) {
  if (follow === v) return;
  follow = v;
  listeners.forEach((l) => l());
}
const remember = (v: boolean) => {
  setFollow(v);
  return api.kv.set({ ns: NS, key: "follow", value: v }).catch(() => undefined);
};

/** For Settings: whether the zone follows this computer, and choosing one from the list. */
export function useTimeZoneChoice(): { follows: boolean; choose: (zone: string) => Promise<void> } {
  const saved = useSettings((s) => s.vault?.timezone ?? "");
  const chosen = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => follow,
  );
  return {
    follows: chosen !== false && sameClock(saved, systemZone()),
    choose: async (zone) => {
      await remember(zone === SAME_ZONE);
      // Choosing a zone that is not this computer's is the answer to the question, too.
      if (zone !== SAME_ZONE) await api.kv.set({ ns: NS, key: "kept", value: systemZone() }).catch(() => undefined);
      await moveTo(zone === SAME_ZONE ? systemZone() : zone);
    },
  };
}

// ───────────────────────────────────────────────────────────────────────────── while the app runs

let asked: string | null = null;
let busy = false;

async function check(): Promise<void> {
  const saved = useSettings.getState().vault?.timezone;
  if (!saved || busy) return;
  busy = true;
  try {
    const kv = await api.kv.getMany({ ns: NS, keys: ["follow", "kept"] });
    setFollow(typeof kv.follow === "boolean" ? kv.follow : undefined);
    const here = systemZone();
    const step = zoneStep({ saved, here, follow, kept: typeof kv.kept === "string" ? kv.kept : undefined });
    if (step === "remember") await remember(true);
    else if (step === "follow") {
      await moveTo(here);
      notify.info(`Now on ${zoneName(here)} time`, { description: "“Today” follows this computer." });
    } else if (step === "ask" && asked !== here) {
      asked = here;
      let used = false;
      notify.info(`This computer is on ${zoneName(here)} time`, {
        description: `Ultranote keeps to ${zoneName(saved)} unless you change it.`,
        duration: 20_000,
        action: {
          label: `Use ${zoneName(here)} time`,
          onClick: () => {
            used = true;
            void remember(true);
            void moveTo(here);
          },
        },
        // Closed, or left alone: it keeps its zone here, and does not ask again in this place.
        onDismiss: () => {
          if (used) return;
          void remember(false);
          void api.kv.set({ ns: NS, key: "kept", value: here }).catch(() => undefined);
        },
      });
    }
  } catch {
    /* locked, or closing: the next time the window comes to the front asks again */
  } finally {
    busy = false;
  }
}

let watching = false;
let lastZone = "";
let looked = 0;
/**
 * Looks once when the workspace opens, then when the window comes to the front or is used in another zone (a computer
 * that was open in front of its owner when it landed). No timer: at most one look a minute, and only on a key or a click.
 */
export function watchTimeZone(): void {
  lastZone = systemZone();
  void check();
  if (watching) return;
  watching = true;
  const look = () => {
    looked = Date.now();
    const here = systemZone();
    if (here === lastZone) return;
    lastZone = here;
    void check();
  };
  const used = () => {
    if (Date.now() - looked > 60_000) look();
  };
  window.addEventListener("focus", look);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && look());
  window.addEventListener("pointerdown", used, { capture: true, passive: true });
  window.addEventListener("keydown", used, { capture: true, passive: true });
}
