import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button, renderIcon, type IconComponent } from "./Button";

export interface EmptyStateProps {
  icon?: IconComponent | ReactNode;
  title: ReactNode;
  body?: ReactNode;
  actions?: ReactNode;
  /** Life-app contexts: "Set it up for me" (primary) + "Start blank" (ghost). */
  lifeApp?: { onSetup: () => void; onBlank: () => void };
  /** @deprecated renders the plain empty state. */
  hero?: boolean;
  /** @deprecated no illustrations; ignored. */
  art?: "slab" | "icon";
  className?: string;
}

/**
 * Empty state: an invitation. An optional quiet 22px outline icon, what goes here in one line (15/20, 600), one sentence of
 * body, and the one key that starts it. Present at frame 1: nothing settles or rises in.
 */
export function EmptyState({ icon, title, body, actions, lifeApp, className }: EmptyStateProps) {
  return (
    <div className={cn("emp-empty", className)}>
      {icon ? (
        <div className="emp-empty-icon" aria-hidden>
          {renderIcon(icon)}
        </div>
      ) : null}
      <h3 className="emp-empty-title">{title}</h3>
      {body ? <p className="emp-empty-body">{body}</p> : null}
      {actions || lifeApp ? (
        <div className="emp-empty-actions">
          {lifeApp ? (
            <>
              <Button variant="primary" onClick={lifeApp.onSetup}>
                Set it up for me
              </Button>
              <Button variant="ghost" onClick={lifeApp.onBlank}>
                Start blank
              </Button>
            </>
          ) : null}
          {actions}
        </div>
      ) : null}
    </div>
  );
}
