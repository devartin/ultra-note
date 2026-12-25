import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/money";
import { setDatePrefs } from "@/lib/dates";
import { setFormatLocale } from "@/lib/format";
import { longMonth } from "../MoneyHQ/widgets";
import { dayLabel, fmtMoney, plural, toMoney, weekdayLabel } from "./format";

describe("fmtMoney fast path", () => {
  const values = [0, 0.004, -0.004, 0.005, -0.005, 0.49, 0.5, -0.5, 1.5, 2.5, 12.345, -12.345, 999.995, 1234.5, -1234.49, 236000.6, -65905.2, 1e9 + 0.25, 307.42, -2.37];
  for (const currency of ["USD", "EUR", "JPY"]) {
    for (const v of values) {
      for (const opts of [{}, { noCents: true }, { signed: true }, { noCents: true, signed: true }]) {
        it(`${currency} ${v} ${JSON.stringify(opts)}`, () => {
          expect(fmtMoney(v, currency, opts)).toBe(formatMoney(toMoney(v, currency), opts));
        });
      }
    }
  }
});

describe("a day around New Year", () => {
  afterEach(() => vi.useRealTimers());
  it("has no year while nobody could mistake it", () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00") });
    expect(["2027-01-01", "2026-03-04", "2027-06-01", "2025-12-30"].map((d) => dayLabel(d))).toEqual(["Jan 1", "Mar 4", "Jun 1, 2027", "Dec 30, 2025"]);
    expect(dayLabel("2027-01-01", true)).toBe("Jan 1, 2027");
  });
});

describe("one language, the region's order", () => {
  const region = (locale: string) => (setDatePrefs({ locale }), setFormatLocale(locale));
  afterEach(() => region("en-US"));
  it("a German region reads English names with the day first", () => {
    region("de-DE");
    expect(`${weekdayLabel("2026-12-22")}, ${dayLabel("2026-12-22")}`).toBe("Tue, 22 Dec");
    expect(dayLabel("2026-12-03", true)).toBe("3 Dec 2026");
    expect(longMonth("2026-12", true)).toBe("December 2026");
    expect(plural(1234, "row")).toBe("1.234 rows");
  });
  it("the US keeps the month first", () => {
    region("en-US");
    expect(dayLabel("2026-12-22", true)).toBe("Dec 22, 2026");
    expect(weekdayLabel("2026-12-22")).toBe("Tue");
  });
});
