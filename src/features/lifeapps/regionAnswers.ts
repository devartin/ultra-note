/**
 * Setup answers that follow from the region and currency in Settings, which first run detected: Money and Investments
 * in the workspace's currency, Taxes for the person's country. Used by first run (which asks nothing) and as the
 * starting choices of the setup wizard; answers the person gives win over these. Never for a tune-up: an app made
 * with the manifest's defaults keeps them.
 */
import type { LifeAppManifest, VaultSettings } from "@/backend/types";
import { countryOf } from "@/lib/region";
import { recommend } from "./engine/plan";

type Answers = Record<string, unknown>;
const obj = (v: unknown): Answers => (v && typeof v === "object" && !Array.isArray(v) ? (v as Answers) : {});

export function regionAnswers(m: LifeAppManifest, vault: Pick<VaultSettings, "baseCurrency" | "locale"> | null | undefined, today?: string): Answers {
  if (!vault) return {};
  const code = vault.baseCurrency?.trim().toUpperCase();
  const hasCurrency = /^[A-Z]{3}$/.test(code ?? "");
  const step = (id: string) => m.steps.find((s) => s.id === id);
  switch (m.id) {
    case "money-hq": {
      const s = step("currency");
      return s && hasCurrency ? { currency: { ...obj(s.default), code, numberFormat: vault.locale } } : {};
    }
    case "portfolio": {
      const s = step("accounts");
      return Array.isArray(s?.default) && hasCurrency ? { accounts: s.default.map((a) => ({ ...obj(a), currency: code })) } : {};
    }
    case "tax-organizer": {
      const s = step("jurisdiction");
      const country = countryOf(vault.locale);
      if (!s || !country) return {};
      const known = (s.options ?? []).some((o) => o.value === country);
      // An answer replaces the step's recommendation as well, so the year it recommends comes along.
      return { jurisdiction: { ...obj(s.default), ...obj(recommend(m, s.id, {}, today)?.value), country: known ? country : "OTHER" } };
    }
    default:
      return {};
  }
}
