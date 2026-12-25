/**
 * A sheet with one list to pick from: a view, a status, tags, linked records, the sheets of a spreadsheet. One pick
 * closes it; with `many` the ticks stay and it closes by itself when it is dragged away.
 */
import { Check, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { BlockColor } from '@/backend/types';
import { Empty, Icon, MoreRow, PhoneSheet, haptic, type IconComponent } from '../kit';
import './records.css';

export interface Pick<V extends string> {
  value: V;
  label: string;
  /** The option's own colour, as a small mark. */
  color?: BlockColor;
  icon?: IconComponent;
  /** Quiet, at the right. */
  note?: string;
}

export interface PickSheetProps<V extends string> {
  title: string;
  items: readonly Pick<V>[];
  /** What is chosen now. */
  value: readonly V[];
  many?: boolean;
  onPick(v: V, chosen: boolean): void;
  /** The last row: "None", "Clear". */
  clear?: { label: string; onPress(): void };
  /** Search as you type; the caller filters. */
  search?: { value: string; onChange(v: string): void; placeholder: string };
  /** Said when there is nothing in the list. */
  empty?: string;
  footer?: ReactNode;
  onClose(): void;
}

/** More than this and the sheet opens at half height and can be drawn up. */
const TALL = 8;

export function PickSheet<V extends string>({ title, items, value, many, onPick, clear, search, empty, footer, onClose }: PickSheetProps<V>) {
  // The height is chosen once: a list that gets shorter while someone searches must not make the sheet jump.
  const [tall] = useState(() => !!search || items.length + (clear ? 1 : 0) > TALL);
  return (
    <PhoneSheet open onClose={onClose} title={title} area="writing" detents={tall ? ['medium', 'large'] : ['fit']} footer={footer}>
      {search ? <FindField {...search} label={search.placeholder} /> : null}
      <div role={many ? 'group' : 'radiogroup'} aria-label={title}>
        {items.map((it) => {
          const on = value.includes(it.value);
          return (
            <button
              key={it.value}
              type="button"
              role={many ? 'checkbox' : 'radio'}
              aria-checked={on}
              className="ph-rec-pick"
              onClick={() => {
                haptic('tick');
                onPick(it.value, !on);
                if (!many) onClose();
              }}
            >
              {it.color ? <i className="ph-rec-mark" data-color={it.color} aria-hidden /> : it.icon ? <Icon icon={it.icon} /> : null}
              <span className="ph-rec-pick-text">{it.label}</span>
              {it.note ? <em>{it.note}</em> : null}
              {on ? <Check size={18} strokeWidth={2} aria-hidden /> : null}
            </button>
          );
        })}
      </div>
      {!items.length && empty ? <Empty title={empty} /> : null}
      {clear ? (
        <MoreRow
          onPress={() => {
            clear.onPress();
            onClose();
          }}
        >
          {clear.label}
        </MoreRow>
      ) : null}
    </PhoneSheet>
  );
}

/** A search field: cut into the page, 44 pt. */
export function FindField({ value, onChange, placeholder, label, autoFocus, onDone }: { value: string; onChange(v: string): void; placeholder: string; label: string; autoFocus?: boolean; onDone?(): void }) {
  return (
    <div className="ph-rec-find">
      <label>
        <Search size={18} strokeWidth={1.75} aria-hidden />
        <input
          type="search"
          value={value}
          placeholder={placeholder}
          aria-label={label}
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape' && onDone) {
              e.stopPropagation();
              onDone();
            }
          }}
        />
      </label>
      {onDone ? (
        <button type="button" className="ph-text-btn" onClick={onDone}>
          Cancel
        </button>
      ) : null}
    </div>
  );
}
