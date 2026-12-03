/** Small pieces shared by the Habits tabs (kept out of the lazily loaded Stats chunk and of Habits.tsx's cycle). */
import { RollingNumber } from "@/ui/motion/RollingNumber";

/** "12-day streak", or "3-week streak" for a weekly target (its streak counts weeks). */
export function Streak({ n, weekly }: { n: number; weekly?: boolean }) {
  return (
    <span className="flex-none text-caption tabular text-tertiary">
      {n ? (
        <>
          <RollingNumber value={n} />
          {weekly ? "-week streak" : "-day streak"}
        </>
      ) : (
        "No streak"
      )}
    </span>
  );
}
