/** Every feature of Taxes is reached by the words people use for it (ALMANAC section 0, layer 3): nothing the calm screens fold away is lost. */
import { test, vi } from "vitest";
import { expectFindable } from "@/features/search/findable";
import { commands } from "./commands";

vi.setConfig({ testTimeout: 30_000 });

test("Taxes’s features are found by name", () => {
  expectFindable(
    [
      ["estimator", "tax-organizer:estimator"],
      ["quarterly payments", "tax-organizer:quarterly"],
      ["deductions", "tax-organizer:deductions"],
      ["w-2", "tax-organizer:documents"],
      ["tax rate", "tax-organizer:estimator"],
      ["filing status", "tax-organizer:estimator"],
      ["brackets", "tax-organizer:estimator"],
      ["what if", "tax-organizer:estimator"],
      ["safe harbor", "tax-organizer:quarterly"],
      ["log a deduction", "tax.logDeduction"],
      ["record a tax payment", "tax.recordPayment"],
      ["add tax document", "tax.addDocument"],
      ["change taxes setup", "tax.setup"],
    ],
    { commands },
  );
});
