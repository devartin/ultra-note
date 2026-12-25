/** The result of a spreadsheet's own checks: worked out once, shown on the sheet's tab and, when one fails, in the band. */
import { useEffect, useState } from 'react';
import { api, listen } from '@/backend';
import { useGridSelector, type GridController } from './GridController';

/**
 * Whether a Spreadsheet Studio "Checks" sheet (A1 "Check", B1 "Result", one TRUE/FALSE per row below) currently
 * passes, recalculated after every edit; kept in `ctrl.checks` for everyone who shows it. Render once per spreadsheet.
 */
export function ChecksWatcher({ ctrl }: { ctrl: GridController }) {
  useGridSelector(ctrl, (c) => c.sheets.map((s) => `${s.id}${s.name}${s.hidden ? 1 : 0}`).join('|'));
  const checks = ctrl.sheets.find((s) => !s.hidden && s.name.trim().toLowerCase() === 'checks');
  // Edits bump `dataVersion`; switching sheets re-checks too (a change made while another sheet was open).
  const version = useGridSelector(ctrl, (c) => (checks ? `${c.dataVersion}|${c.sheetId}` : ''));
  const id = checks?.id;
  const name = checks?.name;
  // Changes that don't come from this grid's own edits (undo elsewhere, another window, an import) count too.
  const [outside, setOutside] = useState(0);
  useEffect(() => {
    if (!id) return;
    return listen('sheet:changed', (e) => {
      if (e.workbookId === ctrl.workbookId) setOutside((n) => n + 1);
    });
  }, [ctrl, id]);
  useEffect(() => {
    const tell = (next: GridController['checks']) => {
      if (ctrl.checks?.id === next?.id && ctrl.checks?.pass === next?.pass) return;
      ctrl.checks = next;
      ctrl.emit();
    };
    if (!id || !name) {
      tell(null);
      return;
    }
    let live = true;
    // Evaluated on the Checks sheet itself (references resolve there).
    const formula = '=IF(AND(A1="Check",B1="Result"),IFERROR(AND(B2:B200),FALSE),"")';
    const t = window.setTimeout(() => {
      api.sheet
        .eval({ workbookId: ctrl.workbookId, sheetId: id, formula })
        .then((r) => {
          if (!live) return;
          const d = String(r.display).toUpperCase();
          tell(d === 'TRUE' || d === 'FALSE' ? { id, pass: d === 'TRUE' } : null);
        })
        .catch(() => live && tell(null));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [ctrl, id, name, version, outside]);
  return null;
}
