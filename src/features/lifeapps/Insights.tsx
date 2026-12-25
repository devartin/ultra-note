/**
 * "Worth a look": what an app noticed (§16.1 advisor), ranked critical > warn > tip > info. One line each: the fact at the
 * left, one verb that does something about it at the right. Two at rest, the others behind "N more"; nothing at all when
 * there is nothing to say. Snooze a week or never again from the "…" of the line.
 */
import { BellOff, Clock, Ellipsis } from "lucide-react";
import { useState } from "react";
import type { Id, Insight } from "@/backend/types";
import { navigate, routesEqual, useRoute } from "@/app/router";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Section } from "@/ui/Section";
import { useInsights } from "./data";

const WEEK = 7 * 86_400_000;

function InsightLine({ i, onDismiss }: { i: Insight; onDismiss: (i: Insight, until: number | null) => void }) {
  const here = useRoute();
  // An action that leads to the screen you are on would do nothing.
  const action = i.actions.find((a) => !routesEqual(a.route, here));
  return (
    <li className="la-insight" data-sev={i.severity}>
      <span className="la-insight-title" title={i.body || undefined}>
        {i.title}
      </span>
      {action ? (
        <button type="button" className="lo-link" onClick={() => navigate(action.route)}>
          {action.label}
        </button>
      ) : null}
      <Menu>
        <MenuTrigger asChild>
          <IconButton className="lo-more" icon={Ellipsis} label={`Options for “${i.title}”`} size="xs" />
        </MenuTrigger>
        <MenuContent align="end" width={200}>
          <MenuItem icon={Clock} onSelect={() => onDismiss(i, Date.now() + WEEK)}>
            Snooze for a week
          </MenuItem>
          <MenuItem icon={BellOff} onSelect={() => onDismiss(i, null)}>
            Don’t show this again
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}

export function InsightsFeed({ instanceId, limit = 2, title = "Worth a look" }: { instanceId?: Id; limit?: number; title?: string }) {
  const { insights, dismiss } = useInsights(instanceId);
  const [all, setAll] = useState(false);
  if (!insights?.length) return null;
  const shown = all ? insights : insights.slice(0, limit);
  const over = insights.length - shown.length;
  return (
    <Section title={title}>
      <ul className="la-insights" aria-live="polite">
        {shown.map((i) => (
          <InsightLine key={i.id} i={i} onDismiss={dismiss} />
        ))}
      </ul>
      {over ? (
        <button type="button" className="lo-link la-insight-over" onClick={() => setAll(true)}>
          {over} more
        </button>
      ) : null}
    </Section>
  );
}
