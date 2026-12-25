/**
 * "Summarize this table": rows by one column, columns by another, and what to show, with the result in view while
 * choosing. Add puts it on a new sheet, made of formulas (engine/summary.ts), as one undo step.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { SheetTableInfo } from '@/backend/types';
import { notify } from '@/stores/toasts';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Select } from '@/ui/Select';
import { formatValue } from './engine/numfmt';
import { figureFormat, firstPlan, gridOf, monthFormat, previewFormulas, summarySheet, type SummaryAxis, type SummaryPlan } from './engine/summary';
import type { GridController } from './GridController';

type Plain = string | number | boolean | null;
interface Preview {
  rows: string[];
  cols: string[];
  /** Totals of the rows, then the figures. The first line is the totals of the columns. */
  lines: string[][];
  moreRows: number;
  moreCols: number;
}

const ROWS = 8;
const COLS = 4;

const axisKey = (a: SummaryAxis | null) => (a ? `${a.col}:${a.by}` : 'none');
const axisOf = (key: string): SummaryAxis | null => {
  if (key === 'none') return null;
  const [col, by] = key.split(':');
  return { col: Number(col), by: by as SummaryAxis['by'] };
};

/** A choice for each column; a date can be taken by month, by year or day by day. */
function axisOptions(t: SheetTableInfo): { value: string; label: string }[] {
  return t.columns.flatMap((c, col) =>
    c.kind === 'empty'
      ? []
      : c.kind === 'date'
        ? [
            { value: `${col}:month`, label: `${c.name}, by month` },
            { value: `${col}:year`, label: `${c.name}, by year` },
            { value: `${col}:value`, label: `${c.name}, each day` },
          ]
        : [{ value: `${col}:value`, label: c.name }],
  );
}

