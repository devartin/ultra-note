/**
 * Places for ⌘K (PROGRAMME-v3 K4 "⌘K hub"): every tab of every installed life app, so "net worth", "estimator" or
 * "check-in" go straight there. Tab ids match each hub's own tab values; the keywords carry the words people use
 * for what moved inside a tab (net worth lives in Accounts; bills, debt, forecast and goals live in Plan).
 */
import type { LifeAppInstance } from "@/backend/types";
import type { AppRoute } from "@/app/router";
import { appName } from "@/features/lifeapps/identity";
import { featurePlaces } from "./lateCommands";

export interface Place {
  id: string;
  title: string;
  /** The app it belongs to ("Money"). */
  app: string;
  appId: string;
  keywords: string[];
  route: AppRoute;
}

/** A place a feature names itself (`places` in its commands.ts); `tab` is whatever its hub reads from the address. */
export interface FeaturePlace {
  appId: string;
  tab: string;
  title: string;
  keywords?: string[];
}

const TABS: Record<string, { tab: string; title: string; keywords?: string[] }[]> = {
  "money-hq": [
    { tab: "overview", title: "Overview", keywords: ["this month", "spending", "money in and out", "cash flow", "where it went", "money flow"] },
    { tab: "transactions", title: "Transactions", keywords: ["ledger", "review", "categorise", "categorize", "expenses", "payments"] },
    { tab: "budget", title: "Budget", keywords: ["envelopes", "assign", "to assign", "left in your budget"] },
    { tab: "accounts", title: "Accounts", keywords: ["balances", "reconcile", "assets", "debts", "cards", "bank accounts"] },
    { tab: "networth", title: "Net worth history", keywords: ["net worth", "networth", "what I own and owe"] },
    { tab: "plan", title: "Plan", keywords: ["what is coming"] },
    { tab: "recurring", title: "Bills and income", keywords: ["recurring", "bills", "salary", "regular payments"] },
    { tab: "recurring", title: "Subscriptions", keywords: ["memberships", "streaming"] },
    { tab: "goals", title: "Goals", keywords: ["savings goals", "targets", "save for"] },
    { tab: "forecast", title: "Forecast", keywords: ["cash forecast", "future balance", "prediction"] },
    { tab: "debt", title: "Debt payoff plan", keywords: ["pay off debt", "loans", "avalanche", "snowball"] },
  ],
  portfolio: [
    { tab: "overview", title: "Overview", keywords: ["investments", "allocation", "asset mix", "heat map", "what I own"] },
    { tab: "holdings", title: "Holdings", keywords: ["positions", "stocks", "lots", "fees", "cost basis", "asset class", "cash", "expense ratio"] },
    { tab: "performance", title: "Performance", keywords: ["returns", "growth", "benchmark", "this year", "money-weighted", "time-weighted", "xirr", "sold", "realised gains", "realized gains"] },
    { tab: "dividends", title: "Dividends", keywords: ["income", "yield", "payouts"] },
    { tab: "rebalance", title: "Rebalance", keywords: ["drift", "target mix", "new cash", "smallest trade", "taxable sales", "fractional shares"] },
    { tab: "ips", title: "Investment policy", keywords: ["ips", "policy", "my rules"] },
  ],
  "tax-organizer": [
    { tab: "overview", title: "Overview", keywords: ["taxes", "checklist", "what I will owe"] },
    { tab: "estimator", title: "Estimator", keywords: ["estimate", "refund", "owe", "tax bill", "withholding", "brackets", "tax rate", "taxable income", "agi", "hsa", "ira", "self-employment tax", "dependents", "filing status", "standard deduction", "itemise", "itemize", "what if"] },
    { tab: "quarterly", title: "Quarterly payments", keywords: ["estimated payments", "payments", "quarterly taxes", "safe harbor", "last year’s tax"] },
    { tab: "documents", title: "Documents", keywords: ["w-2", "1099", "forms"] },
    { tab: "deductions", title: "Deductions", keywords: ["credits", "charity", "donations", "category", "write-offs"] },
  ],
  "life-os": [
    { tab: "tasks", title: "Tasks", keywords: ["todo", "to-do", "tasks for today", "overdue"] },
    { tab: "tasks:inbox", title: "Inbox", keywords: ["unsorted tasks"] },
    { tab: "tasks:next", title: "Next tasks", keywords: ["next actions"] },
    { tab: "tasks:scheduled", title: "Scheduled tasks", keywords: ["upcoming tasks", "later tasks"] },
    { tab: "tasks:waiting", title: "Waiting tasks", keywords: ["waiting for", "delegated"] },
    { tab: "tasks:someday", title: "Someday tasks", keywords: ["maybe later", "backlog"] },
    { tab: "tasks:done", title: "Done tasks", keywords: ["completed tasks", "finished", "task history"] },
    { tab: "lists", title: "Lists", keywords: ["task lists", "projects", "outcomes", "areas"] },
    { tab: "review", title: "Weekly review", keywords: ["review"] },
  ],
  habits: [
    { tab: "checkin", title: "Check-in", keywords: ["habits today", "check in", "streaks"] },
    { tab: "habits", title: "All habits", keywords: ["heatmap", "library", "habit list"] },
    { tab: "stats", title: "Habit trends", keywords: ["stats", "consistency", "week by week"] },
  ],
};

/** Places for the installed apps (`titleOf` gives an instance's own name, e.g. "Tax year 2026"). */
export function placesFor(apps: readonly Pick<LifeAppInstance, "id" | "appId" | "detached" | "rootPageId">[], titleOf: (inst: Pick<LifeAppInstance, "rootPageId">) => string | undefined, features: readonly FeaturePlace[] = featurePlaces()): Place[] {
  const out: Place[] = [];
  for (const inst of apps) {
    if (inst.detached) continue;
    const app = titleOf(inst) || appName(inst.appId);
    // What a feature names itself wins over the same name here.
    const own = features.filter((p) => p.appId === inst.appId);
    const named = new Set(own.map((p) => p.title.toLowerCase()));
    for (const t of [...(TABS[inst.appId] ?? []).filter((p) => !named.has(p.title.toLowerCase())), ...own]) {
      const twin = out.some((p) => p.id === `${inst.id}:${t.tab}`);
      out.push({ id: `${inst.id}:${t.tab}${twin ? `:${t.title}` : ""}`, title: t.title, app, appId: inst.appId, keywords: [app, ...(t.keywords ?? [])], route: { t: "app", instanceId: inst.id, tab: t.tab } });
    }
  }
  out.push({ id: "markets:watchlist", title: "Watchlist", app: "Markets", appId: "markets", keywords: ["markets", "quotes", "stocks", "prices", "candles", "moving average", "volume"], route: { t: "markets" } });
  return out;
}
