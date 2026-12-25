import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { formatNumber } from "@/lib/format";
import { editableNumber, parseTypedNumber } from "@/lib/numberInput";
import { evaluateExpression } from "./expression";
import { markUserEdit } from "./motion/RollingNumber";
import { usePrivacy } from "./motion/useReducedEffects";
import { Input, type InputProps } from "./Input";

export interface NumberFieldProps extends Omit<InputProps, "value" | "defaultValue" | "onChange" | "type"> {
  value: number | null;
  /**
   * Fires live on every keystroke with the parsed value (when the text parses and is within min/max; a pending `=`
   * expression waits), and again with the committed value on blur, Enter and steps.
   */
  onChange: (value: number | null) => void;
  /** Fires only on commit (blur, Enter, steps, an evaluated `=` expression): use it for writes that persist. */
  onCommit?: (value: number | null) => void;
  step?: number;
  min?: number;
  max?: number;
  /** Display formatting on blur (locale aware). */
  formatOptions?: Intl.NumberFormatOptions;
  /** Custom display format (overrides formatOptions). */
  format?: (n: number) => string;
  /** Parse display text → number (MoneyField supplies a decimal-safe parser). */
  parse?: (text: string) => number | null;
  prefix?: ReactNode;
  suffix?: ReactNode;
  /** An amount or balance: with Hide numbers on, the field reads "•••••" until it has focus (MoneyField: true). */
  sensitive?: boolean;
  /** Two stacked mini keycaps inside the well's right end; hold to auto-repeat (400ms → 60ms). */
  steppers?: boolean;
}

function clamp(n: number, min?: number, max?: number) {
  if (min !== undefined && n < min) return min;
  if (max !== undefined && n > max) return max;
  return n;
}

const MASK = "•••••";

/**
 * What the input shows. Hide numbers masks a sensitive amount while the field is at rest; focus shows it, because that is
 * the person asking to see or change it. Only the display is masked: parsing, steps and commits use the real text.
 */
export function shownText(text: string, opts: { sensitive?: boolean; hidden: boolean; editing: boolean }): string {
  return opts.sensitive && opts.hidden && !opts.editing && text !== "" ? MASK : text;
}

/**
 * What a mouse press does to a field it just gave the focus to. Typing replaces the amount, so a plain click ends with all of
 * it selected; a dragged selection stays, and the next click puts the caret where it lands.
 */
export function selectsAllOnRelease(sel: { gaveFocus: boolean; start: number | null; end: number | null; length: number }): boolean {
  if (!sel.gaveFocus) return false;
  return sel.start === sel.end || (sel.start === 0 && sel.end === sel.length);
}

const selectAll = (el: HTMLInputElement | null) => el?.setSelectionRange(0, el.value.length);

/**
 * Numeric input (§5.2): right-aligned tabular; ↑/↓ step ±1, Shift ±10, Alt ±0.1; `=` expressions evaluate on blur and
 * show a ghost "= result" for 800ms before committing; raw while editing, locale-formatted on blur.
 *
 * Focus selects the amount, so typing replaces it. Leaving without typing writes nothing, Escape puts back the amount the
 * field had, and text that is not a number leaves the amount as it was.
 */
