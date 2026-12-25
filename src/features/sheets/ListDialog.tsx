/** Dropdown list: the choices the selected cells take, written down one per line or read from cells. */
import { useEffect, useMemo, useState } from 'react';
import type { Rect, SheetList } from '@/backend/types';
import { api } from '@/backend';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Dialog } from '@/ui/Dialog';
import { Input } from '@/ui/Input';
import { Segmented } from '@/ui/Segmented';
import { Textarea } from '@/ui/Textarea';
import { listAt } from './engine/listAt';
import { MAX_COLS, MAX_ROWS, rectName } from './engine/addr';
import type { GridController } from './GridController';

type From = 'words' | 'cells';

/** Distinct texts in the selection, in the order they stand (at most 200 of them, from the first 20,000 rows). */
async function valuesIn(ctrl: GridController, rect: Rect): Promise<string[]> {
  const r1 = Math.min(rect.r1, rect.r0 + 19_999, Math.max(rect.r0, ctrl.sheet?.maxRow ?? rect.r0));
  const c1 = Math.min(rect.c1, rect.c0 + 15);
  const res = await api.sheet.getRange({ sheetId: ctrl.sheetId, rect: { ...rect, r1, c1 } });
  const seen = new Map<string, string>();
  for (const d of res.cells.d) {
    const t = d.trim();
    if (t && !seen.has(t.toLowerCase()) && seen.size < 200) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()];
}

export const linesOf = (text: string): string[] => {
  const seen = new Set<string>();
  return text
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
};

export function ListDialog({ ctrl, onClose }: { ctrl: GridController; onClose: () => void }) {
  const rects = useMemo(() => ctrl.sel.ranges.map((r) => ({ ...r })), []); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useMemo<SheetList | undefined>(() => listAt(ctrl.lists, ctrl.active.r, ctrl.active.c), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [from, setFrom] = useState<From>(now?.range ? 'cells' : 'words');
  const [text, setText] = useState(now?.values?.join('\n') ?? '');
  const own = `${ctrl.sheet?.name ?? ''}!`;
  const [range, setRange] = useState((now?.range ?? '').replace(own, '').replace(`'${ctrl.sheet?.name ?? ''}'!`, '').replace(/\$/g, ''));
  const [strict, setStrict] = useState(now?.strict ?? true);
  const [present, setPresent] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void valuesIn(ctrl, rects[0])
      .then((v) => {
        if (!live) return;
        setPresent(v);
        // A column that is filled in already says what its choices are (its heading does not, when it is selected too).
        if (!now) setText((t) => t || (v.length <= 50 && !v.some((x) => x.length > 60) ? v.join('\n') : ''));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ctrl, rects, now]);

  const choices = linesOf(text);
  const known = new Set(choices.map((c) => c.toLowerCase()));
  const outside = from === 'words' && choices.length ? present.filter((v) => !known.has(v.toLowerCase())) : [];
  const ready = from === 'words' ? choices.length > 0 : range.trim() !== '';
  const p = rects[0];
  const cells = rects.length > 1 ? `${rects.length} areas` : p.r1 >= MAX_ROWS - 1 || p.c1 >= MAX_COLS - 1 || p.r0 !== p.r1 || p.c0 !== p.c1 ? rectName(p) : `cell ${rectName(p)}`;

  const save = async (list: Omit<SheetList, 'rect'> | null) => {
    setBusy(true);
    setError(null);
    try {
      await ctrl.setList(rects, list);
      onClose();
    } catch (e) {
      const m = e instanceof Error ? e.message : 'That didn’t work';
      setError(m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? '' : '.'));
      setBusy(false);
    }
  };
  const apply = () => ready && void save(from === 'words' ? { values: choices, strict } : { range: range.trim(), strict });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Dropdown list"
      description={`What ${cells} can hold. Alt and the down arrow open the list in a cell.`}
      size="sm"
      footer={
        <>
          {now ? (
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => void save(null)}>
              Remove the list
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ready || busy} onClick={apply}>
            {now ? 'Save' : 'Add list'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented<From>
          block
          size="sm"
          aria-label="Where the choices come from"
          value={from}
          onValueChange={setFrom}
          options={[
            { value: 'words', label: 'Type the choices' },
            { value: 'cells', label: 'Use cells' },
          ]}
        />
        {from === 'words' ? (
          <Textarea autoFocus aria-label="Choices, one on each line" placeholder={'One on each line, such as\nFood\nRent\nFun'} rows={7} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && apply()} />
        ) : (
          <div className="flex flex-col gap-2">
            <Input autoFocus aria-label="Cells with the choices" placeholder="Such as Lists!A2:A20, or a name" value={range} onChange={(e) => setRange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} />
            <p className="text-body-sm text-tertiary">The list follows those cells: add a choice there and it is offered here.</p>
          </div>
        )}
        <Checkbox checked={strict} onCheckedChange={(v) => setStrict(!!v)} label="Only these choices" />
        {strict && outside.length ? <p className="text-body-sm text-tertiary">{`${outside.length.toLocaleString()} ${outside.length === 1 ? 'value' : 'values'} already here ${outside.length === 1 ? 'is' : 'are'} not in the list (${outside.slice(0, 3).join(', ')}${outside.length > 3 ? ', …' : ''}). ${outside.length === 1 ? 'It stays' : 'They stay'} until somebody changes ${outside.length === 1 ? 'it' : 'them'}.`}</p> : null}
        {error ? (
          <p className="text-body-sm text-late-text" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

export default ListDialog;
