/**
 * The right end of the foot. While a filter hides rows, how many show (missing rows are the one state nobody should have
 * to guess). With two or more cells selected: Sum, Average and Count, computed by the engine in one pass
 * (`sheet_selection_stats`), spilled values included.
 */
import { regionShown } from './region';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import { Tooltip } from '@/ui/Tooltip';
import { RollingNumber } from '@/ui/motion/RollingNumber';
import { rectName } from './engine/addr';
import { formatValue } from './engine/numfmt';
import { useGridSelector, type GridController } from './GridController';
import { filteredRows, runTool } from './sheetActions';

interface Summary {
  sum: number | null;
  avg: number | null;
  count: number;
  countA: number;
}

const isDates = (fmt: string) => /[ymdhs]/i.test(fmt.replace(/"[^"]*"|\[[^\]]*\]/g, ''));

/** The format the figures take: the active cell's, or, when a whole column or a heading is picked, the first number's. */
function formatOf(ctrl: GridController): string | undefined {
  const own = ctrl.activeStyle.numFmt;
  if (own && !isDates(own)) return own;
  const p = ctrl.primary;
  for (let r = p.r0; r <= Math.min(p.r1, p.r0 + 60); r++) {
    for (let c = p.c0; c <= Math.min(p.c1, p.c0 + 12); c++) {
      const cd = ctrl.cell(r, c);
      const fmt = cd?.k === 1 ? ctrl.style(cd.s).numFmt : undefined;
      if (fmt && !isDates(fmt)) return fmt;
    }
  }
  return undefined;
}

export function StatusBar({ ctrl }: { ctrl: GridController }) {
  useGridSelector(ctrl, (c) => `${c.sheetId}|${c.sel.ranges.map(rectName).join(',')}|${c.dataVersion}|${c.activeStyle.numFmt ?? ''}|${c.filter ? `${c.rows.filteredCount}/${c.filter.rect.r0}-${c.filter.rect.r1}` : ''}`);
  const rows = filteredRows(ctrl);
  const [sum, setSum] = useState<Summary | null>(null);
  const ranges = ctrl.sel.ranges;
  const key = `${ctrl.sheetId}|${ranges.map(rectName).join(',')}|${ctrl.dataVersion}`;
  const single = ranges.length === 1 && ranges[0].r0 === ranges[0].r1 && ranges[0].c0 === ranges[0].c1;
  const fmt = single ? undefined : formatOf(ctrl);

  useEffect(() => {
    if (single || !ctrl.sheetId) {
      setSum(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(async () => {
      try {
        const st = await api.sheet.selectionStats({ sheetId: ctrl.sheetId, rects: ranges.slice(0, 64) });
        if (!live) return;
        setSum({ sum: st.count ? st.sum : null, avg: st.average, count: st.count, countA: st.countA });
      } catch {
        if (live) setSum(null);
      }
    }, 140);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, single]);

  // Display only: a true minus (U+2212) like the grid paints.
  const show = (n: number) => regionShown(formatValue(n, fmt ? fmt : Math.abs(n) >= 1000 ? '#,##0.00' : 'General').text.replace(/^-/, '\u2212'));
  return (
    <div className="emp-sheet-status" aria-live="polite">
      {rows ? (
        <span className="emp-status-rows">
          {`${rows.shown.toLocaleString()} of ${rows.of.toLocaleString()} rows`}
          <button type="button" onClick={() => runTool(ctrl, () => ctrl.clearFilterConditions())}>
            Show all
          </button>
        </span>
      ) : null}
      <AnimatePresence initial={false} mode="popLayout">
        {sum && sum.countA > 0 ? (
          <m.div key="sum" className="emp-status-items" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.16 }}>
            {sum.sum !== null ? (
              <Tooltip content="Sum of the numbers in the selection">
                <span className="emp-status-item">
                  <span>Sum</span>
                  <b><RollingNumber value={sum.sum} format={show} /></b>
                </span>
              </Tooltip>
            ) : null}
            {sum.avg !== null ? (
              <span className="emp-status-item">
                <span>Average</span>
                <b><RollingNumber value={sum.avg} format={show} /></b>
              </span>
            ) : null}
            <span className="emp-status-item">
              <span>Count</span>
              <b><RollingNumber value={sum.countA} format={(n) => Math.round(n).toLocaleString()} /></b>
            </span>
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export default StatusBar;
