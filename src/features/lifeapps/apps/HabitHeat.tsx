/**
 * A habit's record, a day at a time: the last 20 weeks as a grid of weeks (a column each, the days in their row, with
 * the months above), or this week's seven days while the habit is new. A day can be put right: click it (or use the
 * menu key) for Done, an amount, Skip or Clear.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { HabitView } from "@/backend/types";
import { cn } from "@/lib/cn";
import { dayText, getWeekStart, isoDay } from "@/lib/dates";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuTrigger } from "@/ui/ContextMenu";
import { tooltipDelay } from "@/ui/motion/tokens";
import { dayWord, wantsAmount, type Grace } from "../habits";
import type { DayLog } from "../useCheckins";

/** Days in the heatmap: 20 weeks. */
export const HEAT_DAYS = 140;
/** A habit younger than this shows its week: a grid of mostly empty weeks would say nothing. */
export const YOUNG_DAYS = 14;

const LEVEL: Record<number, number | undefined> = { 2: 1, 3: 1, 4: 3, 5: 4 };

const dayBefore = (today: string, n: number) => {
  const d = new Date(`${today}T12:00:00`);
  d.setDate(d.getDate() - n);
  return d;
};
const shortDay = (d: Date) => dayText(d, { weekday: "short", month: "short", day: "numeric" });

export interface HeatProps {
  h: HabitView;
  today: string;
  grace: Grace;
  onDay: (h: HabitView, day: string, next: DayLog | null) => void;
  onAmount: (h: HabitView, day: string) => void;
}

interface Tip {
  i: number;
  x: number;
  y: number;
}
/** Above the hovered cell (positioned by the pointer, so a computed style, not a class). */
const tipStyle = (t: Tip) => ({ left: t.x, top: t.y });
const at = (row: number, col: number) => ({ gridRow: row, gridColumn: col });

