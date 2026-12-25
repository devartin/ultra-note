/**
 * The day the Calendar is on, for whatever starts from it: Capture opened over the Calendar adds a task for that day
 * (`chosenDay()`). Light: nothing is imported.
 */
let chosen: string | null = null;

/** `YYYY-MM-DD`, or null when the Calendar has not been opened. */
export const chosenDay = (): string | null => chosen;
export const setChosenDay = (day: string | null): void => void (chosen = day);