export function SummaryDialog({ ctrl, onClose }: { ctrl: GridController; onClose: () => void }) {
  const [table, setTable] = useState<SheetTableInfo | null>(null);
  const [plan, setPlan] = useState<SummaryPlan | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sheet = useMemo(() => ({ id: ctrl.sheetId, name: ctrl.sheet?.name ?? '' }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const turn = useRef(0);

  useEffect(() => {
    let live = true;
    api.sheet
      .tableAt({ sheetId: sheet.id, rect: ctrl.primary })
      .then((t) => {
        if (!live) return;
        setTable(t);
        setPlan(firstPlan(t));
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Click inside a table to summarize it.'));
    return () => {
      live = false;
    };
  }, [ctrl, sheet]);

  useEffect(() => {
    if (!table || !plan) return;
    const mine = ++turn.current;
    const t = window.setTimeout(() => {
      const f = previewFormulas(table, sheet.name, plan);
      const run = (formula: string | null) => (formula ? api.sheet.eval({ workbookId: ctrl.workbookId, sheetId: sheet.id, formula }).then((r) => gridOf(r.value)) : Promise.resolve(null));
      void Promise.all([run(f.rows), run(f.cols), run(f.grand), run(f.byRow), run(f.byCol), run(f.both)])
        .then(([rows, cols, grand, byRow, byCol, both]) => {
          if (mine !== turn.current) return;
          const fig = figureFormat(table, plan);
          const num = (v: Plain | undefined) => (typeof v === 'number' ? formatValue(v, fig).text : String(v ?? ''));
          const label = (a: SummaryAxis) => (v: Plain) => (typeof v === 'number' ? formatValue(v, a.by === 'month' ? monthFormat : a.by === 'year' ? '0' : table.columns[a.col].numFmt).text : String(v ?? ''));
          const names = (rows ?? []).map((r) => r[0]);
          const across = cols?.[0] ?? [];
          setPreview({
            rows: names.slice(0, ROWS).map(label(plan.rows)),
            cols: plan.cols ? across.slice(0, COLS).map(label(plan.cols)) : [],
            lines: [
              [num(grand?.[0]?.[0]), ...(byCol?.[0] ?? []).slice(0, COLS).map(num)],
              ...names.slice(0, ROWS).map((_, i) => [num(byRow?.[i]?.[0]), ...(both?.[i] ?? []).slice(0, COLS).map(num)]),
            ],
            moreRows: Math.max(0, names.length - ROWS),
            moreCols: Math.max(0, across.length - COLS),
          });
        })
        .catch(() => mine === turn.current && setPreview(null));
    }, 60);
    return () => window.clearTimeout(t);
  }, [table, plan, ctrl, sheet]);

  const add = async () => {
    if (!table || !plan) return;
    setBusy(true);
    try {
      const meta = await api.sheet.add({ workbookId: ctrl.workbookId, name: 'Summary', afterId: sheet.id, content: summarySheet(table, sheet.name, plan) });
      await ctrl.refreshMeta();
      await ctrl.setSheet(meta.id);
      onClose();
    } catch (e) {
      notify.fromError(e, 'Couldn’t add the summary');
      setBusy(false);
    }
  };

  const options = table ? axisOptions(table) : [];
  const numbers = table ? table.columns.flatMap((c, i) => (c.kind === 'number' ? [{ value: String(i), label: c.name }] : [])) : [];
  const set = (p: Partial<SummaryPlan>) => plan && setPlan({ ...plan, ...p });
  const same = !!plan?.cols && axisKey(plan.cols) === axisKey(plan.rows);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Summarize this table"
      description="On a new sheet, made of formulas: it follows the table as it changes."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!plan || busy || same} onClick={() => void add()}>
            Add summary
          </Button>
        </>
      }
    >
      {error ? (
        <p className="text-body-sm text-secondary">{error}</p>
      ) : !table || !plan ? (
        <p className="text-body-sm text-tertiary">Reading the table…</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="emp-sum-form">
            <label className="emp-sum-field">
              <span>A row for each</span>
              <Select size="sm" aria-label="A row for each" value={axisKey(plan.rows)} onValueChange={(v) => set({ rows: axisOf(v)! })} options={options} />
            </label>
            <label className="emp-sum-field">
              <span>A column for each</span>
              <Select size="sm" aria-label="A column for each" value={axisKey(plan.cols)} onValueChange={(v) => set({ cols: axisOf(v) })} options={[{ value: 'none', label: 'No columns' }, ...options.filter((o) => o.value !== axisKey(plan.rows))]} />
            </label>
            <label className="emp-sum-field">
              <span>Show</span>
              <Select<SummaryPlan['show']>
                size="sm"
                aria-label="Show"
                value={plan.show}
                onValueChange={(show) => set({ show, value: show === 'count' ? plan.value : (plan.value ?? Number(numbers[0]?.value ?? 0)) })}
                options={[...(numbers.length ? [{ value: 'sum' as const, label: 'Sum' }, { value: 'average' as const, label: 'Average' }] : []), { value: 'count' as const, label: 'Number of rows' }]}
              />
            </label>
            {plan.show !== 'count' ? (
              <label className="emp-sum-field">
                <span>Of</span>
                <Select size="sm" aria-label="Of" value={String(plan.value ?? '')} onValueChange={(v) => set({ value: Number(v) })} options={numbers} />
              </label>
            ) : null}
          </div>
          {same ? <p className="text-body-sm text-tertiary">Rows and columns are the same. Choose another one for the columns.</p> : null}
          {preview ? (
            <div className="emp-sum-preview" role="region" aria-label="Preview" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{table.columns[plan.rows.col].name}</th>
                    <th scope="col">{plan.show === 'average' ? 'Overall' : 'Total'}</th>
                    {preview.cols.map((c, i) => (
                      <th key={i} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[plan.show === 'average' ? 'Overall' : 'Total', ...preview.rows].map((name, i) => (
                    <tr key={i} data-total={i === 0 ? '' : undefined}>
                      <th scope="row">{name}</th>
                      {preview.lines[i]?.map((v, j) => <td key={j}>{v}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="emp-sum-preview" aria-hidden />
          )}
          {preview && (preview.moreRows || preview.moreCols) ? (
            <p className="text-body-sm text-tertiary">{`And ${[preview.moreRows ? `${preview.moreRows.toLocaleString()} more ${preview.moreRows === 1 ? 'row' : 'rows'}` : '', preview.moreCols ? `${preview.moreCols.toLocaleString()} more ${preview.moreCols === 1 ? 'column' : 'columns'}` : ''].filter(Boolean).join(' and ')} on the sheet.`}</p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

export default SummaryDialog;
