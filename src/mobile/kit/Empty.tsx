/**
 * An empty place says what goes there, in one sentence, and offers the one thing that starts it (ALMANAC §3). Also the
 * error state: `title` what happened, `action` Try again.
 */
import type { ReactNode } from 'react';
import { PhoneButton } from './PhoneButton';

export function Empty({ title, body, action }: { title: string; body?: ReactNode; action?: { label: string; onPress(): void } }) {
  return (
    <div className="ph-empty">
      <p className="ph-empty-title">{title}</p>
      {body ? <p className="ph-empty-body">{body}</p> : null}
      {action ? (
        <PhoneButton variant="quiet" onPress={action.onPress}>
          {action.label}
        </PhoneButton>
      ) : null}
    </div>
  );
}

/** Rows that are on their way: hairlines at the height the rows will have. Quiet, no shimmer. */
export function RowsLoading({ count = 6 }: { count?: number }) {
  return (
    <div className="ph-loading" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}
