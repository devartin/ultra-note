/** Text that grows with what is in it, so nothing is ever cut or scrolls inside a sheet: a title, notes. */
import { useLayoutEffect, useRef } from 'react';

export interface GrowingProps {
  /** Said to a screen reader, and shown while it is empty. */
  label: string;
  value: string;
  onChange(v: string): void;
  onBlur?(): void;
  autoFocus?: boolean;
  /** One line of meaning (a title): Return finishes instead of starting a new line. */
  enterDone?: boolean;
  placeholder?: string;
  className?: string;
}

export function Growing({ label, value, onChange, onBlur, autoFocus, enterDone, placeholder = label, className }: GrowingProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={className}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      autoFocus={autoFocus}
      maxLength={enterDone ? 1024 : undefined}
      enterKeyHint={enterDone ? 'done' : undefined}
      autoCapitalize="sentences"
      onBlur={onBlur}
      onChange={(e) => onChange(enterDone ? e.target.value.replace(/\n/g, ' ') : e.target.value)}
      onKeyDown={(e) => {
        if (!enterDone || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}
