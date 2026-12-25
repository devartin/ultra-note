import type { CSSProperties } from "react";

/** Data-driven values reach the stylesheet as custom properties, so the drawing rules stay in charts.css. */
export const vars = (v: Record<`--${string}`, string | number | undefined>): CSSProperties => v as CSSProperties;
