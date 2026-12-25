/**
 * Every setting is found by its own name (calm plan, part F: the feature inventory of Settings). More options and the folds in
 * it hide most of them at rest, so search is their second way in.
 */
import { expect, test } from "vitest";
import { expectFindable, type FeatureName } from "@/features/search/findable";
import { SETTING_ENTRIES } from "./meta";

const NAMES: FeatureName[] = [
  "keyboard shortcuts", ["your name", "setting:profile-name"], ["region", "setting:locale"], ["time zone", "setting:timezone"], ["first day of the week", "setting:week-start"],
  ["currency", "setting:currency"], ["start page", "setting:start-page"], ["date format", "setting:date-format"], ["clock", "setting:clock"],
  ["theme", "setting:theme"], ["accent", "setting:accent"], ["text size", "setting:text-size"], ["motion", "setting:motion"], ["reduce motion", "setting:motion"], ["density", "setting:density"],
  ["new page style", "setting:page-font"], ["full width", "setting:full-width"], ["small text", "setting:small-text"], ["spell check", "setting:spellcheck"], ["smart quotes", "setting:typography"],
  ["markdown shortcuts", "setting:markdown-shortcuts"], ["gain and loss colors", "setting:number-colors"], ["contrast", "setting:contrast"], ["readable font", "setting:readable-font"], ["letter spacing", "setting:letter-spacing"], ["celebrations", "setting:celebrations"],
  ["encryption", "setting:encryption"], ["password", "setting:change-password"], ["recovery key", "setting:recovery-key"], ["lock when idle", "setting:auto-lock"], ["lock on sleep", "setting:lock-triggers"],
  ["lock when the screen locks", "setting:lock-screen"], ["lock in the background", "setting:lock-background"], ["lock after a long session", "setting:lock-session"], ["hide numbers", "setting:hide-numbers"], ["offline mode", "setting:offline"],
  ["security checklist", "setting:security-checklist"], ["blur when inactive", "setting:blur-inactive"], ["clear copied secrets", "setting:clipboard"], ["images from the web", "setting:remote-images"], ["key strength", "setting:key-strength"],
  ["integrity check", "setting:integrity"], ["turn off encryption", "setting:encryption-off"], ["security log", "setting:security-log"], ["request log", "setting:network-log"], ["visible on disk", "setting:disk-visibility"], ["full-disk encryption", "setting:disk-visibility"],
  ["automatic backups", "setting:snapshots"], ["back up now", "setting:backup-now"], ["backup folder", "setting:backup-location"], ["backups to keep", "setting:backup-keep"], ["restore from a backup", "setting:restore"], ["other workspaces", "setting:other-workspaces"],
  ["backup history", "setting:snapshot-list"], ["save a backup file", "setting:backup-file"], ["backup password", "setting:backup-password"], "import", ["export everything", "setting:export-everything"], ["keep items in trash", "setting:trash-retention"],
  ["search index", "setting:search-index"], ["background jobs", "setting:jobs"], ["reset window layout", "setting:reset-layout"],
  ["google", "setting:google"], ["google docs and sheets", "setting:google-docs-sheets"], ["google client id", "setting:google-client"], ["google calendars", "setting:google-calendars"], ["saved google calendar events", "setting:google-kept"],
  ["market data", "setting:market-data"], ["market data providers", "setting:market-providers"], ["saved keys", "setting:api-keys"],
  ["check for updates", "setting:updates"], ["check automatically", "setting:update-auto"], ["data folder", "setting:data-folder"], ["logs", "setting:logs"], ["copy diagnostics", "setting:diagnostics"], ["report a problem", "setting:report"], ["questions about encryption", "setting:faq"],
  ["how strong is my password", "setting:password-strength"], ["open-source licenses", "setting:licences"],
];

test("every setting is found by its name", () => expectFindable(NAMES));

test("no setting is missing from the list above", () => {
  const named = new Set(NAMES.flatMap((n) => (typeof n === "string" ? [] : [n[1].replace("setting:", "")])));
  expect(SETTING_ENTRIES.map((e) => e.id).filter((id) => !named.has(id) && id !== "import")).toEqual([]);
});
