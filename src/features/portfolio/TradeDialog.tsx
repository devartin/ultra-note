/**
 * Add or edit a trade (`portfolio_trade`): a buy, sale, dividend, or cash moved into or out of an investment account.
 * A new ticker becomes a security (with its asset class); "New account…" opens an investment account of a chosen
 * type (its tax treatment follows: an IRA is tax-deferred, a Roth IRA tax-free), and the first trade without an
 * account opens a taxable "Brokerage". Sale proceeds and dividends stay in the account as cash; a buy spends that cash
 * first and anything beyond it counts as new money added. Lots, holdings and the summary are rebuilt by the backend.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioTradeType } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { fmtMoney, num, todayIso } from "../finance/shared/format";
import { ticker } from "../markets/data";
import { ASSET_CLASS_OPTIONS, guessAssetClass, type BookTxn, type PortfolioBook } from "./data";

type Kind = Extract<PortfolioTradeType, "buy" | "sell" | "dividend" | "deposit" | "withdraw">;

/** Investment account types (`portfolio_account_create.type`); the tax treatment follows from the type. */
export const ACCOUNT_TYPE_OPTIONS = [
  { value: "taxable", label: "Taxable brokerage" },
  { value: "ira", label: "Traditional IRA" },
  { value: "roth_ira", label: "Roth IRA" },
  { value: "401k", label: "401(k)" },
  { value: "403b", label: "403(b)" },
  { value: "hsa", label: "HSA" },
  { value: "529", label: "529 plan" },
  { value: "crypto", label: "Crypto" },
  { value: "pension", label: "Pension" },
  { value: "other", label: "Other" },
];

const NEW_ACCOUNT = "__new__";

/** The dialog kind of a stored transaction (cash transfers without a holding are deposits and withdrawals). */
function kindOf(t: BookTxn): Kind {
  if (!t.symbol && t.type === "transfer_in") return "deposit";
  if (!t.symbol && t.type === "transfer_out") return "withdraw";
  return t.type === "sell" ? "sell" : t.type === "dividend" ? "dividend" : "buy";
}

