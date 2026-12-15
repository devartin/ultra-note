/**
 * Day/month order for typed dates (EE-23), without the date parser: the date pickers, the editor's "@" dates, database
 * date cells and Tasks' quick add ask it before they parse, so they don't pull chrono into their own chunks (the
 * parser itself lives in dayFirst.ts / lib/nlp.ts).
 */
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
