/** A new habit from anywhere (Today, Habits, Search), and the amount of one. Light: the forms load when they are asked for. */
import { lazy, Suspense } from 'react';
import type { Id } from '@/backend/types';
import { primeKeyboard } from '../kit/keyboard';
import { openSheet } from '../kit/overlays';

const HabitFormSheet = lazy(() => import('./HabitForm').then((m) => ({ default: m.HabitFormSheet })));
const HabitAmountSheet = lazy(() => import('./HabitAmountSheet'));

/** Call it straight from the press: it brings the keyboard up. */
export function addHabit(): void {
  primeKeyboard();
  openSheet((close) => (
    <Suspense fallback={null}>
      <HabitFormSheet onClose={close} />
    </Suspense>
  ));
}

export function openAmount(habitId: Id, day?: string): void {
  openSheet((close) => (
    <Suspense fallback={null}>
      <HabitAmountSheet habitId={habitId} day={day} onClose={close} />
    </Suspense>
  ));
}
