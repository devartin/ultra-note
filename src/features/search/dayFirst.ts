/**
 * Day/month order for typed dates (EE-23): "3/12" is 3 December where people write the day first. The date format
 * setting wins when it says so; otherwise the region decides. Shared by capture and the palette's "@" date mode, so
 * both read a typed date the same way.
 */
import * as chrono from "chrono-node";
import { getFormatLocale } from "@/lib/format";
import { useSettings } from "@/stores/settings";

/** Whether the region writes the day before the month (the date format setting wins when it says so). */
export function regionDayFirst(): boolean {
  const f = useSettings.getState().vault?.dateFormat;
  if (f === "dmy") return true;
  if (f === "mdy") return false;
  try {
    const parts = new Intl.DateTimeFormat(getFormatLocale(), { day: "numeric", month: "numeric" }).formatToParts(new Date(2026, 11, 25));
    return parts.findIndex((p) => p.type === "day") < parts.findIndex((p) => p.type === "month");
  } catch {
    return false;
  }
}

/** A typed date ("3/12", "next fri", "Dec 3"), read in the region's day/month order. */
export function parseTypedDate(text: string, ref: Date, opts: { forwardDate?: boolean; dayFirst?: boolean } = {}): Date | null {
  const parser = (opts.dayFirst ?? regionDayFirst()) ? chrono.en.GB : chrono;
  return parser.parseDate(text, ref, { forwardDate: opts.forwardDate ?? true });
}
