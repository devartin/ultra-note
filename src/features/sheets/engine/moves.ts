/** Cells that move together (cut and paste). Kept apart from the engine: the desktop grid loads `refs.ts` too. */
import type { Rect } from '@/backend/types';

/** The rows of `src` that show, one below the other from `at`. */
export interface CellMove {
  /** Names of the sheet the cells leave and the one they go to. */
  from: string;
  to: string;
  src: Rect;
  at: { row: number; col: number };
  /** Rows a filter hides (inclusive runs): they stay where they are. */
  hidden: readonly (readonly [number, number])[];
}

export const inRuns = (runs: CellMove['hidden'], r: number): boolean => runs.some(([a, b]) => r >= a && r <= b);

/** Hidden rows between `r0` and `r1` (inclusive). */
const hiddenBetween = (runs: CellMove['hidden'], r0: number, r1: number): number => runs.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, r1) - Math.max(a, r0) + 1), 0);

export function movedCell(mv: CellMove, r: number, c: number): { r: number; c: number } | null {
  const { src } = mv;
  if (r < src.r0 || r > src.r1 || c < src.c0 || c > src.c1 || inRuns(mv.hidden, r)) return null;
  return { r: mv.at.row + (r - src.r0) - hiddenBetween(mv.hidden, src.r0, r), c: mv.at.col + (c - src.c0) };
}

/** A block moves with its cells when all of it does, in one piece. */
export function movedRect(mv: CellMove, rect: Rect): Rect | null {
  const a = movedCell(mv, rect.r0, rect.c0);
  const b = movedCell(mv, rect.r1, rect.c1);
  return a && b && b.r - a.r === rect.r1 - rect.r0 ? { r0: a.r, c0: a.c, r1: b.r, c1: b.c } : null;
}
