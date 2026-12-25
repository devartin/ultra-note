/**
 * The built-in list of well-known shops and words (crates/emp-finance/packs/merchants.json, the file the desktop reads
 * too): what a first import is sorted by, offline, until the person says otherwise. The list in Rules shows it and keeps
 * the person's changes in the vault (`ui.money` / `merchants:<instance>`); the browser mock matches with it.
 */
import pack from "../../../../crates/emp-finance/packs/merchants.json";

export interface MerchantEntry {
  /** How the place is written; absent for a plain word ("payroll"). */
  name?: string;
  match: string[];
  category: string;
  /** Only for money in (true) or out (false). */
  in?: boolean;
}

export const PLACES = pack.places as MerchantEntry[];
export const WORDS = pack.words as MerchantEntry[];
const CATEGORIES = pack.categories as Record<string, string[]>;

/** Per first pattern of an entry: the category name the person chose, or null when they switched it off. */
export type MerchantEdits = Record<string, string | null>;
export const merchantEditsKey = (instanceId: string): string => `merchants:${instanceId}`;
export const readMerchantEdits = (v: unknown): MerchantEdits =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string | null] => e[1] === null || typeof e[1] === "string")) : {};

/** Category names to try for an entry, in order. */
export const categoryNames = (e: MerchantEntry): string[] => CATEGORIES[e.category] ?? [];

/** Lower-case words with one space between and at both ends (Rust `merchants::words`). */
function words(raw: string): string {
  return ` ${raw
    .replace(/['’]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ")} `.replace(/^ {2}$/, " ");
}

/** Recognises a bank text (Rust `merchants::recognise`): the longest pattern wins, a place wins over a word. */
export function recognise(raw: string, moneyIn: boolean, edits: MerchantEdits = {}): { name?: string; categories: string[] } | null {
  const text = words(raw);
  const find = (list: MerchantEntry[]) => {
    let best: MerchantEntry | undefined;
    let len = 0;
    for (const e of list) {
      if (e.in !== undefined && e.in !== moneyIn) continue;
      for (const p of e.match) if (p.length >= len && text.includes(` ${p} `)) [best, len] = [e, p.length];
    }
    return best;
  };
  const place = find(PLACES);
  const e = place ?? find(WORDS);
  if (!e) return null;
  const own = edits[e.match[0]];
  return { ...(place?.name ? { name: place.name } : {}), categories: own === null ? [] : own !== undefined ? [own] : categoryNames(e) };
}
