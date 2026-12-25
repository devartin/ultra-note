import type { FinanceGlance } from '@/backend/types';

const EPS = 0.005;

/**
 * Money is spent, but nothing was set aside and nobody was paid: there is no budget to be over, so Today says what was
 * spent, as the Money tab does (`headline`, money/figures.ts). `left + spent` is the budget; what has no category yet may
 * be in `spent` or beside it. The glance itself leaves `left` out in that case and gives only what was `spent`.
 */
export function noBudget(g: Pick<FinanceGlance, 'left' | 'spent' | 'uncategorizedOut'>): boolean {
  if (g.left === undefined) return Number(g.spent ?? 0) >= EPS;
  const left = Number(g.left);
  if (left >= 0) return false;
  const budget = left + Number(g.spent ?? 0);
  return Math.abs(budget) < EPS || Math.abs(budget + Number(g.uncategorizedOut ?? 0)) < EPS;
}
