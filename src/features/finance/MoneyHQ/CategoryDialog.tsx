/**
 * A budget category: name, group, monthly target, and the two switches the budget reads (essential, rolls over). Adds one
 * (`finance_category_upsert` without an id) or edits it; deleting asks where its transactions should go.
 */
import { useEffect, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Select } from "@/ui/Select";
import { num } from "../shared/format";
import { amountStr, useLedgerCtx, type Category } from "./ledger";
import { useMoney } from "./MoneyHQ";

const NOWHERE = "__none";

export default function CategoryDialog({ category, group: initialGroup, onClose, onSaved }: { category?: Category; group: string; onClose: () => void; onSaved: () => void }) {
  const { instanceId } = useMoney();
  const l = useLedgerCtx();
  const [name, setName] = useState(category?.name ?? "");
  const [group, setGroup] = useState(category?.group ?? initialGroup);
  const [target, setTarget] = useState<string | null>(category?.target ? amountStr(category.target) : null);
  const [essential, setEssential] = useState(!!category?.essential);
  const [rollover, setRollover] = useState(!!category?.rollover);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const groups = [...new Set(l.categories.map((c) => c.group))];
  const taken = l.categories.some((c) => c.id !== category?.id && c.name.toLowerCase() === name.trim().toLowerCase());
  const valid = !!name.trim() && !taken;
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await api.finance.categoryUpsert({ instanceId, ...(category ? { id: category.id } : {}), name: name.trim(), group, target: num(target) > 0 ? target : null, essential, rollover });
      notify.success(category ? `${name.trim()} updated` : `${name.trim()} added`);
      onSaved();
      onClose();
    } catch (e) {
      notify.fromError(e, category ? "Couldn’t change the category" : "Couldn’t add the category");
    } finally {
      setBusy(false);
    }
  };
  if (removing && category) return <RemoveCategory category={category} onClose={() => setRemoving(false)} onRemoved={() => { onSaved(); onClose(); }} />;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={category ? "Edit category" : "Add a category"}
      size="sm"
      footer={
        <>
          {category ? (
            <Button variant="destructive-ghost" className="mr-auto" onClick={() => setRemoving(true)}>
              Delete…
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save} kbd="↵">
            {category ? "Save" : "Add category"}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pets" autoFocus error={taken ? "You already have a category with this name" : undefined} />
        <div className="grid grid-cols-2 gap-3">
          <Select label="Group" value={group} onValueChange={setGroup} options={groups.map((g) => ({ value: g, label: g }))} />
          <MoneyField label="Target a month" value={target} onChange={setTarget} placeholder="Optional" />
        </div>
        <Checkbox checked={essential} onCheckedChange={(v) => setEssential(v === true)} label="Essential" description="Counts toward the months your emergency fund covers." />
        <Checkbox checked={rollover} onCheckedChange={(v) => setRollover(v === true)} label="Leftover money rolls over" description="For saving up: what is left stays in this category next month." />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function RemoveCategory({ category, onClose, onRemoved }: { category: Category; onClose: () => void; onRemoved: () => void }) {
  const { instanceId } = useMoney();
  const l = useLedgerCtx();
  const [count, setCount] = useState<number | null>(null);
  const [moveTo, setMoveTo] = useState<Id | typeof NOWHERE>(NOWHERE);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.finance.txnsQuery({ instanceId, categoryId: category.id, offset: 0, limit: 0 }).then(
      (r) => live && setCount(r.total),
      () => live && setCount(0),
    );
    return () => {
      live = false;
    };
  }, [instanceId, category.id]);
  const remove = async () => {
    setBusy(true);
    try {
      const res = await api.finance.categoryDelete({ instanceId, id: category.id, ...(moveTo !== NOWHERE ? { moveTo } : {}) });
      onRemoved();
      notify.undo(`${category.name} deleted`, async () => {
        await api.db.rowsRestore({ ids: res.ids });
        for (let i = 0; i < res.moved.length; i += 1000) await api.finance.txnsUpdate({ instanceId, updates: res.moved.slice(i, i + 1000).map((id) => ({ id, categoryId: category.id })) });
        l.reload();
      });
    } catch (e) {
      notify.fromError(e, "Couldn’t delete the category");
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Delete ${category.name}?`}
      description={count === null ? "\u00a0" : count ? `${count.toLocaleString()} ${count === 1 ? "transaction is" : "transactions are"} in this category.` : "No transaction is in this category."}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={count === null} loading={busy} onClick={remove}>
            Delete category
          </Button>
        </>
      }
    >
      {count ? (
        <Select
          label={count === 1 ? "Move it to" : "Move them to"}
          value={moveTo}
          onValueChange={setMoveTo}
          options={[{ value: NOWHERE, label: "No category" }, ...l.categories.filter((c) => c.id !== category.id).map((c) => ({ value: c.id, label: c.name, group: c.group }))]}
          searchable
        />
      ) : null}
    </Dialog>
  );
}
