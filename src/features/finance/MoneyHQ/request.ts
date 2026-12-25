/** What a command or a menu elsewhere asks Money to do; MoneyHQ takes it when it is on screen (COMMANDS.md §3). */
import type { Id } from "@/backend/types";
import { appRequest } from "@/features/search/appRequest";

export type MoneyAction =
  | { do: "addTxn" }
  | { do: "addAccount" }
  | { do: "reconcile"; accountId?: Id }
  | { do: "rules" }
  | { do: "applyRules" }
  | { do: "review" }
  | { do: "uncategorized" }
  | { do: "addCategory" }
  | { do: "fill" }
  | { do: "cover" }
  | { do: "addBill" }
  | { do: "addGoal" }
  | { do: "networth" }
  | { do: "flow" }
  | { do: "history" }
  | { do: "receipts" }
  | { do: "knownShops" };

export const moneyRequest = appRequest<MoneyAction>("money-hq");
