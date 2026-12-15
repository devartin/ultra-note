/**
 * The currency the finance screens default to for figures they compute themselves (ledger sums, planner what-ifs,
 * forecasts): on a Money app's screens, the currency chosen in its setup (`FinanceLedger.currency`, r5-apps-currency);
 * everywhere else the workspace's base currency (Settings → General → Base currency, `VaultSettings.baseCurrency`).
 * A figure that arrives from the backend as `Money` keeps its own ISO 4217 code — format it with `m.currency`, never
 * with this.
 *
 * Read at call time, so the formatter defaults follow a change of base currency without a reload.
 */
import { currentRoute, useRoute, type AppRoute } from "@/app/router";
import { selectBaseCurrency, useSettings } from "@/stores/settings";

/** Each Money app's currency, by instance, as its hub has read it (see `noteAppCurrency`). */
const appCurrencies = new Map<string, string>();

/** The Money hub tells which currency its app's figures are in, before its screens render. */
export function noteAppCurrency(instanceId: string, code: string | null | undefined): void {
  if (code) appCurrencies.set(instanceId, code);
}

const routeCurrency = (r: AppRoute): string | undefined => (r.t === "app" ? appCurrencies.get(r.instanceId) : undefined);

/** The default currency now (ISO 4217, e.g. "EUR"). */
export function baseCurrency(): string {
  return routeCurrency(currentRoute()) ?? selectBaseCurrency(useSettings.getState());
}

/** The default currency as React state: re-renders when it changes in Settings. */
export function useBaseCurrency(): string {
  const route = useRoute();
  const base = useSettings(selectBaseCurrency);
  return routeCurrency(route) ?? base;
}
