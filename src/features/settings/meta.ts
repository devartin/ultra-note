/**
 * Settings sections and searchable entries (1.0 brief §2.4). Shared with the command palette and breadcrumbs, so keep
 * this file tiny: no React components, only metadata.
 *
 * Five sections, each showing what most people need, with one "More options" disclosure for the rest; About sits at
 * the foot of the list. Every entry anchors a row (`data-setting="<id>"`) that search and deep links scroll to and
 * flash; `more: true` entries live inside the section's More options, which opens first. Old section ids (pre-1.0
 * links, bookmarks, other features) resolve through `SECTION_ALIASES`.
 */
import { Archive, Cable, Info, Palette, Settings2, ShieldCheck, type LucideIcon } from "lucide-react";

export type SectionId = "general" | "appearance" | "security" | "data" | "connections" | "about";

/** A line in a section's More options (or in About) that opens in place. */
export type FoldId =
  | "new-pages" | "writing" | "reading"
  | "locking" | "checks" | "checklist" | "security-log" | "request-log" | "disk"
  | "backup-folder" | "backup-history" | "backup-file" | "trash" | "maintenance"
  | "calendars" | "sources" | "keys"
  | "faq" | "password-strength" | "support" | "licences";

/** Their names, as search results say where a setting is. */
export const FOLD_TITLES: Record<FoldId, string> = {
  "new-pages": "New pages",
  writing: "Writing",
  reading: "Numbers and reading",
  locking: "Locking and screen",
  checks: "Encryption and checks",
  checklist: "Security checklist",
  "security-log": "Security log",
  "request-log": "Request log",
  disk: "What’s visible on disk",
  "backup-folder": "Folder and how many to keep",
  "backup-history": "Backup history",
  "backup-file": "Backup file and password",
  trash: "Trash",
  maintenance: "Maintenance",
  calendars: "Google calendars to download",
  sources: "Market data sources",
  keys: "Saved keys",
  faq: "How encryption works",
  "password-strength": "How strong is my password?",
  support: "Files and support",
  licences: "Open-source licenses",
};

export interface SectionMeta {
  id: SectionId;
  title: string;
  icon: LucideIcon;
  description: string;
  keywords: string[];
  /** Shown as a link at the foot of the settings list, not with the sections. */
  foot?: boolean;
}

export const SECTIONS: SectionMeta[] = [
  { id: "general", title: "General", icon: Settings2, description: "Your name, region, currency and start page.", keywords: ["profile", "name", "region", "language", "locale", "currency", "time zone", "timezone", "date format", "week", "clock", "start page"] },
  { id: "appearance", title: "Appearance", icon: Palette, description: "Theme, accent color, text size and motion.", keywords: ["theme", "dark mode", "light", "midnight", "accent", "colour", "color", "text size", "font", "motion", "animation", "reduce motion", "density", "contrast", "editor", "spell check"] },
  { id: "security", title: "Privacy & security", icon: ShieldCheck, description: "Encryption, password, recovery key, auto-lock and privacy.", keywords: ["encryption", "password", "recovery key", "lock", "auto-lock", "privacy", "hide numbers", "offline", "network", "clipboard", "security log"] },
  { id: "data", title: "Backups & data", icon: Archive, description: "Automatic backups, restore, import, export and Trash.", keywords: ["backup", "snapshot", "restore", "import", "export", "trash", "notion", "markdown", "csv", "zip", "search index"] },
  { id: "connections", title: "Connections", icon: Cable, description: "Google and market data.", keywords: ["google", "calendar", "docs", "sheets", "market data", "quotes", "api keys", "providers", "integrations"] },
  { id: "about", title: "About Ultranote", icon: Info, description: "Version, updates, licenses, data folder and help.", keywords: ["version", "update", "licences", "licenses", "credits", "data folder", "logs", "diagnostics", "faq", "help"], foot: true },
];

/** Pre-1.0 section ids and friendly words → the section that holds them now. */
export const SECTION_ALIASES: Record<string, SectionId> = {
  editor: "appearance",
  theme: "appearance",
  accessibility: "appearance",
  privacy: "security",
  network: "security",
  "security-center": "security",
  backups: "data",
  backup: "data",
  snapshots: "data",
  import: "data",
  export: "data",
  "import-export": "data",
  advanced: "data",
  integrations: "connections",
  google: "connections",
  markets: "connections",
  "market-data": "connections",
  updates: "about",
  licences: "about",
  licenses: "about",
};

/** Section ids that now open the keyboard shortcuts overlay (`Ctrl+/`) instead of a section. */
export const SHORTCUT_ALIASES = new Set(["shortcuts", "keyboard", "keys"]);

