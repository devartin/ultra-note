/** The selected cell or range in words, for screen readers: the grid is painted on a canvas and says nothing itself. */
import { cellShown } from './region';
import { cellName, colName, MAX_COLS, MAX_ROWS } from './engine/addr';
import type { GridController } from './GridController';

export function selectionText(ctrl: Pick<GridController, 'active' | 'primary' | 'activeCell' | 'activeInfo' | 'isLoaded' | 'mergeAt' | 'rowsIn'>): string {
  const { r, c } = ctrl.active;
  const at = cellName(r, c);
  const cd = ctrl.activeCell;
  let cell = at;
  if (ctrl.isLoaded(r, c)) {
    if (!cd || cd.k === 0) cell = `${at}, empty`;
    else if (cd.k === 4) cell = `${at}, error ${cd.d}${ctrl.activeInfo.error ? `, ${ctrl.activeInfo.error}` : ''}`;
    else cell = `${at}, ${cellShown(cd)}${cd.f === 1 ? ', formula' : cd.f === 2 && ctrl.activeInfo.spillOf ? `, from the formula in ${ctrl.activeInfo.spillOf}` : ''}`;
  }
  const p = ctrl.primary;
  const m = ctrl.mergeAt(r, c);
  const one = m ? p.r0 === m.r0 && p.c0 === m.c0 && p.r1 === m.r1 && p.c1 === m.c1 : p.r0 === p.r1 && p.c0 === p.c1;
  if (one) return cell;
  const allRows = p.r0 === 0 && p.r1 >= MAX_ROWS - 1;
  const allCols = p.c0 === 0 && p.c1 >= MAX_COLS - 1;
  if (allRows && allCols) return `The whole sheet, ${cell}`;
  if (allRows) return `${p.c0 === p.c1 ? `Column ${colName(p.c0)}` : `Columns ${colName(p.c0)} to ${colName(p.c1)}`}, ${cell}`;
  if (allCols) return `${p.r0 === p.r1 ? `Row ${p.r0 + 1}` : `Rows ${p.r0 + 1} to ${p.r1 + 1}`}, ${cell}`;
  const n = ctrl.rowsIn(p) * (p.c1 - p.c0 + 1);
  return `${cellName(p.r0, p.c0)} to ${cellName(p.r1, p.c1)}, ${n.toLocaleString('en-US')} cells, ${cell}`;
}
