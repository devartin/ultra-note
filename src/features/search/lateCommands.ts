/**
 * The commands and places of the features, collected from `src/features/<area>/commands.ts` (any depth) and registered when
 * the palette's late chunk loads (paletteExtras.ts), so none of them is in the first paint. A feature adds a file; no
 * list to edit. They go under what an open screen has registered with the same id already.
 */
import { lateCommandsLoaded, registerCommands, type AppCommand } from "@/app/commands";
import type { FeaturePlace } from "./places";

export interface FeatureCommands {
  commands?: readonly AppCommand[] | (() => readonly AppCommand[]);
  places?: readonly FeaturePlace[];
}

const files = import.meta.glob<FeatureCommands>("/src/features/**/commands.ts", { eager: true });

export function featureCommands(): AppCommand[] {
  return Object.values(files).flatMap((f) => (typeof f.commands === "function" ? f.commands() : (f.commands ?? [])) as AppCommand[]);
}

export function featurePlaces(): FeaturePlace[] {
  return Object.values(files).flatMap((f) => (f.places ?? []) as FeaturePlace[]);
}

let off: (() => void) | null = null;
export function registerLateCommands(): void {
  off ??= registerCommands(featureCommands(), { general: true });
  lateCommandsLoaded();
}
