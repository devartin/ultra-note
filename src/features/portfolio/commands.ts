/** Investments' names in the command palette. */
import { appInstalled, installedApp, type AppCommand } from "@/app/commands";
import { openWizard } from "@/features/lifeapps/wizardStore";
import type { FeaturePlace } from "@/features/search/places";
import { investRequest } from "./request";

const here = () => appInstalled("portfolio");
const cmd = (c: Omit<AppCommand, "section" | "scope" | "when">): AppCommand => ({ section: "Investments", scope: "portfolio", when: here, ...c });

export const commands: AppCommand[] = [
  cmd({ id: "invest.addTrade", title: "Add trade", icon: "plus", keywords: ["buy", "sell", "purchase", "record a trade", "dividend received"], run: () => investRequest.ask({ do: "addTrade" }) }),
  cmd({ id: "invest.addOwned", title: "Add what you own", icon: "plus", keywords: ["positions", "enter holdings", "opening balance", "shares I have"], run: () => investRequest.ask({ do: "addOwned" }) }),
  cmd({ id: "invest.import", title: "Import trades", icon: "file-down", keywords: ["broker file", "csv", "history", "fidelity", "schwab", "vanguard", "robinhood", "trading 212", "interactive brokers", "activity"], run: () => investRequest.ask({ do: "import" }) }),
  cmd({ id: "invest.split", title: "Record a stock split", searchOnly: true, icon: "split", keywords: ["split shares", "reverse split", "10 for 1", "share split"], run: () => investRequest.ask({ do: "split" }) }),
  cmd({ id: "invest.price", title: "Set a price", searchOnly: true, icon: "tag", keywords: ["my price", "no price", "401k fund price", "private fund", "price by hand", "update price"], run: () => investRequest.ask({ do: "price" }) }),
  cmd({ id: "invest.targets", title: "Edit target mix", searchOnly: true, icon: "sliders-horizontal", keywords: ["targets", "target allocation", "asset allocation", "asset mix"], run: () => investRequest.ask({ do: "targets" }) }),
  cmd({ id: "invest.rebuild", title: "Work out cost basis again", searchOnly: true, icon: "refresh-cw", keywords: ["cost basis", "recalculate", "lots", "fifo"], run: () => investRequest.ask({ do: "rebuild" }) }),
  cmd({
    id: "invest.setup",
    title: "Change Investments setup",
    searchOnly: true,
    icon: "settings",
    keywords: ["investments setup", "cost basis method", "tune up"],
    run: () => {
      const id = installedApp("portfolio")?.id;
      if (id) openWizard("portfolio", { tuneup: id });
    },
  }),
];

export const places: FeaturePlace[] = [
  { appId: "portfolio", tab: "holdings", title: "Investment activity", keywords: ["trades", "transactions", "fund fees", "lots"] },
  { appId: "portfolio", tab: "ips", title: "Print my investing rules", keywords: ["print investment policy", "save investment policy as pdf"] },
  { appId: "portfolio", tab: "performance", title: "Sold this year", keywords: ["realised gains", "realized gains", "capital gains", "short term", "long term"] },
];
