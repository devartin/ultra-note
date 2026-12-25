import type { HTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

/**
 * Text roles (docs/design/LOOK.md §4). One face, seven sizes.
 * 600: hero 40/44 (the one headline figure of a screen) · doctitle, figure 28/36 · title, h1, h2 20/28 · h3, section 15/20
 * 400: doc 16/26 · body, lede 14/20 · ui 13/20 · small 12/16 · mono 13/20; micro is 12/16 at 500.
 * Titles and stand-alone figures use proportional figures; everything else is tabular.
 */
export type TextVariant = "title" | "doctitle" | "hero" | "figure" | "lede" | "h1" | "h2" | "h3" | "section" | "body" | "doc" | "ui" | "small" | "micro" | "mono";

const DEFAULT_TAG: Record<TextVariant, "h1" | "h2" | "h3" | "h4" | "p" | "span" | "code"> = {
  title: "h1",
  doctitle: "h1",
  hero: "p",
  figure: "p",
  lede: "p",
  h1: "h2",
  h2: "h3",
  h3: "h4",
  section: "h3",
  body: "p",
  doc: "p",
  ui: "span",
  small: "span",
  micro: "span",
  mono: "code",
};

export interface TextProps extends HTMLAttributes<HTMLElement> {
  v?: TextVariant;
  /** Element to render; defaults by variant (title → h1, h1 → h2, body → p, small → span …). */
  as?: "h1" | "h2" | "h3" | "h4" | "p" | "span" | "div" | "label" | "code" | "strong";
  /** `now` = late or over (coral); `area` is an alias of primary. */
  tone?: "primary" | "secondary" | "tertiary" | "area" | "now";
  /** Override the variant's weight (on-scale only). */
  weight?: 400 | 500 | 600 | 700;
  /** Tabular figures (on by default app-wide; set to force inside overrides). */
  tabular?: boolean;
  children?: ReactNode;
  ref?: Ref<HTMLElement>;
}

/** The one type primitive: every heading and run of UI text resolves to a role, never to ad-hoc sizes. */
export function Text({ v = "body", as, tone, weight, tabular, className, children, ref, ...rest }: TextProps) {
  const Tag = (as ?? DEFAULT_TAG[v]) as "span";
  return (
    <Tag
      ref={ref as Ref<HTMLSpanElement>}
      className={cn("emp-text", className)}
      data-v={v}
      data-tone={tone && tone !== "primary" ? tone : undefined}
      data-weight={weight ? String(weight) : undefined}
      data-tabular={tabular ? "" : undefined}
      {...rest}
    >
      {children}
    </Tag>
  );
}
