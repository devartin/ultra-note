/** What a command or a menu elsewhere asks Investments to do; PortfolioDashboard takes it when it is on screen. */
import { appRequest } from "@/features/search/appRequest";

export type InvestAction = { do: "addTrade" } | { do: "addOwned" } | { do: "import" } | { do: "split"; symbol?: string } | { do: "price"; symbol?: string } | { do: "rebuild" } | { do: "targets" };
export const investRequest = appRequest<InvestAction>("portfolio");
