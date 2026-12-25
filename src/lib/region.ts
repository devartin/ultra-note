/** The country in a locale tag. */

/** "de-DE" → "DE", "zh-Hant-TW" → "TW"; a language alone gives the country it is mostly spoken in ("de" → "DE"). */
export function countryOf(tag: string | null | undefined): string | undefined {
  if (!tag) return undefined;
  const clean = tag.replace(/_/g, "-");
  try {
    const loc = new Intl.Locale(clean);
    const region = loc.region ?? loc.maximize().region;
    if (region) return region;
  } catch {
    /* not a tag the platform reads: look for a country in it */
  }
  return /-([A-Za-z]{2})(?:-|$)/.exec(clean)?.[1]?.toUpperCase();
}
