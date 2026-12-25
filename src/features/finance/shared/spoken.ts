/**
 * Amounts inside labels: what a screen reader says and a tooltip shows is plain text, so `<Sensitive>` cannot cover it.
 * `const say = useSpoken()`; `say(fmtMoney(x))` is the amount, or "a hidden amount" while Hide numbers is on.
 */
import { useCallback } from "react";
import { usePrivacy } from "@/ui/motion/useReducedEffects";

export const spoken = (amount: string, hidden: boolean): string => (hidden ? "a hidden amount" : amount);

export function useSpoken(): (amount: string) => string {
  const hidden = usePrivacy();
  return useCallback((amount: string) => spoken(amount, hidden), [hidden]);
}
