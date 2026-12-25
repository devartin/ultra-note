/** A 50 pt button. `ink` is the accent key, one per screen; `quiet` and `danger` are raised neutral; `text` is bare. */
import type { ReactNode } from 'react';
import { Icon, type IconComponent } from './icon';

export interface PhoneButtonProps {
  children: ReactNode;
  onPress?(): void;
  variant?: 'ink' | 'quiet' | 'danger' | 'text';
  icon?: IconComponent;
  disabled?: boolean;
  /** Working on it: the button keeps its size and ignores presses. */
  busy?: boolean;
  /** Full width. Default true for `ink`. */
  wide?: boolean;
  type?: 'button' | 'submit';
  'aria-label'?: string;
}

export function PhoneButton({ children, onPress, variant = 'ink', icon, disabled, busy, wide = variant === 'ink', type = 'button', ...aria }: PhoneButtonProps) {
  return (
    <button
      type={type}
      className="ph-btn"
      data-variant={variant}
      data-wide={wide ? '' : undefined}
      disabled={disabled}
      aria-busy={busy || undefined}
      onClick={busy ? undefined : onPress}
      aria-label={aria['aria-label']}
    >
      {icon ? <Icon icon={icon} size={18} /> : null}
      <span>{children}</span>
    </button>
  );
}
