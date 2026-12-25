/** Named ranges of the spreadsheet: rename or remove them (More > Named ranges, the name box, the palette). */
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/backend';
import { notify } from '@/stores/toasts';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { IconButton } from '@/ui/IconButton';
import { Input } from '@/ui/Input';
import { useGridVersion, type GridController } from './GridController';

/** Rename or remove the workbook's named ranges (a rename keeps the reference; formulas using the old name show #NAME?). */
export function NamesDialog({ ctrl, onClose }: { ctrl: GridController; onClose: () => void }) {
  useGridVersion(ctrl);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (from: string, ref: string) => {
    const to = (drafts[from] ?? from).trim();
    if (!to || to === from) return;
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(to)) {
      notify.warning('Names start with a letter and use letters, digits, _ and .');
      return;
    }
    setBusy(true);
    try {
      await api.sheet.namedRangeSet({ workbookId: ctrl.workbookId, name: to, ref });
      await api.sheet.namedRangeSet({ workbookId: ctrl.workbookId, name: from, ref: null });
      await ctrl.refreshMeta();
      setDrafts((d) => {
        const n = { ...d };
        delete n[from];
        return n;
      });
      notify.success(`Renamed “${from}” to “${to}”`, { description: 'Formulas that use the old name show #NAME? until you change them.' });
    } catch (e) {
      notify.fromError(e, 'Couldn’t rename it');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (name: string) => {
    setBusy(true);
    try {
      await api.sheet.namedRangeSet({ workbookId: ctrl.workbookId, name, ref: null });
      await ctrl.refreshMeta();
      notify.success(`Removed “${name}”`);
    } catch (e) {
      notify.fromError(e, 'Couldn’t remove it');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Named ranges" description="A name stands for a cell or range in formulas, such as =Rate*12." size="sm" footer={<Button variant="secondary" onClick={onClose}>Done</Button>}>
      {ctrl.names.length ? (
        <ul className="flex flex-col gap-2">
          {ctrl.names.map((n) => (
            <li key={n.name} className="flex items-center gap-2">
              <Input
                size="sm"
                aria-label={`Name for ${n.ref}`}
                value={drafts[n.name] ?? n.name}
                onChange={(e) => setDrafts((d) => ({ ...d, [n.name]: e.target.value }))}
                onBlur={() => void save(n.name, n.ref)}
                onKeyDown={(e) => e.key === 'Enter' && void save(n.name, n.ref)}
                wrapperClassName="flex-1"
              />
              <span className="emp-namebox-ref emp-names-ref truncate">{n.ref}</span>
              <IconButton size="sm" icon={Trash2} label={`Remove ${n.name}`} disabled={busy} onClick={() => void remove(n.name)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-sm text-tertiary">No names yet. Select some cells, then type a name in the box at the left of the formula bar.</p>
      )}
    </Dialog>
  );
}

export default NamesDialog;
