/**
 * The market store's quote fetches (3d M3): asks made in the same tick go out as one `market_quotes`, a symbol being
 * fetched is joined rather than asked again, symbols that came back without a quote are marked missing until one
 * arrives, and a lock drops answers from before it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Quote } from "@/backend/types";

const calls: string[][] = [];
const subscribes: string[][] = [];
let answer: (symbols: string[]) => Promise<Quote[]> = async () => [];
vi.mock("@/backend", () => ({
  api: {
    market: {
      quotes: (req: { symbols: string[] }) => {
        calls.push(req.symbols);
        return answer(req.symbols);
      },
      subscribe: async (req: { symbols: string[] }) => {
        subscribes.push(req.symbols);
        return { subId: "s" };
      },
      unsubscribe: async () => undefined,
    },
  },
}));

const { useMarket, resetMarket, holdMarketReads } = await import("./market");

const quote = (symbol: string, price = 100): Quote => ({
  symbol,
  price,
  change: 0,
  changePct: 0,
  currency: "USD",
  marketState: "open",
  asOf: Date.now(),
  source: "test",
  freshness: "live",
  delayedMin: 0,
});

afterEach(() => {
  resetMarket();
  calls.length = 0;
  subscribes.length = 0;
  answer = async () => [];
});

describe("market store quote fetches", () => {
  it("sends the asks of one tick as one request", async () => {
    answer = async (symbols) => symbols.map((s) => quote(s));
    const st = useMarket.getState();
    await Promise.all([st.fetch(["SPY:ARCX"]), st.fetch(["QQQ:XNAS", "SPY:ARCX"]), st.fetch(["BTC:CRYPTO"])]);
    expect(calls).toEqual([["SPY:ARCX", "QQQ:XNAS", "BTC:CRYPTO"]]);
    expect(Object.keys(useMarket.getState().quotes).sort()).toEqual(["BTC:CRYPTO", "QQQ:XNAS", "SPY:ARCX"]);
  });

  it("joins a fetch already under way instead of asking again", async () => {
    let release: () => void = () => undefined;
    answer = (symbols) => new Promise((r) => (release = () => r(symbols.map((s) => quote(s)))));
    const first = useMarket.getState().fetch(["AAPL:XNAS"]);
    await new Promise((r) => setTimeout(r, 5));
    const second = useMarket.getState().fetch(["AAPL:XNAS"]);
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toEqual([["AAPL:XNAS"]]);
    release();
    await Promise.all([first, second]);
    expect(useMarket.getState().quotes["AAPL:XNAS"]?.price).toBe(100);
  });

  it("marks symbols without a quote missing until one arrives", async () => {
    answer = async (symbols) => symbols.filter((s) => s !== "ZZZ:XNAS").map((s) => quote(s));
    await useMarket.getState().fetch(["MSFT:XNAS", "ZZZ:XNAS"]);
    expect(useMarket.getState().missing).toEqual({ "ZZZ:XNAS": true });
    useMarket.getState().ingest([quote("ZZZ:XNAS", 5)]);
    expect(useMarket.getState().missing).toEqual({});
    // A failed request (offline) marks every symbol it asked for.
    answer = async () => Promise.reject(new Error("offline"));
    await useMarket.getState().fetch(["NVDA:XNAS"]);
    expect(useMarket.getState().missing["NVDA:XNAS"]).toBe(true);
  });

  it("drops an answer that arrives after a lock", async () => {
    let release: () => void = () => undefined;
    answer = (symbols) => new Promise((r) => (release = () => r(symbols.map((s) => quote(s)))));
    const p = useMarket.getState().fetch(["AMZN:XNAS"]);
    await new Promise((r) => setTimeout(r, 5));
    resetMarket();
    release();
    await p;
    expect(useMarket.getState().quotes["AMZN:XNAS"]).toBeUndefined();
    expect(useMarket.getState().missing).toEqual({});
  });

  it("holds a screen's asks until it knows what it shows, then sends them once (fix 2C marketdup)", async () => {
    answer = async (symbols) => symbols.map((s) => quote(s));
    const release = holdMarketReads();
    // The strip mounts first; the watchlist rows a while later, while the page is still held.
    const strip = useMarket.getState().subscribe(["SPY:ARCX", "QQQ:XNAS"]);
    await new Promise((r) => setTimeout(r, 60));
    const rows = useMarket.getState().subscribe(["AAPL:XNAS", "SPY:ARCX"]);
    expect(calls).toEqual([]);
    expect(subscribes).toEqual([]);
    release();
    await new Promise((r) => setTimeout(r, 60));
    expect(calls).toEqual([["SPY:ARCX", "QQQ:XNAS", "AAPL:XNAS"]]);
    expect(subscribes).toEqual([["AAPL:XNAS", "QQQ:XNAS", "SPY:ARCX"]]);
    release(); // twice is harmless
    strip();
    rows();
  });

  it("keeps the live subscription when a change ends with the same symbols (fix 2C marketdup)", async () => {
    const release = holdMarketReads();
    const strip = useMarket.getState().subscribe(["SPY:ARCX"]);
    let row = useMarket.getState().subscribe(["AAPL:XNAS"]);
    await new Promise((r) => setTimeout(r, 60));
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(subscribes).toEqual([["AAPL:XNAS", "SPY:ARCX"]]);
    // The row's only subscriber goes and comes back right after (React's development double effects, or a screen
    // swapping the part that shows the symbol): same symbols, no second `market_subscribe`.
    row();
    row = useMarket.getState().subscribe(["AAPL:XNAS"]);
    await new Promise((r) => setTimeout(r, 60));
    expect(subscribes).toEqual([["AAPL:XNAS", "SPY:ARCX"]]);
    // A real change still resubscribes.
    const more = useMarket.getState().subscribe(["MSFT:XNAS"]);
    await new Promise((r) => setTimeout(r, 60));
    expect(subscribes).toEqual([
      ["AAPL:XNAS", "SPY:ARCX"],
      ["AAPL:XNAS", "MSFT:XNAS", "SPY:ARCX"],
    ]);
    strip();
    row();
    more();
  });

  it("never holds prices for long when the page never says it is ready", async () => {
    answer = async (symbols) => symbols.map((s) => quote(s));
    holdMarketReads();
    const p = useMarket.getState().fetch(["MSFT:XNAS"]);
    await new Promise((r) => setTimeout(r, 100));
    expect(calls).toEqual([]);
    await p;
    expect(calls).toEqual([["MSFT:XNAS"]]);
  });
});
