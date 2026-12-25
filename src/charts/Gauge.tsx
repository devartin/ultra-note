import type { ReactNode } from "react";
import "./charts.css";
import { MASK, valueFormatter, type ValueFormat } from "./axis";
import { vars } from "./Plot";
import { useChartTheme } from "./theme";

export interface GaugeBand {
  /** Upper bound of the band (inclusive), in value units. */
  to: number;
  tone: "gain" | "warning" | "loss" | "accent" | "neutral";
}

export interface GaugeProps {
  value: number;
  min?: number;
  max?: number;
  /** Colour the bar by the band containing the value (e.g. utilisation thresholds). */
  bands?: GaugeBand[];
  target?: number;
  label?: ReactNode;
  format?: ValueFormat;
  currency?: string;
  size?: number;
  /** Caption under the value. */
  caption?: ReactNode;
  className?: string;
}

/**
 * A value on its scale (score, utilisation, savings rate): the figure over a 6px slot, with a tick where each band ends and a
 * taller one at the target. A straight ruler, not a dial.
 */
export function Gauge({ value, min = 0, max = 100, bands, target, label, format = "number", currency, size = 200, caption, className }: GaugeProps) {
  const t = useChartTheme();
  const fmt = valueFormatter(format, currency);
  const at = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min || 1)));
  const band = bands?.find((b) => value <= b.to) ?? bands?.[bands.length - 1];
  return (
    <div className={`ch-gauge${className ? ` ${className}` : ""}`} style={vars({ "--size": `${size}px`, "--k": at(value).toFixed(4) })} data-tone={band?.tone} role="meter" aria-valuemin={min} aria-valuemax={max} aria-valuenow={t.privacy ? min : value} aria-valuetext={t.privacy ? "values hidden" : fmt(value)} aria-label={typeof label === "string" ? label : "Gauge"}>
      {label ? <span className="ch-gauge-label">{label}</span> : null}
      <span className="ch-gauge-value">{t.privacy ? MASK : fmt(value)}</span>
      <span className="ch-gauge-track" aria-hidden="true">
        <span className="ch-gauge-bar" />
        {bands?.slice(0, -1).map((b) => <span key={b.to} className="ch-gauge-tick" style={vars({ "--at": `${at(b.to) * 100}%` })} />)}
        {target !== undefined ? <span className="ch-gauge-tick" data-target="" style={vars({ "--at": `${at(target) * 100}%` })} /> : null}
      </span>
      <span className="ch-gauge-ends">
        <span>{fmt(min)}</span>
        {caption ? <span className="ch-gauge-caption">{caption}</span> : null}
        <span>{fmt(max)}</span>
      </span>
    </div>
  );
}
