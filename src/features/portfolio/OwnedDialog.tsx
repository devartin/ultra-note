/**
 * "Add what you own": the holdings someone has before they start here, several at once, without inventing trades. Each
 * row is a ticker, how many shares and what they cost on average; it is recorded as `opening` (`portfolio_trade`), so
 * no cash is spent and the cost counts as money put in. A row without a cost takes the latest price.
 */
import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Select } from "@/ui/Select";
import { baseCurrency } from "../finance/shared/currency";
import { num, plural, todayIso } from "../finance/shared/format";
import { ticker } from "../markets/data";
import { ASSET_CLASS_OPTIONS, guessAssetClass, type PortfolioBook } from "./data";
import { ACCOUNT_TYPE_OPTIONS } from "./TradeDialog";

const NEW_ACCOUNT = "__new__";

interface Row {
  id: number;
  symbol: string;
  qty: string;
  cost: string | null;
  date: string;
  /** Set by hand; else guessed from the ticker. */
  assetClass: string | null;
  error?: string;
}

/** The latest price of a ticker in the workspace currency, or null when there is none to use. */
async function latestPrice(symbol: string): Promise<number | null> {
  try {
    const found = (await api.market.search({ q: symbol, limit: 10, reqId: 0 })).results.find((r) => ticker(r.symbol).toUpperCase() === symbol || r.symbol.toUpperCase() === symbol);
    if (!found) return null;
    const [q] = await api.market.quotes({ symbols: [found.symbol] });
    return q && q.price > 0 && (q.currency ?? found.currency) === baseCurrency() ? q.price : null;
  } catch {
    return null;
  }
}

export default function OwnedDialog({ instanceId, book, onClose, onDone }: { instanceId: Id; book: PortfolioBook; onClose: () => void; onDone: () => void }) {
  const next = useRef(1);
  const blank = (): Row => ({ id: next.current++, symbol: "", qty: "", cost: null, date: todayIso(), assetClass: null });
  const [rows, setRows] = useState<Row[]>(() => [blank()]);
  const [accountId, setAccountId] = useState<Id | null>(book.accountList[0]?.id ?? NEW_ACCOUNT);
  const [newName, setNewName] = useState(book.accountList.length ? "" : "Brokerage");
  const [newType, setNewType] = useState("taxable");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (id: number, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch, error: undefined } : r)));
  const filled = rows.filter((r) => r.symbol.trim() || r.qty.trim());
  const ready = (r: Row) => !!r.symbol.trim() && Number(r.qty) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date);
  const creating = accountId === NEW_ACCOUNT;
  const valid = filled.length > 0 && filled.every(ready) && (!creating || !!newName.trim());
  const known = (sym: string) => [...book.secByKey.keys()].some((k) => ticker(k).toUpperCase() === sym || k.toUpperCase() === sym);

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    let account = creating ? null : accountId;
    try {
      if (!account) {
        account = (await api.portfolio.accountCreate({ instanceId, name: newName.trim(), type: newType })).id;
        setAccountId(account);
      }
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : "Couldn’t add the account");
      return;
    }
    const left: Row[] = [];
    for (const r of filled) {
      const symbol = r.symbol.trim().toUpperCase();
      try {
        const price = r.cost !== null && r.cost !== "" ? num(r.cost) : await latestPrice(symbol);
        if (price === null) {
          left.push({ ...r, error: `No price found for ${symbol}. Enter what a share cost on average.` });
          continue;
        }
        await api.portfolio.trade({ instanceId, type: "opening", date: r.date, accountId: account, symbol, qty: String(Number(r.qty)), price: String(price), ...(known(symbol) ? {} : { assetClass: r.assetClass ?? guessAssetClass(symbol) ?? "us_equity" }) });
      } catch (e) {
        left.push({ ...r, error: e instanceof Error ? e.message : "Couldn’t add this one" });
      }
    }
    setBusy(false);
    const added = filled.length - left.length;
    if (added) {
      notify.success(`${plural(added, "holding")} added`);
      onDone();
    }
    // What could not be added stays, with the reason, for another try.
    if (left.length) setRows(left);
    else onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Add what you own"
      description="One line for each fund or share. A rough date is fine: it decides whether a gain is long-term."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save}>
            {filled.length > 1 ? `Add ${filled.length} holdings` : "Add holding"}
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
        <div className="grid grid-cols-2 gap-3">
          <Select label="Account" value={accountId} onValueChange={setAccountId} options={[...book.accountList.map((a) => ({ value: a.id, label: a.name })), { value: NEW_ACCOUNT, label: "New account…" }]} />
          {creating ? (
            <div className="grid grid-cols-2 gap-3">
              <Input label="Account name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Roth IRA" />
              <Select label="Type" value={newType} onValueChange={(v) => v && setNewType(v)} options={ACCOUNT_TYPE_OPTIONS} />
            </div>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          {rows.map((r, i) => {
            const sym = r.symbol.trim().toUpperCase();
            const first = i === 0;
            return (
              <div key={r.id} className="flex flex-col gap-1" data-owned-row="">
                <div className="pf-own-row">
                  <Input label={first ? "Ticker" : undefined} aria-label="Ticker" value={r.symbol} onChange={(e) => set(r.id, { symbol: e.target.value })} placeholder="e.g. VTI" autoFocus={first} />
                  <Input label={first ? "Shares" : undefined} aria-label="Shares" type="number" inputMode="decimal" min="0" step="any" value={r.qty} onChange={(e) => set(r.id, { qty: e.target.value })} />
                  <MoneyField label={first ? "Average cost" : undefined} aria-label="Average cost per share" value={r.cost} onChange={(v) => set(r.id, { cost: v })} placeholder="Latest price" />
                  <Input label={first ? "Bought around" : undefined} aria-label="Bought around" type="date" max={todayIso()} value={r.date} onChange={(e) => set(r.id, { date: e.target.value })} />
                  <Select label={first ? "Kind" : undefined} aria-label="Kind" value={r.assetClass ?? guessAssetClass(sym) ?? "us_equity"} onValueChange={(v) => set(r.id, { assetClass: v })} options={ASSET_CLASS_OPTIONS} disabled={!!sym && known(sym)} />
                  <IconButton icon={X} size="sm" label="Remove this line" disabled={rows.length === 1} onClick={() => setRows((list) => list.filter((x) => x.id !== r.id))} />
                </div>
                {r.error ? <p className="text-caption text-loss-text">{r.error}</p> : null}
              </div>
            );
          })}
        </div>
        <p className="mo-none">A fund without a ticker, like most workplace plan funds: make up a short name such as PLAN500. You can set its price afterwards.</p>
        <div>
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setRows((list) => [...list, blank()])}>
            Add another
          </Button>
        </div>
        {error ? <p className="text-caption text-loss-text">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
