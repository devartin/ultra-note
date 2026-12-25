/** Chart geometry: lines, fills, bars and labels that stay exact, and fast enough to redraw inside a frame. */
import { describe, expect, it } from "vitest";
import { areaPath, barPath, crisp, linePath, roundRect, sampler, thin, track } from "./geometry";
import { drawLines, gridPaths, labelTicks, valueScale, type LineSpec } from "./lineDrawing";
import { lttbValues } from "@/lib/lttb";
import { easeOut } from "./ease";

const f64 = (...v: number[]) => Float64Array.from(v);

describe("lines", () => {
  const xs = f64(0, 10, 20, 30);
  it("samples exactly what it draws, for every curve", () => {
    for (const curve of ["linear", "monotoneX", "stepAfter"] as const) {
      const at = sampler(track(xs, f64(5, 25, 15, 40), curve));
      expect([0, 10, 20, 30].map(at)).toEqual([5, 25, 15, 40]);
    }
    expect(sampler(track(xs, f64(5, 25, 15, 40), "linear"))(5)).toBe(15);
    expect(sampler(track(xs, f64(5, 25, 15, 40), "stepAfter"))(9.9)).toBe(5);
  });
  it("never overshoots its points (a balance that was never negative is not drawn below zero)", () => {
    const at = sampler(track(f64(0, 30, 60, 90), f64(0, 0, 80, 80), "monotoneX"));
    for (let x = 0; x <= 90; x++) {
      expect(at(x)).toBeGreaterThanOrEqual(-1e-9);
      expect(at(x)).toBeLessThanOrEqual(80 + 1e-9);
    }
  });
  it("breaks at a gap and keeps a point that stands alone", () => {
    const d = linePath(track(xs, f64(1, NaN, 3, NaN), "linear"));
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d).toContain("h1.5");
    expect(sampler(track(xs, f64(1, NaN, 3, 4), "linear"))(5)).toBeNaN();
  });
  it("closes the fill of every run on its own", () => {
    expect(areaPath(track(xs, f64(5, 4, 3, 2), "linear"), 50)).toBe("M0 5L10 4L20 3L30 2V50H0z");
    expect(areaPath(track(f64(0, 10, 20, 30, 40), f64(5, 4, NaN, 3, 2), "linear"), 50)).toBe("M0 5L10 4V50H0zM30 3L40 2V50H30z");
    expect(areaPath(track(xs, f64(NaN, NaN, NaN, NaN), "linear"), 50)).toBe("");
  });
  it("thins a long series to the same points as lib/lttb", () => {
    const v = Array.from({ length: 900 }, (_, i) => Math.sin(i / 20) * 50 + (i % 7));
    const mine = [...thin(v, 200)].map((i) => v[i]);
    expect(mine).toHaveLength(200);
    expect(mine[0]).toBe(v[0]);
    expect(mine[199]).toBe(v[899]);
    const theirs = lttbValues(v, 200);
    expect(mine.filter((x, i) => x === theirs[i]).length).toBeGreaterThan(190);
  });
  it("puts hairlines on whole device pixels", () => {
    expect(crisp(10.2, 1, 1)).toBe(10.5);
    expect((crisp(10.2, 1.5, 2) - 0.75) % 0.5).toBe(0);
  });
  it("eases from 0 to 1 without overshoot", () => {
    expect([easeOut(0), easeOut(1)]).toEqual([0, 1]);
    let last = 0;
    for (let u = 0; u <= 1; u += 0.02) {
      const v = easeOut(u);
      expect(v).toBeGreaterThanOrEqual(last - 1e-3);
      expect(v).toBeLessThanOrEqual(1);
      last = v;
    }
  });
});

describe("bars", () => {
  it("shows a value too small to see as one device pixel", () => {
    expect(barPath([{ x: 0, y: 10, w: 8, h: 0.01 }], 2)).toBe("M0 10h8v0.5h-8z");
  });
  it("rounds only the corners asked for, and never more than a small bar has", () => {
    expect(roundRect(0, 0, 10, 20, 3, 0)).toBe("M3 0h4a3 3 0 0 1 3 3v17h-10v-17a3 3 0 0 1 3 -3z");
    expect(roundRect(0, 0, 10, 20, 0)).toBe("M0 0h10v20h-10z");
    // 2px tall: the radius gives way instead of drawing past the box.
    expect(barPath([{ x: 0, y: 0, w: 10, h: 2, up: 3, down: 3 }], 1)).toBe("M1 0h8a1 1 0 0 1 1 1v0a1 1 0 0 1 -1 1h-8a1 1 0 0 1 -1 -1v0a1 1 0 0 1 1 -1z");
  });
});

