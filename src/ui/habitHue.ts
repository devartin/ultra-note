/**
 * The colour of a person's own things (docs/design/LOOK.md §1). A habit has the same one on Home, in Habits, on the phone and in every chart. The
 * colour chosen with its icon wins; else its icon's usual one (water is blue, a walk teal, a book green); else a steady one
 * from its id, so a habit never changes colour when the list around it does.
 */
import type { HabitView, Icon } from "@/backend/types";
import { hueOf, type Hue } from "@/charts/hue";
import { habitGlyph } from "./habitGlyph";

const BY_GLYPH: Readonly<Record<string, Hue>> = {
  droplet: "blue", "glass-water": "blue", "cup-soda": "blue", waves: "blue", languages: "blue",
  footprints: "teal", bike: "teal", activity: "teal", inbox: "teal", "phone-off": "teal",
  "book-open": "green", book: "green", leaf: "green", sprout: "green", apple: "green", "piggy-bank": "green",
  "flower-2": "amber", sun: "amber", coffee: "amber", smile: "amber", utensils: "amber",
  dumbbell: "coral", heart: "coral", "heart-pulse": "coral",
  moon: "rose", bed: "rose", "pen-line": "rose", music: "rose",
};
const STEADY: readonly Hue[] = ["blue", "green", "amber", "rose", "teal", "coral"];

/** One of the content colours from an id: always the same one (FNV-1a; a plain ×31 hash modulo 6 only adds the letters up). */
export function steadyHue(id: string): Hue {
  let n = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) n = Math.imul(n ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return STEADY[((n ^ (n >>> 13)) >>> 0) % STEADY.length];
}

/** The colour chosen with an icon, if one was. */
const chosen = (icon: Icon | undefined): Hue | undefined => (icon?.t === "lucide" && icon.color && icon.color !== "accent" ? hueOf(icon.color) : undefined);

export function habitHue(h: Pick<HabitView, "id" | "icon"> & { name?: string }): Hue {
  return chosen(h.icon) ?? BY_GLYPH[habitGlyph(h) ?? ""] ?? steadyHue(h.id);
}

/** A project's icon carries the project's colour: the one chosen with it, else a steady one of its own. */
export const projectHue = (p: { id: string; icon?: Icon }): Hue => chosen(p.icon) ?? steadyHue(p.id);
