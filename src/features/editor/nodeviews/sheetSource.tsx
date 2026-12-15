/**
 * Choosing a spreadsheet, one of its sheets and a range: shared by the chart / key number sources (`{kind:'sheet',
 * workbookId, range}`, §7.1) and the spreadsheet embed block (`sheetEmbed {workbookId, sheetId, range}`). The picker
 * names the spreadsheet; the range starts as the sheet's used range (walk-plain#12, SH-31).
 */
import { Sheet as SheetIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '@/backend';
import type { Id, SheetMeta } from '@/backend/types';
import { isBoxRange, usedRange, visibleSheets, type SheetPick } from '../lib/sheetRange';
import { cn } from '@/lib/cn';
import { usePageMeta } from '../lib/pageInfo';
import { PagePicker } from '../menus/PagePicker';

export { isBoxRange, pickRange, resolveRange, usedRange, visibleSheets, type SheetPick } from '../lib/sheetRange';

const sheetsCache = new Map<Id, Promise<SheetMeta[]>>();
/** A spreadsheet's sheets (cached for the life of the page; a failed load is retried next time). */
export function loadSheets(workbookId: Id, fresh = false): Promise<SheetMeta[]> {
  let p = fresh ? undefined : sheetsCache.get(workbookId);
  if (!p) {
    p = api.sheet.workbookGet({ id: workbookId }).then((wb) => wb.sheets);
    p.catch(() => sheetsCache.delete(workbookId));
    sheetsCache.set(workbookId, p);
  }
  return p;
}

/**
 * A spreadsheet's sheets, read fresh when it is chosen and again when `version` changes (its edited time: a sheet was
 * added, renamed or removed). What was read stays until the new list arrives.
 */
export function useWorkbookSheets(workbookId: Id | null, version?: number | null): { sheets: SheetMeta[] | null; error: boolean } {
  const [state, setState] = useState<{ id: Id | null; sheets: SheetMeta[] | null; error: boolean }>({ id: null, sheets: null, error: false });
  useEffect(() => {
    if (!workbookId) return;
    let live = true;
    // Fresh each time a spreadsheet is chosen: its used range may have grown since it was last read.
    loadSheets(workbookId, true)
      .then((sheets) => live && setState({ id: workbookId, sheets, error: false }))
      .catch(() => live && setState({ id: workbookId, sheets: null, error: true }));
    return () => {
      live = false;
    };
  }, [workbookId, version]);
  if (!workbookId || state.id !== workbookId) return { sheets: null, error: false };
  return { sheets: state.sheets, error: state.error };
}

/**
 * Spreadsheet (picker), Sheet and Range fields. `fill: 'used'` writes the sheet's used range into the field (charts
 * read a fixed range); `fill: 'whole'` leaves it empty, which shows the whole sheet as it grows (embeds), with the used
 * range as the placeholder. The Sheet field names the sheet even when there is only one (a list when there are
 * several), so a person fixing a block whose sheet is gone sees which sheet it will show.
 */
export function SheetPickFields({
  value,
  onChange,
  fill,
  autoFocus,
  onPicking,
}: {
  value: SheetPick;
  onChange: (v: SheetPick) => void;
  fill: 'used' | 'whole';
  /**
   * Where focus goes when the fields appear: the range field (`true`: the embed settings open for a chosen
   * spreadsheet), the Sheet field ('sheet': "Choose a sheet" on a block whose sheet is gone) or the spreadsheet
   * picker ('book': "Change source").
   */
  autoFocus?: boolean | 'sheet' | 'book';
  /** The spreadsheet picker opened or closed (a popover holding these fields stays open under it). */
  onPicking?: (open: boolean) => void;
}) {
  // Also a spreadsheet in Trash (the sidebar tree leaves those out): "Change source" on its block names it.
  const meta = usePageMeta(value.workbookId);
  const title = meta?.title;
  const trashed = !!meta?.deletedAt;
  const bookRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLSelectElement>(null);
  const rangeRef = useRef<HTMLInputElement>(null);
  const focused = useRef(false);
  /** The spreadsheet picker just closed: focus goes on to the range (a spreadsheet was chosen) or back to the picker. */
  const refocus = useRef<'range' | 'book' | null>(null);
  const [picker, setPickerState] = useState<DOMRect | null>(null);
  const setPicker = (r: DOMRect | null) => {
    setPickerState(r);
    onPicking?.(!!r);
  };
  const { sheets, error } = useWorkbookSheets(value.workbookId);
  const list = sheets ? visibleSheets(sheets) : [];
  // The same rule (and words) wherever a range is typed: a box like A1:D20, or nothing for the default.
  const badRange = !!value.range.trim() && !isBoxRange(value.range);
  const errorId = useId();
  const sheet = list.find((s) => s.id === value.sheetId) ?? list[0];
  // A spreadsheet that is still there (also in Trash): its sheet and range can be chosen.
  const book = value.workbookId && meta !== null ? value.workbookId : null;

  // A newly chosen spreadsheet or sheet: point at its data unless the person typed a range of their own.
  useEffect(() => {
    if (!sheets) return;
    const want = value.sheetName?.toLowerCase();
    // The chosen sheet by id (it follows a rename), else by name, else (it is gone) the first sheet to choose from.
    const cur = (value.sheetId ? sheets.find((s) => s.id === value.sheetId) : undefined) ?? (want ? sheets.find((s) => s.name.toLowerCase() === want) : undefined) ?? visibleSheets(sheets)[0];
    if (!cur) return;
    const used = usedRange(cur);
    const range = value.touched ? value.range : fill === 'used' ? used : '';
    const other = cur.id !== visibleSheets(sheets)[0]?.id;
    if (cur.id !== value.sheetId || cur.name !== value.sheetName || other !== !!value.other || used !== value.used || range !== value.range) onChange({ ...value, sheetId: cur.id, sheetName: cur.name, other, used, range });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheets, value.sheetId]);

  // Focus once, where the action that opened the fields points (the button that opened them is gone, so focus would
  // otherwise fall to the page): the spreadsheet picker at once, the Sheet list when the sheets are read.
  useEffect(() => {
    if (focused.current || !autoFocus || autoFocus === true) return;
    const target = autoFocus === 'sheet' && (sheets || error) ? (sheetRef.current ?? rangeRef.current ?? bookRef.current) : autoFocus === 'book' ? bookRef.current : null;
    if (!target) return;
    focused.current = true;
    target.focus({ preventScroll: true });
  }, [autoFocus, sheets, error]);

  // After the picker (its search field is gone with it): on to the range once the chosen spreadsheet is read, so a
  // keyboard user goes on with Enter; back to the picker button when it was closed without a choice.
  useEffect(() => {
    const want = refocus.current;
    const el = want === 'range' ? rangeRef.current : want === 'book' ? bookRef.current : null;
    if (!el) return;
    refocus.current = null;
    el.focus({ preventScroll: true });
  });

  return (
    <>
      <button ref={bookRef} type="button" className={cn('emp-source-pick', value.workbookId && meta !== null && 'is-set')} onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}>
        <SheetIcon size={15} />
        <span className="truncate">{value.workbookId && meta !== null ? title || (meta ? 'Untitled spreadsheet' : 'Loading…') : 'Choose a spreadsheet…'}</span>
        {trashed ? <span className="ml-auto shrink-0 font-normal text-tertiary">In Trash</span> : null}
      </button>
      {value.workbookId && meta === null ? (
        <div className="emp-source-hint">The spreadsheet this used was deleted. Choose another one.</div>
      ) : trashed ? (
        <div className="emp-source-hint">This spreadsheet is in Trash. Choose another one, or restore it from Trash.</div>
      ) : error ? (
        <div className="emp-source-error">That spreadsheet isn’t available.</div>
      ) : null}
      {book && list.length > 1 ? (
        <label className="emp-source-row">
          <span>Sheet</span>
          <select ref={sheetRef} className="emp-select" value={sheet?.id ?? ''} onChange={(e) => onChange({ ...value, sheetId: e.target.value })}>
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : book && sheet ? (
        <div className="emp-source-row">
          <span>Sheet</span>
          <span className="truncate text-primary" data-sheet-name="">
            {sheet.name}
          </span>
        </div>
      ) : null}
      {book ? (
        <label className="emp-source-row">
          <span>Range</span>
          <input
            ref={rangeRef}
            className="emp-source-input"
            value={value.range}
            onChange={(e) => onChange({ ...value, range: e.target.value, touched: true })}
            placeholder={sheet ? usedRange(sheet) : ''}
            autoFocus={autoFocus === true}
            spellCheck={false}
            aria-label="Range"
            aria-invalid={badRange || undefined}
            aria-describedby={badRange ? errorId : undefined}
          />
        </label>
      ) : null}
      {book && badRange ? (
        <div className="emp-source-error" id={errorId}>
          Use a range like A1:D20, or leave it empty.
        </div>
      ) : book && fill === 'whole' ? (
        <div className="emp-source-hint">Leave the range empty to show the whole sheet.</div>
      ) : null}
      <PagePicker
        open={!!picker}
        anchor={picker}
        title="Spreadsheets"
        kinds={['sheet']}
        placeholder="Search spreadsheets…"
        onClose={() => {
          refocus.current = 'book';
          setPicker(null);
        }}
        onPick={(id) => {
          refocus.current = 'range';
          setPicker(null);
          if (id !== value.workbookId) onChange({ workbookId: id, sheetId: null, sheetName: null, range: '', touched: false });
        }}
      />
    </>
  );
}
