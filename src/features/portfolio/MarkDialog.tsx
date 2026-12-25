/**
 * Two entries about a holding itself, not about buying or selling it (`portfolio_trade` types `split` and `price`):
 * a stock split (new shares for old ones, the cost unchanged), and what a share is worth today for a fund the market has
 * no price of, like most workplace plan funds. Each price is kept with its day, so the chart has a history.
 */
import { useMemo, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { dayLabel, fmtMoney, fmtQty, num, todayIso } from "../finance/shared/format";
import { ticker } from "../markets/data";
import type { BookTxn, PortfolioBook } from "./data";
import { splitOf, splitWords } from "./words";

export type MarkKind = "split" | "price";

export default function MarkDialog({ instanceId, book, kind, symbol, edit, onClose, onDone }: { instanceId: Id; book: PortfolioBook; kind: MarkKind; symbol?: string; edit?: BookTxn; onClose: () => void; onDone: () => void }) {
  const held = useMemo(
    () => [...book.secByKey.entries()].filter(([k]) => k === (edit?.symbol ?? symbol) || book.lotsFor(k).length > 0).map(([k, s]) => ({ value: k, label: s.name === ticker(k) || !s.name ? ticker(k) : `${ticker(k)}, ${s.name}` })),
    [book, edit, symbol],
  );
  const [key, setKey] = useState<string | null>(edit?.symbol ?? symbol ?? (held.length === 1 ? held[0].value : null));
  const [date, setDate] = useState(edit?.date ?? todayIso());
  const [was] = useState(() => (edit?.type === "split" && edit.qty ? splitOf(edit.qty) : null));
  const [neu, setNew] = useState(was ? String(was[0]) : "");
  const [old, setOld] = useState(was ? String(was[1]) : "1");
  const [price, setPrice] = useState<string | null>(edit?.type === "price" && edit.price !== null ? String(edit.price) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lots = key ? book.lotsFor(key) : [];
  const shares = lots.reduce((a, l) => a + l.qty, 0);
  const cost = lots.reduce((a, l) => a + l.basis, 0);
  const n = Number(neu);
  const o = Number(old);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= todayIso();
  const valid = !!key && day && (kind === "split" ? n > 0 && o > 0 && n !== o : price !== null && num(price) > 0);
  // The live line is exact only when nothing was bought or sold since the split; otherwise it says the rule.
  const plain = !edit && !!key && lots.every((l) => l.acquired < date) && !book.txns.some((t) => t.symbol === key && t.date >= date && t.type !== "price");
  const label = key ? ticker(key) : "";
  const save = async () => {
    if (!valid || busy || !key) return;
    setBusy(true);
    setError(null);
    try {
      const made = await api.portfolio.trade({
        instanceId,
        ...(edit ? { id: edit.id } : {}),
        type: kind,
        symbol: key,
        date,
        ...(kind === "split" ? { qty: String(n), oldShares: String(o), ...(edit?.accountId ? { accountId: edit.accountId } : {}) } : { price: price ?? "0" }),
      });
      onDone();
      onClose();
      const done = kind === "split" ? `${label} split recorded` : `${label} is priced at ${fmtMoney(price ?? 0)}`;
      // A price set again on its day replaced the one before it, so there is nothing to simply take away.
      const replaced = kind === "price" && book.txns.some((t) => t.id === made.id);
      if (edit || replaced) notify.success(done);
      else
        notify.undo(done, async () => {
          await api.portfolio.tradeDelete({ instanceId, id: made.id });
          onDone();
        });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save this");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(x) => !x && onClose()}
      title={kind === "split" ? (edit ? "Edit stock split" : "Stock split") : edit ? "Edit price" : "Set a price"}
      description={kind === "split" ? "You get new shares for the ones you have. What you paid and the day you bought stay the same." : "For a fund or share the market has no price of. As soon as there is a market price, that one is used."}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save} kbd="↵">
            {edit ? "Save" : kind === "split" ? "Record split" : "Set price"}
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
        {held.length ? null : <p className="mo-none">Add what you own first.</p>}
        {(symbol || edit) && key ? <p className="mo-said">{held.find((h) => h.value === key)?.label ?? label}</p> : <Select label="Holding" value={key} onValueChange={setKey} options={held} placeholder="Choose one" />}
        {kind === "split" ? (
          <div className="pf-split">
            <Input label="New shares" type="number" inputMode="decimal" min="0" step="any" value={neu} onChange={(e) => setNew(e.target.value)} placeholder="10" autoFocus />
            <span className="mo-note">for every</span>
            <Input label="Old shares" type="number" inputMode="decimal" min="0" step="any" value={old} onChange={(e) => setOld(e.target.value)} />
          </div>
        ) : (
          <MoneyField label="Price per share" value={price} onChange={setPrice} autoFocus />
        )}
        <Input label={kind === "split" ? "First day with the new shares" : "Price from"} type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
        {valid && kind === "split" ? (
          <p className="text-body-sm text-secondary tabular" aria-live="polite">
            {plain ? (
              <>
                Your <Sensitive>{fmtQty(shares)}</Sensitive> shares become <Sensitive>{fmtQty((shares * n) / o)}</Sensitive>. They still cost <Sensitive>{fmtMoney(cost)}</Sensitive>.
              </>
            ) : (
              `${splitWords(n, o)} held before ${dayLabel(date, true)}. What they cost stays the same.`
            )}
          </p>
        ) : null}
        {valid && kind === "price" && shares > 0 && date === todayIso() ? (
          <p className="text-body-sm text-secondary tabular" aria-live="polite">
            Your <Sensitive>{fmtQty(shares)}</Sensitive> shares are then worth <Sensitive>{fmtMoney(shares * num(price ?? 0))}</Sensitive>.
          </p>
        ) : null}
        {error ? <p className="text-caption text-loss-text">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
