/** Markets' names in the command palette. */
import type { AppCommand } from "@/app/commands";
import { marketsRequest } from "./request";

const cmd = (c: Omit<AppCommand, "section" | "scope">): AppCommand => ({ section: "Markets", scope: "markets", ...c });

export const commands: AppCommand[] = [
  cmd({ id: "markets.find", title: "Find a stock or fund", icon: "search", keywords: ["symbol search", "ticker", "look up a price", "quote", "company"], run: () => marketsRequest.ask({ do: "find" }) }),
  cmd({ id: "markets.alert", title: "Set a price alert", icon: "bell", keywords: ["price alert", "notify me", "rises above", "falls below"], run: () => marketsRequest.ask({ do: "alert" }) }),
  cmd({ id: "markets.newList", title: "New watchlist", searchOnly: true, icon: "plus", keywords: ["watch list", "stock list", "add a list"], run: () => marketsRequest.ask({ do: "newList" }) }),
];
