/**
 * Version history of a spreadsheet: the versions by day, one of them to look at, "Save version" with a name and
 * "Restore". The same place, words and look as a document's (editor/page/HistoryDrawer.tsx). A change first keeps what was
 * there, at most once an hour; restoring keeps the sheet as it is now.
 */
import { cellShown } from './region';
import { History, RotateCcw, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/backend';
import type { Id, SheetVersionPreview, VersionMeta } from '@/backend/types';
import { cn } from '@/lib/cn';
import { formatDayLabel, formatTime } from '@/lib/dates';
import { notify } from '@/stores/toasts';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { Segmented } from '@/ui/Segmented';
import { Sheet } from '@/ui/Sheet';
import { Skeleton } from '@/ui/Skeleton';
import { colName } from './engine/addr';
import type { GridController } from './GridController';
import { useDrawnColor } from './useDrawnColor';

const REASON: Record<string, string> = { auto: 'Saved by itself', manual: 'Saved version', pre_restore: 'Before restore', pre_import: 'Before import', pre_lifeapp: 'Before an app change', pre_migration: 'Before an update' };

export function SheetHistory({ ctrl, title, onClose }: { ctrl: GridController; title: string; onClose: () => void }) {
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [selected, setSelected] = useState<Id | null>(null);
  const [tab, setTab] = useState(0);
  const [view, setView] = useState<{ id: Id; at: number; data: SheetVersionPreview } | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<'save' | 'restore' | null>(null);
  const targetId = ctrl.workbookId;

  const reload = async (pick?: Id) => {
    try {
      const list = await api.version.list({ targetId, targetKind: 'workbook' });
      setVersions(list);
      setSelected((s) => pick ?? s ?? list[0]?.id ?? null);
    } catch (e) {
      notify.fromError(e, 'Couldn’t load the history');
      setVersions([]);
    }
  };
  useEffect(() => {
    void (ctrl.edit ? ctrl.commitEdit(null) : Promise.resolve()).finally(() => reload());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    api.sheet
      .versionPreview({ id: selected, sheet: tab })
      .then((data) => live && setView({ id: selected, at: tab, data }))
      .catch((e) => live && notify.fromError(e, 'Couldn’t show that version'));
    return () => {
      live = false;
    };
  }, [selected, tab]);

  const groups = useMemo(() => {
    const out: { day: string; items: VersionMeta[] }[] = [];
    for (const v of versions ?? []) {
      const day = formatDayLabel(v.createdAt);
      const last = out[out.length - 1];
      if (last?.day === day) last.items.push(v);
      else out.push({ day, items: [v] });
    }
    return out;
  }, [versions]);
  const current = versions?.find((v) => v.id === selected);
  const shown = view && view.id === selected && view.at === tab ? view.data : null;

  const save = async () => {
    setBusy('save');
    try {
      const v = await api.version.create({ targetId, targetKind: 'workbook', label: label.trim() });
      setLabel('');
      notify.success('Version saved');
      await reload(v.id);
    } catch (e) {
      notify.fromError(e, 'Couldn’t save a version');
    } finally {
      setBusy(null);
    }
  };
  const restore = async () => {
    if (!current) return;
    setBusy('restore');
    try {
      await api.version.restore({ id: current.id });
      await ctrl.load();
      notify.success(`Restored the version from ${formatDayLabel(current.createdAt)} ${formatTime(current.createdAt)}`, { description: 'The spreadsheet as it was a moment ago is in the history too.' });
      onClose();
    } catch (e) {
      notify.fromError(e, 'Couldn’t restore that version');
      setBusy(null);
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      size="wizard"
      title="Version history"
      description={`Versions of “${title || 'Untitled spreadsheet'}”. Restoring keeps the spreadsheet as it is now, too.`}
      bodyClassName="emp-sheet-history-body"
      footer={
        <div className="emp-sheet-history-foot">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <input className="emp-sheet-history-label" placeholder="Name this version (optional)" aria-label="Name this version" value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} />
            <Button size="sm" variant="secondary" icon={Save} type="submit" loading={busy === 'save'}>
              Save version
            </Button>
          </form>
          {current ? (
            <Button size="sm" variant="primary" icon={RotateCcw} loading={busy === 'restore'} onClick={() => void restore()}>
              Restore this version
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="emp-sheet-history" data-empty={versions && !versions.length ? '' : undefined}>
        <div className="emp-sheet-history-list" role="listbox" aria-label="Versions">
          {versions === null ? (
            Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={44} radius={6} className="mb-1.5" />)
          ) : !versions.length ? (
            <EmptyState icon={History} title="No versions yet" body="Ultranote keeps a version before you change a spreadsheet, at most one an hour, and whenever you save one." />
          ) : (
            groups.map((g) => (
              <div key={g.day} className="emp-sheet-history-day" role="group" aria-label={g.day}>
                <div className="emp-menu-header">{g.day}</div>
                {g.items.map((v) => (
                  <button key={v.id} type="button" role="option" aria-selected={v.id === selected} className={cn('emp-sheet-history-row', v.id === selected && 'is-active')} onClick={() => setSelected(v.id)}>
                    <span>{formatTime(v.createdAt)}</span>
                    <span>{v.label || REASON[v.reason] || 'Version'}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        {versions?.length ? (
          <div className="emp-sheet-history-view">
            {shown ? (
              <>
                {shown.sheets.length > 1 ? <Segmented size="sm" aria-label="Sheet" value={String(shown.sheet)} onValueChange={(v) => setTab(Number(v))} options={shown.sheets.slice(0, 8).map((name, i) => ({ value: String(i), label: name }))} /> : null}
                <Cells data={shown} />
              </>
            ) : (
              <Skeleton height={240} radius={8} />
            )}
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}

/** The top left of the sheet as it was. */
function Cells({ data }: { data: SheetVersionPreview }) {
  const fill = useDrawnColor('fill');
  const text = useDrawnColor('text');
  const { r, c, d, k, s } = data.cells;
  const rows = Math.min(data.rows, 200);
  const cols = Math.min(data.cols, 26);
  const at = new Map(r.map((row, i) => [row * 1000 + c[i], i]));
  if (!rows || !cols) return <p className="text-body-sm text-tertiary">This sheet was empty.</p>;
  return (
    <>
      <div className="emp-sheet-history-cells" tabIndex={0} role="region" aria-label="The sheet as it was">
        <table>
          <thead>
            <tr>
              <th aria-hidden />
              {Array.from({ length: cols }, (_, x) => (
                <th key={x} scope="col">
                  {colName(x)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, y) => (
              <tr key={y}>
                <th scope="row">{y + 1}</th>
                {Array.from({ length: cols }, (_, x) => {
                  const i = at.get(y * 1000 + x);
                  if (i === undefined) return <td key={x} />;
                  const st = data.styles[s[i]] ?? {};
                  const look: Record<string, string | undefined> = { '--fill': st.fill ? fill(st.fill) : undefined, '--ink': st.font?.color ? text(st.font.color) : undefined };
                  return (
                    <td key={x} style={look} data-num={k[i] === 1 ? '' : undefined} data-bold={st.font?.b ? '' : undefined}>
                      {cellShown({ d: d[i], k: k[i] })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.rows > rows || data.cols > cols ? <p className="text-body-sm text-tertiary">{`The first ${rows.toLocaleString()} rows and ${cols} columns. Restoring brings back all of it.`}</p> : null}
    </>
  );
}

export default SheetHistory;
