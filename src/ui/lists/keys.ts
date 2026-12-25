/** Reading key specs ("n", "shift+t", "alt+shift+s", "mod+f": the spelling of app/shortcuts.ts) for lists and screens. */
import { matchesCombo, parseCombo, type Combo } from "@/app/shortcuts";

const parsed = new Map<string, Combo>();

type Key = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/**
 * Was this the key? A letter alone goes by the letter it types, so "A" is where the keyboard says A; with Cmd, Ctrl or
 * Option, and on keyboards that type other letters (Cyrillic, Greek), it goes by its place, as the app's shortcuts do.
 */
export function pressed(e: Key, spec: string): boolean {
  let c = parsed.get(spec);
  if (!c) parsed.set(spec, (c = parseCombo(spec)));
  if (c.mod || c.alt || c.ctrl || c.code === "?") return matchesCombo(e as KeyboardEvent, c);
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey !== c.shift) return false;
  const ch = spec.slice(spec.lastIndexOf("+", spec.length - 2) + 1).toLowerCase();
  if (ch.length === 1 && e.key.length === 1 && e.key.charCodeAt(0) < 128) return e.key.toLowerCase() === ch || (/[0-9]/.test(ch) && e.code === `Numpad${ch}`);
  return e.code === c.code;
}

/** The entry of `map` whose key this was. */
export function pressedIn<T>(e: Key, map: Readonly<Record<string, T>> | undefined): T | undefined {
  if (map) for (const spec in map) if (pressed(e, spec)) return map[spec];
  return undefined;
}
