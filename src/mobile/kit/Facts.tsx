/**
 * What a detail sheet shows and what it only offers (calm plan §2): a filled field is there, an empty one is a word.
 *
 *   <Fact label="Email" value="maya@acme.com" onPress={edit} />
 *   <Fact label="Total" value="$48,000" why="Worked out from other details" />
 *   <AddFields items={[{ label: 'Priority', onAdd }, { label: 'Repeat', onAdd }]} />      Add: Priority, Repeat
 */
import type { ReactNode } from 'react';
import { notify } from '@/stores/toasts';

export interface FactProps {
  label: string;
  value: ReactNode;
  /** Edit it, or open what it points to. */
  onPress?(): void;
  /** Why it cannot be changed here, in one line; shown when it is pressed. */
  why?: string;
  /** A control at the right end: a glyph that writes an email or opens a link. */
  trailing?: ReactNode;
}

export function Fact({ label, value, onPress, why, trailing }: FactProps) {
  const inner = (
    <>
      <span className="ph-fact-label">{label}</span>
      <span className="ph-fact-value">{value}</span>
    </>
  );
  const press = onPress ?? (why ? () => notify.info(why, { id: 'ph-why' }) : undefined);
  return (
    <div className="ph-fact">
      {press ? (
        <button type="button" onClick={press}>
          {inner}
        </button>
      ) : (
        <div>{inner}</div>
      )}
      {trailing}
    </div>
  );
}

export function AddFields({ items, lead = 'Add:' }: { items: { label: string; onAdd(): void }[]; lead?: string }) {
  if (!items.length) return null;
  return (
    <p className="ph-add">
      <span>{lead}</span>
      {items.map((it, i) => (
        <button key={it.label} type="button" onClick={it.onAdd} aria-label={`Add ${it.label.toLowerCase()}`}>
          {it.label}
          {i < items.length - 1 ? <span aria-hidden>,</span> : null}
        </button>
      ))}
    </p>
  );
}
