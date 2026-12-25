/**
 * Rebalance (§15.7, calm plan C4): the trades that bring you back to your targets, as a list to carry out at your broker.
 * New cash first, then trades inside tax-advantaged accounts, taxable sales only when allowed (losses first, then the
 * lots that cost most). Ultranote never places trades: tick each one off, and record it here.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "@/backend";
import { navigate } from "@/app/router";
import type { Id, PortfolioSummary, RebalancePlan } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { AlertDialog } from "@/ui/AlertDialog";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { MoneyField } from "@/ui/MoneyField";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Section } from "@/ui/Section";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Switch } from "@/ui/Switch";
import { Fold } from "../finance/shared/Fold";
import { dayLabel, fmtPct, fmtQty, fmtWhole, num, plural, todayIso } from "../finance/shared/format";
import { ticker } from "../markets/data";
import { CLASS_ORDER, basisSaleNote, unitPrice, useBookRev, usePortfolioBook } from "./data";
import { checklistEvent } from "../finance/shared/checklist";
import type { TradeStart } from "./TradeDialog";
import { classLabel, classList, sayNotes } from "./words";

const TradeDialog = lazy(() => import("./TradeDialog"));

type Trade = RebalancePlan["trades"][number];
const tradeKey = (x: Trade) => `${x.accountId}|${x.symbol}|${x.side}`;

interface Settings {
  cash: string | null;
  taxable: boolean;
  fractional: boolean;
  minTrade: string | null;
  cashTo: Id | null;
}

/**
 * A plan being carried out (kv `ui.portfolio` `rebalance:<instance>`): the trades as they were when the first was
 * ticked, which are done and which were recorded here. Orders can take days, and a plan made again from half-changed
 * holdings would not be the one on the list.
 */
interface InProgress {
  v: 1;
  settings: Settings;
  plan: RebalancePlan;
  done: string[];
  recorded: string[];
  savedOn: string;
}

