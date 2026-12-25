/**
 * Debt (§15.5, calm plan of Money C5): the month you are debt-free, and one sentence that says what the extra is worth.
 * Then the two things you choose (how much extra, what to pay off first), one chart at a time (the total, each debt, or
 * the race of the two best-known orders) beside the order they go in. The debts are Money's loan and card accounts; "Try
 * other numbers" edits them as a what-if that never touches the accounts.
 */
import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { DebtPlan, DebtStrategy } from "@/backend/types";
import { LineChart } from "@/charts/Line";
import { Button } from "@/ui/Button";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { NumberField } from "@/ui/NumberField";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Slider } from "@/ui/Slider";
import { Skeleton } from "@/ui/Skeleton";
import { DebtRace } from "./DebtRace";
import { StackedAreaChart } from "./shared/charts";
import { addMonths, monthLabel, num, fmtPct, fmtWhole, plural } from "./shared/format";
import { baseCurrency } from "./shared/currency";
import { Quiet } from "./shared/ui";
import { Fold } from "./shared/Fold";
import { debtInputs, debtPlanStart, sumCents, useLedgerCtx } from "./MoneyHQ/ledger";
import { useMoney } from "./MoneyHQ/MoneyHQ";
import { longMonth } from "./MoneyHQ/widgets";
import { Figure } from "./shared/Figure";
import { choiceToSave, DEFAULT_DEBT_PLAN, loadDebtPlanChoice, saveDebtPlanChoice, STRATEGY_LABEL, useDebtPlanChoice } from "./shared/debtPlanChoice";

interface DebtRow {
  key: string;
  name: string;
  balance: string;
  aprPct: string;
  minPayment: string;
}

/** `old`: what the plan is called in books, for people who know it. */
const STRATS: { id: DebtStrategy; title: string; short: string; old: string }[] = [
  { id: "avalanche", title: STRATEGY_LABEL.avalanche, short: "Highest rate", old: "avalanche" },
  { id: "snowball", title: STRATEGY_LABEL.snowball, short: "Smallest balance", old: "snowball" },
  { id: "hybrid", title: STRATEGY_LABEL.hybrid, short: "Mixed", old: "two quick wins, then the highest rate" },
];

