/**
 * Google link checks and permissions shared by the import UI and the browser mock. They mirror Rust exactly
 * (`google_link`, `require_scope` and the messages in src-tauri/src/commands/google.rs), so a link the dialog accepts is
 * one the desktop accepts, and the words a person reads are the same on both backends.
 */
import type { GoogleAccount, GoogleFeature } from "@/backend/types";

export type LinkKind = "doc" | "sheet";

export const DOC_LINK_HELP = "Paste the link of a Google Doc. Open the document in Google Docs and copy the address; it starts with https://docs.google.com/document/.";
export const SHEET_LINK_HELP = "Paste the link of a Google Sheet. Open the spreadsheet in Google Sheets and copy the address; it starts with https://docs.google.com/spreadsheets/.";

const MAX_URL = 4096;
const validId = (id: string) => id.length >= 10 && id.length <= 200 && /^[A-Za-z0-9_-]+$/.test(id);

/** The file id after `/<kind>/d/` on https://docs.google.com, as Rust's `extract_file_id` finds it. */
function fileId(url: URL, kind: "document" | "spreadsheets"): string | null {
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
  const seg = url.pathname.slice(1).split("/");
  for (let i = 0; i + 1 < seg.length; i++) {
    if (seg[i] === kind && seg[i + 1] === "d") {
      const id = seg[i + 2] ?? "";
      return validId(id) ? id : null;
    }
  }
  return null;
}

/**
 * Why `input` can't be imported as `want`, in plain words, or `null` when it can. A Sheet link given to the Docs import
 * (and the other way round), Drive file links, Slides and links without a file id each get their own message.
 */
export function checkGoogleLink(input: string, want: LinkKind): string | null {
  const help = want === "sheet" ? SHEET_LINK_HELP : DOC_LINK_HELP;
  const t = (input ?? "").trim();
  if (!t || t.length > MAX_URL) return help;
  if (!t.includes("/")) return validId(t) ? null : help;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return help;
  }
  const host = u.hostname;
  const path = u.pathname;
  let got: LinkKind | "other";
  if (host === "docs.google.com" && path.includes("/document/")) got = "doc";
  else if (host === "docs.google.com" && path.includes("/spreadsheets/")) got = "sheet";
  else if (host === "docs.google.com" || host === "drive.google.com") got = "other";
  else return help;
  if (want === "doc" && got === "sheet") return "That’s a link to a Google Sheet. Import it as a spreadsheet instead.";
  if (want === "sheet" && got === "doc") return "That’s a link to a Google Doc. Import it as a document instead.";
  if (got === "other" && host === "drive.google.com") return `That’s a Google Drive link. Open the file in Google ${want === "sheet" ? "Sheets" : "Docs"} and copy the address from there.`;
  if (got === "other") return "Ultranote can bring in Google Docs and Google Sheets, but not Slides, Forms or Drawings.";
  if (u.protocol !== "https:" || !fileId(u, want === "sheet" ? "spreadsheets" : "document")) return help;
  return null;
}

/** The scope each feature needs on the connected account (Rust `feature_scope`). */
export const FEATURE_SCOPE: Record<GoogleFeature, string> = {
  calendar: "https://www.googleapis.com/auth/calendar.readonly",
  docs_import: "https://www.googleapis.com/auth/documents.readonly",
  sheets_import: "https://www.googleapis.com/auth/spreadsheets.readonly",
  export: "https://www.googleapis.com/auth/drive.file",
};

const ALLOW: Record<GoogleFeature, string> = {
  calendar: "see your Google Calendar",
  docs_import: "read your Google Docs",
  sheets_import: "read your Google Sheets",
  export: "create files in your Google Drive",
};

/** Rust `require_scope`'s message (AUTH_REQUIRED, field `feature`). */
export const scopeMessage = (feature: GoogleFeature) => `Google hasn’t allowed Ultranote to ${ALLOW[feature]} yet. Connect again to allow it.`;

export const hasScope = (account: Pick<GoogleAccount, "scopes">, feature: GoogleFeature) => account.scopes.includes(FEATURE_SCOPE[feature]);

/** A feature the account already allows (Calendar first), so a reconnect asks for nothing new; Calendar when none. */
export function grantedFeature(account: Pick<GoogleAccount, "scopes"> | null): GoogleFeature {
  const order: GoogleFeature[] = ["calendar", "docs_import", "sheets_import", "export"];
  return (account && order.find((f) => hasScope(account, f))) || "calendar";
}

/** What the connected account can do, in plain words ("Calendar, Docs and Sheets"). */
export function grantedLabel(account: Pick<GoogleAccount, "scopes">): string {
  const parts: string[] = [];
  if (hasScope(account, "calendar")) parts.push("Calendar");
  if (hasScope(account, "docs_import")) parts.push("Docs");
  if (hasScope(account, "sheets_import")) parts.push("Sheets");
  if (hasScope(account, "export")) parts.push("export to Drive");
  if (!parts.length) return "";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Plain messages shared with Rust's `plain_google_error`. */
export const GOOGLE_OFFLINE = "Offline mode is on, so Ultranote can’t reach Google. You can turn it off in Settings, Privacy & security.";
export const GOOGLE_UNREACHABLE = "Couldn’t reach Google. Check your internet connection and try again.";

/**
 * Rust `OPEN_LINK_LABEL`: when no browser opens, `google_connect` reports this label followed by the sign-in link, and
 * the dialog offers the link to copy (the sign-in still finishes by itself once the link is opened).
 */
export const OPEN_LINK_LABEL = "Your browser didn’t open. Open this link in your browser to sign in: ";

/** The Google sign-in link in a `google_connect` progress label, or `null` when the browser opened. */
export function signInLinkOf(label: string): string | null {
  if (!label.startsWith(OPEN_LINK_LABEL)) return null;
  const url = label.slice(OPEN_LINK_LABEL.length).trim();
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "accounts.google.com" ? url : null;
  } catch {
    return null;
  }
}
