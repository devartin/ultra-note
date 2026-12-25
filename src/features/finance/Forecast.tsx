/**
 * Forecast (§15.5, calm plan of Money C5): the answer as a sentence ("You stay above $500 for the next 90 days."), then
 * the chart. How it is worked out opens from the sentence; the bills and income counted are a closed section.
 */
import { FileUp, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { FanChart } from "@/charts/Fan";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { dayLabel, todayIso, fmtWhole, num, toMoney } from "./shared/format";
import { Fold } from "./shared/Fold";
import { useAsync, useDbChanged } from "./shared/hooks";
import { ChartKey, Quiet } from "./shared/ui";
import { baseCurrency } from "./shared/currency";
import { needsBalance, useLedgerCtx } from "./MoneyHQ/ledger";
import { useMoney } from "./MoneyHQ/MoneyHQ";
import { occurrences } from "./MoneyHQ/recurrence";

export default function Forecast({ instanceId }: { instanceId: Id }) {
  const l = useLedgerCtx();
  const { go, openImport } = useMoney();
  const [horizon, setHorizon] = useState<"30" | "60" | "90">("90");
  const fc = useAsync(() => api.finance.forecast({ instanceId, horizonDays: Number(horizon), band: true }), [instanceId, horizon]);
  useDbChanged(l.dbIds, fc.reload, 500);
  // The backend projects cash on hand: every open, on-budget checking, savings and cash account in the base currency
  // (Rust `finance_forecast`), so the history and the scheduled flows below cover the same accounts.
  const cash = useMemo(() => l.accounts.filter((a) => ["checking", "savings", "cash"].includes(a.type) && a.onBudget && !a.closed && (!a.currency || a.currency === l.currency)), [l.accounts, l.currency]);
  const cashIds = useMemo(() => new Set(cash.map((a) => a.id)), [cash]);
  const checking = cash.length ? { name: cash.length === 1 ? cash[0].name : "Cash on hand", balance: cash.reduce((t, a) => t + Math.round(a.balance * 100), 0) / 100 } : undefined;
  const today = todayIso();

  const data = useMemo(() => {
    if (!fc.data || !checking) return [];
    // 30 days of actual history, then the projection (median ≈ deterministic path).
    const hist: { x: string; actual: number }[] = [];
    // The backend's end-of-day balances (oldest first), summed over the cash accounts; the last 31 days end today.
    const days = Array.from({ length: 31 }, (_, i) => cash.reduce((t, a) => t + Math.round((a.history[a.history.length - 31 + i] ?? a.balance) * 100), 0) / 100);
    days.forEach((actual, i) => hist.push({ x: shift(today, i - (days.length - 1)), actual }));
    if (!hist.length) hist.push({ x: today, actual: checking.balance });
    const proj = fc.data.t.map((x, i) => ({ x, p10: fc.data!.p10?.[i], p50: fc.data!.balance[i], p90: fc.data!.p90?.[i] }));
    const joint = { ...hist[hist.length - 1], p10: hist[hist.length - 1].actual, p50: hist[hist.length - 1].actual, p90: hist[hist.length - 1].actual };
    return [...hist.slice(0, -1), joint, ...proj];
  }, [fc.data, checking, cash, today]);

  const end = fc.data ? fc.data.balance[fc.data.balance.length - 1] : 0;
  const min = fc.data ? Math.min(...fc.data.balance) : 0;
  const minIdx = fc.data ? fc.data.balance.indexOf(min) : -1;
  const p10min = fc.data?.p10 ? Math.min(...fc.data.p10) : null;
  const breach = fc.data?.breaches[0];
  const threshold = fc.data?.threshold;
  // The cautious path may cross the line although the expected one does not: that is a risk too, said as one.
  const tight = !breach && threshold !== undefined && p10min !== null && p10min < threshold;
  const flows = useMemo(() => {
    if (!checking) return [];
    const last = shift(today, Number(horizon));
    const list: { day: string; name: string; amount: number }[] = [];
    for (const r of l.recurring) if (!r.accountId || cashIds.has(r.accountId)) for (const d of occurrences(r.rrule, r.dtstart, shift(today, 1), last)) list.push({ day: d, name: r.name, amount: r.amount });
    return list.sort((a, b) => (a.day < b.day ? -1 : 1));
  }, [l.recurring, checking, cashIds, today, horizon]);

  // Nothing to project from yet: a flat line at zero with a low-balance alert says less than nothing.
  if (!l.loading && ((l.counts.txns === 0 && !l.recurring.length) || !cash.length)) {
    return (
      <section>
        {cash.length ? (
          <Quiet
            title="Where your balance is heading"
            body="Add your bills and income, or import a file from your bank, to see the next 90 days."
            action={
              <div className="flex items-center gap-2">
                <Button size="md" variant="primary" icon={Plus} onClick={() => go("recurring")}>
                  Add bills and income
                </Button>
                <Button size="md" variant="secondary" icon={FileUp} onClick={openImport}>
                  Import a file
                </Button>
              </div>
            }
          />
        ) : (
          <Quiet title="Where your balance is heading" body="Add a checking, savings or cash account to see it." action={<Button size="sm" variant="primary" onClick={() => go("accounts")}>Open accounts</Button>} />
        )}
      </section>
    );
  }
  // It starts from what is in the accounts today: without that it would foretell a shortage out of nothing.
  const unknown = cash.find(needsBalance);
  if (unknown)
    return <Quiet title="Where your balance is heading" body={`It starts from what is in your ${unknown.name} account today.`} action={<Button size="md" variant="primary" onClick={() => go("accounts")}>Set balance</Button>} />;
  const cur = l.currency || baseCurrency();
  const whole = (v: number) => <Sensitive>{fmtWhole(v, { currency: cur })}</Sensitive>;
  const who = breach ? (l.acct.get(breach.accountId)?.name ?? checking?.name) : checking?.name;
  const limit = breach ? (l.acct.get(breach.accountId)?.lowThreshold ?? threshold ?? 0) : (threshold ?? 0);
  return (
    <>
      <section className="mo-stand">
        {!fc.data ? (
          <Skeleton width={420} height={36} radius={6} />
        ) : (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="mf-said fh-figure fh-figure-block" aria-haspopup="dialog" data-over={breach ? "" : undefined}>
                {breach ? (
                  <>
                    {who} may drop to {whole(num(breach.amount))} around {dayLabel(breach.date)}.
                  </>
                ) : min < 0 ? (
                  <>You may run out around {dayLabel(fc.data.t[minIdx])}.</>
                ) : (
                  <>
                    You stay above {whole(threshold !== undefined && min >= threshold ? threshold : Math.floor(min))} for the next {horizon} days.
                  </>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="fh-figure-pop">
              <div className="fh-figure-title">How this is worked out</div>
              <p className="fh-figure-def">What is in {cash.length === 1 ? cash[0].name : "your checking, savings and cash accounts"} today, then your scheduled bills and income on their days, and what you usually spend a day (the last 90 days, without the bills).</p>
              <dl className="fh-figure-inputs">
                <div><dt>Today</dt><dd className="tabular">{whole(checking?.balance ?? 0)}</dd></div>
                <div><dt>Lowest, around {minIdx >= 0 ? dayLabel(fc.data.t[minIdx]) : ""}</dt><dd className="tabular">{whole(min)}</dd></div>
                <div><dt>In {horizon} days</dt><dd className="tabular">{whole(end)}</dd></div>
                {p10min !== null ? <div><dt>Lowest if spending runs high</dt><dd className="tabular">{whole(p10min)}</dd></div> : null}
                {threshold !== undefined ? <div><dt>Low-balance limit</dt><dd className="tabular">{whole(limit)}</dd></div> : null}
              </dl>
              <p className="fh-figure-def">Each account keeps its own low-balance limit.</p>
              <button type="button" className="fh-figure-action" onClick={() => go("accounts")}>
                See accounts
              </button>
            </PopoverContent>
          </Popover>
        )}
        <p className="mo-said">
          {!fc.data ? (
            "\u00a0"
          ) : breach ? (
            <>
              That is below {whole(limit)}.{breach.topOutflows.length ? ` Before then: ${breach.topOutflows.join(", ")}.` : ""}
            </>
          ) : tight ? (
            <>It could get tight: if spending runs high, it may drop to {whole(p10min ?? 0)}.</>
          ) : (
            <>
              {whole(checking?.balance ?? 0)} today, {whole(end)} on {dayLabel(fc.data.t[fc.data.t.length - 1])}.
            </>
          )}
        </p>
      </section>
      <section aria-label="Projected balance">
        <div className="flex justify-end mb-2">
          <Segmented value={horizon} onValueChange={setHorizon} options={[{ value: "30", label: "30 days" }, { value: "60", label: "60 days" }, { value: "90", label: "90 days" }]} aria-label="How far ahead" />
        </div>
        {/* The fan reveals once, when the forecast first arrives; another range redraws in place (brief §4). */}
        <div className="fh-fan" key={fc.data ? 1 : 0} data-reveal="">
          <FanChart data={data} height={300} currency={cur} xFormat={(v) => dayLabel(String(v))} target={fc.data?.threshold !== undefined && p10min !== null && p10min < fc.data.threshold * 4 + 1500 ? { value: fc.data.threshold, label: "Low balance" } : undefined} loading={fc.loading && !fc.data} summaryLabel={`Projected balance, ${checking?.name ?? "cash on hand"}`} />
        </div>
        <ChartKey items={[{ label: "So far", color: "var(--accent-solid)" }, { label: "Expected", color: "var(--accent-solid)", dashed: true }, { label: "Likely range", color: "var(--accent-soft)" }]} />
      </section>
      <Fold scope={instanceId} name="scheduled" title="Bills and income counted" summary={flows.length}>
        {flows.length ? (
          <ul className="mo-list">
            {flows.map((f, i) => (
              <li key={i} className="mo-due">
                <span className="mo-when">{flows[i - 1]?.day === f.day ? "" : dayLabel(f.day)}</span>
                <span className="mo-who">{f.name}</span>
                <Amount value={toMoney(f.amount, cur)} signed={f.amount > 0} className={f.amount > 0 ? "mo-amt emp-gain" : "mo-amt"} align="end" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mo-none">
            Nothing is scheduled.{" "}
            <button type="button" className="mo-inline" onClick={() => go("recurring")}>
              Add bills and income
            </button>
          </p>
        )}
      </Fold>
    </>
  );
}

function shift(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
