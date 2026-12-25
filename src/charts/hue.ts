/**
 * The seven content colours (docs/design/LOOK.md §2) from whatever name a thing was saved with: a calendar, a category, a
 * tag or a habit keeps one colour everywhere. Anything that is not a name (a `var()`, a hex) is passed through.
 */
export type Hue = "blue" | "teal" | "green" | "amber" | "coral" | "rose" | "slate";

const HUES: Readonly<Record<string, Hue>> = {
  blue: "blue", teal: "teal", green: "green", amber: "amber", coral: "coral", rose: "rose", slate: "slate",
  // names stored by databases, tags, calendars and icons
  gray: "slate", grey: "slate", brown: "amber", orange: "amber", yellow: "amber", purple: "teal", pink: "rose", red: "coral",
};

export const hueOf = (name: string | null | undefined): Hue | undefined => (name && Object.hasOwn(HUES, name) ? HUES[name] : undefined);

/** The mark colour (blocks, dots, bars) as CSS. */
export function hue(name: string | null | undefined, fallback: Hue = "slate"): string {
  const h = hueOf(name);
  return h ? `var(--c-${h})` : name || `var(--c-${fallback})`;
}