export function NumberField({
  value,
  onChange,
  onCommit,
  step = 1,
  min,
  max,
  formatOptions = { maximumFractionDigits: 8 },
  format,
  parse = parseTypedNumber,
  onBlur,
  onFocus,
  onKeyDown,
  onMouseDown,
  onMouseUp,
  steppers,
  sensitive,
  ref,
  ...rest
}: NumberFieldProps) {
  const hidden = usePrivacy();
  const fmt = (n: number | null) => (n === null ? "" : format ? format(n) : formatNumber(n, formatOptions));
  const [editing, setEditing] = useState(false);
  /** The text being typed; null shows the formatted value. */
  const [draft, setDraft] = useState<string | null>(null);
  const [ghost, setGhost] = useState<string | null>(null);
  const ghostTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(ghostTimer.current), []);

  const input = useRef<HTMLInputElement | null>(null);
  const setInput = (el: HTMLInputElement | null) => {
    input.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };

  /** Typed since the focus came in: only then does leaving the field write. */
  const typed = useRef(false);
  const atFocus = useRef<number | null>(null);
  // React writes the raw text after the focus, which drops the browser's own select-all: select once it is there.
  const selectNext = useRef(false);
  const gaveFocus = useRef(false);
  useLayoutEffect(() => {
    if (!editing || !selectNext.current) return;
    selectNext.current = false;
    selectAll(input.current);
  }, [editing, draft]);

  const locked = !!(rest.disabled || rest.readOnly);
  const text = draft ?? fmt(value);
  const commit = (n: number | null) => {
    const v = n === null ? null : clamp(n, min, max);
    // The person set this number: totals that follow from it roll (brief §4, RollingNumber).
    if (v !== value) markUserEdit();
    typed.current = false;
    onChange(v);
    onCommit?.(v);
    setDraft(null);
  };

  /** Back to the amount the field had when it got the focus, taking back what was sent while typing. */
  const revert = (shows: string | null) => {
    typed.current = false;
    setDraft(shows);
    if (atFocus.current !== value) onChange(atFocus.current);
  };

  /** The number the next step starts from: `value` lags behind while a key is held. */
  const at = useRef(value);
  const holding = useRef(false);
  if (!holding.current) at.current = editing && draft !== null ? (parse(draft) ?? value) : value;
  const stepBy = (delta: number) => {
    const next = clamp(+((at.current ?? 0) + delta).toPrecision(12), min, max);
    at.current = next;
    if (editing) {
      selectNext.current = true;
      setDraft(editableNumber(next));
    }
    typed.current = false;
    markUserEdit();
    onChange(next);
    onCommit?.(next);
  };

  const repeat = useRef<number | undefined>(undefined);
  const stopRepeat = () => {
    holding.current = false;
    window.clearTimeout(repeat.current);
  };
  useEffect(() => () => window.clearTimeout(repeat.current), []);
  const hold = (dir: 1 | -1) => {
    holding.current = true;
    stepBy(dir * step);
    let delay = 400;
    const tick = () => {
      stepBy(dir * step);
      delay = Math.max(60, delay * 0.7);
      repeat.current = window.setTimeout(tick, delay);
    };
    repeat.current = window.setTimeout(tick, delay);
  };
  const stepperKeys = steppers ? (
    <span className="emp-stepper-keys">
      {([1, -1] as const).map((dir) => (
        <button
          key={dir}
          type="button"
          tabIndex={-1}
          aria-label={dir > 0 ? "Increase" : "Decrease"}
          className="emp-stepper-key slab"
          disabled={locked}
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            hold(dir);
          }}
          onPointerUp={stopRepeat}
          onPointerLeave={stopRepeat}
          onPointerCancel={stopRepeat}
        >
          {dir > 0 ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
        </button>
      ))}
    </span>
  ) : null;

  const shown = shownText(text, { sensitive, hidden, editing });
  const masked = shown !== text;
  // An example amount can be one of the person's own ("2,150.00 last month").
  const placeholder = sensitive && hidden && /\d/.test(rest.placeholder ?? "") ? undefined : rest.placeholder;

  return (
    <Input
      {...rest}
      ref={setInput}
      placeholder={placeholder}
      aria-description={masked ? "Hidden. Focus the field to see it." : rest["aria-description"]}
      trailing={
        stepperKeys || rest.trailing ? (
          <>
            {rest.trailing}
            {stepperKeys}
          </>
        ) : undefined
      }
      inputMode="decimal"
      align="end"
      className={rest.className ?? "tabular"}
      value={shown}
      ghost={masked ? null : ghost}
      onChange={(e) => {
        const t = e.currentTarget.value;
        if (t.includes(MASK)) return; // the mask is never an amount
        typed.current = true;
        selectNext.current = false;
        setDraft(t);
        // Live value: parsed per keystroke so dependent figures update as you type (the reconcile difference). An
        // unfinished `=` expression or text that does not parse (a lone "-") waits for the commit.
        const trimmed = t.trim();
        if (trimmed.startsWith("=")) return;
        if (trimmed === "") return onChange(null);
        const n = parse(trimmed);
        if (n === null || (min !== undefined && n < min) || (max !== undefined && n > max)) return;
        if (n !== value) onChange(n);
      }}
      onMouseDown={(e) => {
        gaveFocus.current = document.activeElement !== e.currentTarget;
        onMouseDown?.(e);
      }}
      onMouseUp={(e) => {
        const el = e.currentTarget;
        const all = selectsAllOnRelease({ gaveFocus: gaveFocus.current, start: el.selectionStart, end: el.selectionEnd, length: el.value.length });
        gaveFocus.current = false;
        if (all && !text.startsWith("=")) {
          e.preventDefault(); // the browser's release would put the caret back
          selectAll(el);
        }
        onMouseUp?.(e);
      }}
      onFocus={(e) => {
        setEditing(true);
        typed.current = false;
        atFocus.current = value;
        if (!text.startsWith("=")) {
          selectNext.current = true;
          if (!locked) setDraft(value === null ? "" : editableNumber(value));
        }
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setEditing(false);
        selectNext.current = false;
        const t = text.trim();
        if (t.startsWith("=")) {
          void evaluateExpression(t).then((n) => {
            if (n === null) return; // the expression stays, to be corrected
            setGhost("= " + fmt(n));
            window.clearTimeout(ghostTimer.current);
            ghostTimer.current = window.setTimeout(() => {
              setGhost(null);
              commit(n);
            }, 800);
          });
        } else {
          const n = parse(t);
          if (!typed.current) setDraft(null);
          else if (t !== "" && n === null) revert(null);
          else commit(t === "" ? null : n);
        }
        onBlur?.(e);
      }}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !locked) {
          if (text.trim().startsWith("=")) return;
          e.preventDefault();
          const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
          stepBy((e.key === "ArrowUp" ? 1 : -1) * step * mult);
        } else if (e.key === "Escape" && (typed.current || text.startsWith("="))) {
          selectNext.current = true;
          revert(atFocus.current === null ? "" : editableNumber(atFocus.current));
        } else if (e.key === "Enter") {
          const el = e.currentTarget;
          const form = el.form;
          // Inside a form, Enter would submit before the parent saw the committed value (the commit happens on
          // blur and React hasn't re-rendered yet). Commit first, then submit once the new value has landed.
          if (form && !text.trim().startsWith("=") && !e.defaultPrevented) {
            e.preventDefault();
            el.blur();
            window.setTimeout(() => {
              if (form.isConnected) form.requestSubmit();
            }, 0);
          } else el.blur();
        }
        onKeyDown?.(e);
      }}
    />
  );
}
