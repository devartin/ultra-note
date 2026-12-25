import type { HTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

export interface SectionHeadProps {
  title: ReactNode;
  /** A quiet count or summary on the head's baseline ("$1,342 left of $4,880"). Leave it out when it says nothing new. */
  summary?: ReactNode;
  /** One text action at the right (`<Button variant="link">`), or a quiet More menu. */
  action?: ReactNode;
  /** Heading level (2 by default). */
  as?: "h2" | "h3" | "h4";
  id?: string;
  className?: string;
}

/** The section head alone: a 15/20 head, a quiet summary, one text action. No rule above it; space separates sections. */
export function SectionHead({ title, summary, action, as: Tag = "h2", id, className }: SectionHeadProps) {
  return (
    <div className={cn("emp-section-head", className)}>
      <Tag id={id} className="t-section">
        {title}
      </Tag>
      {summary ? <span className="emp-section-summary">{summary}</span> : null}
      {action ? <div className="emp-section-actions">{action}</div> : null}
    </div>
  );
}

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, "title">, Omit<SectionHeadProps, "id" | "className"> {
  /** @deprecated places have no colour any more (LOOK.md §1); only sets data-area. */
  area?: "writing" | "money" | "doing";
  ref?: Ref<HTMLElement>;
}

/** A section of a screen: the head, then rows, a chart or a figure. At most three on a screen at rest (ALMANAC §0). */
export function Section({ title, summary, action, as, area, className, children, ref, ...rest }: SectionProps) {
  return (
    <section ref={ref} className={cn("emp-section", className)} data-area={area} {...rest}>
      <SectionHead title={title} summary={summary} action={action} as={as} />
      {children}
    </section>
  );
}
