import { useMemo, useRef } from "react";
import { formatPercent } from "@/lib/format";
import { assignCategorical } from "@/lib/hash";
import { summarizeParts } from "./a11y";
import { fitLabel, labelWidth, MASK, valueFormatter, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { deviceRatio, snap } from "./geometry";
import { ScrubLayer, ScrubTip, Surface, useScrub, useScrubIndex, vars, type Scrub } from "./Plot";
import { resolveColor, seriesColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface TreemapItem {
  id: string;
  label: string;
  value: number;
  /** Fractional change; with colorBy="change" tiles use the diverging palette (portfolio heat). Leave it undefined when
   *  the change isn't known (an unpriced holding): the tile is neutral and reads "—", never "0.0%". */
  change?: number;
  /** Optional secondary caption (ticker, %). */
  sub?: string;
  /** The thing's own colour: a stored name or any CSS colour. Default: a content colour that stays with its `id`. */
  color?: string;
}

export interface TreemapProps {
  data: TreemapItem[];
  height?: number;
  colorBy?: "category" | "change";
  format?: ValueFormat;
  currency?: string;
  /** |change| mapped to full intensity (default 5%). */
  changeScale?: number;
  summaryLabel?: string;
  loading?: boolean;
  className?: string;
}

/** A change for display: "—" when it isn't known (no price yet), else a signed percent. */
export const changeLabel = (change: number | undefined): string => (change === undefined || !Number.isFinite(change) ? "—" : formatPercent(change, { signed: true }));

/**
 * How much of its colour a tile gets, in percent over the page: soft enough that ink-coloured words read at 4.5:1 on every one
 * (Treemap.test). Allocation uses one strength for all, so size alone says how much; a day's move uses the three others.
 */
export const TILE_INK = [36, 13, 25, 40] as const;
export const TILE_SHARE = TILE_INK[0];
/** Today's move: under a twentieth of the scale is no news; then three steps. */
export function tileByChange(x: number): number {
  const a = Math.abs(x);
  if (!Number.isFinite(x) || a < 0.05) return 0;
  return a < 0.34 ? TILE_INK[1] : a < 0.67 ? TILE_INK[2] : TILE_INK[3];
}

export interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Squarified layout (Bruls et al.): rows along the shorter side, each kept as near to square as it can be. */
export function squarify(values: readonly number[], width: number, height: number): Tile[] {
  const total = values.reduce((a, b) => a + b, 0);
  const out: Tile[] = [];
  if (!(total > 0) || width <= 0 || height <= 0) return out;
  const k = (width * height) / total;
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let i = 0;
  while (i < values.length) {
    const side = Math.min(w, h);
    let sum = 0;
    let worst = Infinity;
    let j = i;
    let biggest = 0;
    let smallest = Infinity;
    while (j < values.length) {
      const a = values[j] * k;
      const s = sum + a;
      const hi = Math.max(biggest, a);
      const lo = Math.min(smallest, a);
      const r = Math.max((side * side * hi) / (s * s), (s * s) / (side * side * lo));
      if (r > worst) break;
      worst = r;
      sum = s;
      biggest = hi;
      smallest = lo;
      j++;
    }
    const thick = sum / side;
    let at = 0;
    for (let n = i; n < j; n++) {
      const len = (values[n] * k) / thick;
      out.push(w <= h ? { x: x + at, y, w: len, h: thick } : { x, y: y + at, w: thick, h: len });
      at += len;
    }
    if (w <= h) {
      y += thick;
      h -= thick;
    } else {
      x += thick;
      w -= thick;
    }
    i = j;
  }
  return out;
}

function Outline({ scrub, tiles }: { scrub: Scrub; tiles: readonly Tile[] }) {
  const i = useScrubIndex(scrub);
  const b = i === null ? undefined : tiles[i];
  return b ? <rect className="ch-tile-on" x={b.x + 1} y={b.y + 1} width={Math.max(0, b.w - 2)} height={Math.max(0, b.h - 2)} rx={3} /> : null;
}

/** Treemap (allocation / heat): soft tiles in the content colours, or in gain and loss for a day's change. */
export function Treemap({ data, height = 260, colorBy = "category", format = "money", currency, changeScale = 0.05, summaryLabel = "Allocation", loading, className }: TreemapProps) {
  const t = useChartTheme();
  const scrub = useScrub();
  const fmt = valueFormatter(format, currency);
  const items = useMemo(() => [...data].filter((d) => d.value > 0).sort((a, b) => b.value - a.value), [data]);
  const total = useMemo(() => items.reduce((s, d) => s + d.value, 0), [items]);
  const byChange = colorBy === "change";
  const hues = useMemo(() => assignCategorical(items.map((d) => d.id)), [items]);
  const share = (v: number) => (total ? formatPercent(v / total) : "0%");

  const cache = useRef<{ key: unknown[]; tiles: Tile[] } | null>(null);
  const layout = (width: number): Tile[] => {
    const ratio = deviceRatio();
    const key = [items, width, height, ratio];
    if (cache.current && cache.current.key.every((k, i) => k === key[i])) return cache.current.tiles;
    // 2px of paper between tiles, every edge on a device pixel.
    const tiles = squarify(items.map((d) => d.value), width + 2, height + 2).map((b) => {
      const x = snap(b.x, ratio);
      const y = snap(b.y, ratio);
      return { x, y, w: Math.max(0, snap(b.x + b.w, ratio) - x - 2), h: Math.max(0, snap(b.y + b.h, ratio) - y - 2) };
    });
    cache.current = { key, tiles };
    return tiles;
  };

  return (
    <ChartFrame
      height={height}
      summary={summarizeParts(summaryLabel, items.map((d) => ({ name: d.label, value: d.value })), fmt)}
      loading={loading}
      empty={items.length === 0}
      className={className}
      table={() => ({ columns: ["Name", "Value", "Share", ...(byChange ? ["Change"] : [])], rows: items.map((d) => [d.label, fmt(d.value), share(d.value), ...(byChange ? [changeLabel(d.change)] : [])]), sensitiveCols: [1] })}
    >
      {(size) => {
        const tiles = layout(size.width);
        return (
          <div className="ch-plot">
            <Surface width={size.width} height={size.height}>
              {items.map((d, i) => {
                const b = tiles[i];
                if (!b || b.w <= 0 || b.h <= 0) return null;
                const x = (d.change ?? Number.NaN) / changeScale;
                const ink = byChange ? tileByChange(x) : TILE_SHARE;
                const tone = byChange ? (ink === 0 ? "none" : x > 0 ? "gain" : "loss") : undefined;
                const second = byChange ? changeLabel(d.change) : t.privacy ? MASK : share(d.value);
                const name = b.w > 40 && b.h > 26 ? fitLabel(d.label, b.w - 20, t.fontFamily) : "";
                const room = b.h > 46 && labelWidth(second, t.fontFamily) < b.w - 20;
                return (
                  <g key={d.id} className="ch-tile" data-tone={tone} data-ink={ink} style={byChange ? undefined : vars({ "--mark": resolveColor(d.color) ?? seriesColor(t, hues.get(d.id) ?? 0) })}>
                    <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(4, b.w / 4, b.h / 4)} />
                    {name ? (
                      <text className="ch-tile-name" x={b.x + 10} y={b.y + 21}>
                        {name}
                      </text>
                    ) : null}
                    {name && room ? (
                      <text className="ch-tile-sub" x={b.x + 10} y={b.y + 38}>
                        {second}
                      </text>
                    ) : null}
                  </g>
                );
              })}
              <Outline scrub={scrub} tiles={tiles} />
            </Surface>
            <ScrubLayer
              scrub={scrub}
              box={{ x0: 0, x1: size.width, y0: 0, y1: size.height }}
              count={items.length}
              start={0}
              vertical
              find={(px, py) => {
                const i = tiles.findIndex((b) => px >= b.x - 1 && px <= b.x + b.w + 1 && py >= b.y - 1 && py <= b.y + b.h + 1);
                return i < 0 ? (scrub.get() ?? 0) : i;
              }}
              label={summaryLabel}
              say={(i) => `${items[i].label}: ${t.privacy ? "values hidden" : fmt(items[i].value)}, ${share(items[i].value)}${byChange ? `, change ${changeLabel(items[i].change)}` : ""}`}
            />
            <ScrubTip scrub={scrub} box={{ x0: 0, x1: size.width, y0: 0, y1: size.height }} width={size.width} at={(i) => (tiles[i] ? tiles[i].x + tiles[i].w - 12 : 0)} top={(i) => Math.min(size.height - 76, (tiles[i]?.y ?? 0) + 8)}>
              {(i) => (
                <ChartTooltip
                  privacy={t.privacy}
                  title={items[i].label}
                  rows={[
                    { key: "v", label: "Value", value: fmt(items[i].value) },
                    { key: "s", label: "Share", value: share(items[i].value) },
                    ...(items[i].change !== undefined ? [{ key: "c", label: "Change", value: changeLabel(items[i].change) }] : []),
                  ]}
                />
              )}
            </ScrubTip>
          </div>
        );
      }}
    </ChartFrame>
  );
}
