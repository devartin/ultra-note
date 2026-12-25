/**
 * Import CSV / XLSX into this database: pick a file (grant), preview the columns with inferred types, map each
 * column to an existing property / a new property / skip, then run `db_import_csv` with live progress.
 */
import { ArrowRight, FileSpreadsheet } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, hasCode } from '@/backend';
import type { DbImportPreview, FileGrant, Id, Property } from '@/backend/types';
import { useDesktopDrop } from '@/features/shell/ImportDialog';
import { notify } from '@/stores/toasts';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { FileDropZone } from '@/ui/FileDropZone';
import { Progress } from '@/ui/Progress';
import { Select } from '@/ui/Select';
import { useDbView } from './context';
import { TYPE_META } from './engine/schema';
import { TypeIcon } from './properties/meta';
import { reloadSchema, useDbTitle } from './store';

type Phase =
  | { t: 'pick' }
  | { t: 'reading' }
  | { t: 'map'; grant: FileGrant; preview: DbImportPreview }
  | { t: 'running'; done: number; total: number }
  | { t: 'done'; inserted: number; updated: number; unchanged: number; warnings: string[]; jobId: Id }
  | { t: 'error'; message: string };

const keyRank = (p: Property): number => (p.type === 'email' ? 0 : /^(id|key|code|sku|number|nr|no)\b|\bid$/i.test(p.name) ? 1 : p.type === 'title' ? 2 : p.type === 'number' ? 4 : 3);