export default function TradeDialog({ instanceId, book, onClose, onDone, initialSymbol, edit }: { instanceId: Id; book: PortfolioBook; onClose: () => void; onDone: () => void; initialSymbol?: string; edit?: BookTxn }) {
  const [kind, setKind] = useState<Kind>(edit ? kindOf(edit) : "buy");
  const [symbol, setSymbol] = useState(edit?.symbol ? ticker(edit.symbol) : initialSymbol ? ticker(initialSymbol) : "");
  const [name, setName] = useState("");
  const [assetClass, setAssetClassRaw] = useState("us_equity");
  // The class follows the ticker (BND → Bonds) until it is picked by hand.
  const pickedClass = useRef(false);
  const setAssetClass = (v: string) => {
    pickedClass.current = true;
    setAssetClassRaw(v);
  };
  const [accountId, setAccountId] = useState<Id | null>(edit?.accountId ?? book.accountList[0]?.id ?? (book.accountList.length ? null : NEW_ACCOUNT));
  // Without any account the trade opens a taxable "Brokerage" (renamable here).
  const [newName, setNewName] = useState(book.accountList.length ? "" : "Brokerage");
  const [newType, setNewType] = useState("taxable");
  const [date, setDate] = useState(edit?.date ?? todayIso());
  const [qty, setQty] = useState(edit?.qty !== null && edit?.qty !== undefined ? String(edit.qty) : "");
  const [price, setPrice] = useState<string | null>(edit?.price !== null && edit?.price !== undefined ? String(edit.price) : null);
  const [fees, setFees] = useState<string | null>(edit && edit.fees > 0 ? String(edit.fees) : null);
  const [amount, setAmount] = useState<string | null>(edit && edit.amount !== null && !["buy", "sell"].includes(kindOf(edit)) ? String(edit.amount) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sym = symbol.trim().toUpperCase();
  const known = useMemo(() => [...book.secByKey.entries()].find(([k]) => ticker(k).toUpperCase() === sym || k.toUpperCase() === sym), [book.secByKey, sym]);
  useEffect(() => {
    if (!pickedClass.current) setAssetClassRaw(guessAssetClass(sym) ?? "us_equity");
  }, [sym]);
  const isTrade = kind === "buy" || kind === "sell";
  const isCash = kind === "deposit" || kind === "withdraw";
  const creating = accountId === NEW_ACCOUNT;
  const qtyN = Number(qty);
  const total = isTrade && qtyN > 0 && price ? qtyN * num(price) + (kind === "buy" ? 1 : -1) * num(fees ?? "0") : null;
  const valid =
    (isCash || !!sym) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    (isTrade ? qtyN > 0 && price !== null && num(price) >= 0 : num(amount ?? "0") > 0) &&
    (kind !== "sell" || !!known) &&
    (!creating || !!newName.trim());
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      let account = creating ? null : accountId;
      if (creating) {
        account = (await api.portfolio.accountCreate({ instanceId, name: newName.trim(), type: newType })).id;
        setAccountId(account);
      }
      await api.portfolio.trade({
        instanceId,
        ...(edit ? { id: edit.id } : {}),
        date,
        type: kind,
        ...(isCash ? {} : { symbol: sym }),
        ...(known || isCash ? {} : { name: name.trim() || undefined, assetClass }),
        ...(account ? { accountId: account } : {}),
        ...(isTrade ? { qty: String(qtyN), price: price ?? "0", ...(fees && num(fees) > 0 ? { fees } : {}) } : { amount: amount ?? "0" }),
      });
      notify.success(
        edit ? "Trade updated" : kind === "buy" ? `Bought ${qty} ${sym}` : kind === "sell" ? `Sold ${qty} ${sym}` : kind === "dividend" ? `${sym} dividend recorded` : kind === "deposit" ? "Cash added" : "Cash withdrawn",
      );
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t record the trade");
    } finally {
      setBusy(false);
    }
  };
  const verb = { buy: "buy", sell: "sale", dividend: "dividend", deposit: "deposit", withdraw: "withdrawal" }[kind];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={edit ? "Edit trade" : "Add a trade"}
      description="Record a buy, a sale, a dividend, or cash moved in or out. Sale proceeds and dividends stay in the account as cash."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save} kbd="↵">
            {edit ? "Save" : `Add ${verb}`}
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
        <Segmented
          block
          value={kind}
          onValueChange={(v) => setKind(v as Kind)}
          options={[
            { value: "buy", label: "Buy" },
            { value: "sell", label: "Sell" },
            { value: "dividend", label: "Dividend" },
            { value: "deposit", label: "Add cash" },
            { value: "withdraw", label: "Withdraw" },
          ]}
          aria-label="Kind"
        />
        <div className="grid grid-cols-2 gap-3">
          {isCash ? <div /> : <Input label="Ticker" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="e.g. VTI" autoFocus aria-label="Ticker" />}
          <Input label="Date" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
        </div>
        {!isCash && sym && !known ? (
          kind === "sell" ? (
            <p className="text-caption text-warning-text">You don’t hold {sym} yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional" />
              <Select label="Asset class" value={assetClass} onValueChange={setAssetClass} options={ASSET_CLASS_OPTIONS} />
            </div>
          )
        ) : null}
        <Select label="Account" value={accountId} onValueChange={setAccountId} options={[...book.accountList.map((a) => ({ value: a.id, label: a.name })), { value: NEW_ACCOUNT, label: "New account…" }]} />
        {creating ? (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Account name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Roth IRA" aria-label="Account name" />
            <Select label="Type" value={newType} onValueChange={setNewType} options={ACCOUNT_TYPE_OPTIONS} />
          </div>
        ) : null}
        {isTrade ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Shares" type="number" inputMode="decimal" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Shares" />
              <MoneyField label="Price per share" value={price} onChange={setPrice} />
            </div>
            <MoneyField label="Fees" value={fees} onChange={setFees} placeholder="Optional" />
            {total !== null ? (
              <p className="text-body-sm text-secondary tabular">
                {kind === "buy" ? "Total cost" : "Proceeds after fees"} {fmtMoney(total)}
                {kind === "buy" ? " · paid from the account’s cash first; any more counts as new money added" : " · stays in the account as cash"}
              </p>
            ) : null}
          </>
        ) : (
          <MoneyField label={kind === "dividend" ? "Amount paid" : kind === "deposit" ? "Cash added" : "Cash withdrawn"} value={amount} onChange={setAmount} />
        )}
        {error ? <p className="text-caption text-loss-text">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
