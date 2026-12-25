import { useMemo, useRef, useState } from "react";
import { fitLabel, labelWidth, MASK, valueFormatter, type ValueFormat } from "./axis";
import { ChartFrame } from "./ChartFrame";
import { Surface, vars } from "./Plot";
import { layoutSankey, spreadLabels } from "./sankeyLayout";
import { resolveColor, seriesColor, useChartTheme } from "./theme";
import { ChartTooltip } from "./Tooltip";

export interface SankeyNode {
  name: string;
  color?: string;
}
export interface SankeyLink {
  source: number;
  target: number;
  value: number;
}

export interface SankeyProps {
  nodes: SankeyNode[];
  links: SankeyLink[];
  height?: number;
  format?: ValueFormat;
  currency?: string;
  summaryLabel?: string;
  loading?: boolean;
  className?: string;
}

const NODE = 6;
/** Narrower than this, the diagram's label margins leave its columns no room: the flows show as a list. */
const NARROW = 440;

type Hover = { kind: "node" | "link"; i: number; x: number; y: number } | null;

/** Cash-flow Sankey: 6px posts, flows as a pale wash of the colour they run to; what you point at gets stronger. */
export function Sankey({ nodes, links, height = 300, format = "money", currency, summaryLabel = "Cash flow", loading, className }: SankeyProps) {
  const t = useChartTheme();
  const [hover, setHover] = useState<Hover>(null);
  const fmt = valueFormatter(format, currency);
  // Where money goes has a colour; where it comes from and passes through is neutral, unless the caller says otherwise.
  const auto = useMemo(() => {
    const out = new Set(links.map((l) => l.source));
    let k = 0;
    return nodes.map((_, i) => (out.has(i) ? -1 : k++));
  }, [nodes, links]);
  const colorOf = (i: number) => resolveColor(nodes[i]?.color) ?? (auto[i] < 0 ? "var(--c-slate)" : seriesColor(t, auto[i]));
  const flowOf = (l: SankeyLink) => (auto[l.target] < 0 ? colorOf(l.source) : colorOf(l.target));
  const summary = `${summaryLabel}: ${links
    .slice(0, 8)
    .map((l) => `${nodes[l.source]?.name} to ${nodes[l.target]?.name} ${fmt(l.value)}`)
    .join("; ")}.`;

  const cache = useRef<{ key: unknown[]; out: ReturnType<typeof build> } | null>(null);
  const build = (width: number) => {
    // Each side keeps the room its longest label needs, up to a third of the chart.
    const sides = links.reduce((s, l) => (s.in.add(l.target), s.out.add(l.source), s), { in: new Set<number>(), out: new Set<number>() });
    const side = (left: boolean) =>
      Math.min(
        width / 3,
        nodes.reduce((m, n, i) => (left ? !sides.in.has(i) : !sides.out.has(i)) ? Math.max(m, labelWidth(n.name, t.fontFamily) * 1.12, labelWidth(fmt(1e5), t.fontFamily)) : m, 24) + 12,
      );
    const lm = side(true);
    const rm = side(false);
    const lay = layoutSankey(nodes.length, links, { x0: lm, x1: width - rm, y0: 6, y1: height - 6, nodeWidth: NODE, gap: 18 });
    const labelY = new Array<number>(nodes.length).fill(0);
    const cols = new Map<string, number[]>();
    lay.nodes.forEach((n, i) => {
      if (n.value > 0) cols.set(`${n.col}${n.source ? "l" : "r"}`, [...(cols.get(`${n.col}${n.source ? "l" : "r"}`) ?? []), i]);
    });
    for (const ids of cols.values()) spreadLabels(ids.map((i) => lay.nodes[i].y + lay.nodes[i].h / 2), height).forEach((y, k) => (labelY[ids[k]] = y));
    return {
      ...lay,
      labelY,
      names: nodes.map((n, i) => fitLabel(n.name, (lay.nodes[i].source ? lm : lay.nodes[i].sink ? rm : width) - 10, t.fontFamily)),
      paths: lay.links.map((l) => `M${l.x0} ${l.y0}C${(l.x0 + l.x1) / 2} ${l.y0} ${(l.x0 + l.x1) / 2} ${l.y1} ${l.x1} ${l.y1}`),
    };
  };
  const drawn = (width: number) => {
    const key = [nodes, links, width, height, t.fontFamily, format, currency];
    if (cache.current && cache.current.key.every((k, i) => k === key[i])) return cache.current.out;
    const out = build(width);
    cache.current = { key, out };
    return out;
  };
  const table = useMemo(
    () => () => ({ columns: ["From", "To", "Amount"], rows: links.map((l) => [nodes[l.source]?.name ?? "", nodes[l.target]?.name ?? "", fmt(l.value)]), sensitiveCols: [2] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, links, format, currency],
  );

  return (
    <ChartFrame height={height} summary={summary} loading={loading} empty={links.length === 0} className={className} title={summaryLabel} table={table}>
      {(size) => {
        if (size.width < NARROW) return <FlowList nodes={nodes} links={links} fmt={fmt} privacy={t.privacy} flowOf={flowOf} />;
        const d = drawn(size.width);
        const on = (l: SankeyLink, i: number) => hover !== null && (hover.kind === "link" ? hover.i === i : l.source === hover.i || l.target === hover.i);
        const place = (e: React.PointerEvent, kind: "node" | "link", i: number) => {
          const r = e.currentTarget.closest(".ch-plot")?.getBoundingClientRect();
          if (r) setHover({ kind, i, x: e.clientX - r.left, y: e.clientY - r.top });
        };
        return (
          <div className="ch-plot" onPointerLeave={() => setHover(null)}>
            <Surface width={size.width} height={size.height}>
              {links.map((l, i) =>
                d.links[i].w > 0 ? <path key={i} className="ch-flow emp-fade-enter" data-on={on(l, i) ? "" : undefined} d={d.paths[i]} stroke={flowOf(l)} strokeWidth={Math.max(1, d.links[i].w)} onPointerEnter={(e) => place(e, "link", i)} /> : null,
              )}
              {nodes.map((_, i) => {
                const p = d.nodes[i];
                if (!(p.value > 0)) return null;
                const lx = p.source ? p.x - 8 : p.x + NODE + 8;
                const anchor = p.source ? "end" : "start";
                return (
                  <g key={i} className="emp-fade-enter" onPointerEnter={(e) => place(e, "node", i)}>
                    <rect x={p.x} y={Math.round(p.y)} width={NODE} height={Math.max(2, Math.round(p.h))} rx={Math.min(2, p.h / 2)} fill={colorOf(i)} />
                    <text className="ch-flow-name ch-halo" x={lx} y={d.labelY[i] - 1} textAnchor={anchor}>
                      {d.names[i]}
                    </text>
                    <text className="ch-tick ch-halo" x={lx} y={d.labelY[i] + 13} textAnchor={anchor}>
                      {t.privacy ? MASK : fmt(p.value)}
                    </text>
                  </g>
                );
              })}
            </Surface>
            {hover ? (
              <div className="ch-tip" data-side={hover.x > size.width / 2 ? "left" : "right"} style={vars({ "--x": `${hover.x}px`, "--w": `${size.width}px`, "--t": `${Math.max(0, Math.min(size.height - 48, hover.y - 16))}px` })}>
                {hover.kind === "link" ? (
                  <ChartTooltip privacy={t.privacy} title={`${nodes[links[hover.i].source]?.name} to ${nodes[links[hover.i].target]?.name}`} rows={[{ key: "v", label: "Amount", value: fmt(links[hover.i].value) }]} />
                ) : (
                  <ChartTooltip privacy={t.privacy} title={nodes[hover.i]?.name} rows={[{ key: "v", label: "Total", value: fmt(d.nodes[hover.i].value) }]} />
                )}
              </div>
            ) : null}
          </div>
        );
      }}
    </ChartFrame>
  );
}

/**
 * The same flows as a ranked list for a narrow card (a small window with the side panel open): "From → To", the
 * amount, and a bar on one scale in the flow's colour. Scrolls inside the chart's height when it has many flows.
 */
function FlowList({ nodes, links, fmt, privacy, flowOf }: { nodes: SankeyNode[]; links: SankeyLink[]; fmt: (v: number) => string; privacy: boolean; flowOf: (l: SankeyLink) => string }) {
  const max = Math.max(1, ...links.map((l) => l.value));
  return (
    <ul className="ch-flows">
      {links.map((l, i) => (
        <li key={i}>
          <span className="ch-flows-name">
            {nodes[l.source]?.name ?? ""} <span className="text-tertiary">→</span> <span className="text-primary">{nodes[l.target]?.name ?? ""}</span>
          </span>
          <span className="ch-flows-value" data-sensitive="">
            {privacy ? MASK : fmt(l.value)}
          </span>
          <span className="ch-flows-bar" style={vars({ "--k": (l.value / max).toFixed(4), "--c": flowOf(l) })} aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}
