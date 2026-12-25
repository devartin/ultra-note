/** The currencies a money property offers, in every list that offers them. */
const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'INR', 'CNY', 'HKD', 'SGD', 'KRW', 'BRL', 'MXN', 'ZAR', 'TRY', 'ILS', 'THB', 'BTC', 'ETH'];

/** The list with `current` in it: a value that is set is always one of the choices. */
export function currencyOptions(...current: (string | undefined)[]): string[] {
  const more = current.filter((c): c is string => !!c && !CURRENCIES.includes(c));
  return [...new Set([...more, ...CURRENCIES])];
}
