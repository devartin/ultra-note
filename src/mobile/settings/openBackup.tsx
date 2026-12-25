/**
 * A backup opened from AirDrop, Files or Mail (`phone:open-backup`) goes straight to the bring sheet, whatever is on
 * screen: first run, the lock or the app. Rust holds the file until the page listens.
 */
import { lazy, Suspense, useEffect } from 'react';
import type { FileGrant } from '@/backend/types';
import { native } from '../native';
import { openSheet } from '../kit/overlays';

const BringSheet = lazy(() => import('./BringSheet').then((m) => ({ default: m.BringSheet })));

/** Pass `grant` for a file that is already here; without it the sheet starts by asking for one. */
export function openBring(grant?: FileGrant): void {
  openSheet((close) => (
    <Suspense fallback={null}>
      <BringSheet grant={grant} onClose={close} />
    </Suspense>
  ));
}

/** Every screen that renders a `PhoneHost` calls this once: MobileRoot, MobileLock, MobileOnboarding. */
export function useOpenBackup(): void {
  useEffect(() => native.onOpenBackup(openBring), []);
}
