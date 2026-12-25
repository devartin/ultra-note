/** What a command or a menu elsewhere asks Markets to do; MarketsPage takes it when it is on screen. */
import { appRequest } from "@/features/search/appRequest";

export type MarketsAction = { do: "find" } | { do: "alert" } | { do: "newList" };
export const marketsRequest = appRequest<MarketsAction>(() => ({ t: "markets" }));
