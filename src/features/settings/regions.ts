/**
 * What the Region and Time zone lists offer, for the settings of both apps (sections/General.tsx and the iPhone's
 * src/mobile/settings). No React, no controls.
 */
import { countryOf } from "@/lib/region";

/** Regions offered in the picker (locale tags); the current value is always added. */
export const REGIONS = [
  "en-US", "en-GB", "en-CA", "fr-CA", "en-AU", "en-NZ", "en-IE", "en-IN", "en-SG", "en-ZA", "de-DE", "de-AT", "de-CH",
  "fr-FR", "fr-BE", "fr-CH", "nl-NL", "nl-BE", "es-ES", "es-MX", "it-IT", "pt-PT", "pt-BR", "sv-SE", "da-DK", "nb-NO",
  "fi-FI", "pl-PL", "cs-CZ", "hu-HU", "ro-RO", "el-GR", "tr-TR", "he-IL", "ar-AE", "ja-JP", "ko-KR", "zh-CN", "zh-TW",
  "zh-HK",
];

function displayName(type: "language" | "region", code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function regionLabel(tag: string, all: string[]): string {
  const country = countryOf(tag);
  if (!country) return displayName("language", tag);
  const name = displayName("region", country);
  // Two languages in one country (Canada, Switzerland, Belgium): name the language too.
  const shared = all.filter((t) => countryOf(t) === country).length > 1;
  return shared ? `${name} (${displayName("language", tag.split("-")[0])})` : name;
}

/** What choosing it changes, as an example: "1,234.56 · Nov 26, 2026 · 10:30 AM". */
export function sample(tag: string): string {
  const now = new Date();
  try {
    const num = (1234.56).toLocaleString(tag);
    const date = now.toLocaleDateString(tag, { day: "numeric", month: "short", year: "numeric" });
    const time = now.toLocaleTimeString(tag, { hour: "numeric", minute: "2-digit" });
    return `${num} · ${date} · ${time}`;
  } catch {
    return tag;
  }
}

export const WEEKDAY: Record<number, string> = { 0: "Sunday", 1: "Monday", 6: "Saturday" };

export function tzOffset(tz: string): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName");
    return part?.value.replace("GMT", "UTC") ?? "";
  } catch {
    return "";
  }
}

export function timeZones(current: string): string[] {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    list = [];
  }
  if (!list.length) list = ["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Europe/Berlin", "Asia/Tokyo", "Asia/Singapore", "Australia/Sydney"];
  if (!list.includes("UTC")) list = ["UTC", ...list];
  if (current && !list.includes(current)) list = [current, ...list];
  return list;
}
