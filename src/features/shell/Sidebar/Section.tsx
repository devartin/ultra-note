/**
 * A sidebar section: a quiet head and its rows. The caret, "+" and the section's menu appear on hover and
 * focus (always on touch), so at rest a section is only its name and its pages. The body expands and collapses in
 * 160ms (height + opacity; instant under reduced motion). The open state is remembered per device in localStorage
 * `emp.sb.<id>` (prefs.ts).
 *
 * The body stays mounted while it collapses and unmounts after, so a collapsed section costs nothing. Expanding
 * mounts it at rest-closed, forces one style flush and opens it, so the transition never waits on a frame callback.
 */
import { ChevronRight, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui/Tooltip";
import { LazyMenu } from "./PageTree";
import { useSectionOpen } from "./prefs";

/** Section expand / collapse (register: sectionExpand). */
const COLLAPSE_MS = 160;

export interface SectionProps {
  id: string;
  title: string;
  children: ReactNode;
  onAdd?: () => void;
  addLabel?: string;
  addShortcut?: string;
  /** Items of the section's "…" menu (its order, how many rows it lists). */
  menu?: ReactNode;
  className?: string;
  /** Extra attributes for drop targets. */
  "data-drop-favorites"?: string;
}

export function Section({ id, title, children, onAdd, addLabel, addShortcut, menu, className, ...rest }: SectionProps) {
  const [open, toggle] = useSectionOpen(id);
  const [mounted, setMounted] = useState(open);
  const bodyRef = useRef<HTMLDivElement>(null);
  const animate = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [armed, setArmed] = useState(false);

  // Collapse: keep the body until the transition is over.
  useEffect(() => {
    if (open) return;
    const t = window.setTimeout(() => setMounted(false), COLLAPSE_MS + 20);
    return () => window.clearTimeout(t);
  }, [open]);

  // Expand: mount closed, flush, open (the transition is CSS; no frame callback involved).
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || !open || !animate.current) return;
    animate.current = false;
    el.setAttribute("data-entering", "");
    void el.getBoundingClientRect();
    el.removeAttribute("data-entering");
  }, [open, mounted]);

  const onToggle = () => {
    animate.current = !open;
    if (!open) setMounted(true);
    toggle();
  };

  const bodyId = `emp-sb-sec-${id}`;
  return (
    <section className={cn("emp-sb-section", className)} aria-label={title} data-section-id={id} {...rest}>
      <div className="emp-sb-head" data-collapsed={open ? undefined : ""} data-menu-open={menuOpen ? "" : undefined} onPointerEnter={() => setArmed(true)} onFocus={() => setArmed(true)}>
        <button type="button" className="emp-sb-head-toggle" onClick={onToggle} aria-expanded={open} aria-controls={mounted ? bodyId : undefined}>
          <span>{title}</span>
          <ChevronRight className="caret" aria-hidden />
        </button>
        {onAdd || menu ? (
          <span className="actions">
            {menu ? (
              <LazyMenu armed={armed} open={menuOpen} onOpenChange={setMenuOpen} label={`${title} options`} align="start" width={220} focusable>
                {menu}
              </LazyMenu>
            ) : null}
            {onAdd ? (
              <Tooltip content={addLabel} shortcut={addShortcut}>
                <button type="button" className="emp-sb-mini" aria-label={addLabel} onClick={onAdd}>
                  <Plus aria-hidden />
                </button>
              </Tooltip>
            ) : null}
          </span>
        ) : null}
      </div>
      {mounted ? (
        <div ref={bodyRef} id={bodyId} className="emp-sb-sec-body" data-closed={open ? undefined : ""} inert={!open || undefined}>
          <div className="emp-sb-sec-inner">{children}</div>
        </div>
      ) : null}
    </section>
  );
}

/** The one quiet line an empty section shows: what goes there, and a click adds one. */
export function SectionEmpty({ label, hint, onClick, drop, section }: { label: string; hint?: string; onClick: () => void; drop?: boolean; section?: string }) {
  return (
    <button type="button" className="emp-sb-row emp-sb-empty" title={hint} onClick={onClick} data-drop-root={section ? "" : undefined} data-section={section} data-drop={drop ? "inside" : undefined}>
      <span className="ico">
        <Plus aria-hidden />
      </span>
      <span className="label">{label}</span>
    </button>
  );
}

/** "8 more" at the end of a section's rows: opens the rest in place, and stays open until "Show fewer". */
export function SectionMore({ more, title, onToggle }: { more: number; title: string; onToggle: () => void }) {
  return (
    <button type="button" className="emp-sb-row emp-sb-more" aria-expanded={!more} aria-label={more ? `Show ${more} more in ${title}` : `Show fewer in ${title}`} onClick={onToggle}>
      <span className="label">{more ? `${more} more` : "Show fewer"}</span>
    </button>
  );
}
