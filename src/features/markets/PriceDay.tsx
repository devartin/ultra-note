/**
 * What a price's change is of and how fresh the price is, said once: "on Nov 25, market closed", or "today" and the mark of
 * a price that still moves. Pointing at it says when the price is from and who sent it.
 */
import type { Quote } from "@/backend/types";
import { Tooltip } from "@/ui/Tooltip";
import { providerName } from "../finance/shared/ui";
import { moveLabel, priceFrom, priceState } from "./session";

export function PriceDay({ quote, hours = true }: { quote: Pick<Quote, "marketState" | "asOf" | "freshness" | "source">; hours?: boolean }) {
  const state = priceState(quote, hours);
  return state ? (
    <Tooltip content={`Price from ${priceFrom(quote)}. Source: ${providerName(quote.source)}`}>
      <span tabIndex={0} className="fh-price-day">
        {moveLabel(quote)}, {state}
      </span>
    </Tooltip>
  ) : (
    moveLabel(quote)
  );
}
