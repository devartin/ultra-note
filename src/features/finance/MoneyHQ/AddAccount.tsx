/**
 * Add an account (`finance_account_create`) or correct one (`finance_account_update`): name, kind and what is in it
 * today, plus APR, credit limit and minimum payment for cards and loans. Adding is used from the Accounts tab, the
 * Overview's first steps and the import wizard's "Import into"; editing opens from an account's name.
 */
import { useState } from "react";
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
import { ACCOUNT_TYPE_LABEL, amountStr, DEBT_TYPES, needsBalance, type Account } from "./ledger";

const TYPES = Object.entries(ACCOUNT_TYPE_LABEL).map(([value, label]) => ({ value, label }));

/** What the balance field holds for an account: the balance, or for a card or loan what is owed. */
export const balanceShown = (a: Pick<Account, "type" | "balance">): string => amountStr(DEBT_TYPES.has(a.type) ? 0 - a.balance : a.balance);

/** Kinds whose spending and income the budget follows, unless the person says otherwise (Rust `account_create`). */
const ON_BUDGET = new Set(["checking", "savings", "cash", "credit_card"]);

interface Props {
  instanceId: Id;
  /** Edit this account instead of adding one. */
  account?: Account;
  onClose: () => void;
  /** After it was added or changed. */
  onCreated?: (id: Id) => void;
  initialType?: string;
  initialName?: string;
}

export default function AddAccount({ instanceId, account, onClose, onCreated, initialType = "checking", initialName = "" }: Props) {
  const [name, setName] = useState(account?.name ?? initialName);
  const [type, setType] = useState(account?.type ?? initialType);
  // Nobody has said what is in it: the sum of its rows is no answer to offer.
  const shown = account && !needsBalance(account) ? balanceShown(account) : null;
  const [balance, setBalance] = useState<string | null>(shown);
  const [apr, setApr] = useState(account?.apr !== null && account?.apr !== undefined ? String(account.apr) : "");
  const [limit, setLimit] = useState<string | null>(account?.limit ? amountStr(account.limit) : null);
  const [minPayment, setMinPayment] = useState<string | null>(account?.minPayment ? amountStr(account.minPayment) : null);
  const [onBudget, setOnBudget] = useState(account?.onBudget ?? ON_BUDGET.has(initialType));
  const [busy, setBusy] = useState(false);
  const debt = DEBT_TYPES.has(type);
  const valid = !!name.trim() && (apr.trim() === "" || Number.isFinite(Number(apr)));

  const add = async () => {
    const { id } = await api.finance.accountCreate({
      instanceId,
      name: name.trim(),
      type,
      onBudget,
      ...(balance !== null && num(balance) !== 0 ? { opening: balance } : {}),
      ...(debt && apr.trim() !== "" ? { apr: Number(apr) } : {}),
      ...(type === "credit_card" && limit !== null ? { limit } : {}),
      ...(debt && minPayment !== null ? { minPayment } : {}),
    });
    notify.success(`${name.trim()} added`);
    return id;
  };
  const change = async (a: Account) => {
    // The balance is sent when it was changed, and when the kind changes what the number means (held or owed).
    const balanceMoved = balance !== null && (shown === null || num(balance) !== num(shown) || debt !== DEBT_TYPES.has(a.type));
    await api.finance.accountUpdate({
      instanceId,
      id: a.id,
      ...(name.trim() !== a.name ? { name: name.trim() } : {}),
      ...(type !== a.type ? { type } : {}),
      ...(balanceMoved ? { balanceToday: balance } : {}),
      ...(debt ? { apr: apr.trim() === "" ? null : Number(apr), minPayment } : {}),
      ...(type === "credit_card" ? { limit } : {}),
      ...(onBudget !== a.onBudget ? { onBudget } : {}),
    });
    notify.success(`${name.trim()} updated`);
    return a.id;
  };
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const id = account ? await change(account) : await add();
      onCreated?.(id);
      onClose();
    } catch (e) {
      notify.fromError(e, account ? "Couldn’t change the account" : "Couldn’t add the account");
    } finally {
      setBusy(false);
    }
  };
  const setClosed = async (a: Account, closed: boolean) => {
    setBusy(true);
    try {
      await api.finance.accountUpdate({ instanceId, id: a.id, closed });
      onCreated?.(a.id);
      onClose();
      notify.undo(closed ? `${a.name} closed` : `${a.name} is open again`, async () => {
        await api.finance.accountUpdate({ instanceId, id: a.id, closed: !closed });
        onCreated?.(a.id);
      }, closed ? { description: "Its transactions stay. It no longer counts in net worth." } : undefined);
    } catch (e) {
      notify.fromError(e, "Couldn’t change the account");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={account ? "Edit account" : "Add an account"}
      description={debt ? "Enter what you owe today." : account ? "Enter what your bank says you have today." : "Enter what is in it today, or leave it empty and import a statement."}
      size="sm"
      footer={
        <>
          {account ? (
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => void setClosed(account, !account.closed)}>
              {account.closed ? "Reopen account" : "Close account"}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save} kbd="↵">
            {account ? "Save" : "Add account"}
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
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Everyday checking" autoFocus={!account} />
        <Select
          label="Kind"
          value={type}
          onValueChange={(v) => {
            setType(v);
            if (!account) setOnBudget(ON_BUDGET.has(v));
          }}
          options={TYPES}
        />
        <MoneyField label={debt ? "You owe today" : "Balance today"} value={balance} onChange={setBalance} currency={account?.currency || undefined} placeholder={account ? undefined : "Optional"} autoFocus={!!account} />
        {debt ? (
          <div className="grid grid-cols-2 gap-3">
            <Input label="APR %" type="number" inputMode="decimal" step="any" value={apr} onChange={(e) => setApr(e.target.value)} placeholder="Optional" />
            <MoneyField label="Minimum payment" value={minPayment} onChange={setMinPayment} placeholder="Optional" />
          </div>
        ) : null}
        {type === "credit_card" ? <MoneyField label="Credit limit" value={limit} onChange={setLimit} placeholder="Optional" /> : null}
        {account ? <Checkbox checked={onBudget} onCheckedChange={(v) => setOnBudget(v === true)} label="Part of my budget" description="Its money can be assigned, and its spending counts in your categories." /> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
