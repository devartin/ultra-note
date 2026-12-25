/**
 * The parts every chart with axes shares: gridlines, tick labels, the scrub layer (pointer, touch and keyboard), the
 * crosshair, the tooltip. A move of the pointer re-renders only these small parts, at most once a
 * frame; the drawing itself is never touched.
 */
import { vars } from "./vars";
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import "./charts.css";
import type { PlotBox, Tick } from "./lineDrawing";

export { vars } from "./vars";

/** Which point is under the pointer or the keyboard: one tiny store per chart, read only by the parts that show it. */
export class Scrub {
  private i: number | null = null;
  private readonly listeners = new Set<() => void>();
  readonly get = (): number | null => this.i;
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  set(i: number | null): void {
    if (i === this.i) return;
    this.i = i;
    for (const l of [...this.listeners]) l();
  }
}
export const useScrub = (): Scrub => useState(() => new Scrub())[0];
export const useScrubIndex = (s: Scrub): number | null => useSyncExternalStore(s.subscribe, s.get, s.get);

// The class names beside ours are the hooks the end-to-end specs select charts by; they style nothing.
export const Surface = memo(function Surface({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  return (
    <svg className="ch-surface recharts-surface" width={width} height={height} aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
});

/** At most three quiet lines across the plot, and the ground it stands on. */
export function Grid({ grid, base }: { grid: string; base: string }) {
  return (
    <>
      {grid ? <path className="ch-grid" d={grid} /> : null}
      <path className="ch-base" d={base} />
    </>
  );
}

export function XTicks({ ticks, height, anchor = "start", strong }: { ticks: readonly Tick[]; height: number; anchor?: "start" | "middle"; /** The label of the current one (this month), by its place. */ strong?: number }) {
  return (
    <g className="recharts-xAxis">
      {ticks.map((t) => (
        <text key={`${t.at}`} className="ch-tick" data-tone={strong !== undefined && t.mark === strong ? "strong" : undefined} x={t.at} y={height - 5} textAnchor={anchor}>
          {t.label}
        </text>
      ))}
    </g>
  );
}

export function YTicks({ ticks, side, box, width }: { ticks: readonly Tick[]; side: "left" | "right" | "none"; box: PlotBox; width: number }) {
  if (side === "none" || !ticks.length) return null;
  return (
    <g className="recharts-yAxis recharts-yAxis-tick-labels">
      {ticks.map((t) => (
        <text key={t.at} className="ch-tick" x={side === "right" ? width - 3 : box.x0 - 12} y={t.at + 4} textAnchor="end">
          {t.label}
        </text>
      ))}
    </g>
  );
}

export interface ScrubLayerProps {
  scrub: Scrub;
  box: PlotBox;
  count: number;
  /** The point nearest to an x inside the plot (px from the plot's left edge). */
  find: (x: number, y: number) => number;
  /** What the layer explores ("Net worth"). */
  label: string;
  /** The point in words, for assistive technology: "November 26: $217,016". */
  say: (i: number) => string;
  onIndex?: (i: number | null) => void;
  /** Click, tap, Enter or Space on a point. */
  onPick?: (i: number) => void;
  /** Where the keyboard starts (default: the last point). */
  start?: number;
  /** A grid of cells: how far Down and Right move (a week of days in a column: 1 and 7). */
  down?: number;
  across?: number;
  /** Charts of a few bars start at the first. */
  vertical?: boolean;
}

/**
 * One transparent layer over the plot. Pointer moves are read from the event (no layout), coalesced to one a frame, and
 * reported only when the point changes. Left and Right move by one point, Shift or Page keys by a tenth, Home and End to
 * the ends, Escape lets go. On touch, a sideways drag scrubs and a vertical one still scrolls the page.
 */
export function ScrubLayer(props: ScrubLayerProps) {
  const { scrub, box, count, label, say, start = count - 1, vertical, onPick } = props;
  const p = useRef(props);
  p.current = props;
  const at = useRef({ x: 0, y: 0, frame: 0 });
  const i = useScrubIndex(scrub);
  const shown = Math.min(count - 1, Math.max(0, i ?? start));

  useEffect(() => scrub.subscribe(() => p.current.onIndex?.(scrub.get())), [scrub]);
  // Fewer points than before (a shorter range): nothing is under the pointer until it moves again.
  useLayoutEffect(() => {
    const now = scrub.get();
    if (now !== null && now >= count) scrub.set(null);
  }, [scrub, count]);
  useEffect(() => () => cancelAnimationFrame(at.current.frame), []);

  const read = () => {
    at.current.frame = 0;
    const n = p.current.count;
    if (n > 0) scrub.set(Math.min(n - 1, Math.max(0, p.current.find(at.current.x, at.current.y))));
  };
  const move = (e: PointerEvent) => {
    at.current.x = e.nativeEvent.offsetX;
    at.current.y = e.nativeEvent.offsetY;
    if (!at.current.frame) at.current.frame = requestAnimationFrame(read);
  };
  const leave = () => {
    cancelAnimationFrame(at.current.frame);
    at.current.frame = 0;
    scrub.set(null);
  };
  const key = (e: KeyboardEvent) => {
    if (count < 1) return;
    const far = Math.max(1, Math.round(count / 10));
    const by = props.across ?? (e.shiftKey ? far : 1);
    const row = props.down ?? by;
    const cur = scrub.get();
    let next: number;
    if (e.key === "ArrowRight") next = (cur ?? start) + by;
    else if (e.key === "ArrowLeft") next = (cur ?? start) - by;
    else if (e.key === "ArrowUp") next = (cur ?? start) + (vertical || props.down ? -row : row);
    else if (e.key === "ArrowDown") next = (cur ?? start) + (vertical || props.down ? row : -row);
    else if (e.key === "PageUp") next = (cur ?? start) + far;
    else if (e.key === "PageDown") next = (cur ?? start) - far;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = count - 1;
    else if (e.key === "Escape" && cur !== null) {
      e.stopPropagation();
      scrub.set(null);
      return;
    } else if ((e.key === "Enter" || e.key === " ") && onPick) {
      e.preventDefault();
      onPick(shown);
      return;
    } else return;
    e.preventDefault();
    scrub.set(Math.min(count - 1, Math.max(0, next)));
  };

  return (
    <div
      className="ch-scrub"
      data-pick={onPick ? "" : undefined}
      style={vars({ "--l": `${box.x0}px`, "--t": `${box.y0}px`, "--w": `${Math.max(1, box.x1 - box.x0)}px`, "--h": `${Math.max(1, box.y1 - box.y0)}px` })}
      tabIndex={count > 0 ? 0 : -1}
      role="slider"
      aria-label={`${label}, value by value`}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, count - 1)}
      aria-valuenow={Math.max(0, shown)}
      aria-valuetext={count > 0 ? say(shown) : undefined}
      onPointerEnter={move}
      onPointerMove={move}
      onPointerDown={(e) => {
        if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture?.(e.pointerId);
        move(e);
      }}
      onPointerUp={(e) => {
        if (e.pointerType !== "mouse") leave();
      }}
      onPointerCancel={leave}
      onPointerLeave={leave}
      onClick={onPick ? () => (read(), onPick(scrub.get() ?? shown)) : undefined}
      onFocus={(e) => {
        if (scrub.get() === null && e.currentTarget.matches(":focus-visible")) scrub.set(Math.min(count - 1, Math.max(0, start)));
      }}
      onBlur={leave}
      onKeyDown={key}
    />
  );
}

