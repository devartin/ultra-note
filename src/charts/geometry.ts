/**
 * The geometry every chart shares: pure functions from numbers to SVG path strings, no DOM and no React. A chart is a
 * handful of paths, long series are thinned to the pixels there are, and level edges lie on device pixels.
 */

/** Device pixels per CSS pixel (1 where there is no window). */
export const deviceRatio = (): number => (typeof window === "undefined" ? 1 : Math.max(1, window.devicePixelRatio || 1));

/** The nearest device pixel edge. */
export const snap = (v: number, ratio: number): number => Math.round(v * ratio) / ratio;

/** The centre of a line `w` wide whose two edges both lie on device pixels. */
export function crisp(v: number, w: number, ratio: number): number {
  const sw = Math.max(1, Math.round(w * ratio)) / ratio;
  return Math.round((v - sw / 2) * ratio) / ratio + sw / 2;
}

/** Two decimals are enough at 2x, and keep a path string short. */
const f = (v: number): number => Math.round(v * 100) / 100;

export type Curve = "monotoneX" | "linear" | "stepAfter";

/** A series in pixels: x ascending, NaN in `ys` for a gap. */
export interface Track {
  xs: Float64Array;
  ys: Float64Array;
  /** Tangents of the monotone curve (d3's monotoneX); absent for the other curves. */
  ts?: Float64Array;
  curve: Curve;
}

/**
 * Largest-triangle downsampling over an evenly spaced series, on typed arrays: the indices to keep (first and last
 * always). The same choice as `lib/lttb`, without an object per point.
 */
export function thin(ys: ArrayLike<number>, keep: number): Int32Array {
  const n = ys.length;
  if (keep >= n || keep < 3) return Int32Array.from({ length: n }, (_, i) => i);
  const out = new Int32Array(keep);
  const every = (n - 2) / (keep - 2);
  let a = 0;
  for (let i = 0; i < keep - 2; i++) {
    const s = Math.floor((i + 1) * every) + 1;
    const e = Math.min(Math.floor((i + 2) * every) + 1, n);
    let sum = 0;
    let cnt = 0;
    for (let j = s; j < e; j++) {
      const v = ys[j];
      if (v === v) {
        sum += v;
        cnt++;
      }
    }
    const ax = (s + e - 1) / 2;
    const ay = cnt ? sum / cnt : 0;
    const from = Math.floor(i * every) + 1;
    const ya = ys[a];
    let best = -1;
    let at = from;
    for (let j = from; j < s; j++) {
      const area = Math.abs((a - ax) * (ys[j] - ya) - (a - j) * (ay - ya));
      if (area > best) {
        best = area;
        at = j;
      }
    }
    out[i + 1] = at;
    a = at;
  }
  out[keep - 1] = n - 1;
  return out;
}

/** Tangents for a curve that never overshoots its points (Fritsch-Carlson, as in d3's curveMonotoneX). */
function tangents(xs: Float64Array, ys: Float64Array): Float64Array {
  const n = xs.length;
  const t = new Float64Array(n);
  const slope = (i: number) => (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i] || 1);
  const ok = (i: number) => i >= 0 && i < n && ys[i] === ys[i];
  for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    const l = ok(i - 1);
    const r = ok(i + 1);
    if (l && r) {
      const h0 = xs[i] - xs[i - 1];
      const h1 = xs[i + 1] - xs[i];
      const s0 = slope(i - 1);
      const s1 = slope(i);
      const p = (s0 * h1 + s1 * h0) / (h0 + h1 || 1);
      t[i] = (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
    }
  }
  // Ends of every run: the slope that finishes the neighbour's curve.
  for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    const l = ok(i - 1);
    const r = ok(i + 1);
    if (!l && r) t[i] = ok(i + 2) ? (3 * slope(i) - t[i + 1]) / 2 : slope(i);
    else if (l && !r) t[i] = ok(i - 2) ? (3 * slope(i - 1) - t[i - 1]) / 2 : slope(i - 1);
  }
  return t;
}

export function track(xs: Float64Array, ys: Float64Array, curve: Curve = "linear"): Track {
  // A curve through more points than there are pixels looks exactly like straight lines and costs three times the path.
  const dense = xs.length > 2 && (xs[xs.length - 1] - xs[0]) / (xs.length - 1) < 3;
  if (curve === "monotoneX" && !dense) return { xs, ys, ts: tangents(xs, ys), curve };
  return { xs, ys, curve: curve === "monotoneX" ? "linear" : curve };
}