describe("axes", () => {
  it("fills the plot with a trend, and starts at zero when asked", () => {
    const t = valueScale([f64(173_000, 217_000)], { count: 4 });
    expect(t.domain[0]).toBeGreaterThan(165_000);
    expect(t.domain[1]).toBeLessThan(225_000);
    expect(t.ticks.length).toBeGreaterThanOrEqual(2);
    for (const v of t.ticks) expect(v >= t.domain[0] && v <= t.domain[1]).toBe(true);
    expect(valueScale([f64(40, 95)], { count: 4, includeZero: true }).domain[0]).toBe(0);
    expect(valueScale([f64(NaN, NaN)], { count: 4 }).ticks).toEqual([0, 1]);
    expect(valueScale([f64(5, 5)], { count: 4 }).ticks.length).toBeGreaterThan(1);
  });
  it("draws at most three gridlines for ordinary numbers, and the ground at zero", () => {
    for (const hi of [9, 48, 130, 999, 3508, 4850, 12_400, 217_016, 1_250_000]) {
      const { domain, ticks } = valueScale([f64(0, hi)], { count: 4, includeZero: true });
      const box = { x0: 0, x1: 100, y0: 0, y1: 200 };
      const { grid, base } = gridPaths(ticks.map((v) => ({ v, at: 200 - (v / domain[1]) * 200 })), box, 1);
      expect(grid.match(/M/g)!.length, String(hi)).toBeLessThanOrEqual(3);
      expect(base).toBe("M0 200.5H100");
    }
  });
  it("labels the first day of each month without formatting every day", () => {
    const day = (i: number) => new Date(Date.UTC(2021, 11, 1 + i));
    let calls = 0;
    const ticks = labelTicks(1826, (i) => (calls++, day(i).toISOString().slice(0, 7)), (i) => (i / 1825) * 900, 940, "sans");
    expect(calls).toBeLessThan(220);
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    expect(ticks.length).toBeLessThanOrEqual(12);
    for (const t of ticks) expect(day(Math.round((t.at / 900) * 1825)).getUTCDate()).toBe(1);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i].at - ticks[i - 1].at).toBeGreaterThan(60);
  });
});

describe("drawLines", () => {
  const spec = (values: Float64Array[], over: Partial<LineSpec> = {}): LineSpec => ({
    values, areas: [0], curves: values.map(() => "linear" as const), yAxis: "right", width: 760, height: 220, font: "sans", ratio: 2,
    formatY: (v) => `$${Math.round(v / 1000)}k`, labelAt: (i) => String(i - (i % 30)), ...over,
  });
  const walk = (n: number) => {
    let v = 150_000;
    return Float64Array.from({ length: n }, (_, i) => (v += Math.sin(i * 1.7) * 900 + 25));
  };
  it("stands a fill on zero where the axis has one, else on the foot of the plot", () => {
    const up = drawLines(spec([f64(100, 140, 60, 120)]));
    expect(up.floor).toBe(up.box.y1);
    const both = drawLines(spec([f64(100, -40, 60)]));
    expect(both.floor).toBeCloseTo(both.yOf(0), 0);
    expect(up.fills).toHaveLength(1);
  });
  it("marks where the period started when asked", () => {
    expect(drawLines(spec([f64(100, 140, 60)])).reference).toBe("");
    const d = drawLines(spec([f64(100, 140, 60)], { reference: 100 }));
    expect(Number(/ ([\d.]+)H/.exec(d.reference)![1])).toBeCloseTo(d.yOf(100), 0);
  });
  it("keeps every label inside the chart, and the names at the line ends apart", () => {
    const d = drawLines(spec([walk(400)]));
    expect(d.box.x1).toBeLessThan(760);
    for (const t of d.xTicks) expect(t.at).toBeGreaterThanOrEqual(0);
    for (const t of d.yTicks) expect(t.at).toBeGreaterThanOrEqual(d.box.y0);
    const named = drawLines(spec([f64(1, 5), f64(1, 5.01), f64(1, 4.99)], { yAxis: "left", ends: ["A", "B", "C"] }));
    expect(named.ends.map((e) => e.label).sort()).toEqual(["A", "B", "C"]);
    for (let i = 1; i < 3; i++) expect(named.ends[i].at - named.ends[i - 1].at).toBeGreaterThanOrEqual(15.9);
    for (const e of named.ends) expect(e.at).toBeLessThanOrEqual(named.box.y1);
  });
  it("draws five years of days in well under a frame", () => {
    const values = [walk(1826)];
    drawLines(spec(values));
    const runs = Array.from({ length: 15 }, () => {
      const t0 = performance.now();
      drawLines(spec(values));
      return performance.now() - t0;
    }).sort((a, b) => a - b);
    // The median of repeated runs, with room for a loaded machine; about 1 ms on its own.
    expect(runs[7]).toBeLessThan(8);
    expect(drawLines(spec(values)).lines[0].length).toBeLessThan(20_000);
  });
  it("draws one value, no values and a flat line without failing", () => {
    for (const v of [f64(), f64(5), f64(7, 7, 7), f64(NaN, NaN)]) expect(() => drawLines(spec([v]))).not.toThrow();
  });
});
