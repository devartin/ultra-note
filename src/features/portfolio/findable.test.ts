/** Every feature of Investments is reached by the words people use for it (ALMANAC section 0, layer 3): nothing the calm screens fold away is lost. */
import { test, vi } from "vitest";
import { expectFindable } from "@/features/search/findable";
import { commands, places } from "./commands";

vi.setConfig({ testTimeout: 30_000 });

test("Investments’s features are found by name", () => {
  expectFindable(
    [
      ["holdings", "portfolio:holdings"],
      ["performance", "portfolio:performance"],
      ["returns", "portfolio:performance"],
      ["dividends", "portfolio:dividends"],
      ["rebalance", "portfolio:rebalance"],
      ["investment policy", "portfolio:ips"],
      ["my rules", "portfolio:ips"],
      ["fees", "portfolio:holdings"],
      ["allocation", "portfolio:overview"],
      ["heat map", "portfolio:overview"],
      ["asset class", "portfolio:holdings"],
      ["benchmark", "portfolio:performance"],
      ["xirr", "portfolio:performance"],
      ["yield", "portfolio:dividends"],
      ["fractional shares", "portfolio:rebalance"],
      ["add trade", "invest.addTrade"],
      ["add what you own", "invest.addOwned"],
      ["import trades", "invest.import"],
      ["fidelity", "invest.import"],
      ["broker file", "invest.import"],
      ["stock split", "invest.split"],
      ["reverse split", "invest.split"],
      ["set a price", "invest.price"],
      ["print my investing rules", "portfolio:ips"],
      ["print investment policy", "portfolio:ips"],
      ["target allocation", "invest.targets"],
      ["recalculate", "invest.rebuild"],
      ["change investments setup", "invest.setup"],
    ],
    { commands, places },
  );
});
