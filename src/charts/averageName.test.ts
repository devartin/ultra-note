import { expect, test } from "vitest";
import { averageName } from "./Candles";

const every = (days: number) => Array.from({ length: 30 }, (_, i) => ({ time: new Date(Date.UTC(2026, 0, 1 + i * days)).toISOString().slice(0, 10) }));

test("an average says what it is over, in words", () => {
  // Trading days: five a week.
  expect(averageName(every(1.4), 20)).toBe("20-day average");
  expect(averageName(every(7), 50)).toBe("50-week average");
  expect(averageName(every(30), 20)).toBe("20-month average");
  expect(averageName([], 200)).toBe("200-day average");
});