/** The line itself. Gaps (NaN) break it; a point alone between two gaps is a short dash, so it is not lost. */
export function linePath(t: Track): string {
  const { xs, ys, ts, curve } = t;
  const n = xs.length;
  const out: string[] = [];
  let open = false;
  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    if (y !== y) {
      open = false;
      continue;
    }
    if (!open) {
      out.push(`M${f(x)} ${f(y)}`);
      if (i + 1 >= n || ys[i + 1] !== ys[i + 1]) out.push("h1.5");
    } else if (ts) {
      const d = (x - xs[i - 1]) / 3;
      out.push(`C${f(xs[i - 1] + d)} ${f(ys[i - 1] + d * ts[i - 1])} ${f(x - d)} ${f(y - d * ts[i])} ${f(x)} ${f(y)}`);
    } else if (curve === "stepAfter") out.push(`H${f(x)}V${f(y)}`);
    else out.push(`L${f(x)} ${f(y)}`);
    open = true;
  }
  return out.join("");
}

/** The height of the drawn line at any x (ask with ascending x: the search resumes where it stopped). NaN in a gap. */
export function sampler(t: Track): (x: number) => number {
  const { xs, ys, ts, curve } = t;
  const n = xs.length;
  let i = 0;
  return (x) => {
    if (!n || x < xs[0] - 0.5 || x > xs[n - 1] + 0.5) return NaN;
    if (n === 1) return ys[0];
    if (x < xs[i]) i = 0;
    while (i < n - 2 && xs[i + 1] <= x) i++;
    const x0 = xs[i];
    const h = xs[i + 1] - x0 || 1;
    const u = Math.min(1, Math.max(0, (x - x0) / h));
    const y0 = ys[i];
    const y1 = ys[i + 1];
    if (curve === "stepAfter") return u >= 1 ? y1 : y0;
    if (!ts) return y0 + (y1 - y0) * u;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * ts[i] + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * h * ts[i + 1];
  };
}

/** The line closed down (or up) to a level: the flat fill under it. Every run between two gaps is closed on its own. */
export function areaPath(t: Track, base: number): string {
  const { xs, ys } = t;
  const runs = linePath(t).split("M").slice(1);
  let out = "";
  let i = 0;
  for (const run of runs) {
    while (i < xs.length && ys[i] !== ys[i]) i++;
    const x = xs[i];
    while (i < xs.length && ys[i] === ys[i]) i++;
    out += `M${run}V${f(base)}H${f(x)}z`;
  }
  return out;
}

/** A soft corner that never eats a small shape. */
const soft = (r: number, w: number, h: number): number => Math.max(0, Math.min(r, w / 2, h));

/** A rectangle with one radius for its upper corners and one for its lower ones. */
export function roundRect(x: number, y: number, w: number, h: number, up: number, down: number = up): string {
  const a = soft(up, w, down > 0 && up > 0 ? h / 2 : h);
  const b = soft(down, w, down > 0 && up > 0 ? h / 2 : h);
  if (!a && !b) return `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z`;
  const c = (r: number, dx: number, dy: number) => (r ? `a${f(r)} ${f(r)} 0 0 1 ${f(dx * r)} ${f(dy * r)}` : "");
  return `M${f(x + a)} ${f(y)}h${f(w - 2 * a)}${c(a, 1, 1)}v${f(h - a - b)}${c(b, -1, 1)}h${f(-(w - 2 * b))}${c(b, -1, -1)}v${f(-(h - a - b))}${c(a, 1, -1)}z`;
}

export interface Bar {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Radius of the upper and of the lower corners (default: square). */
  up?: number;
  down?: number;
}

/** Flat bars as one path, every edge on a device pixel; a value too small to see still shows as one pixel. */
export function barPath(bars: readonly Bar[], ratio = 1): string {
  let d = "";
  for (const b of bars) {
    const x = snap(b.x, ratio);
    const y = snap(b.y, ratio);
    const w = Math.max(1 / ratio, snap(b.x + b.w, ratio) - x);
    const h = Math.max(1 / ratio, snap(b.y + b.h, ratio) - y);
    d += roundRect(x, y, w, h, b.up ?? 0, b.down ?? 0);
  }
  return d;
}
