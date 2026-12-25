/**
 * Years of history from a broker's file instead of typing it (`portfolio_import_*`): choose the file, see every entry and
 * what will happen to it, add them at once, take them back at once. Nothing is written before "Add".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioImportAccount, PortfolioImportPreview, PortfolioImportRow } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { FileDropZone } from "@/ui/FileDropZone";
import { Input } from "@/ui/Input";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { dayLabel, fmtMoney, fmtQty, num, plural } from "../finance/shared/format";
import { guessAssetClass, type PortfolioBook } from "./data";
import { ACCOUNT_TYPE_OPTIONS } from "./TradeDialog";
import { accountTypeOf, BROKER_NAME, IMPORT_LABEL, splitOf } from "./words";

const NEW_ACCOUNT = "__new__";
/** Rows drawn at once. */
const PAGE = 100;

type Show = "new" | "problem" | "duplicate";

export default function ImportTrades({ instanceId, book, onClose, onDone }: { instanceId: Id; book: PortfolioBook; onClose: () => void; onDone: () => void }) {
  const [preview, setPreview] = useState<PortfolioImportPreview | null>(null);
  const [accounts, setAccounts] = useState<PortfolioImportAccount[]>([]);
  const [skip, setSkip] = useState<ReadonlySet<number>>(new Set());
  const [show, setShow] = useState<Show>("new");
  const [count, setCount] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  const read = async (req: { grantId?: Id; importId?: Id; accounts?: PortfolioImportAccount[] }) => {
    const turn = ++asked.current;
    setBusy(true);
    setError(null);
    try {
      const p = await api.portfolio.importPreview({ instanceId, ...req });
      if (turn !== asked.current) return;
      setPreview(p);
      if (!req.importId) {
        setAccounts(p.accounts.map((a) => ({ name: a.name, ...(a.accountId ? { accountId: a.accountId } : { newName: a.name || BROKER_NAME[p.broker], newType: accountTypeOf(a.name) }) })));
        setSkip(new Set());
        setCount(PAGE);
        setShow(p.newCount ? "new" : p.problems ? "problem" : "duplicate");
      }
    } catch (e) {
      if (turn === asked.current) setError(e instanceof Error ? e.message : "Couldn’t read that file");
    } finally {
      if (turn === asked.current) setBusy(false);
    }
  };
  const pick = async () => {
    setError(null);
    try {
      const [file] = await api.file.pick({ purpose: "import", filters: [{ name: "Broker history", extensions: ["csv", "tsv", "txt"] }], multiple: false });
      if (file) await read({ grantId: file.grantId });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t open that file");
    }
  };
  useEffect(() => () => void asked.current++, []);

  const setAccount = (name: string, patch: Partial<PortfolioImportAccount>, check: boolean) => {
    const next = accounts.map((a) => (a.name === name ? { ...a, ...patch } : a));
    setAccounts(next);
    // Another account can already have these entries, or lack the shares for a sale: checked again.
    if (check && preview) void read({ importId: preview.importId, accounts: next });
  };

  const rows = useMemo(() => (preview?.rows ?? []).filter((r) => r.status === show), [preview, show]);
  const adding = (preview?.rows ?? []).filter((r) => r.status === "new" && !skip.has(r.idx)).length;
  const span = useMemo(() => {
    const days = (preview?.rows ?? []).filter((r) => r.date && r.status !== "problem").map((r) => r.date!);
    return days.length ? [days[0], days[days.length - 1]] : null;
  }, [preview]);
  const named = accounts.every((a) => a.accountId || a.newName?.trim());

  const commit = async () => {
    if (!preview || busy || !adding || !named) return;
    setBusy(true);
    setError(null);
    try {
      const classes: Record<string, string> = {};
      for (const r of preview.rows) {
        const c = r.symbol ? guessAssetClass(r.symbol) : null;
        if (r.symbol && c) classes[r.symbol] = c;
      }
      const made = await api.portfolio.importCommit({ importId: preview.importId, accounts, skip: [...skip], classes });
      onDone();
      onClose();
      notify.undo(`${plural(made.ids.length, "entry", "entries")} added from ${preview.fileName}`, async () => {
        await api.portfolio.importUndo({ instanceId, ...made });
        onDone();
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t add these entries");
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Import trades"
      description={preview ? undefined : "Bring in your history from your broker. You check every entry before it is added."}
      size={preview ? "lg" : "md"}
      footer={
        preview ? (
          <>
            <Button variant="ghost" onClick={() => void pick()} disabled={busy}>
              Choose another file
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={commit} loading={busy} disabled={!adding || !named}>
              {adding ? `Add ${plural(adding, "entry", "entries")}` : "Nothing to add"}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        )
      }
    >
      {!preview ? (
        <div className="flex flex-col gap-4">
          <FileDropZone title={busy ? "Reading the file…" : "Choose the file from your broker"} hint="CSV. Nothing leaves this device." progress={busy ? null : undefined} onBrowse={() => void pick()} onFiles={() => void pick()} disabled={busy} />
          <p className="mo-none">On your broker’s site, open the account’s activity or history and download it as CSV. Files from Fidelity, Schwab, Vanguard, Robinhood, Trading 212 and Interactive Brokers are understood as they are. So is a sheet of your own with the columns date, type, ticker, shares, price and amount.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="mo-said">
            {preview.fileName}
            {preview.broker === "other" ? "" : `, from ${BROKER_NAME[preview.broker]}`}
            {span ? `, ${dayLabel(span[0], true)} to ${dayLabel(span[1], true)}` : ""}.
          </p>
          <div className="flex flex-col gap-2">
            {preview.accounts.map((a) => {
              const c = accounts.find((x) => x.name === a.name);
              return (
                <div key={a.name} className="pf-import-account">
                  <Select
                    label={a.name ? `${a.name}, ${plural(a.rows, "row")}` : "Into the account"}
                    value={c?.accountId ?? NEW_ACCOUNT}
                    onValueChange={(v) => setAccount(a.name, v === NEW_ACCOUNT ? { accountId: undefined, newName: a.name || BROKER_NAME[preview.broker], newType: accountTypeOf(a.name) } : { accountId: v ?? undefined }, true)}
                    options={[...book.accountList.map((x) => ({ value: x.id, label: x.name })), { value: NEW_ACCOUNT, label: "New account" }]}
                  />
                  {c && !c.accountId ? (
                    <>
                      <Input label="Name" value={c.newName ?? ""} onChange={(e) => setAccount(a.name, { newName: e.target.value }, false)} />
                      <Select label="Type" value={c.newType ?? "taxable"} onValueChange={(v) => v && setAccount(a.name, { newType: v }, false)} options={ACCOUNT_TYPE_OPTIONS} />
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
          <Segmented
            value={show}
            onValueChange={(v) => {
              setShow(v as Show);
              setCount(PAGE);
            }}
            options={[
              { value: "new", label: `To add ${preview.newCount}` },
              ...(preview.problems ? [{ value: "problem", label: `Left out ${preview.problems}` }] : []),
              ...(preview.duplicates ? [{ value: "duplicate", label: `Already here ${preview.duplicates}` }] : []),
            ]}
            aria-label="Entries of the file"
          />
          {rows.length ? (
            <div className="fh-table-scroll pf-import-rows">
              <table className="fh-table" aria-label="Entries of the file">
                <thead>
                  <tr>
                    {show === "new" ? <th className="w-10"><span className="sr-only">Add</span></th> : null}
                    <th>Date</th>
                    <th>What</th>
                    <th>Holding</th>
                    {show === "problem" ? (
                      <th>Why</th>
                    ) : (
                      <>
                        <th className="num">Shares</th>
                        <th className="num">Price</th>
                        <th className="num">Amount</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, count).map((r) => (
                    <ImportRow key={r.idx} r={r} show={show} currency={preview.currency} on={!skip.has(r.idx)} onToggle={() => setSkip((s) => { const n = new Set(s); if (!n.delete(r.idx)) n.add(r.idx); return n; })} />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mo-none">{show === "new" ? "Every entry of this file is already here or cannot be added." : "None."}</p>
          )}
          {rows.length > count ? (
            <Button size="sm" variant="link" className="self-start" onClick={() => setCount((n) => n + PAGE * 5)}>
              {rows.length - count} more
            </Button>
          ) : null}
        </div>
      )}
      {error ? (
        <p className="text-caption text-loss-text mt-3" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}

function ImportRow({ r, show, currency, on, onToggle }: { r: PortfolioImportRow; show: Show; currency: string; on: boolean; onToggle: () => void }) {
  const what = r.type ? IMPORT_LABEL[r.type] : r.action;
  const ratio = r.type === "split" && r.qty ? splitOf(num(r.qty)) : null;
  return (
    <tr data-off={on ? undefined : ""}>
      {show === "new" ? (
        <td>
          <Checkbox checked={on} onCheckedChange={onToggle} aria-label={`Add ${what} ${r.symbol ?? ""}`} />
        </td>
      ) : null}
      <td className="text-secondary">{r.date ? dayLabel(r.date, true) : ""}</td>
      <td title={r.action}>{what}</td>
      <td className="font-medium" title={r.name || undefined}>{r.symbol ?? (r.status === "problem" ? "" : "Cash")}</td>
      {show === "problem" ? (
        <td className="text-secondary pf-import-why">{r.note}</td>
      ) : (
        <>
          <td className="num">{ratio ? `${fmtQty(ratio[0])} for ${fmtQty(ratio[1])}` : r.qty ? <Sensitive align="end">{fmtQty(r.qty)}</Sensitive> : ""}</td>
          <td className="num text-secondary">{r.price ? fmtMoney(r.price, currency) : ""}</td>
          <td className="num">{r.amount ? <Sensitive align="end">{fmtMoney(r.amount, currency)}</Sensitive> : ""}</td>
        </>
      )}
    </tr>
  );
}
