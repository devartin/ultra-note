/**
 * Day/month order for typed dates (EE-23): "3/12" is 3 December where people write the day first. The date format
 * setting wins when it says so; otherwise the region decides. Shared by capture and the palette's "@" date mode, so
 * both read a typed date the same way.
 */
import * as chrono from "chrono-node";
import { settleYear } from "@/lib/nlp";
import { regionDayFirst } from "./dayOrder";

// The order itself lives in dayOrder.ts (no parser), so callers that only need it stay light.
export { regionDayFirst };

/**
 * A typed date ("3/12", "next fri", "Dec 3"), read in the region's day/month order. Looking forward (the default), a
 * day and month without a year that passed in the last month stays in this year, as in capture (fv-ee#5).
 */
export function parseTypedDate(text: string, ref: Date, opts: { forwardDate?: boolean; dayFirst?: boolean } = {}): Date | null {
  const parser = (opts.dayFirst ?? regionDayFirst()) ? chrono.en.GB : chrono.en.casual;
  const forward = opts.forwardDate ?? true;
  const r = parser.parse(text, ref, { forwardDate: forward })[0];
  if (!r) return null;
  const d = r.start.date();
  return forward && r.start.isCertain("day") && r.start.isCertain("month") && !r.start.isCertain("year") ? settleYear(d, ref) : d;
}
