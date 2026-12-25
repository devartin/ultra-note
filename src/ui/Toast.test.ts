/** How many toasts there are at once: a stack on the computer, one on the iPhone (its Undo must be the last thing done). */
import { beforeEach, expect, test, vi } from 'vitest';

const phone = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/phone', () => ({
  PHONE_PREVIEW: false,
  get isPhone() {
    return phone.on;
  },
}));
const { toast } = await import('./Toast');

beforeEach(() => toast.dismiss());

/** Shows two and answers which of them were taken away by the second. */
function two(first: number): string[] {
  const gone: string[] = [];
  toast('Added', { duration: first, onDismiss: () => gone.push('added') });
  toast('Deleted', { onDismiss: () => gone.push('deleted') });
  return gone;
}

test('on the iPhone a new toast takes the place of the last', () => {
  phone.on = true;
  expect(two(6000)).toEqual(['added']);
});
test('one that waits for an answer stays', () => {
  phone.on = true;
  expect(two(Infinity)).toEqual([]);
});
test('on the computer they stack', () => {
  phone.on = false;
  expect(two(6000)).toEqual([]);
});
