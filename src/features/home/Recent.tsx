/** Recent: a closed section at the foot of Home. Open, it shows the six pages used last. */
import { memo } from "react";
import { navigate } from "@/app/router";
import { formatRelative } from "@/lib/dates";
import { PageIcon } from "@/features/shell/PageIcon";
import { useUi } from "@/stores/ui";
import { Caret, Collapse } from "@/ui/Disclosure";
import { SectionHead } from "@/ui/Section";
import { BlockMenu } from "./blocks";
import { useRecentPages } from "./data";

export interface RecentProps {
  open: boolean;
  onOpen: (open: boolean) => void;
  onHide: () => void;
}

export const Recent = memo(function Recent({ open, onOpen, onHide }: RecentProps) {
  const pages = useRecentPages(6);
  if (!pages.length) return null;
  return (
    <section className="hm-section hm-recent" aria-label="Recent" data-reveal="">
      <SectionHead
        title={
          <button type="button" data-home-item="" className="hm-fold" aria-expanded={open} onClick={() => onOpen(!open)}>
            Recent
            <Caret open={open} size={16} />
          </button>
        }
        action={<BlockMenu block="recent" onHide={onHide} />}
      />
      <Collapse open={open}>
        <ul className="hm-list">
          {pages.map(({ meta: p, at }) => (
            <li key={p.id}>
              <button type="button" data-home-item="" className="hm-row" onClick={(e) => (e.shiftKey ? useUi.getState().openPeek({ t: "page", id: p.id }) : navigate({ t: "page", id: p.id }))}>
                <PageIcon page={p} size={16} className="hm-row-icon" />
                <span className="hm-row-title">{p.title || "Untitled"}</span>
                {/* When it was last used (opened or edited, whichever is later): the list's order. */}
                <span className="hm-row-meta tabular">{formatRelative(Math.min(at, Date.now()))}</span>
              </button>
            </li>
          ))}
        </ul>
      </Collapse>
    </section>
  );
});
