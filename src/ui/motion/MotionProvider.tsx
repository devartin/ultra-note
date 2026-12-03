import { LazyMotion, MotionConfig, MotionGlobalConfig } from "motion/react";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { installKeycaps } from "./keycaps";
import { installEntranceGuard } from "./steadyFade";
import { ease } from "./tokens";
import { isReducedMotion, useRootAttr } from "./useReducedEffects";

/**
 * The default for any `m.*` animation that names no transition: a C2 ease-out tween (motion's own default is a spring
 * for transforms, which overshoots, and 300ms for opacity).
 */
// motion: dialog (the default for a motion component without its own transition)
const DEFAULT_TRANSITION = { type: "tween", duration: 0.18, ease: [...ease.out] as [number, number, number, number] } as const;

/**
 * Reduced motion (brief §4): every motion-driven animation (m.* components, animate(), layout animations) completes
 * at once. The CSS side is the clamp in theme.css; raw WAAPI call sites read motionSeconds(name, true).
 */
export function syncReducedMotion(reduced = isReducedMotion()): void {
  MotionGlobalConfig.instantAnimations = reduced;
}

const loadFeatures = () => import("./features").then((m) => m.default);

/**
 * Track the last input modality on <html data-input="keyboard|pointer">, so the palette opened with ⌘K and editor menus
 * opened by typing appear with no animation (register.ts keyboardOverlay). Dialogs and menus animate either way.
 */
function installInputModality(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const root = document.documentElement;
  const set = (v: "keyboard" | "pointer") => {
    if (root.getAttribute("data-input") !== v) root.setAttribute("data-input", v);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Shift" || e.key === "Alt" || e.key === "Control" || e.key === "Meta") return;
    set("keyboard");
  };
  const onPointer = () => set("pointer");
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPointer, true);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPointer, true);
  };
}

/**
 * App-wide motion context (brief §4): MotionConfig mirrors the resolved html[data-motion] ("reduced" → "always",
 * "full" → "never") and, under reduced motion, MotionGlobalConfig.instantAnimations makes every motion animation
 * instant; LazyMotion lazily loads domMax so only `m.*` components are used.
 * Also installs the global listeners once: the Kbd chip listener (full-chord matches only), input modality and the
 * entrance guard (kit menus and tooltips show the start of their entrance at their first painted frame).
 */
export function MotionProvider({ children, strict = false }: { children: ReactNode; strict?: boolean }) {
  const motion = useRootAttr("data-motion");
  const reducedMotion = motion === "reduced" ? "always" : motion === "full" ? "never" : "user";
  useLayoutEffect(() => syncReducedMotion(), [motion]);
  useEffect(() => {
    const a = installInputModality();
    const b = installKeycaps();
    const c = installEntranceGuard();
    return () => {
      a();
      b();
      c();
    };
  }, []);
  return (
    <MotionConfig reducedMotion={reducedMotion} transition={DEFAULT_TRANSITION}>
      <LazyMotion features={loadFeatures} strict={strict}>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
