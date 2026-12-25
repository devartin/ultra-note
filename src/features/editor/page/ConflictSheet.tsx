/**
 * Save conflict (§7.8): the document changed somewhere else while it was being edited here. The person picks a version;
 * the other one goes to the page history (`DocSaver.keepMine` / `takeTheirs`). Closing the sheet decides nothing: the
 * text here stays unsaved until they choose or leave.
 */
import { GitCompareArrows } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { runCommand } from '@/app/commands';
import type { TipTapDoc } from '@/backend/types';
import { formatDayLabel, formatTime } from '@/lib/dates';
import { notify } from '@/stores/toasts';
import { Button } from '@/ui/Button';
import { Sheet } from '@/ui/Sheet';
import { differingLines } from '../lib/docDiff';
import { normaliseDocJson } from '../lib/normalize';
import { sayKeptYours, type DocSaver } from '../useDocSave';

export interface ConflictSheetProps {
  open: boolean;
  saver: DocSaver;
  onOpenChange: (o: boolean) => void;
  /** The other version was chosen: show it. */
  onTheirs: (doc: TipTapDoc) => void;
}

/** Keys typed on while the sheet opens must not choose a version. */
const ARM_MS = 500;

export function ConflictSheet({ open, saver, onOpenChange, onTheirs }: ConflictSheetProps) {
  const [busy, setBusy] = useState<'mine' | 'theirs' | null>(null);
  const [cmp, setCmp] = useState<{ mine: string[]; theirs: string[]; theirsAt: number } | null>(null);
  const openedAt = useRef(0);
  const row = saver.ownerKind === 'row';

  useEffect(() => {
    if (!open) return;
    openedAt.current = performance.now();
    setCmp(null);
    let live = true;
    saver
      .compare()
      .then((c) => live && setCmp({ ...differingLines(c.mine, c.theirs), theirsAt: c.theirsAt }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, saver]);

  const choose = async (which: 'mine' | 'theirs') => {
    if (busy || performance.now() - openedAt.current < ARM_MS) return;
    setBusy(which);
    try {
      if (which === 'mine') {
        const other = await saver.keepMine();
        if (row) sayKeptYours('row', other);
        else notify.success('Kept your version', { description: 'The other version is in page history.', action: { label: 'Open history', onClick: () => void runCommand('page.history') } });
      } else {
        onTheirs(normaliseDocJson(await saver.takeTheirs()));
        if (row) notify.success('Now showing the other version');
        else notify.success('Now showing the other version', { description: 'Your version is in page history.', action: { label: 'Open history', onClick: () => void runCommand('page.history') } });
      }
      onOpenChange(false);
    } catch (e) {
      notify.fromError(e, which === 'mine' ? 'Couldn’t save your version' : 'Couldn’t load the other version');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      dismissible={false}
      title={row ? 'This text changed somewhere else' : 'This page changed somewhere else'}
      description="Another window or an import saved a newer version while you were editing. Choose which one to keep."
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="secondary" loading={busy === 'theirs'} disabled={!!busy} onClick={() => void choose('theirs')}>
            Use the other version
          </Button>
          <Button variant="primary" loading={busy === 'mine'} disabled={!!busy} onClick={() => void choose('mine')}>
            Keep my version
          </Button>
        </div>
      }
    >
      {/* The focus rests here, not on a button: the next space or Enter of the sentence being typed would press it. */}
      <div className="emp-conflict-body" tabIndex={-1} ref={focusOnce}>
        <Version title="Your version" when="Not saved yet" lines={cmp?.mine} />
        <Version title="The other version" when={cmp ? `Saved ${formatDayLabel(cmp.theirsAt)}, ${formatTime(cmp.theirsAt)}` : ''} lines={cmp?.theirs} />
        <div className="emp-conflict">
          <span className="emp-conflict-icon">
            <GitCompareArrows size={22} />
          </span>
          <p>{row ? 'Need something from the other version? Copy it from here first.' : 'Nothing is lost either way: the version you don’t choose stays in the page history, and you can bring it back from there.'}</p>
        </div>
      </div>
    </Sheet>
  );
}

const focusOnce = (el: HTMLDivElement | null) => el?.focus({ preventScroll: true });

function Version({ title, when, lines }: { title: string; when: string; lines?: string[] }) {
  return (
    <section className="emp-conflict-version" aria-label={title}>
      <header>
        <strong>{title}</strong>
        <span>{when}</span>
      </header>
      {lines ? lines.length ? lines.map((l, i) => <p key={i}>{l}</p>) : <p className="is-none">Nothing in this place</p> : <p className="is-none">Loading…</p>}
    </section>
  );
}
