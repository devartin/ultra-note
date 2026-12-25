/**
 * The Transactions tab's dialogs, loaded on first use (and prefetched once the list is idle), so the list itself stays
 * small (bundle budget):
 *   - AddDialog: a hand-entered transaction.
 *   - SplitDialog: a transaction's parts across categories (they add up to its total).
 *   - EditDialog (fix1 walk-enc#2): payee, direction and amount, date, account, category and note. A transfer keeps its
 *     two accounts (the other side follows a new amount or day); a split keeps its total (its parts are edited with
 *     Edit split…). Only what changed is sent.
 */
import { Check, Plus, Split, X } from "lucide-react";
import { useState } from "react";
import type { Id } from "@/backend/types";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Tooltip } from "@/ui/Tooltip";
import { dayLabel, fmtMoney, num, todayIso, toMoney } from "../shared/format";
import { Glyph, categoryGlyph } from "../shared/ui";
import { inOrder } from "./CategoryPicker";
import { useLedgerCtx, type Txn, type TxnPatch } from "./ledger";
import { useMoney } from "./MoneyHQ";
import { ReceiptField, type Receipt } from "./Receipts";

/** An amount as the decimal string the money fields hold (two places). */
const dec = (n: number): string => toMoney(n).amount;

export function SplitDialog({ txn, onClose }: { txn: Txn; onClose: () => void }) {
  const l = useLedgerCtx();
  const { reloadOverview } = useMoney();
  const initial = txn.splits.length
    ? txn.splits.map((s) => ({ categoryId: s.categoryId ?? "", amount: dec(Math.abs(s.amount)) }))
    : [
        { categoryId: txn.categoryId ?? "", amount: dec(Math.abs(txn.amount)) },
        { categoryId: "", amount: "0.00" },
      ];
  const [parts, setParts] = useState(initial);
  const sign = txn.amount < 0 ? -1 : 1;
  const total = Math.abs(txn.amount);
  const used = parts.reduce((a, p) => a + num(p.amount), 0);
  const remaining = Math.round((total - used) * 100) / 100;
  const valid = Math.abs(remaining) < 0.005 && parts.every((p) => p.categoryId && num(p.amount) > 0);
  const options = inOrder(l.categories, txn.amount > 0).map((c) => ({ value: c.id, label: c.name, group: c.group, icon: <Glyph name={categoryGlyph(c.name, c.icon)} color={c.color} size={18} /> }));
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Split ${txn.payee}`}
      description={`${fmtMoney(txn.amount)} on ${dayLabel(txn.date, true)}. Each part needs a category; the parts must add up to the total.`}
      size="md"
      footer={
        <>
          {txn.splits.length ? (
            <Button variant="ghost" className="mr-auto" onClick={() => void l.setSplits(txn, []).then(() => { reloadOverview(); onClose(); })}>
              Remove split
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} onClick={() => void l.setSplits(txn, parts.map((p) => ({ categoryId: p.categoryId, amount: sign * num(p.amount) }))).then(() => { reloadOverview(); onClose(); })}>
            Save split
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {parts.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <Select value={p.categoryId || null} onValueChange={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, categoryId: v } : x)))} options={options} searchable placeholder="Category" className="flex-1" aria-label={`Category for part ${i + 1}`} />
            <MoneyField value={p.amount} onChange={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, amount: v ?? "0" } : x)))} wrapperClassName="w-[140px]" aria-label={`Amount for part ${i + 1}`} />
            <IconButton icon={X} size="sm" label="Remove part" disabled={parts.length <= 2} onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))} />
          </div>
        ))}
        <div className="flex items-center gap-2 mt-1">
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setParts((ps) => [...ps, { categoryId: "", amount: dec(Math.max(0, remaining)) }])}>
            Add part
          </Button>
          <span className={cn("ml-auto text-body-sm tabular", Math.abs(remaining) < 0.005 ? "text-secondary" : "text-warning-text")}>
            {Math.abs(remaining) < 0.005 ? (
              <span className="inline-flex items-center gap-1">
                <Check size={14} /> Balanced
              </span>
            ) : remaining > 0 ? (
              `${fmtMoney(remaining)} left to assign`
            ) : (
              `${fmtMoney(-remaining)} over`
            )}
          </span>
          {remaining > 0.005 ? (
            <Tooltip content="Put the remainder on the last part">
              <Button size="xs" variant="soft" onClick={() => setParts((ps) => ps.map((x, j) => (j === ps.length - 1 ? { ...x, amount: dec(num(x.amount) + remaining) } : x)))}>
                Fill
              </Button>
            </Tooltip>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

export function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (t: { payee: string; amount: number; accountId: Id; categoryId: Id | null }) => void }) {
  const l = useLedgerCtx();
  const { reloadOverview } = useMoney();
  const [date, setDate] = useState(todayIso());
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState<string | null>(null);
  const [outflow, setOutflow] = useState(true);
  const accounts = l.accounts.filter((a) => !a.closed);
  const [account, setAccount] = useState<string | null>(accounts.find((a) => a.type === "checking")?.id ?? accounts[0]?.id ?? null);
  const [category, setCategory] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const valid = payee.trim() && amount && num(amount) > 0 && account && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const t = { date, payee: payee.trim(), amount: (outflow ? -1 : 1) * num(amount), accountId: account!, categoryId: category, ...(receipts.length ? { receipts } : {}) };
    const ok = await l.addTxn(t);
    setBusy(false);
    if (!ok) return;
    onAdded(t);
    reloadOverview();
    notify.success("Transaction added");
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Add a transaction"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save} kbd="↵">
            Add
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
        <Segmented block value={outflow ? "out" : "in"} onValueChange={(v) => setOutflow(v === "out")} options={[{ value: "out", label: "Money out" }, { value: "in", label: "Money in" }]} aria-label="Direction" />
        <Input label="Payee" value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Who was it?" autoFocus />
        <div className="grid grid-cols-2 gap-3">
          <MoneyField label="Amount" value={amount} onChange={setAmount} />
          <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <Select label="Account" value={account} onValueChange={setAccount} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
        <Select label="Category" value={category} onValueChange={setCategory} options={inOrder(l.categories, !outflow).map((c) => ({ value: c.id, label: c.name, group: c.group }))} searchable placeholder="Optional" />
        <ReceiptField value={receipts} onChange={setReceipts} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** The category picker's "Uncategorised" choice (no category id). */
const NO_CATEGORY = "__none";

export function EditDialog({ txn, onClose, onSave, onSplit }: { txn: Txn; onClose: () => void; onSave: (p: TxnPatch) => Promise<boolean>; onSplit: () => void }) {
  const l = useLedgerCtx();
  const transfer = !!txn.transferId;
  const split = txn.splits.length > 0;
  const [payee, setPayee] = useState(txn.payee);
  const [amount, setAmount] = useState<string | null>(dec(Math.abs(txn.amount)));
  const [outflow, setOutflow] = useState(txn.amount < 0);
  const [date, setDate] = useState(txn.date);
  const [account, setAccount] = useState<string | null>(txn.accountId);
  const [category, setCategory] = useState<string | null>(txn.categoryId);
  const [memo, setMemo] = useState(txn.memo);
  const [receipts, setReceipts] = useState<Receipt[]>(txn.receipts ?? []);
  const [busy, setBusy] = useState(false);
  const value = (outflow ? -1 : 1) * num(amount ?? "0");
  const valid = !!payee.trim() && !!amount && num(amount) > 0 && !!account && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const patch: TxnPatch = {};
  if (payee.trim() !== txn.payee) patch.payee = payee.trim();
  if (!split && Math.abs(value - txn.amount) >= 0.005) patch.amount = value;
  if (date !== txn.date) patch.date = date;
  if (!transfer && account && account !== txn.accountId) patch.accountId = account;
  if (!transfer && !split && category !== txn.categoryId) patch.categoryId = category;
  if (memo !== txn.memo) patch.memo = memo;
  if (receipts.map((r) => r.assetId).join() !== (txn.receipts ?? []).map((r) => r.assetId).join()) patch.receipts = receipts;
  const changed = Object.keys(patch).length > 0;
  const twin = txn.transferAccountId ? l.acct.get(txn.transferAccountId) : undefined;
  const acctCurrency = account ? l.acct.get(account)?.currency : undefined;
  const save = async () => {
    if (!valid || busy) return;
    if (!changed) return onClose();
    setBusy(true);
    const ok = await onSave(patch);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Edit transaction"
      description={
        transfer
          ? `A transfer ${txn.amount < 0 ? "to" : "from"} ${twin?.name ?? "another account"}: its accounts stay, and the other side follows a new amount or day.`
          : split
            ? `Split across ${txn.splits.length} categories: change the parts with Edit split.`
            : undefined
      }
      size="sm"
      footer={
        <>
          {split ? (
            <Button variant="ghost" className="mr-auto" icon={Split} onClick={onSplit}>
              Edit split…
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid || !changed} loading={busy} onClick={save} kbd="↵">
            Save
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        aria-label="Edit transaction"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Segmented block value={outflow ? "out" : "in"} onValueChange={(v) => setOutflow(v === "out")} options={[{ value: "out", label: "Money out", disabled: transfer || split }, { value: "in", label: "Money in", disabled: transfer || split }]} aria-label="Direction" />
        <Input label="Payee" value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Who was it?" autoFocus invalid={!payee.trim()} />
        <div className="grid grid-cols-2 gap-3">
          <MoneyField label="Amount" value={amount} onChange={setAmount} currency={acctCurrency} disabled={split} />
          <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <Select label="Account" value={account} onValueChange={setAccount} options={l.accounts.filter((a) => !a.closed || a.id === txn.accountId).map((a) => ({ value: a.id, label: a.name }))} disabled={transfer} />
        {transfer || split ? null : <Select label="Category" value={category ?? NO_CATEGORY} onValueChange={(v) => setCategory(v === NO_CATEGORY ? null : v)} options={[{ value: NO_CATEGORY, label: "No category yet" }, ...inOrder(l.categories, !outflow).map((c) => ({ value: c.id, label: c.name, group: c.group }))]} searchable />}
        <Input label="Note" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Optional" />
        <ReceiptField value={receipts} onChange={setReceipts} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** Another name for a payee, on every transaction that has it and on the next imports. */
export function RenameDialog({ from, onClose, onSave }: { from: string; onClose: () => void; onSave: (to: string) => Promise<void> }) {
  const [to, setTo] = useState(from);
  const [busy, setBusy] = useState(false);
  const valid = !!to.trim() && to.trim() !== from;
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    await onSave(to.trim());
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Rename everywhere"
      description={`Every transaction called “${from}” gets the new name, and so do the ones you import later.`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={() => void save()} kbd="↵">
            Rename
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Name" value={to} onChange={(e) => setTo(e.target.value)} autoFocus onFocus={(e) => e.target.select()} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
