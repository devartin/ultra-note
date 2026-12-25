/**
 * A reminder that comes while the app is open: what it is (press it to open the thing), Snooze and Done. It takes the place
 * of the desktop's toast, which has the same id. Put aside, it waits on Today (today/TodayNotice.tsx).
 */
import { BellRing } from 'lucide-react';
import { api } from '@/backend';
import type { Id, Reminder } from '@/backend/types';
import { notify } from '@/stores/toasts';
import { haptic } from '../native';
import { done, openReminded, rules, snooze } from './remind';
import './ph-calendar.css';

const DAY = 86_400_000;

async function find(id: Id): Promise<Reminder | undefined> {
  const now = Date.now();
  return (await api.reminder.list({ from: now - 2 * DAY, to: now + DAY })).find((r) => r.id === id);
}

export async function showBanner({ id, text }: { id: Id; text: string }): Promise<void> {
  const toast = `reminder:${id}`;
  const act = (run: (r: Reminder) => unknown) => () =>
    void find(id).then(
      (r) => {
        notify.dismiss(toast);
        if (r) run(r);
      },
      (e) => notify.fromError(e, 'Couldn’t open the reminder'),
    );
  // The desktop's toast is put up by the same module; this one comes right after it.
  await rules();
  await Promise.resolve();
  haptic('press');
  notify.info(text || 'Reminder', {
    id: toast,
    icon: <BellRing size={18} strokeWidth={1.75} aria-hidden />,
    duration: 30_000,
    title: (
      <button type="button" className="ph-cal-banner" onClick={act((r) => void openReminded(r))}>
        {text || 'Reminder'}
      </button>
    ),
    description: (
      <button type="button" className="ph-cal-banner-snooze" onClick={act((r) => snooze(r.id))}>
        Snooze
      </button>
    ),
    action: { label: 'Done', onClick: act((r) => void done(r)) },
  });
}
