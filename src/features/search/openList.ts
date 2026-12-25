/**
 * Opens the palette on one of its own lists ("Remind me about this", "What you can type", "Switch workspace"), so a menu
 * needs no second copy of it. Asked for just before the palette opens and taken once by it, like its origin (origin.ts):
 * the caller does not load the lists themselves (nested.tsx is in the palette's chunk).
 */
export type PaletteList = "theme" | "accent" | "density" | "text" | "motion" | "settings" | "remind" | "typing" | "workspace";

let asked: PaletteList | null = null;

export function askPaletteList(list: PaletteList | null): void {
  asked = list;
}

export function takePaletteList(): PaletteList | null {
  const l = asked;
  asked = null;
  return l;
}
