/**
 * What a quote's time says, in words: a price is "today" only when it is from today in New York, and a last close is
 * named by its day. Used wherever a price or its change is shown (Markets, a holding, Investments).
 */
import type { Quote } from "@/backend/types";
import { dayText, formatTime } from "@/lib/dates";

const NY = "America/New_York";
const NY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" });

/** The day in New York at `ms` ("2026-12-23"): the day a US price belongs to. */
export function marketDay(ms: number): string {
  return NY_DAY.format(new Date(ms));
}

const dayName = (day: string, now: number) => dayText(`${day}T12:00:00`, { month: "short", day: "numeric", ...(day.slice(0, 4) !== marketDay(now).slice(0, 4) ? { year: "numeric" } : {}) });

/** A time as Settings writes it (12 or 24 hours), or New York's. */
const clock = (ms: number, timeZone?: string) => (timeZone ? new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }) : formatTime(ms));

/** What a quote's change is a change of: "today", or "on Dec 23" when the price is from an earlier day. */
export function moveLabel(q: Pick<Quote, "asOf">, now = Date.now()): string {
  const day = marketDay(q.asOf);
  return day === marketDay(now) ? "today" : `on ${dayName(day, now)}`;
}

/**
 * What else there is to say about a price beside its day, once: "market closed", "after hours", "last close". Null for a
 * price that moves: its mark (live, 15m delayed) says so. `hours`: the thing has opening hours (no coin, index or currency).
 */
export function priceState(q: Pick<Quote, "marketState" | "freshness">, hours = true): string | null {
  if (hours && q.marketState === "closed") return "market closed";
  if (hours && q.marketState === "post") return "after hours";
  if (hours && q.marketState === "pre") return "before the market opens";
  return q.freshness === "eod" ? "last close" : null;
}

/** When a price is from, to the minute: "Dec 23, 4:00 PM in New York". */
export const priceFrom = (q: Pick<Quote, "asOf">, now = Date.now()): string => `${dayName(marketDay(q.asOf), now)}, ${clock(q.asOf, NY)} in New York`;

/** When a set of prices is from: "10:30 AM" today, else "Dec 23" (`ms`: the oldest of them). */
export function pricesFrom(ms: number, now = Date.now()): string {
  const day = marketDay(ms);
  return day === marketDay(now) ? clock(ms) : dayName(day, now);
}
