/** Lucide icons at the phone's sizes (LOOK.md §6): 22 px in the bar, 20 px in rows, a 1.75 stroke in the 24 grid. */
import type { ComponentType } from 'react';

export type IconComponent = ComponentType<{ className?: string; size?: number | string; strokeWidth?: number | string; absoluteStrokeWidth?: boolean; 'aria-hidden'?: boolean }>;

export function Icon({ icon: I, size = 20 }: { icon: IconComponent; size?: number }) {
  return <I size={size} strokeWidth={1.75} aria-hidden />;
}
