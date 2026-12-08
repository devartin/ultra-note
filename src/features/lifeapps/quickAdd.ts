/**
 * Quick add for Tasks: which list a "#name" files a task in, the list name a "#" being typed completes to, and the
 * moment typed dates are read from (today in the Settings time zone).
 */
import { localDay } from "./cells";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A list name without case, spaces, dashes or underscores ("#planthemove", "#plan-the-move"). */
const squash = (s: string) => s.toLocaleLowerCase().replace(/[\s_-]+/g, "");

/**
 * The list a "#name" in `text` files the task in, and the text without that "#name". The name is read as typed after
 * the "#", spaces included ("Pack books #Plan the move tomorrow"): the longest list name written there wins (any
 * case, any run of spaces between its words, ending at a word boundary). A one-word tag also matches a name without
 * its spaces ("#planthemove", "#plan-the-move").
 */
export function fileInList<L extends { name: string }>(text: string, lists: readonly L[]): { list: L; rest: string } | null {
  for (let i = text.indexOf("#"); i >= 0; i = text.indexOf("#", i + 1)) {
    if (i > 0 && !/\s/.test(text[i - 1])) continue;
    let best: { list: L; end: number } | null = null;
    for (const l of lists) {
      const words = l.name.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const re = new RegExp(`${words.map(escapeRe).join("\\s+")}(?![\\p{L}\\p{N}_-])`, "iuy");
      re.lastIndex = i + 1;
      const m = re.exec(text);
      if (m && (!best || m[0].length > best.end - i - 1)) best = { list: l, end: i + 1 + m[0].length };
    }
    const tag = /[\p{L}\p{N}_-]+/uy;
    tag.lastIndex = i + 1;
    const t = tag.exec(text)?.[0];
    const hit = t ? lists.find((l) => squash(l.name) === squash(t)) : undefined;
    if (t && hit && (!best || i + 1 + t.length > best.end)) best = { list: hit, end: i + 1 + t.length };
    if (best) return { list: best.list, rest: `${text.slice(0, i)} ${text.slice(best.end)}` };
  }
  return null;
}

/** The list name a "#name" being typed at the end of `text` could complete to (the typed part is a prefix of it). */
export function listCompletion<L extends { name: string }>(text: string, lists: readonly L[]): { list: L; from: number } | null {
  const m = /(?:^|\s)#([^#\n]*)$/u.exec(text);
  if (!m) return null;
  const typed = m[1].replace(/^\s+/, "").replace(/\s+/g, " ").toLocaleLowerCase();
  if (!typed) return null;
  const hit = lists.find((l) => {
    const name = l.name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    return name.length > typed.length && name.startsWith(typed);
  });
  return hit ? { list: hit, from: m.index + m[0].indexOf("#") } : null;
}

/** "In 2 hours", "in 30 min", "now": times counted from this moment, not from a day. */
export const FROM_NOW = /\b(?:in|after)\s+(?:an?|half\s+an?|\d+(?:\.\d+)?)\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)\b|\bnow\b|\b\d+(?:\.\d+)?\s*(?:mins?|minutes?|hrs?|hours?)\s+(?:from now|later)\b/i;

/**
 * The moment typed dates are read from: today is `today` (the Settings time zone, as Rust counts due days) at this
 * computer's clock time (times are shown in it). "In 2 hours" and the like keep the real moment.
 */
export function readFrom(text: string, today: string): Date {
  const now = new Date();
  const local = localDay(now);
  if (local === today || FROM_NOW.test(text)) return now;
  const ref = new Date(now);
  ref.setDate(ref.getDate() + Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${local}T12:00:00Z`)) / 86_400_000));
  return ref;
}
