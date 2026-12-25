import { Check } from "lucide-react";
import type { BlockColorName } from "@/lib/hash";
import type { AccentName } from "@/lib/bootPrefs";
import { ACCENTS } from "@/lib/bootPrefs";
import { Tooltip } from "./Tooltip";

export type BlockColorValue = BlockColorName | "default";
/** What each stored name looks like since LOOK.md §2: nine stored names, seven colours (tokens.css --block-*). */
const NAMES: Record<BlockColorValue, string> = {
  default: "Default", gray: "Slate", brown: "Amber", orange: "Amber", yellow: "Amber", green: "Green", blue: "Blue", purple: "Teal", pink: "Rose", red: "Coral",
};
/** The seven colours a picker offers, each once, under the stored name that stands for it. */
export const COLOR_CHOICES = ["gray", "blue", "purple", "green", "yellow", "red", "pink"] as const satisfies readonly BlockColorName[];
/** The colour a person sees for a stored name ("orange" shows as Amber). */
export const colorName = (c: BlockColorValue): string => NAMES[c];
/** True when two stored names look the same, so a picker can mark the choice for a value stored under an older name. */
export const sameColor = (a: BlockColorValue | null, b: BlockColorValue | null): boolean => a === b || (a !== null && b !== null && NAMES[a] === NAMES[b]);

export interface ColorPickerProps {
  value: BlockColorValue | null;
  onChange: (c: BlockColorValue) => void;
  /** "text" shows a coloured A; "background" a filled swatch; "tag" a filled swatch with tag text colour. */
  mode?: "text" | "background" | "tag";
  label?: string;
  className?: string;
}

/** Block / tag colour picker: the seven content colours (LOOK.md §2). Stored documents reference colours by name only. */
export function ColorPicker({ value, onChange, mode = "text", label, className }: ColorPickerProps) {
  const all: BlockColorValue[] = ["default", ...COLOR_CHOICES];
  return (
    <div className={className}>
      {label ? <div className="emp-menu-header" style={{ padding: "4px 2px 6px" }}>{label}</div> : null}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label ?? "Color"}>
        {all.map((c) => {
          const fg = c === "default" ? "var(--text-primary)" : `var(--block-${c}-text)`;
          const bg = c === "default" ? "var(--bg-surface-1)" : `var(--block-${c}-bg)`;
          const selected = sameColor(value, c);
          return (
            <Tooltip key={c} content={NAMES[c]}>
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={NAMES[c]}
                className="emp-swatch"
                data-selected={selected ? "" : undefined}
                style={mode === "text" ? { color: fg, background: "var(--bg-surface-1)" } : { color: fg, background: bg }}
                onClick={() => onChange(c)}
              >
                {mode === "text" ? "A" : selected ? <Check aria-hidden /> : null}
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

/** The default accent is stored as "graphite" and shown as "Steel". */
const accentLabel = (a: AccentName) => (a === "graphite" ? "Steel" : a[0].toUpperCase() + a.slice(1));

/** Accent swatches (24px) for onboarding and settings. */
export function AccentPicker({ value, onChange }: { value: AccentName; onChange: (a: AccentName) => void }) {
  return (
    <div className="flex gap-2.5" role="radiogroup" aria-label="Accent colour">
      {ACCENTS.map((a) => (
        <Tooltip key={a} content={accentLabel(a)}>
          <button
            type="button"
            role="radio"
            aria-checked={value === a}
            aria-label={accentLabel(a)}
            className="emp-swatch emp-accent-swatch"
            data-selected={value === a ? "" : undefined}
            style={{ background: `var(--accent-swatch-${a})`, color: a === "amber" ? "var(--chart-ink-dark)" : a === "graphite" ? "var(--text-on-inverse)" : "var(--chart-ink-light)" }}
            onClick={() => onChange(a)}
          >
            {value === a ? <Check aria-hidden /> : null}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
