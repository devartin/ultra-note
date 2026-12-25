/**
 * Life-app identity (§6.5 table): the name, lucide icon (the sidebar's own) and category of each v1 app, plus a name →
 * icon map for the icons manifests reference in their options. An app has no colour: colour belongs to what a person
 * keeps in it (LOOK.md §1).
 */
import {
  Ban, Calendar, CalendarClock, CandlestickChart, ChartArea, ChartColumn, ChartLine, ChartPie, CircleCheck, Clock, CircleDot, File, FlaskConical, Folders,
  Hammer, HeartPulse, History, Hourglass, Inbox, Kanban, Landmark, List, Lock, Package, Percent, PieChart, ReceiptText, Repeat,
  Rocket, Scale, Sheet, ShieldCheck, Shuffle, SlidersHorizontal, Snowflake, Split, Sprout, Sun, Table2, Target,
  TrendingDown, TrendingUp, Upload, User, Users, Wallet, type LucideIcon,
} from "lucide-react";

export interface AppIdentity {
  id: string;
  name: string;
  /** What its pieces are drawn in: the accent, for every app (kept for screens that still ask). */
  color: string;
  icon: LucideIcon;
  category: string;
}

const ACCENT = "var(--accent-solid)";

/**
 * The one app identity map (1.0 brief §1): display names come from here, never from a stored page title or the
 * manifest, so workspaces created before 1.0 show the new names without a migration. App ids stay as they were.
 */
export const APP_IDENTITY: Record<string, AppIdentity> = {
  "money-hq": { id: "money-hq", name: "Money", color: ACCENT, icon: Wallet, category: "finance" },
  portfolio: { id: "portfolio", name: "Investments", color: ACCENT, icon: ChartPie, category: "investing" },
  "tax-organizer": { id: "tax-organizer", name: "Taxes", color: ACCENT, icon: ReceiptText, category: "tax" },
  "spreadsheet-studio": { id: "spreadsheet-studio", name: "Spreadsheet Studio", color: ACCENT, icon: Sheet, category: "sheets" },
  "life-os": { id: "life-os", name: "Tasks", color: ACCENT, icon: CircleCheck, category: "planning" },
  habits: { id: "habits", name: "Habits", color: ACCENT, icon: Repeat, category: "health" },
};

/** Display name of an app id (see {@link APP_IDENTITY}). */
export function appName(appId: string): string {
  return identity(appId).name;
}

export function identity(appId: string): AppIdentity {
  return APP_IDENTITY[appId] ?? { id: appId, name: appId.replace(/(^|-)(\w)/g, (_m, s: string, c: string) => (s ? " " : "") + c.toUpperCase()), color: ACCENT, icon: CircleDot, category: "other" };
}

export const CATEGORY_LABEL: Record<string, string> = {
  all: "All",
  finance: "Money",
  investing: "Investing",
  tax: "Taxes",
  sheets: "Spreadsheets",
  planning: "Planning",
  health: "Health",
};

const ICONS: Record<string, LucideIcon> = {
  wallet: Wallet, "candlestick-chart": CandlestickChart, "receipt-text": ReceiptText, sheet: Sheet, kanban: Kanban, "heart-pulse": HeartPulse,
  user: User, users: Users, percent: Percent, "pie-chart": PieChart, target: Target, "trending-down": TrendingDown, snowflake: Snowflake,
  upload: Upload, file: File, "flask-conical": FlaskConical, sprout: Sprout, "trending-up": TrendingUp, list: List, history: History, scale: Scale,
  hourglass: Hourglass, rocket: Rocket, "sliders-horizontal": SlidersHorizontal, landmark: Landmark, hammer: Hammer, clock: Clock,
  package: Package, split: Split, "table-2": Table2, ban: Ban, "chart-line": ChartLine, "chart-column": ChartColumn, "chart-area": ChartArea,
  "chart-pie": ChartPie, sun: Sun, inbox: Inbox, "calendar-clock": CalendarClock, folders: Folders, shuffle: Shuffle, lock: Lock,
  "shield-check": ShieldCheck, calendar: Calendar,
};

export function iconByName(name: string | undefined): LucideIcon | undefined {
  return name ? ICONS[name] : undefined;
}

/** Apps whose hub renders this feature's AppHeader (the others are the finance feature's hubs). */
export const OWN_HUBS: ReadonlySet<string> = new Set(["life-os", "habits", "spreadsheet-studio"]);

/**
 * Apps that have sample rows to add: the ones `crates/emp-store/src/lifeapps/sample.rs` `generate()` fills (and the
 * mock's `lifeapp_sample_data`). Spreadsheet Studio has none (its sheets are made from its templates), so neither
 * its wizard nor its app menu offers sample data (1.0 brief §6: no dead buttons).
 */
export const SAMPLE_APPS: ReadonlySet<string> = new Set(["money-hq", "portfolio", "tax-organizer", "life-os", "habits"]);

/**
 * Apps that can be turned into ordinary pages (`lifeapp_detach`). The finance hubs (Money, Investments, Taxes) are the
 * app itself: they find their databases through the app link that this removes, so Rust refuses it for them;
 * "Uninstall… → Keep my pages and databases" is how their data outlives the app.
 */
export const DETACHABLE_APPS: ReadonlySet<string> = new Set(["life-os", "habits", "spreadsheet-studio"]);

/** What an app's own pieces (its progress, the small drawings of setup) are drawn in: the accent, for every app. */
export function appVars(_appId: string): Record<string, string> {
  return { "--app": ACCENT, "--app-soft": "var(--accent-soft)", "--app-softer": "var(--accent-soft)" };
}

/** The order apps are listed in, everywhere they are. */
export const APP_ORDER: readonly string[] = ["life-os", "habits", "money-hq", "portfolio", "tax-organizer", "spreadsheet-studio"];
