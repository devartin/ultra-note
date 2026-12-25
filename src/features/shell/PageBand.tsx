/**
 * The band at the top of an app or a list screen (LOOK.md §5): title, tabs and actions on one 60px line, all on the
 * page's margin, with no rule under it. Every app uses it, so the title never moves when you go from one to the next.
 *
 * - `title` short, `badge` beside it.
 * - `tabs` a `<Tabs>` without panels: a groove with one raised key.
 * - `actions` at most three, the last one the screen's one accent key. Everything else belongs in `menu`.
 * - `menu` the screen's "…" menu. It stands at the right end of the top bar (barSlot.ts); in a page open at the side,
 *   which has no top bar, it ends the band.
 * - `sentence` one quiet line under the band, only when it says something useful about now.
 *
 * When the three do not fit on one line (a docked sidebar at 900px), the tabs take a line of their own. That is
 * measured, not guessed from the window: it depends on how many tabs an app has and on the language.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useBarMenu } from "./barSlot";
import "./band.css";

export interface PageBandProps {
  title: ReactNode;
  /** Beside the title (an update badge). */
  badge?: ReactNode;
  /** A `<Tabs>` without panels. */
  tabs?: ReactNode;
  /** At most three. */
  actions?: ReactNode;
  /** The screen's "…" menu: at the right end of the top bar. */
  menu?: ReactNode;
  /** The one sentence under the band. `null` while it loads: its line is kept, so nothing below moves when it comes. */
  sentence?: ReactNode;
  className?: string;
}

/** The gap between the title, the tabs and the actions (band.css). */
const GAP = 20;

/** Whether title, tabs and actions need more than the line has. */
export function bandFolds(o: { title: number; tabs: number; actions: number; room: number }): boolean {
  if (!o.tabs) return false;
  const parts = [o.title, o.tabs, o.actions].filter((w) => w > 0);
  return parts.reduce((a, b) => a + b, 0) + GAP * (parts.length - 1) > o.room;
}

/** On a line of their own the tabs stand 2px closer on each side (band.css): 9px instead of 11px. */
const FOLDED_TAB_LESS = 4;

/**
 * What the tabs want on the shared line, measured from wherever they are now. Without this the band folds, finds its
 * tabs narrower there, unfolds, finds them wider, and so on in every frame.
 */
export const tabsOnTheLine = (measured: number, tabs: number, folded: boolean): number => (folded ? measured + tabs * FOLDED_TAB_LESS : measured);

/**
 * The widest actions an app has shown so far, by its title: its tabs differ in what they offer, and a band that folded for
 * one of them and not for the next would make the tabs jump while going through them.
 */
const widest = new Map<string, number>();

export function PageBand({ title, badge, tabs, actions, menu, sentence, className }: PageBandProps) {
  const row = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);
  const { inBar, inPlace } = useBarMenu(menu);
  const hasTabs = !!tabs;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || !hasTabs) return setFolded(false);
    const part = (name: string) => el.querySelector<HTMLElement>(`:scope > .emp-band-${name}`);
    const measure = () => {
      // Widths the parts want, whichever way they are laid out now: the groove's content does not change when it folds.
      const groove = part("tabs")?.querySelector<HTMLElement>(".emp-tabs-groove, .emp-seg");
      const here = part("actions")?.offsetWidth ?? 0;
      const app = typeof title === "string" ? title : "";
      const actions_ = app ? Math.max(here, widest.get(app) ?? 0) : here;
      if (app) widest.set(app, actions_);
      setFolded(bandFolds({ title: part("title")?.offsetWidth ?? 0, tabs: tabsOnTheLine(groove?.scrollWidth ?? 0, groove?.querySelectorAll(".emp-tab").length ?? 0, el.hasAttribute("data-folded")), actions: actions_, room: el.clientWidth }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const name of ["title", "actions"]) {
      const p = part(name);
      if (p) ro.observe(p);
    }
    return () => ro.disconnect();
  }, [hasTabs, !!actions, title]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <header className={cn("emp-band", className)}>
      {inBar}
      <div ref={row} className="emp-band-row" data-folded={folded ? "" : undefined}>
        <div className="emp-band-title">
          <h1>{title}</h1>
          {badge}
        </div>
        {tabs ? <div className="emp-band-tabs">{tabs}</div> : null}
        {actions || inPlace ? (
          <div className="emp-band-actions">
            {actions}
            {inPlace}
          </div>
        ) : null}
      </div>
      {sentence !== undefined && sentence !== false && sentence !== "" ? <div className="emp-band-now">{sentence ?? "\u00a0"}</div> : null}
    </header>
  );
}
