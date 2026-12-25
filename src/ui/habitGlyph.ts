/**
 * The icon of a habit: the one it was given, else the one its name suggests ("Drink water" is a drop). Habits made by the
 * setup or by hand have none stored. No icon at all: whoever draws it shows the first letter.
 */
import type { HabitView } from "@/backend/types";
import { requestedGlyph } from "@/ui/icons/glyphCore";

/** The first that fits wins, so "read in bed" is a book. Whole words, or the start of one. */
const BY_NAME: readonly [RegExp, string][] = [
  [/\b(read|book|pages?)/i, "book-open"],
  [/\b(journal|writ|diary|gratitude)/i, "pen-line"],
  [/\b(phone|screen|scroll|social media)/i, "phone-off"],
  [/\b(water|drink|hydrat)/i, "droplet"],
  [/\b(walk|steps?|run|jog|hike)/i, "footprints"],
  [/\b(bike|cycl)/i, "bike"],
  [/\b(gym|lift|strength|push-?ups?|workout|train|exercise|weights)/i, "dumbbell"],
  [/\b(stretch|yoga|mobility|pilates)/i, "activity"],
  [/\b(meditat|breath|mindful|pray)/i, "flower-2"],
  [/\b(sleep|bed|lights out)/i, "moon"],
  [/\b(wake|up by|sunlight|morning)/i, "sun"],
  [/\b(language|spanish|french|german|portuguese|italian|japanese|duolingo)/i, "languages"],
  [/\b(violin|piano|guitar|music|sing)/i, "music"],
  [/\b(floss|teeth|brush)/i, "smile"],
  [/\b(inbox|email|mail)/i, "inbox"],
  [/\b(budget|money|spend|sav(e|ing))/i, "piggy-bank"],
  [/\b(cook|eat|vegetables?|fruit|protein|breakfast|lunch|dinner)/i, "apple"],
  [/\b(coffee|caffeine)/i, "coffee"],
];

/** The name of the icon on a habit’s key; undefined for its first letter. */
export const habitGlyph = (h: Pick<HabitView, "icon"> & { name?: string }): string | undefined => requestedGlyph(h.icon) ?? (h.name ? BY_NAME.find(([re]) => re.test(h.name ?? ""))?.[1] : undefined);
