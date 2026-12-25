/** The currencies Ultranote offers wherever one is picked (Settings, Money's setup), and their plain names. */

/** ISO 4217 codes, the common ones first. A list that offers them adds the current one when it is not here. */
export const CURRENCIES = [
  "USD", "EUR", "GBP", "CAD", "AUD", "NZD", "CHF", "JPY", "CNY", "HKD", "SGD", "INR", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "MXN", "BRL",
  "ZAR", "KRW", "TWD", "ILS", "AED", "TRY",
] as const;

/** "Swedish Krona" for "SEK"; the code itself when the platform cannot name it. */
export function currencyName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The list with `current` in it: first when it is not one of the common ones. */
export function currenciesWith(current: string | null | undefined): string[] {
  const all: string[] = [...CURRENCIES];
  return !current || all.includes(current) ? all : [current, ...all];
}
