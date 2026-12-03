import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { REGISTER } from "./motion/register";

/**
 * Expand / collapse (1.0 brief §4: "section and toggle expand/collapse (160 ms height + opacity)"; register
 * `sectionExpand`). The body animates grid rows 0fr ↔ 1fr and opacity in CSS (.emp-collapse), so the height follows the
 * content without measuring it and the animation can be reversed mid-way.
 *
 * - Closing keeps the last open children on screen for the 160ms, then unmounts them (unless `keepMounted`), so the
 *   parent can simply render `{open ? rows : null}`.
 * - Opening mounts closed, commits that, then opens: the transition always runs from 0.
 * - No timers tick and no frame callbacks are scheduled while nothing changes; reduced motion makes it instant
 *   (theme.css clamp).
 *
 * Used by database groups (table and list views) and anywhere a block of content folds away under a caret. Pair it with
 * `<Caret open />` (120ms rotation, register `disclosureCaret`).
 */
export function Collapse({ open, children, className, id, keepMounted = false }: { open: boolean; children?: ReactNode; className?: string; id?: string; keepMounted?: boolean }) {
  const [mounted, setMounted] = useState(open);
  const last = useRef<ReactNode>(children);
  if (open) last.current = children;
  const body = useRef<HTMLDivElement>(null);
  const opening = useRef(false);

  // Collapse: keep the body until its transition is over.
  useEffect(() => {
    if (open || keepMounted) return;
    const t = window.setTimeout(() => setMounted(false), REGISTER.sectionExpand.out + 20);
    return () => window.clearTimeout(t);
  }, [open, keepMounted]);

  if (open && !mounted) {
    opening.current = true;
    setMounted(true);
  }

  // Expand: mount closed, flush, open (the transition is CSS; no frame callback involved).
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !open || !opening.current) return;
    opening.current = false;
    el.setAttribute("data-entering", "");
    void el.getBoundingClientRect();
    el.removeAttribute("data-entering");
  }, [open, mounted]);

  if (!mounted && !keepMounted) return null;
  return (
    <div ref={body} id={id} className={cn("emp-collapse", className)} data-closed={open ? undefined : ""} inert={!open || undefined}>
      <div className="emp-collapse-inner">{open ? children : last.current}</div>
    </div>
  );
}

/**
 * The disclosure caret: a right chevron that turns 90° in 120ms when `open`. Any icon can use the same motion with
 * `className="emp-caret"` and `data-open` (add `data-flip` to turn 180°, e.g. a down chevron).
 */
export function Caret({ open, size = 14, className }: { open: boolean; size?: number; className?: string }) {
  return <ChevronRight size={size} className={cn("emp-caret", className)} data-open={open ? "" : undefined} aria-hidden />;
}
