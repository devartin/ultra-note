import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { renderIcon, type IconComponent } from "./Button";
import { RollingNumber } from "./motion/RollingNumber";

export type BadgeTone = "neutral" | "accent" | "solid" | "gain" | "loss" | "success" | "danger" | "warning" | "info" | "outline" | "now" | "area";

/**
 * Badge: 20px, radius 5, 12/500 on a soft tint. Use one only when something needs the person to act; a plain count is
 * quiet text. `now` = late or over (coral); `solid` = the accent; `outline` is a hairline on nothing; `area` is an alias of
 * the neutral tone. A numeric child rolls when it changes. `dot` renders a static status dot (`live` is accepted
 * and does not animate).
 */
export function Badge({ tone = "neutral", icon, dot, live, children, className }: { tone?: BadgeTone; icon?: IconComponent | ReactNode; dot?: boolean; live?: boolean; children?: ReactNode; className?: string }) {
  return (
    <span className={cn("emp-badge", className)} data-tone={tone === "neutral" ? undefined : tone}>
      {dot ? <span className="emp-badge-dot" data-live={live ? "" : undefined} aria-hidden /> : null}
      {renderIcon(icon)}
      {typeof children === "number" ? <RollingNumber value={children} countUp={false} format={(n) => String(Math.round(n))} /> : children}
    </span>
  );
}
