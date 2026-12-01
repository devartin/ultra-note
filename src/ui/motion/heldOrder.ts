/**
 * Held order (1.0 brief §4, register checkboxTick / strikeThrough / rowRemove / rowInsert): a short list whose rows
 * move when the user ticks them (Home's "To do": a completed task goes to the end, or out of the first five).
 *
 * Without it the list re-sorts the moment the refreshed data arrives (about 110–140 ms after the click, in the middle
 * of the 160 ms strike-through), so the row jumps. With it, a row the user just ticked:
 *   1. stays where it was until its tick and strike have drawn (HOLD_MS),
 *   2. then fades and lifts 4 px where it was (LEAVE_MS, the same exit as Tasks' rows),
 *   3. then the list takes the new order: the rows that move glide to their new place (FLIP, GLIDE_MS) and rows that
 *      newly appear (the ticked row at its new place, a row that slid into the first five) fade in and settle 4 px.
 * Only a row the user touched in the last TOUCH_WINDOW_MS is held, and only if its place among the other rows
 * changed; refreshes and first loads never animate. Under reduced motion nothing is held (the new order is instant).
 *
 * `HeldOrder` is the pure part (no DOM, no timers: the caller passes the time), so tests can drive it with a fake
 * clock; `useHeldOrder` (useHeldOrder.ts) adds React state, one timer while a row is held and the WAAPI animations.
 */
import { REGISTER } from "./register";

export interface HeldOrderTimings {
  /** How long a ticked row keeps its place before it leaves (tick + strike, plus a frame). */
  holdMs: number;
  /** The row's exit: fade + 4 px. */
  leaveMs: number;
  /** A touch older than this no longer holds a row. */
  touchWindowMs: number;
}

export const HELD_ORDER_TIMINGS: HeldOrderTimings = {
  holdMs: Math.max(REGISTER.checkboxTick.in, REGISTER.strikeThrough.in) + 20,
  leaveMs: REGISTER.rowRemove.out,
  touchWindowMs: 5_000,
};

interface Pin {
  /** The row's index in the displayed order when it was pinned. */
  index: number;
  leaveAt: number;
  releaseAt: number;
}

export interface Arranged<T> {
  /** The rows to show, in display order. */
  items: T[];
  /** Keys of held rows that are playing their exit now. */
  leaving: ReadonlySet<string>;
  /** Keys of held rows (holding or leaving). */
  held: ReadonlySet<string>;
  /** The next time (same clock as `now`) at which a held row changes phase, or null when nothing is held. */
  next: number | null;
}

export class HeldOrder<T> {
  private shown: string[] = [];
  private readonly touched = new Map<string, number>();
  private readonly pins = new Map<string, Pin>();
  private readonly last = new Map<string, T>();

  constructor(
    private readonly keyOf: (t: T) => string,
    private readonly timings: HeldOrderTimings = HELD_ORDER_TIMINGS,
  ) {}

  /** The user ticked (or unticked) this row. */
  touch(key: string, now: number): void {
    this.touched.set(key, now);
  }

  /** Record the order that was actually displayed (call after each render). */
  commit(keys: readonly string[]): void {
    this.shown = [...keys];
  }

  /** Whether any row is held. */
  get holding(): boolean {
    return this.pins.size > 0;
  }

  /** Held rows whose exit has finished by `now`. */
  due(now: number): string[] {
    return [...this.pins].filter(([, p]) => now >= p.releaseAt).map(([k]) => k);
  }

  /** Let these held rows take their new place. */
  release(keys: readonly string[]): void {
    for (const k of keys) this.pins.delete(k);
  }

  /** The display order for `items` (the data's order) at `now`. */
  arrange(items: readonly T[], now: number): Arranged<T> {
    const { holdMs, leaveMs, touchWindowMs } = this.timings;
    for (const [k, t] of this.touched) if (now - t > touchWindowMs) this.touched.delete(k);
    const keys = items.map(this.keyOf);
    const inData = new Set(keys);
    const inShown = new Set(this.shown);
    for (const [i, item] of items.entries()) this.last.set(keys[i], item);

    // Pin the touched rows whose place among the others changed (earliest touch first, so a row that moved because
    // another one left does not count as moved).
    const order = [...this.touched].sort((a, b) => a[1] - b[1]);
    for (const [key, at] of order) {
      if (this.pins.has(key) || !inShown.has(key)) continue;
      const moved = !inData.has(key) || this.rank(keys, key, inShown) !== this.rank(this.shown, key, inData);
      if (!moved) continue;
      const leaveAt = Math.max(now, at + holdMs);
      this.pins.set(key, { index: this.shown.indexOf(key), leaveAt, releaseAt: leaveAt + leaveMs });
      this.touched.delete(key);
    }

    const out = items.filter((_, i) => !this.pins.has(keys[i]));
    const pinned = [...this.pins].sort((a, b) => a[1].index - b[1].index);
    const leaving = new Set<string>();
    let next: number | null = null;
    for (const [key, pin] of pinned) {
      const at = keys.indexOf(key);
      const item = at >= 0 ? items[at] : this.last.get(key);
      if (item === undefined) continue;
      out.splice(Math.min(pin.index, out.length), 0, item);
      if (now >= pin.leaveAt) leaving.add(key);
      for (const t of [pin.leaveAt, pin.releaseAt]) if (t > now && (next === null || t < next)) next = t;
      if (now >= pin.releaseAt && (next === null || now < next)) next = now;
    }
    for (const k of this.last.keys()) if (!inData.has(k) && !this.pins.has(k)) this.last.delete(k);
    return { items: out, leaving, held: new Set(this.pins.keys()), next };
  }

  /** `key`'s index among the keys of `list` that are also in `other`, leaving held rows out. */
  private rank(list: readonly string[], key: string, other: ReadonlySet<string>): number {
    let i = 0;
    for (const k of list) {
      if (k === key) return i;
      if (other.has(k) && !this.pins.has(k)) i++;
    }
    return -1;
  }
}
