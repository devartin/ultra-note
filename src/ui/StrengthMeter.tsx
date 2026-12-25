import { cn } from "@/lib/cn";

/**
 * The password meter's words (features/vault/strength.ts LEVEL_LABEL), one per band of time to guess: under an hour,
 * to a month, to 10 years, to 10,000 years, beyond. A new password needs at least Fair.
 */
const LABELS = ["Very weak", "Weak", "Fair", "Good", "Strong"] as const;

/** Password strength meter (§5.11): 4 segments 3px tall, 4px gap; 0 and 1 coral, 2 amber, 3 and 4 the accent. */
export function StrengthMeter({ score, className, showLabel }: { score: 0 | 1 | 2 | 3 | 4 | null; className?: string; showLabel?: boolean }) {
  const on = score === null ? 0 : Math.max(1, score);
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="emp-strength" data-score={score ?? undefined} role="meter" aria-valuemin={0} aria-valuemax={4} aria-valuenow={score ?? 0} aria-label={score === null ? "Password strength" : `Password strength: ${LABELS[score]}`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} data-on={i < on && score !== null ? "" : undefined} />
        ))}
      </div>
      {showLabel && score !== null ? <span className="text-caption text-tertiary" style={{ fontWeight: 400 }}>{LABELS[score]}</span> : null}
    </div>
  );
}