export default function DebtPlanner() {
  const l = useLedgerCtx();
  const { instanceId } = useMoney();
  const saved = useDebtPlanChoice(instanceId);
  useEffect(() => void loadDebtPlanChoice(instanceId), [instanceId]);
  const [debts, setDebts] = useState<DebtRow[] | null>(null);
  const [extra, setExtra] = useState(saved?.extra ?? DEFAULT_DEBT_PLAN.extra);
  const [strategy, setStrategy] = useState<DebtStrategy>(saved?.strategy ?? DEFAULT_DEBT_PLAN.strategy);
  // The saved choice arrives from the vault: start from it once, unless the user has already changed something.
  const interacted = useRef(false);
  useEffect(() => {
    if (!saved || interacted.current) return;
    setStrategy(saved.strategy);
    setExtra(saved.extra);
  }, [saved]);
  const [plans, setPlans] = useState<Record<string, DebtPlan> | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The plan follows the ledger's loan and card accounts — one added, paid off or changed while this tab is open shows
  // at once (fix1 K3) — until the list is edited here as a what-if, which then stays as edited.
  const ledgerList = useMemo(() => debtInputs(l.accounts), [l.accounts]);
  const ledgerDebts = useMemo(() => JSON.stringify(ledgerList.map((d) => [d.name, d.balance, d.aprPct, d.minPayment])), [ledgerList]);
  const whatIf = useRef(false);
  const editDebts = (f: (ds: DebtRow[] | null) => DebtRow[] | null) =>
    setDebts((ds) => {
      const next = f(ds);
      // A blur that commits the value already shown is not an edit.
      if (JSON.stringify(next) !== JSON.stringify(ds)) whatIf.current = true;
      return next;
    });
  useEffect(() => {
    if (l.loading || whatIf.current) return;
    setDebts((prev) => (prev && JSON.stringify(prev) === JSON.stringify(ledgerList) ? prev : ledgerList));
  }, [l.loading, ledgerDebts, ledgerList]);

  const startMonth = debtPlanStart();
  const reqKey = JSON.stringify({ debts, extra });
  useEffect(() => {
    if (!debts?.length) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const base = { debts: debts.map(({ name, balance, aprPct, minPayment }) => ({ name, balance, aprPct, minPayment })), extraMonthly: String(extra), startMonth };
        const out: Record<string, DebtPlan> = {};
        await Promise.all(STRATS.map(async (s) => (out[s.id] = await api.finance.debtPlan({ ...base, strategy: s.id }))));
        if (live) {
          setPlans(out);
          setError(null);
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Couldn’t compute the plan");
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey]);

  // "Your plan" (definitions.ts `debtFree.plan`) is what the user chose here — saved only by a user action (picking a
  // strategy, releasing the slider), never by opening the planner, and only while the debts are the ledger's, not an
  // edited what-if. Until then the Overview keeps `debtFree.minimum`.
  const isLedger = !!debts && JSON.stringify(debts.map((d) => [d.name, d.balance, d.aprPct, d.minPayment])) === ledgerDebts;
  const choose = (next: { strategy?: DebtStrategy; extra?: number }) => {
    interacted.current = true;
    const st = next.strategy ?? strategy;
    const ex = next.extra ?? extra;
    if (next.strategy) setStrategy(next.strategy);
    if (next.extra !== undefined) setExtra(next.extra);
    // Only a real edit is written (choiceToSave): opening, computing, or committing what was already shown saves nothing.
    const c = choiceToSave(saved, { strategy: st, extra: ex }, isLedger);
    if (c) void saveDebtPlanChoice(instanceId, c);
  };
  const isYourPlan = isLedger && !!saved && saved.strategy === strategy && saved.extra === extra;

  const summary = plans?.avalanche.strategies ?? [];
  const byId = Object.fromEntries(summary.map((s) => [s.strategy, s]));
  const best = summary.filter((s) => s.strategy !== "minimum").sort((a, b) => num(a.totalInterest) - num(b.totalInterest))[0]?.strategy;
  const minimum = byId.minimum;
  // The simulation stops at 600 months: minimums that never pay the debts off.
  const minNever = !!minimum && minimum.months >= 600;
  const sel = byId[strategy];
  const plan = plans?.[strategy];

  const comparison = useMemo(() => {
    if (!plans) return [];
    const len = Math.max(...STRATS.map((s) => plans[s.id].schedule.length));
    // Each month's total comes summed from Rust (`PlanRow::total`, 3c perf P2-13).
    const total = (p: DebtPlan, i: number) => (i >= p.schedule.length ? 0 : num(p.schedule[i]?.total));
    // The what-if inputs are edited here: summed in whole cents (exact), not floats.
    const start = sumCents((debts ?? []).map((d) => num(d.balance)));
    const pts = [{ m: addMonths(startMonth, -1), avalanche: start, snowball: start, hybrid: start }];
    for (let i = 0; i < len; i++) pts.push({ m: addMonths(startMonth, i), avalanche: total(plans.avalanche, i), snowball: total(plans.snowball, i), hybrid: total(plans.hybrid, i) });
    return pts;
  }, [plans, debts, startMonth]);

  const [view, setView] = useState<"total" | "each" | "race">("total");
  // unselected strategies recede as tertiary dashes; the chosen one renders last (on top)
  const chartSeries = useMemo(
    () => [...STRATS.filter((s) => s.id !== strategy).map((s) => ({ key: s.id, label: s.title, color: "var(--text-tertiary)", dashed: true })), ...STRATS.filter((s) => s.id === strategy).map((s) => ({ key: s.id, label: s.title, color: "var(--accent-solid)" }))],
    [strategy],
  );

  const stack = useMemo(() => {
    if (!plan || !debts) return [];
    return plan.schedule.map((row) => ({ m: row.month, ...Object.fromEntries(debts.map((d) => [d.key, num(row.balances[d.name])])) }));
  }, [plan, debts]);

  const order = useMemo(() => {
    if (!plan || !debts) return [];
    return debts
      .map((d) => {
        const idx = plan.schedule.findIndex((r) => num(r.balances[d.name]) <= 0.004);
        return { d, month: idx >= 0 ? plan.schedule[idx].month : null, idx };
      })
      .sort((a, b) => (a.idx < 0 ? 9999 : a.idx) - (b.idx < 0 ? 9999 : b.idx));
  }, [plan, debts]);

  if (l.loading || !debts) return <Skeleton height={420} radius={10} />;
  if (!debts.length)
    return (
      <Quiet title="You owe nothing" body="None of your accounts has a balance owed. If one does, this shows the fastest way out." action={<Button variant="secondary" onClick={() => editDebts(() => [{ key: "new", name: "New debt", balance: "1000", aprPct: "18", minPayment: "35" }])}>Try some numbers</Button>} />
    );

  // The what-if inputs are edited on this screen (no round trip per keystroke): whole cents, exact.
  const totalDebt = sumCents(debts.map((d) => num(d.balance)));
  const totalMin = sumCents(debts.map((d) => num(d.minPayment)));
  const cur = l.currency || baseCurrency();
  const whole = (v: number) => <Sensitive>{fmtWhole(Math.round(v), { currency: cur })}</Sensitive>;
  const sooner = sel && minimum && !minNever ? Math.max(0, minimum.months - sel.months) : 0;
  const never = !!sel && sel.months >= 600;
  const date = sel ? (never ? "Never" : longMonth(sel.payoffDate.slice(0, 7), true)) : "";
  const least = best ? byId[best] : undefined;
  const xf = (v: unknown) => `${monthLabel(String(v), true)} ’${String(v).slice(2, 4)}`;
  return (
    <>
      <section className="mo-stand">
        <p className="mo-label">{isLedger ? "Debt-free" : "Debt-free in this what-if"}</p>
        {!sel ? (
          <Skeleton width={220} height={36} radius={6} />
        ) : (
          <div className="mo-figure md-when">
            {isYourPlan ? (
              <Figure id="debtFree.plan" block inputs={[{ label: "Pay off first", value: STRATEGY_LABEL[strategy], sensitive: false }, { label: "Extra a month", value: fmtWhole(extra, { currency: cur }) }, { label: "Months", value: String(sel.months), sensitive: false }]}>
                {date}
              </Figure>
            ) : (
              date
            )}
          </div>
        )}
        <p className="mo-said">
          {!sel ? (
            "\u00a0"
          ) : never ? (
            "These payments don’t cover the interest, so the balance never reaches zero. Add something extra each month."
          ) : minNever ? (
            <>With {whole(extra)} extra a month. The minimums alone would never clear it: they don’t cover the interest.</>
          ) : extra > 0 ? (
            <>
              With {whole(extra)} extra a month: {plural(sooner, "month")} sooner than paying only the minimums, and {whole(num(sel.interestSavedVsMin))} less interest.
            </>
          ) : (
            <>Paying the minimums, {whole(totalMin)} a month. Anything extra brings it closer.</>
          )}
          {!isLedger ? (
            <>
              {" "}
              <button
                type="button"
                className="mo-inline"
                onClick={() => {
                  whatIf.current = false;
                  setDebts(ledgerList);
                }}
              >
                Back to my accounts
              </button>
            </>
          ) : null}
        </p>
        {error ? <p className="mo-said text-danger-text">{error}</p> : null}
      </section>

      <section className="md-choose" aria-label="Your plan">
        <div className="md-extra">
          <span className="mo-label">Extra each month</span>
          <MoneyField
            size="sm"
            value={String(extra)}
            currency={cur}
            onChange={noop}
            onCommit={(v) => choose({ extra: Math.min(100_000, Math.max(0, Math.round(num(v)))) })}
            aria-label="Extra each month"
            wrapperClassName="w-[104px]"
          />
          <Slider value={[Math.min(extra, SLIDER_MAX)]} onValueChange={(v) => { interacted.current = true; setExtra(v[0]); }} onValueCommit={(v) => choose({ extra: v[0] })} min={0} max={SLIDER_MAX} step={25} formatValue={(n) => fmtWhole(n, { currency: cur })} aria-label="Extra monthly payment" />
          <span className="mo-note">on top of {whole(totalMin)} in minimums</span>
        </div>
        <div className="md-first">
          <span className="mo-label">Pay off first</span>
          <Segmented value={strategy} onValueChange={(v) => choose({ strategy: v })} aria-label="Pay off first" options={STRATS.map((x) => ({ value: x.id, label: x.short }))} />
          {least ? (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="fh-figure mo-note" aria-haspopup="dialog">
                  {best === strategy ? "This costs the least interest" : <>{STRATS.find((x) => x.id === best)?.title} costs {whole(num(sel?.totalInterest) - num(least.totalInterest))} less</>}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="fh-figure-pop">
                <div className="fh-figure-title">Three ways to pay it off</div>
                <dl className="fh-figure-inputs">
                  {STRATS.map((x) => {
                    const p = byId[x.id];
                    return p ? (
                      <div key={x.id}>
                        <dt>
                          {x.title}
                          <span className="block text-caption text-tertiary">{x.old}</span>
                        </dt>
                        <dd className="tabular">
                          {monthLabel(p.payoffDate)}
                          <span className="block text-caption text-tertiary">{whole(num(p.totalInterest))} interest</span>
                        </dd>
                      </div>
                    ) : null;
                  })}
                </dl>
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
      </section>

      <div className="mo-two">
        <section className="min-w-0" aria-label="Your debts over time">
          <div className="flex items-center gap-4 mb-3">
            <Segmented value={view} onValueChange={setView} aria-label="Show" options={[{ value: "total", label: "Total" }, { value: "each", label: "Each debt" }, { value: "race", label: "Race" }]} />
            <span className="mo-note">{view === "race" ? "Highest rate first against smallest balance first." : <>{whole(totalDebt)} today</>}</span>
          </div>
          {view === "total" ? (
            <LineChart
              // remount on a new pick: lines are layered by mount order, and the chosen line must draw on top
              key={strategy}
              data={comparison}
              x="m"
              series={chartSeries}
              colorBySign={false}
              startReference={false}
              height={260}
              includeZero
              xFormat={xf}
              summaryLabel="Total debt by plan"
              currency={cur}
              loading={!plans}
            />
          ) : view === "each" ? (
            <StackedAreaChart data={stack} x="m" series={debts.map((d) => ({ key: d.key, label: d.name }))} height={260} xFormat={xf} summary="Debt balances over time" loading={!plan} />
          ) : plans ? (
            <DebtRace plans={plans} debts={debts} minimumLabel={minimum ? (minNever ? "never" : monthLabel(minimum.payoffDate)) : undefined} />
          ) : (
            <Skeleton height={260} radius={10} />
          )}
        </section>
        <Section title="Payoff order">
          <ol className="mo-list">
            {order.map(({ d, month }) => (
              <li key={d.key} className="mo-fact md-debt">
                <span className="mo-who">
                  <span className="block truncate">{d.name}</span>
                  <span className="block mo-note">
                    {whole(num(d.balance))} at {fmtPct(num(d.aprPct) / 100, 2)}
                  </span>
                </span>
                <span className="mo-amt tabular">{month ? monthLabel(month) : "Never"}</span>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      <Fold scope={instanceId} name="whatif" title="Try other numbers" summary="Your accounts are not changed">
        <div className="md-table">
          <div className="md-row md-head">
            <span className="md-name">Name</span>
            <span className="md-num">Owed</span>
            <span className="md-num">Interest a year</span>
            <span className="md-num">Minimum a month</span>
            <span className="md-end" />
          </div>
          {debts.map((d, i) => (
            <div key={d.key} className="md-row">
              <Input size="sm" value={d.name} onChange={(e) => editDebts((ds) => ds!.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} wrapperClassName="md-name" aria-label="Debt name" />
              <MoneyField size="sm" value={d.balance} currency={cur} onChange={noop} onCommit={(v) => editDebts((ds) => ds!.map((x, j) => (j === i ? { ...x, balance: v ?? "0" } : x)))} wrapperClassName="md-num" aria-label={`Owed on ${d.name}`} />
              <NumberField size="sm" value={num(d.aprPct)} onChange={noop} onCommit={(v) => editDebts((ds) => ds!.map((x, j) => (j === i ? { ...x, aprPct: String(v ?? 0) } : x)))} step={0.1} min={0} max={99} suffix="%" wrapperClassName="md-num" aria-label={`Interest a year on ${d.name}`} />
              <MoneyField size="sm" value={d.minPayment} currency={cur} onChange={noop} onCommit={(v) => editDebts((ds) => ds!.map((x, j) => (j === i ? { ...x, minPayment: v ?? "0" } : x)))} wrapperClassName="md-num" aria-label={`Minimum payment on ${d.name}`} />
              <span className="md-end">
                <IconButton icon={X} size="sm" label={`Leave ${d.name} out`} disabled={debts.length <= 1} onClick={() => editDebts((ds) => ds!.filter((_, j) => j !== i))} />
              </span>
            </div>
          ))}
          <Button size="sm" variant="link" icon={Plus} onClick={() => editDebts((ds) => [...ds!, { key: `w${Date.now()}`, name: "What-if debt", balance: "2500", aprPct: "19.9", minPayment: "50" }])}>
            Add a debt
          </Button>
        </div>
      </Fold>
    </>
  );
}

/** As far as the slider goes; more can be typed. */
const SLIDER_MAX = 2000;

/** Debt rows commit on blur (live field values are not written while typing). */
const noop = () => undefined;
