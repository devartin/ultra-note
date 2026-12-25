/** What a command or a menu elsewhere asks Taxes to do; TaxHub takes it when it is on screen. */
import { appRequest } from "@/features/search/appRequest";

export type TaxAction = { do: "logDeduction" } | { do: "recordPayment" } | { do: "addDocument" };
export const taxRequest = appRequest<TaxAction>("tax-organizer");
