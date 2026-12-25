/** Money's names in the command palette: everything the calm screens keep one step away is found by typing it. */
import { appInstalled, installedApp, type AppCommand } from "@/app/commands";
import { openWizard } from "@/features/lifeapps/wizardStore";
import { moneyRequest } from "./MoneyHQ/request";

const money = () => appInstalled("money-hq");
const cmd = (c: Omit<AppCommand, "section" | "scope" | "when"> & { when?: AppCommand["when"] }): AppCommand => ({ section: "Money", scope: "money-hq", when: money, ...c });

export const commands: AppCommand[] = [
  cmd({ id: "money.addAccount", title: "Add account", icon: "landmark", keywords: ["bank", "credit card", "loan", "new account"], run: () => moneyRequest.ask({ do: "addAccount" }, "accounts") }),
  cmd({ id: "money.review", title: "Transactions to review", icon: "list-checks", keywords: ["review", "unreviewed", "check in"], run: () => moneyRequest.ask({ do: "review" }, "transactions") }),
  cmd({ id: "money.addBill", title: "Add bill or income", icon: "calendar-clock", keywords: ["recurring", "subscription", "paycheck", "transfer", "repeating"], run: () => moneyRequest.ask({ do: "addBill" }, "recurring") }),
  cmd({ id: "money.uncategorized", title: "Uncategorised transactions", searchOnly: true, icon: "tag", keywords: ["uncategorized", "without a category", "no category"], run: () => moneyRequest.ask({ do: "uncategorized" }, "transactions") }),
  cmd({ id: "money.rules", title: "Rules for new transactions", searchOnly: true, icon: "list-filter", keywords: ["rules", "sort transactions", "auto categorise", "automatic categories"], run: () => moneyRequest.ask({ do: "rules" }) }),
  cmd({ id: "money.applyRules", title: "Apply rules now", searchOnly: true, icon: "wand-sparkles", keywords: ["apply rules", "run rules"], run: () => moneyRequest.ask({ do: "applyRules" }, "transactions") }),
  cmd({ id: "money.reconcile", title: "Reconcile an account", searchOnly: true, icon: "scale", keywords: ["reconcile", "bank statement", "check balance", "match my bank"], run: () => moneyRequest.ask({ do: "reconcile" }, "accounts") }),
  cmd({ id: "money.addCategory", title: "Add budget category", searchOnly: true, icon: "plus", keywords: ["add category", "new category", "envelope"], run: () => moneyRequest.ask({ do: "addCategory" }, "budget") }),
  cmd({ id: "money.fillToTargets", title: "Fill budget to targets", searchOnly: true, icon: "target", keywords: ["assign to targets", "fill to targets", "auto assign", "copy last month"], run: () => moneyRequest.ask({ do: "fill" }, "budget") }),
  cmd({ id: "money.cover", title: "Cover overspending", searchOnly: true, icon: "shield", keywords: ["over budget", "overspent", "cover"], run: () => moneyRequest.ask({ do: "cover" }, "budget") }),
  cmd({ id: "money.addGoal", title: "New goal", searchOnly: true, icon: "target", keywords: ["savings goal", "save for", "add goal"], run: () => moneyRequest.ask({ do: "addGoal" }, "goals") }),
  cmd({ id: "money.flow", title: "Where the money went", searchOnly: true, icon: "chart-line", keywords: ["cash flow", "money flow", "sankey", "in and out", "income and spending"], run: () => moneyRequest.ask({ do: "flow" }) }),
  cmd({ id: "money.history", title: "Spending by category over time", searchOnly: true, icon: "chart-column", keywords: ["12 months", "each month", "category history", "average spending", "trend", "spending report"], run: () => moneyRequest.ask({ do: "history" }) }),
  cmd({ id: "money.receipts", title: "Transactions with a receipt", searchOnly: true, icon: "paperclip", keywords: ["receipts", "add a receipt", "attach receipt", "invoice picture"], run: () => moneyRequest.ask({ do: "receipts" }, "transactions") }),
  cmd({ id: "money.knownShops", title: "Known shops and their categories", searchOnly: true, icon: "store", keywords: ["merchants", "suggested categories", "well-known shops", "automatic categories list"], run: () => moneyRequest.ask({ do: "knownShops" }) }),
  cmd({
    id: "money.setup",
    title: "Change Money setup",
    searchOnly: true,
    icon: "settings",
    keywords: ["money setup", "budget method", "tune up", "currency of money"],
    run: () => {
      const id = installedApp("money-hq")?.id;
      if (id) openWizard("money-hq", { tuneup: id });
    },
  }),
];