/** The menu of one day, on click, right-click or Enter on a cell; the cells carry `data-i`. */
function DayMenu({ h, today, grace, onDay, onAmount, children }: HeatProps & { children: ReactNode }) {
  const [i, setI] = useState<number | null>(null);
  const last = h.heat.length - 1;
  const day = i === null ? null : dayBefore(today, last - i);
  const code = i === null ? 0 : h.heat[i];
  const set = (next: DayLog | null) => day && onDay(h, isoDay(day), next);
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          const el = (e.target as Element).closest<HTMLElement>("[data-i]");
          if (!el) return;
          setI(Number(el.dataset.i));
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent width={176}>
        {day ? (
          <>
            <ContextMenuLabel>
              {shortDay(day)} · {dayWord(h, i ?? last, grace)}
            </ContextMenuLabel>
            {code !== 5 ? <ContextMenuItem onSelect={() => set({ status: "done" })}>Done</ContextMenuItem> : null}
            {wantsAmount(h) ? <ContextMenuItem onSelect={() => onAmount(h, isoDay(day))}>Amount…</ContextMenuItem> : null}
            {code !== 2 && code !== 3 && grace === "skip_days" ? <ContextMenuItem onSelect={() => set({ status: "skipped", value: null })}>Skip</ContextMenuItem> : null}
            {code >= 2 && code <= 5 ? <ContextMenuItem onSelect={() => set(null)}>Clear</ContextMenuItem> : null}
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A click on a day opens its menu there. */
function openDay(e: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, el: HTMLElement) {
  const r = el.getBoundingClientRect();
  e.preventDefault();
  el.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
}
const cellOf = (t: EventTarget): HTMLElement | null => (t as Element).closest<HTMLElement>("[data-i]");

/**
 * The grid of weeks. One tooltip serves the whole grid (the cell under the pointer, after the usual tooltip delay, then
 * instantly while the pointer stays on it), and one cell is in the Tab order: the arrows move between days.
 */
export function Heatmap(props: HeatProps) {
  const { h, today, grace } = props;
  const last = h.heat.length - 1;
  const [tip, setTip] = useState<Tip | null>(null);
  const [focus, setFocus] = useState(last);
  const hover = useRef<Tip | null>(null);
  const timer = useRef<number | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const place = (el: HTMLElement): Tip => ({ i: Number(el.dataset.i), x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop });
  const over = (e: PointerEvent<HTMLDivElement>) => {
    const el = cellOf(e.target);
    if (!el) return;
    hover.current = place(el);
    if (tip) setTip(hover.current);
    else if (timer.current === null)
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setTip(hover.current);
      }, tooltipDelay.open);
  };
  const leave = () => {
    clear();
    hover.current = null;
    setTip(null);
  };
  const label = (i: number) => `${shortDay(dayBefore(today, last - i))} · ${dayWord(h, i, grace)}`;
  const start = getWeekStart();
  const offset = (dayBefore(today, last).getDay() - start + 7) % 7;
  // The weeks before the habit began are not drawn: an empty half of a grid only says it is new.
  const began = h.heat.findIndex((c) => c !== 6);
  const skip = began > 0 ? Math.floor((began + offset) / 7) : 0;
  const lead = Math.max(0, skip * 7 - offset);
  // Month names over the column their first day falls in, where there is room before the next one.
  const months = useMemo(() => {
    const out: { col: number; name: string }[] = [];
    let prev = dayBefore(today, last).getMonth();
    for (let i = 1; i <= last; i++) {
      const d = dayBefore(today, last - i);
      if (d.getMonth() === prev) continue;
      prev = d.getMonth();
      if (Math.floor((i + offset) / 7) >= skip) out.push({ col: Math.floor((i + offset) / 7) - skip, name: dayText(d, { month: "short" }) });
    }
    return out;
  }, [today, last, offset, skip]);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[e.key];
    if (by === undefined) {
      const el = cellOf(e.target);
      if (el && (e.key === "Enter" || e.key === " ")) openDay(e, el);
      return;
    }
    e.preventDefault();
    const i = Math.min(last, Math.max(lead, focus + by));
    setFocus(i);
    const el = grid.current?.querySelector<HTMLElement>(`[data-i="${i}"]`);
    el?.focus();
    if (el) setTip(place(el));
  };
  // The name of each other row ("M", "W", "F"), on whatever row that weekday is.
  const rows = [1, 3, 5].map((dow) => ({ dow, row: ((dow - start + 7) % 7) + 2, name: dayText(dayBefore(today, (new Date(`${today}T12:00:00`).getDay() - dow + 7) % 7), { weekday: "narrow" }) }));
  return (
    <DayMenu {...props}>
      <div
        ref={grid}
        className="hb-heat"
        role="group"
        aria-label={`${h.name}: last ${h.heat.length} days. Use the arrow keys to move between days.`}
        onPointerOver={over}
        onPointerLeave={leave}
        onClick={(e) => {
          const el = cellOf(e.target);
          if (el) openDay(e, el);
        }}
        onKeyDown={move}
        onBlur={() => setTip(null)}
      >
        {months.map((m) => (
          <span key={`${m.name}${m.col}`} className="hb-axis" aria-hidden style={at(1, m.col + 2)}>
            {m.name}
          </span>
        ))}
        {rows.map((r) => (
          <span key={r.dow} className="hb-axis" aria-hidden style={at(r.row, 1)}>
            {r.name}
          </span>
        ))}
        {h.heat.map((code, i) => i < lead ? null : (
          <button
            key={i}
            type="button"
            data-i={i}
            tabIndex={i === focus ? 0 : -1}
            aria-label={label(i)}
            aria-haspopup="menu"
            className={cn("hb-cell", i === last && "is-today", code === 0 && "is-off", code === 6 && "is-before")}
            data-level={LEVEL[code]}
            style={at(((i + offset) % 7) + 2, Math.floor((i + offset) / 7) - skip + 2)}
          />
        ))}
        {tip ? (
          <span className="emp-tip hb-tip" aria-hidden style={tipStyle(tip)}>
            {label(tip.i)}
          </span>
        ) : null}
      </div>
    </DayMenu>
  );
}

/** This week, for a habit that has just begun: seven days with their letters; the ones ahead are blank. */
export function WeekDots(props: HeatProps) {
  const { h, today, grace } = props;
  const last = h.heat.length - 1;
  const dow = (new Date(`${today}T12:00:00`).getDay() - getWeekStart() + 7) % 7;
  return (
    <DayMenu {...props}>
      <div className="hb-week" role="group" aria-label={`${h.name}: this week`}>
        {Array.from({ length: 7 }, (_, n) => {
          const ahead = n - dow;
          const i = last + ahead;
          const d = dayBefore(today, -ahead);
          const letter = dayText(d, { weekday: "narrow" });
          const code = ahead > 0 ? null : (h.heat[i] ?? 6);
          return (
            <span key={n} className="hb-week-day">
              <span aria-hidden>{letter}</span>
              {code === null ? (
                <span className="hb-dot is-ahead" aria-hidden />
              ) : (
                <button type="button" data-i={i} aria-label={`${shortDay(d)} · ${dayWord(h, i, grace)}`} aria-haspopup="menu" title={dayWord(h, i, grace)} className={cn("hb-dot", n === dow && "is-today", (code === 0 || code === 6) && "is-off")} data-level={LEVEL[code]} onClick={(e) => openDay(e, e.currentTarget)} />
              )}
            </span>
          );
        })}
      </div>
    </DayMenu>
  );
}
