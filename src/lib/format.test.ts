import { afterEach, describe, expect, test } from "vitest";
import { formatBytes, formatCompact, formatPercent, getFormatLocale, setFormatLocale } from "./format";

const home = getFormatLocale();
afterEach(() => setFormatLocale(home));
const compact = () => [12_400, -10_000, 1_200_000, 340, 999.96, 0.25, 1.45, 0].map((n) => formatCompact(n, { currency: "USD" }));

describe("compact amounts and percentages", () => {
  test("in the US they read as before", () => {
    setFormatLocale("en-US");
    expect(compact()).toEqual(["$12.4k", "−$10k", "$1.2M", "$340", "$1000", "$0.25", "$1.4", "$0"]);
    expect([formatCompact(0.042, { percent: true }), formatCompact(12.5, { percent: true }), formatPercent(0.335), formatPercent(-0.0123, { digits: 2 }), formatPercent(0.05, { signed: true })]).toEqual(["4.2%", "1250%", "33.5%", "−1.23%", "+5.0%"]);
    expect([formatBytes(900), formatBytes(1536), formatBytes(200 * 1024)]).toEqual(["900 B", "1.5 KB", "200 KB"]);
  });

  test("elsewhere they follow the region, like the amounts beside them", () => {
    setFormatLocale("de-DE");
    expect(compact().slice(0, 3)).toEqual(["12,4k\u00A0$", "−10k\u00A0$", "1,2M\u00A0$"]);
    expect([formatPercent(0.335), formatCompact(0.042, { percent: true }), formatBytes(1536)]).toEqual(["33,5%", "4,2%", "1,5 KB"]);
    setFormatLocale("fr-FR");
    expect(formatCompact(12_400, { currency: "EUR" })).toBe("12,4k\u00A0€");
    setFormatLocale("en-GB");
    expect(formatCompact(12_400, { currency: "GBP" })).toBe("£12.4k");
  });

  test("an unknown currency still shows its code", () => {
    setFormatLocale("en-US");
    expect(formatCompact(12_400, { currency: "DOGECOIN" })).toBe("DOGECOIN 12.4k");
  });
});
