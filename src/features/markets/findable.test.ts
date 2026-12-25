/** Every feature of Markets is reached by the words people use for it (ALMANAC section 0, layer 3): nothing the calm screens fold away is lost. */
import { test, vi } from "vitest";
import { expectFindable } from "@/features/search/findable";
import { commands } from "./commands";

vi.setConfig({ testTimeout: 30_000 });

test("Markets’s features are found by name", () => {
  expectFindable(
    [
      ["markets", "markets:watchlist"],
      ["candles", "markets:watchlist"],
      ["moving average", "markets:watchlist"],
      ["new watchlist", "markets.newList"],
      ["set a price alert", "markets.alert"],
      ["look up a price", "markets.find"],
    ],
    { commands },
  );
});