export function resolveSection(section: string | undefined): SectionId {
  const s = (section || "general").toLowerCase();
  if (SECTIONS.some((x) => x.id === s)) return s as SectionId;
  return SECTION_ALIASES[s] ?? "general";
}

/** Individual settings that search (the dialog's filter and the palette) can jump to. */
export interface SettingEntry {
  id: string;
  section: SectionId;
  title: string;
  keywords?: string[];
  /** Inside the section's More options. */
  more?: boolean;
  /** Inside this fold (in More options, or in About). */
  fold?: FoldId;
  /** Only shown on an encrypted workspace; otherwise search lands on the Encryption status, which turns it on. */
  needs?: "encryption";
  /** Only shown sometimes (e.g. after a restore); when absent, deep links land on this row instead. */
  fallback?: string;
}

export const SETTING_ENTRIES: SettingEntry[] = [
  // General
  { id: "profile-name", section: "general", title: "Your name", keywords: ["profile", "greeting"] },
  { id: "locale", section: "general", title: "Region", keywords: ["locale", "language", "number format", "decimal", "date format"] },
  { id: "timezone", section: "general", title: "Time zone", more: true },
  { id: "week-start", section: "general", title: "First day of the week", keywords: ["monday", "sunday"], more: true },
  { id: "currency", section: "general", title: "Currency", keywords: ["money", "usd", "eur", "base currency"] },
  { id: "start-page", section: "general", title: "Start page", keywords: ["open on launch", "home"] },
  { id: "date-format", section: "general", title: "Date format", more: true },
  { id: "clock", section: "general", title: "Clock", keywords: ["24-hour", "12-hour", "time format"], more: true },
  // Appearance
  { id: "theme", section: "appearance", title: "Theme", keywords: ["dark", "light", "midnight", "system"] },
  { id: "accent", section: "appearance", title: "Accent color", keywords: ["colour", "iris", "jade", "graphite"] },
  { id: "text-size", section: "appearance", title: "Text size", keywords: ["font size", "bigger", "smaller", "zoom"] },
  { id: "motion", section: "appearance", title: "Motion", keywords: ["animation", "reduce motion", "reduced"] },
  { id: "density", section: "appearance", title: "Density", keywords: ["compact", "comfortable"], more: true, fold: "reading" },
  { id: "page-font", section: "appearance", title: "New page style", keywords: ["serif", "mono", "font"], more: true, fold: "new-pages" },
  { id: "full-width", section: "appearance", title: "Full width", keywords: ["wide pages", "page width"], more: true, fold: "new-pages" },
  { id: "small-text", section: "appearance", title: "Small text", keywords: ["smaller page text"], more: true, fold: "new-pages" },
  { id: "spellcheck", section: "appearance", title: "Spell check", keywords: ["spelling", "dictionary"], more: true, fold: "writing" },
  { id: "typography", section: "appearance", title: "Smart quotes and dashes", keywords: ["typography"], more: true, fold: "writing" },
  { id: "markdown-shortcuts", section: "appearance", title: "Markdown shortcuts", more: true, fold: "writing" },
  { id: "number-colors", section: "appearance", title: "Gain and loss colors", keywords: ["colours", "color blind", "colour blind", "cvd", "east asian", "red green", "numbers"], more: true, fold: "reading" },
  { id: "contrast", section: "appearance", title: "Contrast", keywords: ["accessibility", "borders"], more: true, fold: "reading" },
  { id: "readable-font", section: "appearance", title: "Readable font", keywords: ["atkinson", "dyslexia", "accessibility"], more: true, fold: "reading" },
  { id: "letter-spacing", section: "appearance", title: "Wider letter spacing", keywords: ["accessibility", "spacing"], more: true, fold: "reading" },
  { id: "celebrations", section: "appearance", title: "Celebrations", keywords: ["confetti"], more: true, fold: "reading" },
  // Privacy & security
  { id: "encryption", section: "security", title: "Encryption", keywords: ["encrypt", "decrypt", "password"] },
  { id: "change-password", section: "security", title: "Password", keywords: ["change password"], needs: "encryption" },
  { id: "recovery-key", section: "security", title: "Recovery key", keywords: ["24 words", "regenerate"], needs: "encryption" },
  { id: "auto-lock", section: "security", title: "Lock when idle", keywords: ["auto-lock", "idle", "lock now"], needs: "encryption" },
  { id: "hide-numbers", section: "security", title: "Hide numbers on launch", keywords: ["privacy", "mask", "amounts"] },
  { id: "offline", section: "security", title: "Offline mode", keywords: ["network", "internet"] },
  { id: "security-checklist", section: "security", title: "Security checklist", keywords: ["score"], more: true, fold: "checklist" },
  { id: "lock-triggers", section: "security", title: "Lock on sleep", keywords: ["sleep", "lid"], more: true, needs: "encryption", fold: "locking" },
  { id: "lock-screen", section: "security", title: "Lock when the screen locks", keywords: ["screen lock", "switch users"], more: true, needs: "encryption", fold: "locking" },
  { id: "lock-background", section: "security", title: "Lock in the background", keywords: ["minimized", "another app"], more: true, needs: "encryption", fold: "locking" },
  { id: "lock-session", section: "security", title: "Lock after a long session", keywords: ["session limit", "hours"], more: true, needs: "encryption", fold: "locking" },
  { id: "blur-inactive", section: "security", title: "Blur when inactive", more: true, fold: "locking" },
  { id: "clipboard", section: "security", title: "Clear copied secrets", keywords: ["clipboard", "copy"], more: true, fold: "locking" },
  { id: "remote-images", section: "security", title: "Images from the web", keywords: ["remote", "tracking"], more: true, fold: "locking" },
  { id: "network-log", section: "security", title: "Request log", keywords: ["network", "requests", "log"], more: true, fold: "request-log" },
  { id: "security-log", section: "security", title: "Security log", keywords: ["history", "events"], more: true, fold: "security-log" },
  { id: "integrity", section: "security", title: "Integrity check", keywords: ["tamper", "damaged"], more: true, fold: "checks" },
  { id: "key-strength", section: "security", title: "Key strength", keywords: ["benchmark", "strengthen", "kdf"], more: true, needs: "encryption", fold: "checks" },
  { id: "encryption-off", section: "security", title: "Turn off encryption", keywords: ["decrypt", "remove password"], more: true, needs: "encryption", fold: "checks" },
  { id: "disk-visibility", section: "security", title: "What’s visible on disk", keywords: ["metadata", "full-disk encryption", "filevault", "bitlocker"], more: true, fold: "disk" },
  // Backups & data
  { id: "snapshots", section: "data", title: "Automatic backups", keywords: ["snapshot", "backup password", "daily"] },
  { id: "backup-location", section: "data", title: "Backup folder", keywords: ["where", "location", "synced folder"], more: true, fold: "backup-folder" },
  { id: "backup-keep", section: "data", title: "Backups to keep", keywords: ["retention", "how many"], more: true, fold: "backup-folder" },
  { id: "backup-now", section: "data", title: "Back up now", keywords: ["backup", "backup now", "snapshot now"] },
  { id: "restore", section: "data", title: "Restore from a backup", keywords: ["restore"] },
  { id: "other-workspaces", section: "data", title: "Other workspaces on this computer", keywords: ["switch workspace", "restored", "original workspace", "go back"], fallback: "restore" },
  { id: "import", section: "data", title: "Import", keywords: ["notion", "markdown", "csv", "excel", "calendar", "ics", "bank", "ofx"] },
  { id: "export-everything", section: "data", title: "Export everything", keywords: ["archive", "take out", "folder"] },
  { id: "trash-retention", section: "data", title: "Keep items in Trash", keywords: ["delete", "purge"], more: true, fold: "trash" },
  { id: "snapshot-list", section: "data", title: "Backup history", keywords: ["verify", "snapshots"], more: true, fold: "backup-history" },
  { id: "backup-file", section: "data", title: "Save a backup file", keywords: ["empbackup", "manual backup", "move computer"], more: true, fold: "backup-file" },
  { id: "backup-password", section: "data", title: "Backup password", keywords: ["change backup password", "remove backup password"], more: true, fold: "backup-file", fallback: "backup-file" },
  { id: "search-index", section: "data", title: "Search index", keywords: ["rebuild", "reindex"], more: true, fold: "maintenance" },
  { id: "jobs", section: "data", title: "Background jobs", keywords: ["running", "progress"], more: true, fold: "maintenance", fallback: "search-index" },
  { id: "reset-layout", section: "data", title: "Reset window layout", keywords: ["sidebar width", "zoom"], more: true, fold: "maintenance" },
  // Connections
  { id: "google", section: "connections", title: "Google", keywords: ["calendar", "drive", "docs", "sheets"] },
  { id: "google-docs-sheets", section: "connections", title: "Google Docs and Sheets", keywords: ["import from google", "google link", "gdoc", "gsheet"], fallback: "google" },
  { id: "google-kept", section: "connections", title: "Saved Google Calendar events", keywords: ["disconnected account"], fallback: "google" },
  { id: "google-calendars", section: "connections", title: "Google calendars", keywords: ["which calendars", "sync google calendar", "calendars to show"], more: true, fold: "calendars", fallback: "google" },
  { id: "google-client", section: "connections", title: "Google client ID", keywords: ["client secret", "oauth client"], more: true, fold: "calendars", fallback: "google" },
  { id: "market-data", section: "connections", title: "Market data", keywords: ["quotes", "stocks", "prices"] },
  { id: "market-providers", section: "connections", title: "Market data providers", keywords: ["finnhub", "tiingo", "api key"], more: true, fold: "sources" },
  { id: "api-keys", section: "connections", title: "Saved keys and connections", keywords: ["secrets", "credentials"], more: true, fold: "keys" },
  // About
  { id: "report", section: "about", title: "Report a problem", keywords: ["bug", "support", "contact", "feedback"] },
  { id: "updates", section: "about", title: "Check for updates", keywords: ["github", "version", "new version"] },
  { id: "update-auto", section: "about", title: "Check automatically", keywords: ["automatic updates"] },
  { id: "data-folder", section: "about", title: "Data folder", keywords: ["show in folder", "files"], fold: "support", fallback: "diagnostics" },
  { id: "logs", section: "about", title: "Logs", keywords: ["log files", "bug report"], fold: "support", fallback: "diagnostics" },
  { id: "diagnostics", section: "about", title: "Copy diagnostics", keywords: ["support", "bug report"], fold: "support" },
  { id: "faq", section: "about", title: "Questions about encryption", keywords: ["how encryption works", "password strength", "faq"], fold: "faq" },
  { id: "password-strength", section: "about", title: "How strong is my password?", keywords: ["time to guess", "crack"], fold: "password-strength" },
  { id: "licences", section: "about", title: "Open-source licenses", keywords: ["licences", "credits"], fold: "licences" },
];

