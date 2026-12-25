/**
 * Holdings (calm plan C2): the working table. What they cost in one line, then every position; a click on the row (or
 * Right) opens its lots, a click on the name (or Enter) its page. Kind and cost are columns you can turn on. Under it, what
 * you did: each entry can be changed or deleted.
 */
import { MoreHorizontal, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { Fragment, lazy, Suspense, useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioSummary } from "@/backend/types";
import { navigate } from "@/app/router";
import { useQuotes } from "@/stores/market";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { AlertDialog } from "@/ui/AlertDialog";
import { Button } from "@/ui/Button";
import { Caret } from "@/ui/Disclosure";
import { IconButton } from "@/ui/IconButton";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { PriceFlash } from "@/ui/PriceFlash";
import { Section } from "@/ui/Section";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { useRemembered } from "../finance/shared/Fold";
import { daysBetween, dayLabel, fmtPct, fmtPrice, fmtQty, fmtWhole, num, plural, todayIso } from "../finance/shared/format";
import { Signed } from "../finance/shared/ui";
import { ticker, useMarketAvailability } from "../markets/data";
import { type BookTxn, basisLabel, priceIn, usePortfolioBook } from "./data";
import type { MarkKind } from "./MarkDialog";
import { classLabel, splitOf } from "./words";

const TradeDialog = lazy(() => import("./TradeDialog"));
const MarkDialog = lazy(() => import("./MarkDialog"));

/** Lots at rest; the others open in place. */
const LOTS = 12;

export default function Holdings({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const book = usePortfolioBook(instanceId);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [cls, setCls] = useRemembered(instanceId, "col:class");
  const [cost, setCost] = useRemembered(instanceId, "col:cost");
  const [trading, setTrading] = useState<string | null>(null);
  const [marking, setMarking] = useState<{ kind: MarkKind; symbol: string } | null>(null);
  const quotes = useQuotes((s?.holdings ?? []).map((h) => h.symbol));
  // "Set price" appears where the market has none to give, not while a price is on its way.
  const missing = (s?.holdings ?? []).filter((h, i) => !quotes[i] && h.price === null).map((h) => h.symbol);
  const market = useMarketAvailability(missing, useSettings((st) => st.vault?.offline ?? false));
  const settled = market.status === "offline" || market.status === "unavailable" || market.waiting;
  const visit = (symbol: string) => navigate({ t: "app", instanceId, tab: `holding:${symbol}` });
  const show = (symbol: string, on?: boolean) =>
    setOpen((o) => {
      const n = new Set(o);
      if (on ?? !n.has(symbol)) n.add(symbol);
      else n.delete(symbol);
      return n;
    });
  const keys = useRowKeys({ ids: (s?.holdings ?? []).map((h) => h.symbol), onOpen: visit, onExpand: (id, on) => show(id, on) });
  if (!s) return <Skeleton height={420} radius={10} />;
  const cur = s.totalValue.currency;
  const whole = (v: number | string, signed = false) => <Sensitive align="end">{fmtWhole(v, { currency: cur, signed })}</Sensitive>;
  // Summed in Rust in decimals (3c perf P2-13).
  const totalCost = num(s.totalCost?.amount);
  const cash = num(s.cash?.amount);
  const fees = num(s.feesPerYear.amount);
  const cols = 7 + (cls ? 1 : 0) + (cost ? 1 : 0);
  return (
    <div className="mb">
      <section>
        <div className="pf-tablehead">
          <p className="mo-said">
            They cost{" "}
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="fh-figure">{whole(totalCost)}</button>
              </PopoverTrigger>
              <PopoverContent className="fh-figure-pop">
                <div className="fh-figure-title">Cost basis</div>
                <p className="fh-figure-def">What the shares you still hold cost you. When you sell, lots are matched by {basisLabel(book.accountList.map((a) => book.basisOf(a.id)), book.basisDefault)}.</p>
              </PopoverContent>
            </Popover>
            {cash > 0 ? (
              <>
                , with {whole(cash)} in cash <span className="text-tertiary">(sales and dividends not invested again)</span>
              </>
            ) : null}
            .{fees > 0.5 ? <> Fund fees take {whole(fees)} a year, {fmtPct(fees / Math.max(1, num(s.totalValue.amount)), 2)} of it all.</> : null}
          </p>
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={SlidersHorizontal} size="sm" label="Columns" />
            </MenuTrigger>
            <MenuContent align="end" width={180}>
              <MenuCheckboxItem checked={cls} onCheckedChange={() => setCls(!cls)}>
                Kind of asset
              </MenuCheckboxItem>
              <MenuCheckboxItem checked={cost} onCheckedChange={() => setCost(!cost)}>
                Cost
              </MenuCheckboxItem>
            </MenuContent>
          </Menu>
        </div>
        <div className="fh-table-scroll">
          <table className="fh-table pf-table">
            <thead>
              <tr>
                <th>Holding</th>
                {cls ? <th>Kind</th> : null}
                <th className="num">Price</th>
                <th className="num pf-col-day">Today</th>
                <th className="num fh-col-opt">Shares</th>
                <th className="num">Value</th>
                {cost ? <th className="num">Cost</th> : null}
                <th className="num">Gain</th>
                <th className="num fh-col-opt">Share</th>
              </tr>
            </thead>
            <tbody {...keys.list} aria-label="Holdings. Enter opens one, Right shows its lots.">
              {s.holdings.map((h, i) => {
                const q = quotes[i];
                const isOpen = open.has(h.symbol);
                // No quote (offline, unknown symbol): no price, and gains read as unknown rather than −100%.
                const price = priceIn(cur, q, h);
                const day = q ? q.changePct : h.dayPct;
                return (
                  <Fragment key={h.symbol}>
                    <tr data-clickable onClick={() => show(h.symbol)} aria-expanded={isOpen} data-open={isOpen ? "" : undefined} {...keys.row(h.symbol)}>
                      <td>
                        <span className="mo-named">
                          <button type="button" tabIndex={-1} className="pf-name" onClick={(e) => { e.stopPropagation(); visit(h.symbol); }}>
                            {h.name}
                          </button>
                          {h.name === ticker(h.symbol) ? null : <span className="mo-note">{ticker(h.symbol)}</span>}
                          <Caret open={isOpen} className="pf-caret" />
                        </span>
                      </td>
                      {cls ? <td className="text-secondary">{classLabel(h.assetClass)}</td> : null}
                      <td className="num" title={!q && h.ownPriceOn ? `Your price, ${dayLabel(h.ownPriceOn, true)}` : undefined}>
                        {price === null && !settled ? null : price === null ? (
                          <Button size="sm" variant="link" tabIndex={-1} onClick={(e) => { e.stopPropagation(); setMarking({ kind: "price", symbol: h.symbol }); }}>
                            Set price
                          </Button>
                        ) : (
                          <PriceFlash value={price} symbol={h.symbol}>{fmtPrice(price, cur)}</PriceFlash>
                        )}
                      </td>
                      <td className="num pf-col-day">{day !== undefined && day !== null ? <Signed value={day}>{fmtPct(day, 2, true)}</Signed> : null}</td>
                      <td className="num text-secondary fh-col-opt">
                        <Sensitive align="end">{fmtQty(h.qty)}</Sensitive>
                      </td>
                      <td className="num font-medium">{whole(price === null ? h.value.amount : price * num(h.qty))}</td>
                      {cost ? <td className="num text-secondary">{whole(h.costBasis.amount)}</td> : null}
                      <td className="num">
                        {/* No price (offline, never fetched): the gain is unknown, not zero, like the lots. */}
                        {price === null ? null : (
                          <Signed value={num(h.gain.amount)}>
                            {whole(h.gain.amount, true)} <span className="pf-pct">{fmtPct(h.gainPct, 1, true)}</span>
                          </Signed>
                        )}
                      </td>
                      <td className="num text-secondary fh-col-opt">{fmtPct(h.weight, 1)}</td>
                    </tr>
                    {isOpen ? (
                      <tr className="pf-lots-row">
                        <td colSpan={cols}>
                          <Lots book={book} symbol={h.symbol} price={price} currency={cur} onOpen={() => visit(h.symbol)} onTrade={() => setTrading(ticker(h.symbol))} onMark={(kind) => setMarking({ kind, symbol: h.symbol })} ownPrice={q || price === null ? undefined : h.ownPriceOn} quoted={!!q} kind={classLabel(h.assetClass)} cost={h.costBasis.amount} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <Activity instanceId={instanceId} book={book} currency={cur} />
      <Suspense fallback={null}>{trading ? <TradeDialog instanceId={instanceId} book={book} start={{ symbol: trading }} onClose={() => setTrading(null)} onDone={book.reload} /> : null}</Suspense>
      <Suspense fallback={null}>{marking ? <MarkDialog instanceId={instanceId} book={book} kind={marking.kind} symbol={marking.symbol} onClose={() => setMarking(null)} onDone={book.reload} /> : null}</Suspense>
    </div>
  );
}

function Lots({ book, symbol, price, currency, kind, cost, onOpen, onTrade, onMark, ownPrice, quoted }: { book: ReturnType<typeof usePortfolioBook>; symbol: string; price: number | null; currency: string; kind: string; cost: string; onOpen: () => void; onTrade: () => void; onMark: (kind: MarkKind) => void; ownPrice?: string; quoted: boolean }) {
  const [all, setAll] = useState(false);
  if (book.loading) return <Skeleton height={60} />;
  const lots = book.lotsFor(symbol).slice().reverse();
  const shown = all ? lots : lots.slice(0, LOTS);
  const whole = (v: number | string, signed = false) => <Sensitive align="end">{fmtWhole(v, { currency, signed })}</Sensitive>;
  return (
    <div className="pf-lots">
      <div className="pf-lots-head">
        <span className="mo-note">
          {kind}, cost <Sensitive>{fmtWhole(cost, { currency })}</Sensitive>, {plural(lots.length, "lot")}
          {ownPrice ? `, your price from ${dayLabel(ownPrice, true)}` : null}
        </span>
        <Button size="sm" variant="link" onClick={onOpen}>
          Open {ticker(symbol)}
        </Button>
        <Button size="sm" variant="link" onClick={onTrade}>
          Add trade
        </Button>
        {quoted ? null : (
          <Button size="sm" variant="link" onClick={() => onMark("price")}>
            Set price
          </Button>
        )}
        <Button size="sm" variant="link" onClick={() => onMark("split")}>
          Stock split
        </Button>
      </div>
      <table className="fh-table pf-lots-table">
        <thead>
          <tr>
            <th>Account</th>
            <th>Bought</th>
            <th className="num">Shares</th>
            <th className="num">Cost a share</th>
            <th className="num">Cost</th>
            <th className="num">Gain</th>
            <th>For tax</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((l, k) => {
            const gain = price === null ? null : price * l.qty - l.basis;
            const long = daysBetween(l.acquired, todayIso()) > 365;
            return (
              <tr key={k}>
                <td>{l.accountName}</td>
                <td className="text-secondary">{dayLabel(l.acquired, true)}</td>
                <td className="num"><Sensitive align="end">{fmtQty(l.qty)}</Sensitive></td>
                <td className="num text-secondary"><Sensitive align="end">{fmtPrice(l.costPerUnit, currency)}</Sensitive></td>
                <td className="num">{whole(l.basis)}</td>
                <td className="num">{gain === null ? null : <Signed value={gain}>{whole(gain, true)}</Signed>}</td>
                <td className={l.taxTreatment === "taxable" && !long ? "" : "text-tertiary"}>{l.taxTreatment === "taxable" ? (long ? "Long-term" : "Short-term") : l.taxTreatment === "deferred" ? "Tax-deferred" : "Tax-free"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {lots.length > shown.length ? (
        <Button size="sm" variant="link" onClick={() => setAll(true)}>
          {lots.length - shown.length} more
        </Button>
      ) : null}
    </div>
  );
}

const TXN_LABEL: Record<string, string> = { buy: "Buy", sell: "Sell", dividend: "Dividend", reinvest: "Reinvested dividend", fee: "Fee", split: "Stock split", price: "Price set", transfer_in: "Transfer in", transfer_out: "Transfer out", return_of_capital: "Return of capital", interest: "Interest" };

/** The row label: a transfer without a holding is cash moved in or out of the account. */
const txnLabel = (t: BookTxn) => (!t.symbol && t.type === "transfer_in" ? "Cash added" : !t.symbol && t.type === "transfer_out" ? "Cash withdrawn" : (TXN_LABEL[t.type] ?? t.type));
/** Rows the trade dialog can edit (the others can be deleted). */
const editable = (t: BookTxn) => ["buy", "sell", "dividend", "split", "price"].includes(t.type) || (!t.symbol && (t.type === "transfer_in" || t.type === "transfer_out"));

/** Rows at rest. */
const ACTIVITY = 7;

/** The latest investment transactions (`portfolio_book.txns`, newest first), each with Edit and Delete. */
function Activity({ instanceId, book, currency }: { instanceId: Id; book: ReturnType<typeof usePortfolioBook>; currency: string }) {
  const [count, setCount] = useState(ACTIVITY);
  const rows = book.txns.slice(0, count);
  const [editing, setEditing] = useState<BookTxn | null>(null);
  const [deleting, setDeleting] = useState<BookTxn | null>(null);
  const remove = async (t: BookTxn) => {
    try {
      await api.portfolio.tradeDelete({ instanceId, id: t.id });
      notify.success("Trade deleted");
      book.reload();
    } catch (e) {
      notify.fromError(e, "Couldn’t delete the trade");
    }
  };
  return (
    <Section title="Activity" summary={book.txns.length ? plural(book.txns.length, "entry", "entries") : undefined}>
      {book.loading ? (
        <Skeleton height={120} />
      ) : !rows.length ? (
        <p className="mo-none">Nothing recorded yet.</p>
      ) : (
        <div className="fh-table-scroll">
          <table className="fh-table" aria-label="Recent investment transactions">
            <thead>
              <tr>
                <th>Date</th>
                <th>What</th>
                <th>Holding</th>
                <th>Account</th>
                <th className="num">Shares</th>
                <th className="w-10"><span className="sr-only">Actions</span></th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="text-secondary">{dayLabel(t.date, true)}</td>
                  <td>{txnLabel(t)}</td>
                  <td className="font-medium">{t.symbol ? ticker(t.symbol) : "Cash"}</td>
                  <td className="text-secondary">{book.accounts.get(t.accountId)?.name ?? ""}</td>
                  <td className="num"><Sensitive align="end">{t.qty === null ? "" : t.type === "split" ? splitOf(t.qty).join(" for ") : fmtQty(t.qty)}</Sensitive></td>
                  <td className="num">
                    <Menu>
                      <MenuTrigger asChild>
                        <IconButton icon={MoreHorizontal} size="sm" className="pf-more" label={`Actions for ${txnLabel(t)} ${t.symbol ? ticker(t.symbol) : "cash"}`} />
                      </MenuTrigger>
                      <MenuContent align="end" width={180}>
                        <MenuItem icon={Pencil} onSelect={() => setEditing(t)} disabled={!editable(t)}>
                          Edit…
                        </MenuItem>
                        <MenuItem icon={Trash2} destructive onSelect={() => setDeleting(t)}>
                          Delete
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </td>
                  <td className="num"><Sensitive align="end">{t.type === "price" ? fmtPrice(t.price, currency) : t.amount !== null && t.type !== "split" ? fmtWhole(t.amount, { currency }) : ""}</Sensitive></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {book.txns.length > rows.length || book.dbs.transactions ? (
        <div className="mo-more">
          {book.txns.length > rows.length ? (
            <Button size="sm" variant="link" onClick={() => setCount((n) => (n === ACTIVITY ? 20 : n + 50))}>
              Show more
            </Button>
          ) : null}
          {book.dbs.transactions ? (
            <Button size="sm" variant="link" onClick={() => navigate({ t: "db", id: book.dbs.transactions! })}>
              All as a table
            </Button>
          ) : null}
        </div>
      ) : null}
      <Suspense fallback={null}>{editing && (editing.type === "split" || editing.type === "price") ? <MarkDialog instanceId={instanceId} book={book} kind={editing.type} edit={editing} onClose={() => setEditing(null)} onDone={book.reload} /> : editing ? <TradeDialog instanceId={instanceId} book={book} edit={editing} onClose={() => setEditing(null)} onDone={book.reload} /> : null}</Suspense>
      <AlertDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        tone="danger"
        title="Delete this trade?"
        description={deleting ? `${txnLabel(deleting)} ${deleting.symbol ? ticker(deleting.symbol) : "cash"} on ${dayLabel(deleting.date, true)}. Holdings, lots and returns are rebuilt without it.` : undefined}
        confirmLabel="Delete"
        onConfirm={() => (deleting ? remove(deleting) : undefined)}
      />
    </Section>
  );
}