export function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { schema, databaseId, controller } = useDbView();
  const { title } = useDbTitle(databaseId);
  const [phase, setPhase] = useState<Phase>({ t: 'pick' });
  const [mapping, setMapping] = useState<Record<string, Id | 'new' | 'skip'>>({});
  /** Rows of the file that are here already, by each property that can tell; and the one they are updated by. */
  const [matches, setMatches] = useState<Record<Id, number>>({});
  const [matchBy, setMatchBy] = useState<Id | 'none'>('none');
  const mapped = phase.t === 'map' ? phase.grant.grantId : null;
  useEffect(() => {
    if (!mapped) return;
    let live = true;
    api.db
      .importPreview({ grantId: mapped, match: { databaseId, mapping } })
      .then((p) => {
        if (!live) return;
        const found = p.matches ?? {};
        setMatches(found);
        setMatchBy((by) => (by !== 'none' && !found[by] ? 'none' : by));
      })
      .catch(() => live && setMatches({}));
    return () => {
      live = false;
    };
  }, [mapped, mapping, databaseId]);

  const pick = async () => {
    try {
      const grants = await api.file.pick({ purpose: 'import', filters: [{ name: 'Spreadsheets', extensions: ['csv', 'tsv', 'xlsx', 'xls', 'ods'] }], multiple: false });
      if (grants[0]) await read(grants[0]);
    } catch (e) {
      setPhase({ t: 'error', message: errorMessage(e) || 'Couldn’t read that file' });
    }
  };

  // Files dropped on the dialog from the OS (desktop).
  const zoneRef = useRef<HTMLDivElement>(null);
  useDesktopDrop(zoneRef, open && (phase.t === 'pick' || phase.t === 'error') ? (grants) => void read(grants[0]) : null);

  const read = async (g: FileGrant) => {
    try {
      setPhase({ t: 'reading' });
      const preview = await api.db.importPreview({ grantId: g.grantId });
      const m: Record<string, Id | 'new' | 'skip'> = {};
      preview.columns.forEach((c, i) => {
        const match = schema.properties.find((p) => p.name.toLowerCase() === c.name.toLowerCase()) ?? (i === 0 ? schema.properties.find((p) => p.type === 'title') : undefined);
        m[c.name] = match && match.type !== 'formula' && match.type !== 'rollup' ? match.id : 'new';
      });
      setMapping(m);
      setPhase({ t: 'map', grant: g, preview });
    } catch (e) {
      setPhase({ t: 'error', message: errorMessage(e) || 'Couldn’t read that file' });
    }
  };

  const run = async (grant: FileGrant, total: number) => {
    setPhase({ t: 'running', done: 0, total });
    try {
      const job = await api.db.importCsv({
        grantId: grant.grantId,
        target: { databaseId, mapping, ...(matchBy !== 'none' ? { matchBy } : {}) },
        onEvent: (e) => e.kind === 'progress' && e.total > 0 && setPhase({ t: 'running', done: e.done, total: e.total }),
      });
      const r = await job.result;
      await reloadSchema(databaseId);
      controller.reset();
      // Rust's warnings as worded ("2 values couldn’t be converted and were left empty."), r4-sh-csvwarn.
      const updated = r.updated ?? 0;
      setPhase({ t: 'done', inserted: r.inserted, updated, unchanged: r.unchanged ?? 0, warnings: r.warnings ?? [], jobId: job.jobId });
      notify.success(updated ? `Updated ${updated.toLocaleString()} and added ${r.inserted.toLocaleString()}` : `Imported ${r.inserted} ${r.inserted === 1 ? 'row' : 'rows'}`);
    } catch (e) {
      if (hasCode(e, 'CANCELLED')) return setPhase({ t: 'pick' });
      setPhase({ t: 'error', message: errorMessage(e) || 'The import didn’t finish' });
    }
  };

  const undo = async (importJobId: Id) => {
    try {
      await api.import.undo({ importJobId });
      controller.reset();
      notify.success('Import undone');
      onOpenChange(false);
    } catch (e) {
      notify.fromError(e, 'Couldn’t undo the import');
    }
  };
  // Email, an ID, then the title: what people tell rows apart by.
  const keys = schema.properties
    .filter((p) => matches[p.id])
    .sort((a, b) => keyRank(a) - keyRank(b))
    .slice(0, 6);
  const best = keys[0] ? matches[keys[0].id] : 0;

  const targets = schema.properties.filter((p) => !['formula', 'rollup', 'created_time', 'updated_time', 'unique_id', 'computed', 'relation', 'files', 'secret'].includes(p.type));
  const busy = phase.t === 'running' || phase.t === 'reading';

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      dismissible={!busy}
      size={phase.t === 'map' ? 'lg' : 'md'}
      title={`Import into ${title || 'this database'}`}
      description={phase.t === 'done' ? undefined : 'CSV, Excel or OpenDocument. The file is read on this device, and its formulas are never run.'}
      footer={
        phase.t === 'map' ? (
          <>
            <Button variant="ghost" onClick={() => setPhase({ t: 'pick' })}>
              Back
            </Button>
            <Button variant="primary" onClick={() => void run(phase.grant, phase.preview.rows)} disabled={!Object.values(mapping).some((v) => v !== 'skip')}>
              Import {phase.preview.rows.toLocaleString()} {phase.preview.rows === 1 ? 'row' : 'rows'}
            </Button>
          </>
        ) : phase.t === 'done' ? (
          <>
            {phase.inserted || phase.updated ? (
              <Button variant="ghost" onClick={() => void undo(phase.jobId)}>
                Undo import
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </>
        ) : undefined
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={phase.t} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.16 } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
          {phase.t === 'pick' || phase.t === 'reading' ? (
            <div ref={zoneRef}>
              <FileDropZone title="Drop a CSV or spreadsheet here, or click to choose" hint=".csv, .tsv, .xlsx, .xls or .ods up to 50 MB" onBrowse={() => void pick()} onFiles={() => void pick()} />
            </div>
          ) : phase.t === 'map' ? (
            <div className="edb-import">
              <div className="edb-import-meta">
                <FileSpreadsheet size={16} aria-hidden />
                <span className="font-medium">{phase.grant.displayName}</span>
                <span className="text-tertiary">
                  · {phase.preview.rows.toLocaleString()} {phase.preview.rows === 1 ? 'row' : 'rows'} · {phase.preview.columns.length} {phase.preview.columns.length === 1 ? 'column' : 'columns'}
                  {/* Only when it is not the usual comma: then a wrong guess shows here. */}
                  {phase.preview.delimiter !== 'xlsx' && phase.preview.delimiter !== ',' ? ` · split at each ${phase.preview.delimiter === '\t' ? 'tab' : `“${phase.preview.delimiter}”`}` : ''}
                </span>
              </div>
              <div className="edb-import-grid">
                <div className="edb-import-head">
                  <span>Column</span>
                  <span />
                  <span>Imports into</span>
                  <span>Sample</span>
                </div>
                {phase.preview.columns.map((c) => (
                  <div key={c.name} className="edb-import-row">
                    <span className="truncate font-medium">{c.name}</span>
                    <ArrowRight size={14} className="text-tertiary" aria-hidden />
                    <Select
                      size="sm"
                      searchable
                      value={mapping[c.name] ?? 'skip'}
                      onValueChange={(v) => setMapping((m0) => ({ ...m0, [c.name]: v }))}
                      options={[
                        { value: 'new', label: `New ${TYPE_META[c.inferred === 'title' ? 'text' : c.inferred].label} property`, icon: <TypeIcon type={c.inferred === 'title' ? 'text' : c.inferred} /> },
                        { value: 'skip', label: 'Don’t import' },
                        ...targets.map((p) => ({ value: p.id, label: p.name, icon: <TypeIcon type={p.type} />, group: 'Existing properties' })),
                      ]}
                    />
                    <span className="truncate text-tertiary text-body-sm">{c.sample.filter(Boolean).slice(0, 3).join(' · ') || '—'}</span>
                  </div>
                ))}
              </div>
              {keys.length ? (
                <div className="flex flex-wrap items-center gap-3" data-import-match="">
                  <span className="text-body-sm text-secondary">
                    {best.toLocaleString()} of {phase.preview.rows.toLocaleString()} {best === 1 ? 'is' : 'are'} already here:
                  </span>
                  <Select
                    size="sm"
                    aria-label="Rows that are already here"
                    value={matchBy}
                    onValueChange={(v) => setMatchBy(v)}
                    options={[{ value: 'none', label: 'Add all as new rows' }, ...keys.map((p) => ({ value: p.id, label: `Same ${p.name}: update ${matches[p.id].toLocaleString()}` }))]}
                  />
                </div>
              ) : null}
            </div>
          ) : phase.t === 'running' ? (
            <div className="flex flex-col gap-3 py-6">
              <div className="flex justify-between text-body-sm">
                <span>Importing…</span>
                <span className="tabular-nums text-secondary">
                  {phase.done.toLocaleString()} / {phase.total.toLocaleString()}
                </span>
              </div>
              <Progress value={phase.total ? phase.done / phase.total : 0} indeterminate={!phase.total} />
            </div>
          ) : phase.t === 'done' ? (
            <div className="flex flex-col gap-4 py-6">
              <p className="text-body">
                {phase.updated || phase.unchanged ? (
                  <>
                    Updated <b>{phase.updated.toLocaleString()}</b> {phase.updated === 1 ? 'row' : 'rows'}, added <b>{phase.inserted.toLocaleString()}</b>.{phase.unchanged ? ` ${phase.unchanged.toLocaleString()} had nothing new.` : ''}
                  </>
                ) : (
                  <>
                    Added <b>{phase.inserted.toLocaleString()}</b> {phase.inserted === 1 ? 'row' : 'rows'}.
                  </>
                )}
                {Object.values(mapping).includes('new') ? ' New properties were created for unmatched columns.' : ''}
              </p>
              {phase.warnings.length ? (
                <Banner tone="warning" inline>
                  {phase.warnings.slice(0, 4).join(' · ')}
                </Banner>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="text-loss-text">{phase.message}</div>
              <Button variant="secondary" onClick={() => setPhase({ t: 'pick' })}>
                Try another file
              </Button>
            </div>
          )}
        </m.div>
      </AnimatePresence>
    </Dialog>
  );
}
