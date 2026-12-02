/**
 * One grid axis (rows or columns): a default size plus sparse overrides, with O(log n) offset ↔ index lookups.
 * Hidden indices (rows a filter hides) take no space; their own sizes are kept for when they show again.
 */
export class Axis {
  readonly def: number;
  count: number;
  private sizes = new Map<number, number>();
  private hidden = new Set<number>();
  /** The runs last given to `setHidden` (cheap change detection). */
  private hiddenKey = '';
  /** Sorted override indices and prefix sums of (size − def). */
  private idx: number[] = [];
  private prefix: number[] = [];
  private dirty = false;
  /** Bumps whenever sizes or hidden indices change (callers cache geometry against it). */
  rev = 0;

  constructor(def: number, count: number) {
    this.def = def;
    this.count = count;
  }

  set(i: number, size: number | null): void {
    if (size === null || size === this.def) this.sizes.delete(i);
    else this.sizes.set(i, size);
    this.dirty = true;
    this.rev++;
  }

  setMany(entries: [number, number][], range?: [number, number]): void {
    if (range) for (const i of [...this.sizes.keys()]) if (i >= range[0] && i <= range[1]) this.sizes.delete(i);
    for (const [i, s] of entries) {
      if (s === this.def) this.sizes.delete(i);
      else this.sizes.set(i, s);
    }
    this.dirty = true;
    this.rev++;
  }

  clear(): void {
    this.sizes.clear();
    this.dirty = true;
    this.rev++;
  }

  size(i: number): number {
    if (this.hidden.size && this.hidden.has(i)) return 0;
    return this.sizes.get(i) ?? this.def;
  }

  isHidden(i: number): boolean {
    return this.hidden.has(i);
  }

  get hiddenCount(): number {
    return this.hidden.size;
  }

  /** Hides exactly these inclusive runs (a filter's hidden rows); returns whether anything changed. */
  setHidden(runs: readonly (readonly [number, number])[]): boolean {
    const key = runs.map(([a, b]) => `${a}-${b}`).join(',');
    if (key === this.hiddenKey) return false;
    this.hiddenKey = key;
    this.hidden.clear();
    for (const [a, b] of runs) for (let i = Math.max(0, a); i <= b && this.hidden.size < 1_100_000; i++) this.hidden.add(i);
    this.dirty = true;
    this.rev++;
    return true;
  }

  /** The nearest shown index from `i` stepping by `dir` (`i` itself when it shows); `i` when none does. */
  nextShown(i: number, dir: 1 | -1, max: number): number {
    if (!this.hidden.size) return i;
    let j = i;
    while (j >= 0 && j <= max && this.hidden.has(j)) j += dir;
    if (j < 0 || j > max) {
      // Nothing shows that way: the other way, so a move never lands on a hidden row.
      j = i;
      while (j >= 0 && j <= max && this.hidden.has(j)) j -= dir;
      return j < 0 || j > max ? i : j;
    }
    return j;
  }
  hasOverride(i: number): boolean {
    return this.sizes.has(i);
  }

  private build(): void {
    if (!this.dirty) return;
    const keys = this.hidden.size ? new Set([...this.sizes.keys(), ...this.hidden]) : this.sizes.keys();
    this.idx = [...keys].sort((a, b) => a - b);
    this.prefix = [];
    let acc = 0;
    for (const i of this.idx) {
      acc += this.size(i) - this.def;
      this.prefix.push(acc);
    }
    this.dirty = false;
  }

  /** Pixel offset where index i starts. */
  offset(i: number): number {
    this.build();
    // number of overrides with index < i
    let lo = 0;
    let hi = this.idx.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.idx[mid] < i) lo = mid + 1;
      else hi = mid;
    }
    return i * this.def + (lo > 0 ? this.prefix[lo - 1] : 0);
  }

  end(i: number): number {
    return this.offset(i) + this.size(i);
  }

  total(): number {
    return this.offset(this.count);
  }

  /** Index containing pixel offset px (clamped to [0, count − 1]). */
  indexAt(px: number): number {
    if (px <= 0) return 0;
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.offset(mid) <= px) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}
