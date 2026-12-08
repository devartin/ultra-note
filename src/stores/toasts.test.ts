/** Offline errors: the toast's title says "Offline mode is on" once; the description is what follows it. */
import { describe, expect, test, vi } from 'vitest';
import { BackendError } from '@/backend/errors';

const shown: { title: string; description?: string }[] = [];
vi.mock('@/ui/Toast', () => {
  const push = (title: string, o: { description?: string } = {}) => (shown.push({ title, description: o.description }), 'id');
  return { toast: Object.assign(push, { info: push, success: push, warning: push, error: push, dismiss: () => undefined, clipboard: () => 'id' }) };
});

describe('notify.fromError for OFFLINE', () => {
  test('Rust and mock wording: the title is not repeated in the description', async () => {
    const { notify } = await import('./toasts');
    notify.fromError(new BackendError('OFFLINE', 'Offline mode is on, so nothing was sent. You can turn it off in Settings, Privacy & security.'));
    expect(shown.pop()).toEqual({ title: 'Offline mode is on', description: 'Nothing was sent. You can turn it off in Settings, Privacy & security.' });
  });
  test('a bare "Offline mode is on" still says where to turn it off', async () => {
    const { notify } = await import('./toasts');
    notify.fromError(new BackendError('OFFLINE', 'Offline mode is on'));
    expect(shown.pop()).toEqual({ title: 'Offline mode is on', description: 'You can turn it off in Settings, Privacy & security.' });
  });
});
