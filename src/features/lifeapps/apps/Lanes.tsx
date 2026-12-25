/**
 * The task lists as words above the tasks: Today, Inbox with its count, Next, Scheduled, and the quiet ones behind
 * More. The one you pick there stands in the row from then on (kept per app), so a list you live in is one click away.
 */
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api } from "@/backend";
import type { Id, LifeOsToday } from "@/backend/types";
import { cn } from "@/lib/cn";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { BACK_LANES, FRONT_LANES, isLane, LANES, laneLabel, type LaneKey } from "../tasks";

const isBack = (l: LaneKey): boolean => (BACK_LANES as readonly LaneKey[]).includes(l);
const about = (l: LaneKey) => LANES.find((x) => x.key === l)?.about;
/** The kept lane, by app: read once a session, so the row does not change under the pointer. */
const kept = new Map<Id, LaneKey | null>();
const slot = (instanceId: Id) => ({ ns: "ui.lifeapps" as const, key: `lane:${instanceId}` });

function useKeptLane(instanceId: Id, lane: LaneKey): LaneKey | null {
  const [value, setValue] = useState<LaneKey | null>(() => kept.get(instanceId) ?? null);
  useEffect(() => {
    if (kept.has(instanceId)) return;
    let live = true;
    void api.kv
      .get(slot(instanceId))
      .catch(() => null)
      .then((v) => {
        if (kept.has(instanceId)) return;
        const l = typeof v === "string" && isLane(v) && isBack(v) ? v : null;
        kept.set(instanceId, l);
        if (live) setValue(l);
      });
    return () => {
      live = false;
    };
  }, [instanceId]);
  useEffect(() => {
    if (!isBack(lane) || kept.get(instanceId) === lane) return;
    kept.set(instanceId, lane);
    setValue(lane);
    void api.kv.set({ ...slot(instanceId), value: lane }).catch(() => undefined);
  }, [instanceId, lane]);
  return isBack(lane) ? lane : value;
}

export interface LanesProps {
  instanceId: Id;
  lane: LaneKey;
  onLane: (l: LaneKey) => void;
  counts: LifeOsToday | null;
  /** A text action at the right end ("Back to review"). */
  action?: ReactNode;
}

export function Lanes({ instanceId, lane, onLane, counts, action }: LanesProps) {
  const extra = useKeptLane(instanceId, lane);
  const row: LaneKey[] = [...FRONT_LANES, ...(extra ? [extra] : [])];
  const box = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const at = (e.target as HTMLElement).closest<HTMLElement>("[data-lane]")?.dataset.lane as LaneKey | undefined;
    if (!by || !at) return;
    e.preventDefault();
    const next = row[(row.indexOf(at) + by + row.length) % row.length];
    onLane(next);
    box.current?.querySelector<HTMLElement>(`[data-lane="${next}"]`)?.focus();
  };
  const count = (l: LaneKey) => (l === "done" ? 0 : (counts?.byStatus[l] ?? 0));
  return (
    <div className="lo-lanes">
      <div ref={box} role="radiogroup" aria-label="Show" className="lo-lane-row" onKeyDown={onKey}>
        {row.map((l) => (
          <button key={l} type="button" role="radio" aria-checked={l === lane} tabIndex={l === lane ? 0 : -1} data-lane={l} className="lo-lane" title={about(l)} onClick={() => onLane(l)}>
            {laneLabel(l)}
            {l === "inbox" && counts?.inbox ? <span className="lo-lane-n tabular">{counts.inbox}</span> : null}
          </button>
        ))}
      </div>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className={cn("lo-lane", "is-more")} aria-label="More lists">
            More <ChevronDown size={13} aria-hidden />
          </button>
        </MenuTrigger>
        <MenuContent align="start" width={340}>
          {BACK_LANES.map((l) => (
            <MenuItem key={l} shortcut={String(LANES.findIndex((x) => x.key === l) + 1)} onSelect={() => onLane(l)}>
              {laneLabel(l)}
              {count(l) ? <span className="lo-lane-n tabular"> {count(l)}</span> : null}
              <span className="lo-lane-about">{about(l)}</span>
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      {action ? <div className="lo-lanes-end">{action}</div> : null}
    </div>
  );
}
