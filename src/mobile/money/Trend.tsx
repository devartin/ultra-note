/**
 * One line over time (LOOK §6): 2.25 px in the accent, a flat fill, a dot at its end. A finger moving sideways reads any
 * point; the screen's own figure shows it, so the chart needs no axis and no bubble. SVG, no chart library.
 */
import { useMemo, useRef } from 'react';
import { lttbValues } from '@/lib/lttb';

export interface TrendProps {
  values: readonly number[];
  /** Under the two ends of the line. */
  from: string;
  to: string;
  /** What VoiceOver says instead of the picture. */
  summary: string;
  /** The point under the finger (an index into `values`), and null when it lifts. */
  onRead?(i: number | null): void;
  at?: number | null;
}

const H = 132;
const PAD = 8;
/** Sideways travel before a finger reads the line rather than scrolls the page. */
const START = 6;

export function Trend({ values, from, to, summary, onRead, at }: TrendProps) {
  const box = useRef<HTMLDivElement>(null);
  const finger = useRef<{ x: number; on: boolean } | null>(null);
  const g = useMemo(() => {
    if (values.length < 2) return null;
    const drawn = values.length > 160 ? lttbValues(values, 160) : values;
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (max - min < 1e-9) {
      min -= 1;
      max += 1;
    }
    const y = (v: number) => PAD + (H - PAD * 2) * (1 - (v - min) / (max - min));
    const line = drawn.map((v, i) => `${i ? 'L' : 'M'}${((i / (drawn.length - 1)) * 100).toFixed(2)},${y(v).toFixed(2)}`).join('');
    return { line, area: `${line}L100,${H}L0,${H}Z`, y };
  }, [values]);
  if (!g) return null;
  const last = values.length - 1;
  const i = at ?? last;

  const read = (x: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    onRead?.(Math.max(0, Math.min(last, Math.round(((x - r.left) / r.width) * last))));
  };
  const stop = () => {
    if (finger.current?.on) onRead?.(null);
    finger.current = null;
  };
  return (
    <div className="ph-money-trend">
      <div
        ref={box}
        className="ph-money-plot"
        role="img"
        aria-label={summary}
        onPointerDown={(e) => {
          if (onRead && e.isPrimary) finger.current = { x: e.clientX, on: false };
        }}
        onPointerMove={(e) => {
          const f = finger.current;
          if (!f || (!f.on && Math.abs(e.clientX - f.x) < START)) return;
          if (!f.on) {
            f.on = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          read(e.clientX);
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" height={H} width="100%" aria-hidden>
          <path className="ph-money-area" d={g.area} />
          <path className="ph-money-path" d={g.line} vectorEffect="non-scaling-stroke" />
        </svg>
        {at !== null && at !== undefined ? <i className="ph-money-cross" style={spot((i / last) * 100)} /> : null}
        <i className="ph-money-dot" style={spot((i / last) * 100, g.y(values[i]))} />
      </div>
      <p className="ph-money-ends" aria-hidden>
        <span>{from}</span>
        <span>{to}</span>
      </p>
    </div>
  );
}

const spot = (left: number, top?: number) => ({ left: `${left}%`, ...(top === undefined ? {} : { top }) });
