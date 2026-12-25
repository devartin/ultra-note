/**
 * Building blocks for settings sections (1.0 brief §2.4; calm plan, part C): a heading, groups of rows (name on the left,
 * control on the right, a line of help only where it shows the current effect or prevents a mistake), one status at the
 * top where a section answers a question, and the one "More options" each section ends with, whose rows are folds: a name,
 * the current choice in words, and the settings themselves once it is opened. Rows carry `data-setting` so search and deep
 * links can scroll to them and flash them.
 *
 * More options and folds open in 160ms (grid rows + opacity) with a caret that turns in 120ms (register `sectionExpand`,
 * `disclosureCaret`); reduced motion makes both instant. What is open lives in `useSettingsUi`, so search and deep links can
 * open both levels before they scroll; everything is closed again with the dialog.
 */
import type { LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { create } from "zustand";
import { cn } from "@/lib/cn";
import { Caret, Collapse } from "@/ui/Disclosure";
import type { FoldId, SectionId } from "./meta";

interface SettingsUi {
  more: Partial<Record<SectionId, boolean>>;
  folds: Partial<Record<FoldId, boolean>>;
  setMore(section: SectionId, open: boolean): void;
  setFold(fold: FoldId, open: boolean): void;
}

export const useSettingsUi = create<SettingsUi>()((set) => ({
  more: {},
  folds: {},
  setMore: (section, open) => set((s) => ({ more: { ...s.more, [section]: open } })),
  setFold: (fold, open) => set((s) => ({ folds: { ...s.folds, [fold]: open } })),
}));

export function SectionHeader({ title }: { title: ReactNode }) {
  return (
    <header className="st-header">
      <h2 className="st-title">{title}</h2>
    </header>
  );
}

/** The section's answer in words, with at most one thing to do about it ("Backed up today at 9:02 AM", Back up now). */
export function Status({ id, icon: Icon, title, description, good, children }: { id?: string; icon: LucideIcon; title: ReactNode; description?: ReactNode; good?: boolean; children?: ReactNode }) {
  return (
    <div className="st-status" data-setting={id} data-good={good ? "" : undefined}>
      <Icon className="st-status-icon" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="st-status-title">{title}</div>
        {description ? <div className="st-status-desc">{description}</div> : null}
      </div>
      {children}
    </div>
  );
}

export function Group({ title, description, actions, children, className, id }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={cn("st-group", className)} data-setting={id} aria-label={typeof title === "string" ? title : undefined}>
      {title || actions ? (
        <div className="st-group-head">
          <div className="min-w-0 flex-1">
            {title ? <h3 className="st-group-title">{title}</h3> : null}
            {description ? <p className="st-group-desc">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-none items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className="st-card">{children}</div>
    </section>
  );
}

export interface RowProps {
  id?: string;
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  htmlFor?: string;
  /** Stack the control under the label (wide controls). */
  stacked?: boolean;
  badge?: ReactNode;
  className?: string;
}

export function Row({ id, label, description, children, htmlFor, stacked, badge, className }: RowProps) {
  return (
    <div className={cn("st-row", stacked && "is-stacked", className)} data-setting={id}>
      <div className="st-row-text">
        <div className="st-row-label">
          {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
          {badge}
        </div>
        {description ? <div className="st-row-desc">{description}</div> : null}
      </div>
      {children !== undefined ? <div className="st-row-control">{children}</div> : null}
    </div>
  );
}

/** A block inside a card that isn't a label/control row (previews, lists, progress). */
export function Block({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn("st-block", className)} data-setting={id}>
      {children}
    </div>
  );
}

export function Hint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("st-hint", className)}>{children}</p>;
}

/** The one "More options" at the foot of a section; `hint` says what is inside. Closed by default. */
export function MoreOptions({ section, hint, children }: { section: SectionId; hint: string; children: ReactNode }) {
  const open = useSettingsUi((s) => !!s.more[section]);
  const setMore = useSettingsUi((s) => s.setMore);
  const id = useId();
  return (
    <div className="st-more" data-open={open ? "" : undefined}>
      <button type="button" className="st-more-toggle" aria-expanded={open} aria-controls={id} onClick={() => setMore(section, !open)}>
        <Caret open={open} />
        <span>More options</span>
        <span className="st-more-hint">{hint}</span>
      </button>
      <Collapse open={open} id={id}>
        <div className="st-more-inner">{children}</div>
      </Collapse>
    </div>
  );
}

/**
 * One line that opens in place. `summary` is the current choice in words ("Spell check on"), never a tally and never
 * something that has to be loaded to be said. What is inside mounts when it is opened, so its reads happen then.
 */
export function Fold({ id, title, summary, anchor, children }: { id: FoldId; title: string; summary?: ReactNode; anchor?: string; children: ReactNode }) {
  const open = useSettingsUi((s) => !!s.folds[id]);
  const setFold = useSettingsUi((s) => s.setFold);
  const body = useId();
  return (
    <section className="st-fold" data-setting={anchor} aria-label={title}>
      <button type="button" className="st-fold-toggle" aria-expanded={open} aria-controls={body} onClick={() => setFold(id, !open)}>
        <Caret open={open} />
        <span className="st-fold-title">{title}</span>
        {summary ? <span className="st-fold-sum">{summary}</span> : null}
      </button>
      <Collapse open={open} id={body}>
        <div className="st-fold-body">{children}</div>
      </Collapse>
    </section>
  );
}
