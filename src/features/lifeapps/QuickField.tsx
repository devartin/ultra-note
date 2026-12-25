/**
 * The one quick-add field of the life apps: Home's capture field (LOOK.md: a well with an Add key in it), and one line
 * under it that says what Enter will do while you type, and nothing while it is empty. It is read-only while saving
 * (never disabled), so the next item can be typed straight away.
 */
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/ui/Button";
import { Kbd } from "@/ui/Kbd";

export interface QuickFieldProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  label: string;
  busy?: boolean;
  /** The line under the field: a preview of what Enter adds, or null. Its place is kept, so nothing below moves. */
  help: ReactNode;
  /** Whether Enter would add something (shows the Enter key at the end of the help line). */
  ready?: boolean;
  id: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Extra controls in the field, before Add (e.g. how often a habit repeats). */
  aside?: ReactNode;
  /** Tab (without Shift): return `true` when it was used (e.g. to complete a name); focus then stays in the field. */
  onTab?: () => boolean;
  /** Takes the focus as the screen opens, with the caret only: the focus ring waits for the first key or click. */
  land?: boolean;
  /** Down, or Esc in an empty field: to the list below. */
  onLeave?: () => void;
}

export function QuickField({ value, onChange, onSubmit, placeholder, label, busy, help, ready, id, inputRef, aside, onTab, land, onLeave }: QuickFieldProps) {
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  const [landed, setLanded] = useState(!!land);
  // The field takes typing at once: it never waits for the database behind it.
  useEffect(() => {
    if (land) input.current?.focus({ preventScroll: true });
  }, [land, input]);
  const settle = () => landed && setLanded(false);
  return (
    <div className="lo-field">
      <div className="lo-field-well" data-landed={landed ? "" : undefined} onPointerDown={settle}>
        <Plus size={16} aria-hidden className="lo-field-plus" />
        <input
          ref={input}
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
          onBlur={settle}
          onKeyDown={(e) => {
            settle();
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSubmit();
            } else if (e.key === "Escape" && value) {
              e.preventDefault();
              onChange("");
            } else if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && onTab?.()) {
              e.preventDefault();
            } else if (onLeave && (e.key === "ArrowDown" || (e.key === "Escape" && !value))) {
              e.preventDefault();
              onLeave();
            }
          }}
        />
        {aside}
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          onClick={() => {
            if (ready) onSubmit();
            input.current?.focus({ preventScroll: true });
          }}
        >
          Add
        </Button>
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
