/** Every feature of Money is reached by the words people use for it (ALMANAC section 0, layer 3): nothing the calm screens fold away is lost. */
import { test, vi } from "vitest";
import { expectFindable } from "@/features/search/findable";
import { commands } from "./commands";

vi.setConfig({ testTimeout: 30_000 });

test("Money’s features are found by name", () => {
  expectFindable(
    [
      ["transactions", "money-hq:transactions"],
      ["budget", "money-hq:budget"],
      ["accounts", "money-hq:accounts"],
      ["bills and income", "money-hq:recurring"],
      ["debt payoff plan", "money-hq:debt"],
      ["forecast", "money-hq:forecast"],
      ["savings goals", "money-hq:goals"],
      ["net worth", "money-hq:networth"],
      ["transactions to review", "money.review"],
      ["rules", "money.rules"],
      ["change money setup", "money.setup"],
      ["uncategorised transactions", "money.uncategorized"],
      ["money flow", "money.flow"],
      ["apply rules", "money.applyRules"],
      ["fill to targets", "money.fillToTargets"],
      ["cover overspending", "money.cover"],
      ["add category", "money.addCategory"],
      ["add account", "money.addAccount"],
      ["reconcile", "money.reconcile"],
      ["add bill or income", "money.addBill"],
      ["new goal", "money.addGoal"],
      ["spending by category over time", "money.history"],
      ["add a receipt", "money.receipts"],
      ["known shops", "money.knownShops"],
    ],
    { commands },
  );
});
