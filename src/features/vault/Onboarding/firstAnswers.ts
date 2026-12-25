/**
 * How first run answers an app's setup questions for the person. It asks nothing, so it only fills in what it knows
 * (their currency and country, from the region it detected) and makes nothing they did not ask for: no sample habit,
 * no example spreadsheet, no repeating reminders. Everything it leaves out is offered in the app itself or in its
 * "Tune up". Setup from the Apps page still asks, as the manifests say.
 */
import type { VaultSettings } from "@/backend/types";

export interface FirstAnswers {
  answers: Record<string, unknown>;
  disabledKeys: string[];
}

/** A planning ritual that is not on: with no rule it makes no reminder, and a rule given in Tune up starts it. */
const noRitual = (time: string) => ({ rrule: "", time });

const QUIET: Record<string, Partial<FirstAnswers>> = {
  "life-os": { answers: { rituals: { daily: noRitual("08:30"), shutdown: noRitual("17:30"), weekly: noRitual("16:00"), monthly: noRitual("09:00") } } },
  // The weekly reflection page stays; only its Sunday reminder is left out.
  habits: { answers: { pick: [] }, disabledKeys: ["weekly_ritual"] },
  "money-hq": { answers: { rituals: { weekly: noRitual("10:00"), monthly: noRitual("10:00"), billDays: 3 } } },
  // Its yearly review page stays, too; only the reminder is left out.
  portfolio: { disabledKeys: ["review_ritual"] },
  // "Import a file" is the choice that makes no file at setup; the templates are one click away in the app.
  "spreadsheet-studio": { answers: { intent: "import" } },
};

/** The apps whose setup depends on where the person is. */
const REGIONAL = new Set(["money-hq", "portfolio", "tax-organizer"]);

export async function firstAnswers(appId: string, vault: VaultSettings | null): Promise<FirstAnswers> {
  const quiet = QUIET[appId];
  let regional: Record<string, unknown> = {};
  if (vault && REGIONAL.has(appId)) {
    // Loaded with the first build that needs it: this file is part of the start-up bundle, the app engine is not.
    const [{ regionAnswers }, { loadManifest }] = await Promise.all([import("@/features/lifeapps/regionAnswers"), import("@/features/lifeapps/data")]);
    regional = regionAnswers(await loadManifest(appId), vault);
  }
  return { answers: { ...quiet?.answers, ...regional }, disabledKeys: quiet?.disabledKeys ?? [] };
}
