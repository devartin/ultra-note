/**
 * Token pairs below their contrast target. Format: "<theme>/<accent>: <fg token> on <bg token>".
 * Empty since v3 and still empty in v4 ("Almanac"), which raised tertiary text from 3:1 to 4.5:1 and added the area inks
 * and --now. The list may only shrink; it is empty, so every new failure fails CI.
 */
export const CONTRAST_ALLOWLIST: string[] = [];
