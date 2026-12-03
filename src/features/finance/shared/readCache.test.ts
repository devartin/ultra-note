/**
 * The finance read cache (shared/hooks: stale-while-revalidate for Money's reads, 3c perf): a prefetched answer is
 * found by its key, any primary database change empties the cache, relation fan-out does not, an answer asked before
 * a change is not remembered, and entries expire.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const handlers: ((e: { databaseId: string; dependent?: boolean }) => void)[] = [];
vi.mock("@/backend", () => ({
  errorMessage: (e: unknown) => String(e),
  listen: (_name: string, fn: (e: { databaseId: string; dependent?: boolean }) => void) => {
    handlers.push(fn);
    return () => undefined;
  },
}));

const { cachedRead, justRead, prefetchRead, readKey } = await import("./hooks");
const { useTree } = await import("@/stores/tree");
const change = (dependent = false, databaseId = "db") => handlers.forEach((h) => h({ databaseId, dependent }));

afterEach(() => {
  vi.useRealTimers();
  change();
});

describe("finance read cache", () => {
  it("keys reads by command and request", () => {
    expect(readKey("finance_overview", { instanceId: "i", month: "2026-12" })).toBe('finance_overview:{"instanceId":"i","month":"2026-12"}');
  });

  it("remembers a prefetched answer until a database changes", async () => {
    const key = readKey("finance_forecast", { instanceId: "i" });
    await prefetchRead(key, async () => ({ low: "1.00" }));
    expect(cachedRead(key)).toEqual({ low: "1.00" });
    change(true); // relation fan-out: the rows behind it did not change
    expect(cachedRead(key)).toEqual({ low: "1.00" });
    change();
    expect(cachedRead(key)).toBeUndefined();
  });

  it("does not remember an answer asked before a change", async () => {
    const key = readKey("finance_overview", { instanceId: "i", month: "2026-11" });
    let resolve: (v: unknown) => void = () => undefined;
    const pending = prefetchRead(key, () => new Promise((r) => (resolve = r)));
    change();
    resolve({ stale: true });
    await pending;
    expect(cachedRead(key)).toBeUndefined();
  });

  it("keeps its answers through a change to an ordinary table, not through one to an app's database", async () => {
    const byId = new Map(useTree.getState().byId);
    byId.set("plain-table", { id: "plain-table", kind: "database", title: "Big table" } as never);
    byId.set("money-txns", { id: "money-txns", kind: "database", title: "Transactions", appInstanceId: "money" } as never);
    useTree.setState({ byId });
    const key = readKey("finance_ledger", { instanceId: "money" });
    await prefetchRead(key, async () => ({ rev: "1" }));
    change(false, "plain-table");
    expect(cachedRead(key)).toEqual({ rev: "1" });
    change(false, "money-txns");
    expect(cachedRead(key)).toBeUndefined();
  });

  it("asks once while the same read is under way", async () => {
    const key = readKey("finance_networth_series", { instanceId: "i", range: "1y" });
    let calls = 0;
    let resolve: (v: unknown) => void = () => undefined;
    const fn = () => {
      calls += 1;
      return new Promise((r) => (resolve = r));
    };
    const a = prefetchRead(key, fn);
    const b = prefetchRead(key, fn);
    resolve({ t: [] });
    await Promise.all([a, b]);
    expect(calls).toBe(1);
    expect(cachedRead(key)).toEqual({ t: [] });
  });

  it("counts a read as just read for a few seconds, so a screen opened right after the prefetch does not ask again", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00"));
    const key = readKey("finance_overview", { instanceId: "fresh", month: "2026-12" });
    expect(justRead(key)).toBe(false);
    await prefetchRead(key, async () => ({ netWorth: "1.00" }));
    vi.setSystemTime(new Date("2026-12-01T10:00:00.700"));
    expect(justRead(key)).toBe(true);
    vi.setSystemTime(new Date("2026-12-01T10:00:06"));
    expect(justRead(key)).toBe(false);
    // Still remembered (shown at once), but asked again by the screen that shows it.
    expect(cachedRead(key)).toEqual({ netWorth: "1.00" });
  });

  it("forgets entries after half an hour", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00"));
    const key = readKey("lifeapp_insights", { instanceId: "i" });
    await prefetchRead(key, async () => []);
    expect(cachedRead(key)).toEqual([]);
    vi.setSystemTime(new Date("2026-12-01T10:31:00"));
    expect(cachedRead(key)).toBeUndefined();
  });
});
