/**
 * The one quick-add field of the life apps (1.0 VIS-06): it looks and behaves like Home's capture field — a plain
 * bordered input of the same height and radius, what Enter will do written underneath, no button inside. It is
 * read-only while saving (never disabled), so the next item can be typed straight away.
 */
import type { ReactNode, Ref } from "react";
import { Kbd } from "@/ui/Kbd";

export interface QuickFieldProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  label: string;
  busy?: boolean;
  /** The line under the field: a preview of what Enter adds, or a hint. */
  help: ReactNode;
  /** Whether Enter would add something (shows the Enter key at the end of the help line). */
  ready?: boolean;
  id: string;
  inputRef?: Ref<HTMLInputElement>;
  /** Extra controls after the field (e.g. how often a habit repeats). */
  aside?: ReactNode;
  /** Tab (without Shift): return `true` when it was used (e.g. to complete a name); focus then stays in the field. */
  onTab?: () => boolean;
}

export function QuickField({ value, onChange, onSubmit, placeholder, label, busy, help, ready, id, inputRef, aside, onTab }: QuickFieldProps) {
  return (
    <div className="lo-field">
      <div className="lo-field-row">
        <input
          ref={inputRef}
          className="lo-field-input"
          value={value}
          readOnly={busy}
          aria-busy={busy || undefined}
          placeholder={placeholder}
          aria-label={label}
          aria-describedby={`${id}-help`}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSubmit();
            } else if (e.key === "Escape" && value) {
              e.preventDefault();
              onChange("");
            } else if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && onTab?.()) {
              e.preventDefault();
            }
          }}
        />
        {aside}
      </div>
      <p id={`${id}-help`} className="lo-field-help" aria-live="polite">
        {help}
        {ready ? (
          <span className="lo-field-enter">
            <Kbd keys="enter" size="xs" />
          </span>
        ) : null}
      </p>
    </div>
  );
}
