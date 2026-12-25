/** Small day helpers Home's first reads and its sentence share. No imports: part of the boot chunk (prime.ts). */

/** From this hour the day is winding down: Home says what is left, and when tomorrow starts. */
export const EVENING_HOUR = 18;

/** The day after 'YYYY-MM-DD'. */
export function dayAfter(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(y, m - 1, d + 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}