export default function RebalancePlanner({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const book = usePortfolioBook(instanceId);
  const [cash, setCash] = useState<string | null>("0.00");
  const [taxable, setTaxable] = useState(false);
  const [fractional, setFractional] = useState(true);
  const [minTrade, setMinTrade] = useState<string | null>("50.00");
  // The account new cash goes into (default: the first taxable account, like the backend).
  const [cashAccount, setCashAccount] = useState<Id | null>(null);
  const cashTo = cashAccount ?? book.accountList.find((a) => a.tax === "taxable")?.id ?? book.accountList[0]?.id ?? null;
  const [plan, setPlan] = useState<RebalancePlan | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [recorded, setRecorded] = useState<Set<string>>(new Set());
  /** The day the plan being carried out was made; null while the plan follows the settings. */
  const [startedOn, setStartedOn] = useState<string | null>(null);
  const [read, setRead] = useState(false);
  const store = `rebalance:${instanceId}`;
  useEffect(() => {
    let live = true;
    api.kv
      .get({ ns: "ui.portfolio", key: store })
      .then((v) => {
        const p = v as InProgress | null;
        if (!live || !p?.plan?.trades?.length || !p.done?.length) return;
        setCash(p.settings.cash);
        setTaxable(p.settings.taxable);
        setFractional(p.settings.fractional);
        setMinTrade(p.settings.minTrade);
        setCashAccount(p.settings.cashTo);
        setPlan(p.plan);
        setDone(new Set(p.done));
        setRecorded(new Set(p.recorded ?? []));
        setStartedOn(p.savedOn);
      })
      .catch(() => undefined)
      .finally(() => live && setRead(true));
    return () => {
      live = false;
    };
  }, [store]);
  const keep = (next: { done: Set<string>; recorded: Set<string> }) => {
    setDone(next.done);
    setRecorded(next.recorded);
    const on = next.done.size ? (startedOn ?? todayIso()) : null;
    setStartedOn(on);
    const value: InProgress | null = on && plan ? { v: 1, settings: { cash, taxable, fractional, minTrade, cashTo }, plan, done: [...next.done], recorded: [...next.recorded], savedOn: on } : null;
    void api.kv.set({ ns: "ui.portfolio", key: store, value }).catch((e) => notify.fromError(e, "Couldn’t save the checklist"));
  };
  const tick = (k: string) => {
    const n = new Set(done);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    keep({ done: n, recorded });
  };
  /** Forgets the ticks and plans again from what is held now, with `change` applied. */
  const [asking, setAsking] = useState<{ change?: () => void } | null>(null);
  const planAgain = (change?: () => void) => {
    keep({ done: new Set(), recorded: new Set() });
    change?.();
    setAsking(null);
  };
  /** A setting changed while trades are ticked asks first: it makes a new plan. */
  const change = (f: () => void) => (startedOn ? setAsking({ change: f }) : f());
  const [recording, setRecording] = useState<{ key: string; start: TradeStart } | null>(null);
  const key = JSON.stringify({ cash, taxable, fractional, minTrade, cashTo, startedOn: !!startedOn });
  const first = useRef(true);
  // A trade recorded elsewhere, an import or its undo: the plan is for the shares held now.
  const rev = useBookRev(s);
  useEffect(() => {
    if (!read || startedOn) return;
    let live = true;
    // The first plan is asked at once; a changed setting waits for the typing to stop.
    const wait = first.current ? 0 : 160;
    first.current = false;
    const h = setTimeout(() => {
      api.portfolio
        .rebalancePlan({ instanceId, newCash: cash ?? "0", allowTaxableSells: taxable, minTrade: minTrade ?? "0", fractional, ...(cashTo ? { cashAccountId: cashTo } : {}) })
        .then((p) => {
          if (!live) return;
          setPlan(p);
          checklistEvent("rebalance.checked");
        })
        .catch((e) => notify.fromError(e, "Couldn’t plan the rebalance"));
    }, wait);
    return () => {
      live = false;
      clearTimeout(h);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, instanceId, read, rev]);

  const classes = useMemo(() => {
    if (!s) return [];
    const list = s.allocation.slice().sort((a, b) => CLASS_ORDER.indexOf(a.assetClass) - CLASS_ORDER.indexOf(b.assetClass));
    return list.map((a) => ({ ...a, after: plan?.after.find((x) => x.assetClass === a.assetClass)?.pct ?? a.current }));
  }, [s, plan]);
  const outside = plan?.stillOutside ?? [];
  const planNotes = sayNotes(plan?.notes ?? []);
  // Cash the plan could not place — new cash plus what already sits in the receiving account (nothing held to buy in
  // an underweight class, the minimum trade, whole shares).
  const cashLeft = plan ? Math.max(0, num(plan.cashLeft ?? "0")) : 0;
  const buys = plan?.trades.filter((x) => x.side === "buy").reduce((a, x) => a + num(x.amount), 0) ?? 0;
  const sells = plan?.trades.filter((x) => x.side === "sell").reduce((a, x) => a + num(x.amount), 0) ?? 0;
  const copy = async () => {
    if (!plan) return;
    const lines = plan.trades.map((x) => `${x.side.toUpperCase()} ${fmtQty(x.qty)} ${ticker(x.symbol)} (~${fmtWhole(x.amount)}) in ${book.accounts.get(x.accountId)?.name ?? "account"}`);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify.success("Trade list copied", { description: "Paste it next to your broker’s order screen." });
    } catch {
      notify.error("Couldn’t copy to the clipboard");
    }
  };
  const allDone = !!plan?.trades.length && plan.trades.every((x) => done.has(tradeKey(x)));
  const keys = useRowKeys({ ids: plan?.trades.map(tradeKey) ?? [], onOpen: tick, onToggle: tick });
  if (!s) return <Skeleton height={420} radius={10} />;
  const cur = s.totalValue.currency;
  const whole = (v: number | string, signed = false) => <Sensitive>{fmtWhole(v, { currency: cur, signed })}</Sensitive>;
  const n = plan?.trades.length ?? 0;
  const gains = !!plan?.trades.some((x) => x.estRealizedGain && num(x.estRealizedGain) !== 0);
  const top = Math.max(1, ...classes.map((c) => Math.max(c.current, c.after, c.target)));
  const names = classList(outside);
  const one = outside.length === 1 && !names.endsWith("s");
  const into = book.accountList.find((a) => a.id === cashTo)?.name;
  const chosen = [into && book.accountList.length > 1 ? `into ${into}` : null, `trades of ${fmtWhole(minTrade ?? "0", { currency: cur })} or more`, taxable ? "taxable sales allowed" : "no taxable sales", fractional ? null : "whole shares"].filter(Boolean).join(", ");
  return (
    <div className="mb">
      <p className="mo-said pf-plan-said">
        {!plan ? (
          "\u00a0"
        ) : startedOn ? (
          <>
            {allDone ? `All ${n} trades done.` : `Plan from ${dayLabel(startedOn)}, ${done.size} of ${n} done.`}{" "}
            <button type="button" className="mo-inline" onClick={() => setAsking({})}>
              Make a new plan
            </button>
          </>
        ) : !n ? (
          "\u00a0"
        ) : outside.length ? (
          `${n === 1 ? "This trade brings" : `These ${n} trades bring`} you closer to your targets; ${names} ${one ? "stays" : "stay"} off target.`
        ) : (
          `${n === 1 ? "This trade brings" : `These ${n} trades bring`} you back to your targets.`
        )}
      </p>
      <div className="mo-two pf-plan">
        <Section
          title="Trades"
          summary={plan && n ? <>{sells > 0 ? <>sell {whole(sells)}, </> : null}buy {whole(buys)}{cashLeft >= 1 ? <>, {whole(cashLeft)} stays in cash</> : null}</> : undefined}
          action={
            n ? (
              <Button size="sm" variant="link" onClick={copy}>
                Copy list
              </Button>
            ) : undefined
          }
        >
          {!plan ? (
            <Skeleton height={200} radius={10} />
          ) : !n ? (
            <p className="mo-none">
              {outside.length ? `Nothing to trade with these settings, although ${names} ${one ? "is" : "are"} off target. ${planNotes.length ? `${planNotes.join(". ")}. ` : ""}${taxable ? "Add new cash to move closer." : "Add new cash, or allow sales in taxable accounts."}` : "Nothing to trade: every class is close to its target. Add new cash to see where it would go."}
            </p>
          ) : (
            <ul className="mo-list" {...keys.list} aria-label="Trades. Space ticks one off.">
              {plan.trades.map((x) => {
                const k = tradeKey(x);
                const acct = book.accounts.get(x.accountId);
                const gain = num(x.estRealizedGain);
                return (
                  <li key={k} className="mo-fact pf-trade" data-done={done.has(k) ? "" : undefined}>
                    <Checkbox tabIndex={-1} checked={done.has(k)} onCheckedChange={() => tick(k)} aria-label={`${x.side === "buy" ? "Buy" : "Sell"} ${ticker(x.symbol)}: done`} />
                    <button type="button" className="mo-who" {...keys.row(k)} onClick={() => tick(k)}>
                      {x.side === "buy" ? "Buy" : "Sell"} <b>{ticker(x.symbol)}</b>
                      <span className="mo-note">
                        <Sensitive>{fmtQty(x.qty)}</Sensitive> shares{acct ? `, ${acct.name}` : ""}
                      </span>
                    </button>
                    {/* Done at the broker is not yet recorded here: without it the holdings stay as they were. */}
                    {recorded.has(k) ? (
                      <span className="mo-note">Recorded</span>
                    ) : (
                      <Button size="sm" variant="link" className={done.has(k) ? undefined : "mo-quietkey"} onClick={() => setRecording({ key: k, start: { kind: x.side, symbol: x.symbol, accountId: x.accountId, qty: x.qty, price: num(x.qty) > 0 ? unitPrice(num(x.amount) / num(x.qty)) : undefined } })}>
                        Record it
                      </Button>
                    )}
                    {gains ? <span className="pf-trade-gain">{gain ? <>gain {whole(gain, true)}</> : null}</span> : null}
                    <span className="mo-amt pf-trade-amt" data-sensitive="">
                      {whole(x.amount)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {n && planNotes.length ? <p className="mo-none">{planNotes.join(". ")}.</p> : n && cashLeft >= 1 ? <p className="mo-none">Lower the smallest trade or allow fractional shares to place more of the cash.</p> : null}
          {plan && num(plan.estRealizedGain) !== 0 ? <p className="mo-none">The sales would add about {whole(plan.estRealizedGain, true)} to this year’s gains.</p> : null}
        </Section>
        <div className="flex flex-col gap-8 min-w-0">
          <section aria-label="What to plan with">
            <MoneyField label="New cash to invest" value={cash} currency={cur} onChange={(v) => change(() => setCash(v))} />
            <Fold scope={instanceId} name="rebalance:options" title="Options" className="pf-options">
              <div className="flex flex-col gap-4">
                {book.accountList.length > 1 ? <Select label="Put new cash in" value={cashTo} onValueChange={(v) => change(() => setCashAccount(v))} options={book.accountList.map((a) => ({ value: a.id, label: a.name }))} /> : null}
                <MoneyField label="Smallest trade worth making" value={minTrade} currency={cur} onChange={(v) => change(() => setMinTrade(v))} />
                <Switch checked={taxable} onCheckedChange={(v) => change(() => setTaxable(v))} label="Allow sales in taxable accounts" description="Losses are sold first, then the lots that cost most." />
                <Switch checked={fractional} onCheckedChange={(v) => change(() => setFractional(v))} label="Fractional shares" description="Off rounds to whole shares." />
              </div>
            </Fold>
            <p className="mo-none pf-chosen">{chosen[0].toUpperCase() + chosen.slice(1)}.</p>
          </section>
          <Section
            title="After these trades"
            action={
              book.dbs.targets ? (
                <Button size="sm" variant="link" onClick={() => navigate({ t: "db", id: book.dbs.targets! })}>
                  Edit targets
                </Button>
              ) : undefined
            }
          >
            <ul className="mo-list pf-after">
              {classes.map((c) => (
                <li key={c.assetClass} data-off={outside.includes(c.assetClass) ? "" : undefined} style={{ "--now-at": share(c.target, top) } as CSSProperties}>
                  <span className="pf-after-name">{classLabel(c.assetClass)}</span>
                  <span className="pf-after-vals tabular" title={`Target ${fmtPct(c.target / 100, 0)}`}>
                    {Math.round(c.current) === Math.round(c.after) ? null : <>{fmtPct(c.current / 100, 0)} to </>}
                    <b>{fmtPct(c.after / 100, 0)}</b>
                  </span>
                  <span className="mb-track" aria-hidden style={{ "--c": "var(--accent-solid)" } as CSSProperties}>
                    <em style={{ "--k": share(c.current, top) } as CSSProperties} />
                    {c.after > 0 ? <i style={{ "--k": share(c.after, top) } as CSSProperties} /> : null}
                    <b />
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
      <p className="mo-none">
        Amounts are approximate: prices move between planning and trading. Selling in a taxable account can mean tax to pay.{" "}
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="mo-inline">
              How the tax estimate works
            </button>
          </PopoverTrigger>
          <PopoverContent className="fh-figure-pop">
            <div className="fh-figure-title">The tax estimate</div>
            <p className="fh-figure-def">{basisSaleNote(book.accountList.filter((a) => a.tax === "taxable").map((a) => book.basisOf(a.id)), book.basisDefault)}</p>
          </PopoverContent>
        </Popover>
      </p>
      <Suspense fallback={null}>
        {recording ? <TradeDialog instanceId={instanceId} book={book} start={recording.start} onClose={() => setRecording(null)} onDone={() => { keep({ done, recorded: new Set(recorded).add(recording.key) }); book.reload(); }} /> : null}
      </Suspense>
      <AlertDialog
        open={!!asking}
        onOpenChange={(o) => !o && setAsking(null)}
        title="Make a new plan?"
        description={`You have ticked ${plural(done.size, "trade")} of this one. A new plan starts from the holdings recorded here, without the ticks.`}
        confirmLabel="Make a new plan"
        onConfirm={() => planAgain(asking?.change)}
      />
    </div>
  );
}

/** A length on the bars' shared scale. */
const share = (v: number, top: number): string => `${Math.round((v / top) * 1000) / 10}%`;
