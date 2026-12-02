/**
 * What the Markets charts' bar requests tell the page about the network (`useMarketNet`, 3d M3 review): a request
 * that could not reach any provider marks prices unreachable at once (the quote probe takes ~5–8 s to say so), a
 * provider without the symbol's history does not, and a fetched answer clears the mark.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bars } from "@/backend/types";

let answer: () => Promise<Bars> = async () => bars(false);
vi.mock("@/backend", async () => {
  const errors = await import("@/backend/errors");
  return {
    ...errors,
    backendMode: "tauri",
    api: {
      market: {
        bars: () => answer(),
        barsBatch: async () => [],
        quotes: async () => [],
        subscribe: async () => ({ subId: "s" }),
        unsubscribe: async () => undefined,
      },
    },
  };
});

const { BackendError } = await import("@/backend/errors");
const { barsFailure, loadBars, useMarketNet } = await import("./data");

function bars(stale: boolean): Bars {
  return { t: [1, 2], o: [1, 2], h: [1, 2], l: [1, 2], c: [1, 2], v: [0, 0], currency: "USD", source: "test", stale } as Bars;
}

/** A distinct request each time (the cache keeps answers per symbol, range and day). */
let n = 0;
const load = () => loadBars(`T${++n}:XNAS`, "6m");

afterEach(() => {
  useMarketNet.setState({ unreachable: false, gen: 0 });
  answer = async () => bars(false);
});

describe("useMarketNet", () => {
  it("marks prices unreachable when a chart could not reach any provider", async () => {
    answer = async () => {
      throw new BackendError("NETWORK", "Couldn’t connect.");
    };
    await expect(load()).rejects.toThrow();
    expect(useMarketNet.getState().unreachable).toBe(true);
  });

  it("marks prices unreachable when the providers are paused after failing several times (a second Try again offline)", async () => {
    answer = async () => {
      throw new BackendError("PROVIDER", "This service failed several times in a row…", { retryAfterMs: 298_294 });
    };
    const e = await load().catch((x: unknown) => x);
    expect(useMarketNet.getState().unreachable).toBe(true);
    // The chart says why, never that the symbol has no history.
    expect(barsFailure(e)).toBe("paused");
  });

  it("words each failure as the chart does", () => {
    expect(barsFailure(new BackendError("OFFLINE", "Offline mode is on"))).toBe("offline");
    expect(barsFailure(new BackendError("NETWORK", "Couldn’t connect."))).toBe("network");
    expect(barsFailure(new BackendError("PROVIDER", "Paused", { retryAfterMs: 1000 }))).toBe("paused");
    expect(barsFailure(new BackendError("PROVIDER", "Couldn’t read the answer"))).toBe("data");
    expect(barsFailure(new BackendError("NOT_FOUND", "No data"))).toBe("data");
    expect(barsFailure(new Error("No prices for X"))).toBe("data");
  });

  it("leaves it alone when the providers just had no history for the symbol", async () => {
    answer = async () => {
      throw new BackendError("NOT_FOUND", "No data");
    };
    await expect(load()).rejects.toThrow();
    expect(useMarketNet.getState().unreachable).toBe(false);
  });

  it("leaves it alone when a provider answered with something it couldn't read", async () => {
    answer = async () => {
      throw new BackendError("PROVIDER", "The service sent something Ultranote couldn’t read.");
    };
    await expect(load()).rejects.toThrow();
    expect(useMarketNet.getState().unreachable).toBe(false);
  });

  it("clears it when bars are fetched, but not when they come from the cache", async () => {
    useMarketNet.setState({ unreachable: true });
    answer = async () => bars(true);
    await load();
    expect(useMarketNet.getState().unreachable).toBe(true);
    answer = async () => bars(false);
    await load();
    expect(useMarketNet.getState().unreachable).toBe(false);
  });
});