/** Pre-1.0 anchors → the row that replaced them. */
export const ANCHOR_ALIASES: Record<string, string> = {
  "security-score": "security-checklist",
  "image-location": "remote-images",
  export: "export-everything",
  transparency: "motion",
  effects: "motion",
};

/** The row an entry lands on in this workspace: `encryption` for rows that come with encryption when it is off. */
export function landingFor(entry: SettingEntry, encrypted: boolean): { anchor: string; more: boolean; fold?: FoldId } {
  if (entry.needs === "encryption" && !encrypted) return { anchor: "encryption", more: false };
  return { anchor: entry.id, more: !!entry.more, fold: entry.fold };
}

/** Where a setting is, for a search result: "Privacy & security, Request log". */
export function placeOf(entry: SettingEntry): string {
  const section = SECTIONS.find((x) => x.id === entry.section)?.title ?? "";
  return entry.fold ? `${section}, ${FOLD_TITLES[entry.fold]}` : entry.more ? `${section}, More options` : section;
}

/** Whether an entry's row is shown in this workspace (the palette can hide the others). */
export function settingAvailable(entry: SettingEntry, encrypted: boolean): boolean {
  return entry.needs !== "encryption" || encrypted;
}

export interface SettingsTarget {
  section: SectionId;
  anchor?: string;
  /** The anchor sits in More options. */
  more: boolean;
  /** …and in this fold. */
  fold?: FoldId;
  /** The old id meant the keyboard shortcuts overlay. */
  shortcuts?: boolean;
  /** The entry behind the anchor (for `needs` / `fallback`). */
  entry?: SettingEntry;
}

/** `general`, `appearance:accent`, `backups:snapshots`, `shortcuts` → where to go. */
export function resolveTarget(raw: string | undefined): SettingsTarget {
  const [rawSection = "general", rawAnchor] = (raw || "general").split(":");
  const lower = rawSection.toLowerCase();
  if (SHORTCUT_ALIASES.has(lower)) return { section: "general", more: false, shortcuts: true };
  // An anchor alone (`#/settings/timezone`) finds its section.
  const direct = !SECTIONS.some((s) => s.id === lower) && !SECTION_ALIASES[lower] ? SETTING_ENTRIES.find((e) => e.id === lower) : undefined;
  const anchorId = rawAnchor ? (ANCHOR_ALIASES[rawAnchor] ?? rawAnchor) : direct?.id;
  const entry = anchorId ? SETTING_ENTRIES.find((e) => e.id === anchorId) : undefined;
  const section = entry?.section ?? (direct ? direct.section : resolveSection(lower));
  return { section, anchor: anchorId, more: !!entry?.more, fold: entry?.fold, entry };
}
