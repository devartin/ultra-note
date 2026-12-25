/**
 * Form fields at the phone's size: 48 pt rows, label at the left, value at the right, native pickers (IPHONE.md §3.1).
 * Text is never under 16 px, or WebKit zooms the page. Put them in a `<Section>`; hairlines come from the rows.
 */
import { ChevronDown, ChevronsUpDown } from 'lucide-react';
import { useId, useState, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { haptic } from '../native';

interface Base {
  label: string;
  /** Said under the field, and announced. */
  error?: string;
  hint?: ReactNode;
  disabled?: boolean;
}

function FieldRow({ id, label, error, hint, children }: Base & { id: string; children: ReactNode }) {
  return (
    <div className="ph-field" data-error={error ? '' : undefined}>
      <label htmlFor={id}>{label}</label>
      <div className="ph-field-control">{children}</div>
      {error || hint ? (
        <p id={`${id}-note`} className="ph-field-note" role={error ? 'alert' : undefined}>
          {error || hint}
        </p>
      ) : null}
    </div>
  );
}

export interface TextFieldProps extends Base {
  value: string;
  onChange(v: string): void;
  placeholder?: string;
  type?: 'text' | 'password' | 'email' | 'url' | 'search';
  /** What the return key says. */
  enter?: HTMLAttributes<HTMLInputElement>['enterKeyHint'];
  onEnter?(): void;
  onBlur?(): void;
  autoFocus?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words';
  autoComplete?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function TextField({ label, error, hint, disabled, value, onChange, placeholder, type = 'text', enter = 'done', onEnter, onBlur, autoFocus, autoCapitalize, autoComplete = 'off', inputRef }: TextFieldProps) {
  const id = useId();
  return (
    <FieldRow id={id} label={label} error={error} hint={hint}>
      <input
        ref={inputRef}
        id={id}
        className="ph-input"
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        autoCapitalize={autoCapitalize ?? (type === 'text' ? 'sentences' : 'none')}
        autoComplete={autoComplete}
        autoCorrect={type === 'text' ? undefined : 'off'}
        spellCheck={type === 'text' ? undefined : false}
        enterKeyHint={enter}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (onEnter) onEnter();
          else e.currentTarget.blur();
        }}
      />
    </FieldRow>
  );
}

const DECIMAL = (() => {
  try {
    return new Intl.NumberFormat().formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ',' ? ',' : '.';
  } catch {
    return '.';
  }
})();

