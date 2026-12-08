/**
 * Selection summary (Numbers / Excel status bar): Sum, Average and Count of the selected cells, computed by the
 * engine in one pass (`sheet_selection_stats`), spilled values included.
 */
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import { Tooltip } from '@/ui/Tooltip';
import { RollingNumber } from '@/ui/motion/RollingNumber';
import { rectName } from './engine/addr';
import { formatValue } from './engine/numfmt';
import { useGridSelector, type GridController } from './GridController';

interface Summary {
  sum: number | null;
  avg: number | null;
  count: number;
  countA: number;
}

export function StatusBar({ ctrl }: { ctrl: GridController }) {
  useGridSelector(ctrl, (c) => `${c.sheetId}|${c.sel.ranges.map(rectName).join(',')}|${c.dataVersion}|${c.activeStyle.numFmt ?? ''}|${c.sheets.length}`);
  const [sum, setSum] = useState<Summary | null>(null);
  const ranges = ctrl.sel.ranges;
  const key = `${ctrl.sheetId}|${ranges.map(rectName).join(',')}|${ctrl.dataVersion}`;
  const single = ranges.length === 1 && ranges[0].r0 === ranges[0].r1 && ranges[0].c0 === ranges[0].c1;
  const fmt = ctrl.activeStyle.numFmt;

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
  const show = (n: number) => formatValue(n, fmt && !/[ymdhs]/i.test(fmt) ? fmt : Math.abs(n) >= 1000 ? '#,##0.00' : 'General').text.replace(/^-/, '\u2212');
  return (
    <div className="emp-sheet-status" aria-live="polite">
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
        ) : (
          <m.span key="hint" className="emp-status-hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            {ctrl.sheet ? `${ctrl.sheets.length} ${ctrl.sheets.length === 1 ? 'sheet' : 'sheets'}` : ''}
          </m.span>
        )}
      </AnimatePresence>
    </div>
  );
}

export default StatusBar;
