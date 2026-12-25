/**
 * One grid axis (rows or columns): a default size plus sparse overrides, with O(log n) offset ↔ index lookups.
 * Hidden indices take no space: rows a filter hides (their own sizes are kept for when they show again), and rows or
 * columns a person hid (stored as size 0). Rows may also have an automatic height that fits their text (`setAuto`);
 * a size someone set wins over it.
 */
export class Axis {
  readonly def: number;
  count: number;
  private sizes = new Map<number, number>();
  /** Hidden by the filter. */
  private filtered = new Set<number>();
  /** Hidden by the person: size 0. */
  private folded = new Set<number>();
  /** Heights worked out from the contents. */
  private auto = new Map<number, number>();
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

  private changed(): void {
    this.dirty = true;
    this.rev++;
  }

  private put(i: number, size: number | null): void {
    // A size someone set stays an override even when it is the default: an automatic height must not replace it.
    if (size === null) this.sizes.delete(i);
    else this.sizes.set(i, size);
    if (size === 0) this.folded.add(i);
    else this.folded.delete(i);
  }

  set(i: number, size: number | null): void {
    this.put(i, size);
    this.changed();
  }

  setMany(entries: [number, number][], range?: [number, number]): void {
    if (range) for (const i of [...this.sizes.keys()]) if (i >= range[0] && i <= range[1]) this.put(i, null);
    for (const [i, s] of entries) this.put(i, s);
    this.changed();
  }

  /** Sets (or with null takes away) the automatic size of some lines; returns whether anything changed. */
  setAuto(entries: Iterable<readonly [number, number | null]>): boolean {
    let any = false;
    for (const [i, s] of entries) {
      const next = s === null || s === this.def ? undefined : s;
      if (this.auto.get(i) === next) continue;
      if (next === undefined) this.auto.delete(i);
      else this.auto.set(i, next);
      any = true;
    }
    if (any) this.changed();
    return any;
  }

  autoEntries(): [number, number][] {
    return [...this.auto];
  }

  clear(): void {
    this.sizes.clear();
    this.folded.clear();
    this.auto.clear();
    this.changed();
  }

  size(i: number): number {
    if (this.filtered.size && this.filtered.has(i)) return 0;
    return this.sizes.get(i) ?? this.auto.get(i) ?? this.def;
  }

  /** Takes no space: the filter or the person hid it. */
  isHidden(i: number): boolean {
    return this.filtered.has(i) || this.folded.has(i);
  }

  /** Hidden by the filter: what a person does to a selection leaves it out. */
  isFiltered(i: number): boolean {
    return this.filtered.has(i);
  }

  /** Hidden by the person ("Hide row"). */
  isFolded(i: number): boolean {
    return this.folded.has(i);
  }

  get hiddenCount(): number {
    return this.filtered.size + this.folded.size;
  }

  get filteredCount(): number {
    return this.filtered.size;
  }

  get foldedCount(): number {
    return this.folded.size;
  }

  /** Hides exactly these inclusive runs (a filter's hidden rows); returns whether anything changed. */
  setHidden(runs: readonly (readonly [number, number])[]): boolean {
    const key = runs.map(([a, b]) => `${a}-${b}`).join(',');
    if (key === this.hiddenKey) return false;
    this.hiddenKey = key;
    this.filtered.clear();
    for (const [a, b] of runs) for (let i = Math.max(0, a); i <= b && this.filtered.size < 1_100_000; i++) this.filtered.add(i);
    this.changed();
    return true;
  }

  /** The nearest shown index from `i` stepping by `dir` (`i` itself when it shows); `i` when none does. */
  nextShown(i: number, dir: 1 | -1, max: number): number {
    if (!this.hiddenCount) return i;
    let j = i;
    while (j >= 0 && j <= max && this.isHidden(j)) j += dir;
    if (j < 0 || j > max) {
      // Nothing shows that way: the other way, so a move never lands on a hidden line.
      j = i;
      while (j >= 0 && j <= max && this.isHidden(j)) j -= dir;
      return j < 0 || j > max ? i : j;
    }
    return j;
  }

  hasOverride(i: number): boolean {
    return this.sizes.has(i);
  }

  private build(): void {
    if (!this.dirty) return;
    const keys = this.filtered.size || this.auto.size ? new Set([...this.sizes.keys(), ...this.auto.keys(), ...this.filtered]) : this.sizes.keys();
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