export interface AmountFieldProps extends Base {
  /** A plain decimal string ("12.50"), or "" for nothing yet. */
  value: string;
  onChange(v: string): void;
  /** Shown before the number: "$". */
  symbol?: string;
  /** Digits after the point the currency has. */
  decimals?: number;
  autoFocus?: boolean;
  onEnter?(): void;
  /** The one big number of a sheet, set in the display face, without a label beside it. */
  hero?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

/** An amount on the decimal pad. Takes the region's separator and either one typed or pasted; hands back "12.50". */
export function AmountField({ label, error, hint, disabled, value, onChange, symbol, decimals = 2, autoFocus, onEnter, hero, inputRef }: AmountFieldProps) {
  const id = useId();
  // What was typed stays as typed ("12," on the way to "12,50") until the value changes from outside.
  const [draft, setDraft] = useState<{ text: string; value: string } | null>(null);
  const text = draft && draft.value === value ? draft.text : value.replace('.', DECIMAL);
  const input = (
    <span className="ph-amount">
      {symbol ? <span aria-hidden>{symbol}</span> : null}
      <input
        ref={inputRef}
        id={id}
        className="ph-input"
        inputMode={decimals ? 'decimal' : 'numeric'}
        value={text}
        placeholder={decimals ? `0${DECIMAL}${'0'.repeat(decimals)}` : '0'}
        disabled={disabled}
        autoFocus={autoFocus}
        autoComplete="off"
        enterKeyHint="done"
        aria-label={hero ? label : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        onChange={(e) => {
          const next = parseAmountText(e.target.value, decimals);
          if (!next) return;
          setDraft(next);
          onChange(next.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (onEnter) onEnter();
          else e.currentTarget.blur();
        }}
      />
    </span>
  );
  if (!hero)
    return (
      <FieldRow id={id} label={label} error={error} hint={hint}>
        {input}
      </FieldRow>
    );
  return (
    <div className="ph-amount-hero" data-error={error ? '' : undefined}>
      {input}
      {error || hint ? (
        <p id={`${id}-note`} className="ph-field-note" role={error ? 'alert' : undefined}>
          {error || hint}
        </p>
      ) : null}
    </div>
  );
}

/** "1.234,5" or "1,234.5" → what to show and "1234.5". Null for something that is not a number on its way. */
export function parseAmountText(raw: string, decimals: number, mark: string = DECIMAL): { text: string; value: string } | null {
  let s = raw.replace(/[\s\u00a0\u202f'’$€£¥]/g, '').replace(/^[−–]/, '-');
  if (!/^-?[\d.,]*$/.test(s)) return null;
  const minus = s.startsWith('-') ? '-' : '';
  s = s.slice(minus.length);
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  let whole = s;
  let part: string | null = null;
  if (last >= 0) {
    const sep = s[last];
    const after = s.slice(last + 1);
    const repeats = s.indexOf(sep) !== last;
    const both = s.includes('.') && s.includes(',');
    // One mark before exactly three digits groups thousands, unless it is the region's own decimal mark.
    if (!repeats && (both || sep === mark || after.length !== 3)) {
      whole = s.slice(0, last);
      part = after;
    }
  }
  whole = whole.replace(/[.,]/g, '').replace(/^0+(?=\d)/, '');
  if (part !== null) part = decimals ? part.slice(0, decimals) : null;
  const text = `${minus}${whole}${part !== null ? `${mark}${part}` : ''}`;
  if (!whole && !part) return { text, value: '' };
  return { text, value: `${minus}${whole || '0'}${part ? `.${part}` : ''}` };
}

export function DateField({ label, error, hint, disabled, value, onChange, min, max }: Base & { /** YYYY-MM-DD, or "" */ value: string; onChange(v: string): void; min?: string; max?: string }) {
  const id = useId();
  return (
    <FieldRow id={id} label={label} error={error} hint={hint}>
      <input id={id} className="ph-input" type="date" data-empty={value ? undefined : ''} value={value} min={min} max={max} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </FieldRow>
  );
}

export function TimeField({ label, error, hint, disabled, value, onChange }: Base & { /** HH:MM, or "" */ value: string; onChange(v: string): void }) {
  const id = useId();
  return (
    <FieldRow id={id} label={label} error={error} hint={hint}>
      <input id={id} className="ph-input" type="time" data-empty={value ? undefined : ''} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </FieldRow>
  );
}

export interface SelectOption<V extends string> {
  value: V;
  label: string;
}

export function SelectField<V extends string>({ label, error, hint, disabled, value, onChange, options, placeholder }: Base & { value: V | ''; onChange(v: NoInfer<V>): void; options: readonly SelectOption<NoInfer<V>>[]; placeholder?: string }) {
  const id = useId();
  return (
    <FieldRow id={id} label={label} error={error} hint={hint}>
      <span className="ph-select">
        <select id={id} className="ph-input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as V)}>
          {placeholder && value === '' ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronsUpDown size={14} strokeWidth={1.75} aria-hidden />
      </span>
    </FieldRow>
  );
}

export function SwitchRow({ label, hint, disabled, checked, onChange }: Omit<Base, 'error'> & { checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="ph-switch" data-disabled={disabled ? '' : undefined}>
      <span className="ph-row-text">
        <span>{label}</span>
        {hint ? <span className="ph-row-meta">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          haptic('tick');
          onChange(e.target.checked);
        }}
      />
      <i aria-hidden />
    </label>
  );
}

export interface Chip<V extends string> {
  value: V;
  label: string;
  /** Only when the number needs the person ("2 late"), never for its own sake. */
  count?: number;
}

/**
 * Two to four places side by side in a groove, the chosen one a raised key: the lists of Tasks. `menu` makes the last one a
 * way to more places: it opens them, and takes the name of the one chosen there.
 */
export function Segments<V extends string>({ label, options, value, onChange, menu }: { label: string; options: readonly Chip<NoInfer<V>>[]; value: V | null; onChange(v: NoInfer<V>): void; menu?: { label: string; on: boolean; onPress(): void } }) {
  return (
    <div className="ph-segs" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value && !menu?.on} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>
          {o.count ? <b>{o.count}</b> : null}
        </button>
      ))}
      {menu ? (
        <button type="button" role="radio" aria-checked={menu.on} aria-haspopup="menu" aria-label={menu.on ? `${menu.label}. More lists` : menu.label} onClick={menu.onPress}>
          <span>{menu.label}</span>
          <ChevronDown size={14} strokeWidth={2} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/** One row of choices that scrolls sideways: the lists of Tasks, categories, Task | Note | Expense. */
export function ChipRow<V extends string>({ label, options, value, onChange }: { label: string; options: readonly Chip<NoInfer<V>>[]; value: V | null; onChange(v: NoInfer<V>): void }) {
  return (
    <div className="ph-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className="ph-chip"
          onClick={(e) => {
            e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            onChange(o.value);
          }}
        >
          {o.label}
          {o.count ? <b>{o.count}</b> : null}
        </button>
      ))}
    </div>
  );
}