/** The names of a chart's series on one quiet line, each with the mark it is drawn with. */
export function SeriesKey({ items }: { items: readonly { key: string; label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="ch-series">
      {items.map((s) => (
        <li key={s.key}>
          <span className="ch-swatch" data-dashed={s.dashed ? "" : undefined} style={vars({ "--c": s.color })} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** The words at the end of each line: the chart's key, where the eye already is. */
export function LineEnds({ ends, x }: { ends: readonly Tick[]; x: number }) {
  return (
    <>
      {ends.map((e, k) => (
        <text key={k} className="ch-tick" data-tone={e.mark === 0 ? "strong" : undefined} x={x} y={e.at + 4}>
          {e.label}
        </text>
      ))}
    </>
  );
}

/** The 1px line and one ringed dot per series at the point being read. */
export function Crosshair({ scrub, box, at, dots }: { scrub: Scrub; box: PlotBox; at: (i: number) => number; dots?: (i: number) => readonly { y: number; color: string }[] }) {
  const i = useScrubIndex(scrub);
  if (i === null) return null;
  const x = at(i);
  return (
    <g className="ch-cross">
      <path className="ch-cross-line" d={`M${Math.floor(x) + 0.5} ${box.y0}V${box.y1}`} />
      {dots?.(i).map((d, k) => (d.y === d.y ? <circle key={k} className="ch-dot" cx={x} cy={d.y} r={4.5} fill={d.color} /> : null))}
    </g>
  );
}

/** The tooltip beside the point being read; it changes sides at the middle, so it is placed without being measured. */
export function ScrubTip({ scrub, box, width, at, top = 0, children }: { scrub: Scrub; box: PlotBox; width: number; at: (i: number) => number; top?: number | ((i: number) => number); children: (i: number) => ReactNode }) {
  const i = useScrubIndex(scrub);
  if (i === null) return null;
  const x = at(i);
  return (
    <div className="ch-tip" data-side={x > (box.x0 + box.x1) / 2 ? "left" : "right"} style={vars({ "--x": `${x}px`, "--w": `${width}px`, "--t": `${typeof top === "function" ? top(i) : top}px` })}>
      {children(i)}
    </div>
  );
}
