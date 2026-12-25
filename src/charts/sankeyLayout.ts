/** Sankey geometry: columns by longest path, heights by flow, a few relaxation passes. Pure, for a few dozen nodes. */

export interface PlacedNode {
  col: number;
  x: number;
  y: number;
  h: number;
  value: number;
  source: boolean;
  sink: boolean;
}

export interface PlacedLink {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  w: number;
}

export function layoutSankey(count: number, links: readonly { source: number; target: number; value: number }[], o: { x0: number; x1: number; y0: number; y1: number; nodeWidth: number; gap: number }): { nodes: PlacedNode[]; links: PlacedLink[] } {
  const good = links.map((l) => l.value > 0 && l.source !== l.target && l.source < count && l.target < count);
  const out = Array.from({ length: count }, () => [] as number[]);
  const into = Array.from({ length: count }, () => [] as number[]);
  links.forEach((l, i) => {
    if (!good[i]) return;
    out[l.source].push(i);
    into[l.target].push(i);
  });
  const sum = (a: number[]) => a.reduce((s, i) => s + links[i].value, 0);
  const value = Array.from({ length: count }, (_, n) => Math.max(sum(out[n]), sum(into[n])));

  // Longest path from the sources; the count bounds the passes, so a loop in the data cannot hang the page.
  const col = new Array<number>(count).fill(0);
  for (let pass = 0; pass < count; pass++) {
    let moved = false;
    links.forEach((l, i) => {
      if (good[i] && col[l.target] < col[l.source] + 1 && col[l.source] + 1 < count) {
        col[l.target] = col[l.source] + 1;
        moved = true;
      }
    });
    if (!moved) break;
  }
  const deepest = Math.max(0, ...col);
  // Whatever flows no further ends at the right edge.
  for (let n = 0; n < count; n++) if (!out[n].length && into[n].length) col[n] = deepest;

  const columns = Array.from({ length: deepest + 1 }, (_, c) => Array.from({ length: count }, (_, n) => n).filter((n) => col[n] === c && value[n] > 0));
  const tall = o.y1 - o.y0;
  const crowd = Math.max(1, ...columns.map((c) => c.length));
  const gap = Math.min(o.gap, (tall * 0.5) / crowd);
  const k = Math.min(...columns.filter((c) => c.length).map((c) => Math.max(1, tall - gap * (c.length - 1)) / (c.reduce((s, n) => s + value[n], 0) || 1)), Number.MAX_VALUE);
  const h = value.map((v) => v * k);
  const y = new Array<number>(count).fill(o.y0);
  for (const c of columns) {
    let at = o.y0 + Math.max(0, (tall - c.reduce((s, n) => s + h[n], 0) - gap * (c.length - 1)) / 2);
    for (const n of c) {
      y[n] = at;
      at += h[n] + gap;
    }
  }
  const mid = (n: number) => y[n] + h[n] / 2;
  const settle = (c: number[]) => {
    c.sort((a, b) => mid(a) - mid(b));
    let at = o.y0;
    for (const n of c) {
      if (y[n] < at) y[n] = at;
      at = y[n] + h[n] + gap;
    }
    let floor = o.y1;
    for (let i = c.length - 1; i >= 0; i--) {
      if (y[c[i]] + h[c[i]] > floor) y[c[i]] = floor - h[c[i]];
      floor = y[c[i]] - gap;
    }
  };
  for (let pass = 0; pass < 24; pass++) {
    const pull = 0.96 ** pass;
    const forward = pass % 2 === 0;
    for (const c of forward ? columns : [...columns].reverse()) {
      for (const n of c) {
        const side = forward ? into[n] : out[n];
        const w = sum(side);
        if (!w) continue;
        const want = side.reduce((s, i) => s + mid(forward ? links[i].source : links[i].target) * links[i].value, 0) / w;
        y[n] += (want - mid(n)) * pull;
      }
      settle(c);
    }
  }

  const step = deepest ? (o.x1 - o.x0 - o.nodeWidth) / deepest : 0;
  const nodes = value.map((v, n) => ({ col: col[n], x: Math.round(o.x0 + col[n] * step), y: y[n], h: h[n], value: v, source: !into[n].length, sink: !out[n].length }));
  // At each node, flows leave and arrive in the order of where they go and come from, so ribbons cross as little as possible.
  const leave = new Array<number>(links.length).fill(0);
  const arrive = new Array<number>(links.length).fill(0);
  for (let n = 0; n < count; n++) {
    let at = y[n];
    for (const i of [...out[n]].sort((a, b) => mid(links[a].target) - mid(links[b].target))) {
      leave[i] = at + (links[i].value * k) / 2;
      at += links[i].value * k;
    }
    at = y[n];
    for (const i of [...into[n]].sort((a, b) => mid(links[a].source) - mid(links[b].source))) {
      arrive[i] = at + (links[i].value * k) / 2;
      at += links[i].value * k;
    }
  }
  return {
    nodes,
    links: links.map((l, i) => (good[i] ? { x0: nodes[l.source].x + o.nodeWidth, x1: nodes[l.target].x, y0: leave[i], y1: arrive[i], w: l.value * k } : { x0: 0, x1: 0, y0: 0, y1: 0, w: 0 })),
  };
}

/** Two-line label block (name + amount) needs this much vertical room. */
const LABEL_GAP = 30;

/** Label centres for one column: as near to their nodes as they can be with `LABEL_GAP` between them, inside the chart. */
export function spreadLabels(centres: readonly number[], height: number, gap = LABEL_GAP, top = 13, bottom = height - 17): number[] {
  const order = centres.map((cy, i) => ({ cy, i })).sort((a, b) => a.cy - b.cy);
  const ys = order.map((o) => o.cy);
  for (let k = 0; k < ys.length; k++) ys[k] = Math.max(ys[k], k ? ys[k - 1] + gap : top);
  if (ys.length && ys[ys.length - 1] > bottom) {
    ys[ys.length - 1] = bottom;
    for (let k = ys.length - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1] - gap);
  }
  const out = new Array<number>(centres.length).fill(0);
  order.forEach((o, k) => (out[o.i] = ys[k]));
  return out;
}
