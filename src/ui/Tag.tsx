import { X } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { fnv1a, type BlockColorName } from "@/lib/hash";
import { renderIcon, type IconComponent } from "./Button";
import { COLOR_CHOICES, sameColor } from "./ColorPicker";

export type TagColor = BlockColorName | "default";

export interface TagProps {
  children: ReactNode;
  color?: TagColor;
  /** Show a remove button (always, or only on hover inside editors). */
  onRemove?: () => void;
  removeOnHover?: boolean;
  className?: string;
  title?: string;
}

/** Tag (LOOK.md §2, §6): 20px, radius 5, a soft tint of the colour the person chose with text of the same hue. */
export function Tag({ children, color = "gray", onRemove, removeOnHover, className, title }: TagProps) {
  const c = color === "default" ? "gray" : color;
  return (
    <span
      className={cn("emp-tag", className)}
      data-removable-hover={onRemove && removeOnHover ? "" : undefined}
      style={{ ["--tag-fg" as string]: `var(--block-${c}-text)`, ["--tag-bg" as string]: `var(--block-${c}-bg)` }}
      title={title}
    >
      <span className="emp-tag-label">{children}</span>
      {onRemove ? (
        <button type="button" className="emp-tag-remove" aria-label="Remove" onClick={onRemove}>
          <X aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

/** Next colour in a seeded rotation for newly created options (§5.3). */
export function nextTagColor(seed: string, existing: readonly TagColor[] = []): BlockColorName {
  const palette = COLOR_CHOICES.filter((c) => c !== "gray");
  const start = fnv1a(seed) % palette.length;
  for (let i = 0; i < palette.length; i++) {
    const c = palette[(start + i) % palette.length];
    if (!existing.some((e) => sameColor(e, c))) return c;
  }
  return palette[(start + existing.length) % palette.length];
}

export interface FilterChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Latched (on). */
  active?: boolean;
  children: ReactNode;
  icon?: IconComponent | ReactNode;
  /** Trailing count (tertiary). */
  count?: number;
}

/**
 * Filter chip: a hairline outline; active = the accent wash, at the same width, so a row of filters never shifts when one
 * is switched on.
 */
export function FilterChip({ active, children, icon, count, className, ...rest }: FilterChipProps) {
  return (
    <button type="button" className={cn("emp-chip slab", className)} aria-pressed={!!active} {...rest}>
      {renderIcon(icon)}
      <span>{children}</span>
      {count !== undefined ? <span className="emp-chip-count tabular">{count}</span> : null}
    </button>
  );
}
