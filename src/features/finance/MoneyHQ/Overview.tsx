/**
 * Money HQ overview: net-worth hero with scrub readout, key figures, budget envelopes, spending by category, cash
 * flow, recent transactions, upcoming bills and insights. Every headline number is a `<Figure>` (shared/Figure.tsx):
 * one label and one definition from shared/definitions.ts, with its inputs one click away. Numbers are final from the
 * first frame (K3: no count-up on arrival).
 *
 * First frame (1.0 brief §5, 3d M1: ≤ 300 ms with 20k transactions, also when opened while Rust still builds the cold
 * ledger): the hub asks for the primary reads while it renders (`primeOverview`), and the primary content — the net
 * worth figure, the side metrics, the budget, recent transactions and upcoming bills — paints first. The secondary
 * cards (the net worth chart, spending by category, where the money went, insights) mount once that frame is on
 * screen, one per painted frame (`useSecondaryStage`): their reads and their heavier rendering never hold it back,
 * no single task freezes the page after it appears, and their placeholders
 * (`Pending`) do not count as loading for `emp:route-ready`, which therefore marks the primary content with its real
 * numbers.
 */
import { ArrowRight, CalendarClock, CheckCircle2, PiggyBank, Repeat } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/backend";
import type { FinanceOverview, Id, Insight, SpendingSlice } from "@/backend/types";
import type { LineChart as LineChartC } from "@/charts/Line";
import type { Sankey as SankeyC } from "@/charts/Sankey";
import { useChartTheme, seriesColor } from "@/charts/theme";
import type { SankeyData } from "@/backend/types";
import { Amount } from "@/ui/Amount";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Delta } from "@/ui/Delta";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { addMonths, assignColors, dayLabel, fmtPct, monthLabel, num, relDays, toMoney, todayIso, fmtWhole } from "../shared/format";
import { allSpending, budgetLeft, budgetSpent, figureLabel, keptFromSankey, sankeyWithHub } from "../shared/definitions";
import { isSavingGroup, spendingBudget } from "../shared/figures";
import { Figure } from "../shared/Figure";
import { debtFreeKind, loadDebtPlanChoice, STRATEGY_LABEL, useDebtPlanChoice } from "../shared/debtPlanChoice";
import { prefetchRead, readKey, useAsync, useDbChanged, useScrubIdx, useScrubStore, type ScrubStore } from "../shared/hooks";
import { InsightCard, Pending, Quiet, Section } from "../shared/ui";
import { baseCurrency } from "../shared/currency";
import { localInsights } from "./insights";
import { debtInputs, debtPlanStart, ledgerRead, overdrawnAccounts, useLedgerCtx } from "./ledger";
import { useMoney, type MoneyDest } from "./MoneyHQ";
import { navigate } from "@/app/router";
import { Envelope, HeroMoney, MetricCard, TxnLine, type EnvelopeData } from "./widgets";

type Range = "6m" | "1y" | "3y" | "5y";

// ───────────────────────────────────────────────────────────────────────────── reads

/**
 * The Overview's reads with their cache keys (shared/hooks `useAsync` cacheKey): the cards and `prefetchOverview`
 * build the same requests, so a prefetched answer is found by the card that shows it (3c perf: Money Overview
 * opened in three or four renders as its reads came back; remembered, it opens in one).
 */
const nwReq = (instanceId: Id, range: Range) => ({ instanceId, range });
const spendReq = (instanceId: Id, month: string) => ({ instanceId, ...monthSpan(month), by: "category" as const });
/** Last month's spending, to the same day while `month` is under way. */
function prevSpendReq(instanceId: Id, month: string) {
  const prevMonth = addMonths(month, -1);
  const prevLast = new Date(Number(prevMonth.slice(0, 4)), Number(prevMonth.slice(5, 7)), 0).getDate();
  const prevTo = month === todayIso().slice(0, 7) ? Math.min(Number(todayIso().slice(8, 10)), prevLast) : prevLast;
  return { instanceId, from: `${prevMonth}-01`, to: `${prevMonth}-${String(prevTo).padStart(2, "0")}`, by: "category" as const };
}
/** Cash flow shows last month while this one is under way. */
const cashflowMonth = (shown: string) => (shown < todayIso().slice(0, 7) ? shown : addMonths(todayIso().slice(0, 7), -1));
const forecastReq = (instanceId: Id) => ({ instanceId, horizonDays: 45, band: false });

/**
 * Asks the reads behind the Overview's first frame (the ledger, `finance_overview`, and on the Overview tab the net
 * worth series and the saved debt plan choice) as the hub starts to render, instead of from the cards' effects after
 * the skeleton frame has painted (3d M1: ~100 ms from the route change to the first read). The cards join these
 * reads (shared/hooks `useAsync`), and the secondary cards ask theirs once this content is on screen. Home calls it
 * too, as soon as it shows Money's glance (this month): these reads are cheap (Rust answers them from stored views or
 * the ledger in memory), so a visit right after Home renders its first frame from them.
 */
export function primeOverview(instanceId: Id, month = todayIso().slice(0, 7), overviewTab = true): void {
  const ledger = ledgerRead(instanceId);
  void prefetchRead(ledger.key, ledger.fn);
  void prefetchRead(readKey("finance_overview", { instanceId, month }), () => api.finance.overview({ instanceId, month }));
  if (!overviewTab) return;
  void prefetchRead(readKey("finance_networth_series", nwReq(instanceId, "1y")), () => api.finance.networthSeries(nwReq(instanceId, "1y")));
  void loadDebtPlanChoice(instanceId).catch(() => undefined);
}

/** Overviews on screen now: an open one asks its secondary reads itself, after its first frame (see `prefetchOverview`). */
let openOverviews = 0;
/** How long the secondary reads of a prefetch wait after its first-frame reads (a Money visit may start meanwhile). */
const SECONDARY_PREFETCH_DELAY_MS = 1000;

/**
 * Asks Money's Overview reads for this month ahead of a visit (Home calls it at idle after its first paint), so the
 * Overview opens with its figures on the first frame. Each card still asks again when it mounts. The first frame's
 * reads go first; the secondary cards' reads follow a moment later, unless an Overview is open by then: it asks them
 * once its first frame is on screen, so they never run beside its first reads (3d M2: a cold insights pass is
 * 270–430 ms of CPU).
 */
export function prefetchOverview(instanceId: Id): Promise<void> {
  const month = todayIso().slice(0, 7);
  const ledger = ledgerRead(instanceId);
  const read = <R,>(cmd: string, req: R, fn: (req: R) => Promise<unknown>) => prefetchRead(readKey(cmd, req), () => fn(req));
  return Promise.all([
    prefetchRead(ledger.key, ledger.fn),
    read("finance_overview", { instanceId, month }, api.finance.overview),
    read("finance_networth_series", nwReq(instanceId, "1y"), api.finance.networthSeries),
    // The Debt-free figure waits for the saved planner choice (kept in memory once loaded).
    loadDebtPlanChoice(instanceId).catch(() => undefined),
  ])
    .then(() => new Promise<void>((done) => window.setTimeout(done, SECONDARY_PREFETCH_DELAY_MS)))
    .then(() => {
      if (openOverviews > 0) return;
      void loadOverviewCharts().catch(() => undefined);
      return Promise.all([
        read("finance_spending_breakdown", spendReq(instanceId, month), api.finance.spendingBreakdown),
        read("finance_spending_breakdown", prevSpendReq(instanceId, month), api.finance.spendingBreakdown),
        read("finance_cashflow_sankey", { instanceId, month: cashflowMonth(month) }, api.finance.cashflowSankey),
        read("lifeapp_insights", { instanceId }, api.lifeapp.insights),
        read("finance_forecast", forecastReq(instanceId), api.finance.forecast),
      ]).then(() => undefined);
    });
}

export function Overview() {
  const stage = useSecondaryStage();
  useEffect(() => {
    openOverviews += 1;
    return () => {
      openOverviews -= 1;
    };
  }, []);
  return (
    <div className="fh-grid">
      <div className="fh-span-8">
        <NetWorthHero chart={stage >= 1} />
      </div>
      <div className="fh-span-4">
        <SideMetrics />
      </div>
      <div className="fh-span-7">
        <Envelopes />
      </div>
      <div className="fh-span-5">{stage >= 2 ? <SpendingDonut /> : <SpendingPending />}</div>
      <div className="fh-span-12">{stage >= 3 ? <CashFlow /> : <CashFlowPending />}</div>
      <div className="fh-span-7">
        <Recent />
      </div>
      <div className="fh-span-5">
        <Upcoming />
      </div>
      <div className="fh-span-12">{stage >= 4 ? <Insights /> : <InsightsPending />}</div>
    </div>
  );
}

/**
 * The Overview's two charts. Their code (recharts, ~110 KB gzipped) loads with the secondary cards, after the first
 * frame, instead of with the hub: a visit right after Home no longer waits for that chunk to download and compile
 * (3d M1). Kept once loaded; the components render directly from then on (no Suspense fallback, no reveal delay).
 */
interface Charts {
  LineChart: typeof LineChartC;
  Sankey: typeof SankeyC;
}
let charts: Charts | null = null;
let chartsLoad: Promise<Charts> | null = null;

export function loadOverviewCharts(): Promise<Charts> {
  chartsLoad ??= import("./overviewCharts").then(
    (m) => (charts = { LineChart: m.LineChart, Sankey: m.Sankey }),
    (e: unknown) => {
      chartsLoad = null; // a failed chunk download can be retried
      throw e;
    },
  );
  return chartsLoad;
}

/** The chart components once loaded (starting the load when `enabled`), else null. */
function useCharts(enabled: boolean): Charts | null {
  const [c, setC] = useState<Charts | null>(() => charts);
  useEffect(() => {
    if (!enabled || c) return;
    let live = true;
    loadOverviewCharts().then(
      (x) => live && setC(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [enabled, c]);
  return c;
}

/** The secondary cards, in the order they mount: the net worth chart, spending, cash flow, insights. */
const SECONDARY_STAGES = 4;

/**
 * How many secondary cards may be mounted: none until the primary content has its data (the ledger and
 * `finance_overview`) and its first frames are on screen, then one more per painted frame. Mounted all at once they
 * were one 150–215 ms task (charts, Sankey, insights) landing between the first frame and the next, so the screen sat
 * frozen right after it appeared (fix1 P1, e2e-a#2); one card per frame keeps every task short and the page responsive.
 */
function useSecondaryStage(): number {
  const { overview } = useMoney();
  const l = useLedgerCtx();
  const primary = !!overview && !l.loading;
  const [stage, setStage] = useState(0);
  useEffect(() => {
    if (!primary || stage >= SECONDARY_STAGES) return;
    // The first card waits for the primary content's second frame (it is painted, and settled), each next one a frame.
    return afterPaint(() => setStage((n) => n + 1), stage === 0 ? 2 : 1);
  }, [primary, stage]);
  return stage;
}

/**
 * Runs `fn` once `frames` frames have been painted: that many animation frames, then a task after the last. A hidden
 * window runs no frames (the desktop window before it is shown, a minimised one): a short timer instead.
 */
function afterPaint(fn: () => void, frames = 1): () => void {
  let raf = 0;
  let timer = 0;
  if (document.visibilityState !== "visible") timer = window.setTimeout(fn, 32);
  else {
    let left = frames;
    const step = () => {
      left -= 1;
      if (left > 0) raf = requestAnimationFrame(step);
      else timer = window.setTimeout(fn, 0);
    };
    raf = requestAnimationFrame(step);
  }
  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(timer);
  };
}

/**
 * A secondary card before it mounts: its frame, title and subtitle line as the card shows them while it loads, its body
 * held at its loading height (not counted as loading), so nothing moves when it mounts.
 */
function PendingCard({ title, subtitle, id, children }: { title: string; subtitle?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <Section id={id} title={title} subtitle={subtitle}>
      {children}
    </Section>
  );
}

function SpendingPending() {
  return (
    <PendingCard title="Spending by category" subtitle={"\u00a0"}>
      <PendingRows />
    </PendingCard>
  );
}

function PendingRows() {
  return (
    <div className="flex flex-col gap-3 h-[222px]">
      {[0, 1, 2, 3, 4].map((k) => (
        <Pending key={k} kind="row" />
      ))}
    </div>
  );
}

/** The cash-flow chart's height (`.fh-pending[data-kind="chart"]` holds its room before it mounts). */
const SANKEY_HEIGHT = 400;

function CashFlowPending() {
  const { month } = useMoney();
  return (
    <PendingCard id="fh-cashflow" title="Where the money went" subtitle={monthLabel(cashflowMonth(month))}>
      <Pending kind="chart" />
    </PendingCard>
  );
}

function InsightsPending() {
  return (
    <PendingCard title="Insights">
      <PendingInsights />
    </PendingCard>
  );
}

function PendingInsights() {
  return (
    <div className="flex flex-col gap-2">
      {[0, 1, 2].map((k) => (
        <Pending key={k} kind="card" />
      ))}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── net worth hero

const NW_SERIES = [{ key: "net", label: "Net worth" }];
const xfShort = (v: unknown) => monthLabel(String(v).slice(0, 7), true);
const xfLong = (v: unknown) => {
  const d = String(v);
  return `${monthLabel(d.slice(0, 7), true)} '${d.slice(2, 4)}`;
};
// The change reads "since <first month>": a 1Y range is 12 month-end points, i.e. 11 months of change, so "past year"
// would disagree with the Accounts tab's 12-month figure (networth.change = end of range minus its start).
const sinceLabel = (data: readonly { t: string }[]) => (data[0] ? `since ${xfLong(data[0].t)}` : "");

/** A net-worth point label: series points are months ("2026-05") or days ("2026-05-14"). */
const pointLabel = (t: string) => (t.length <= 7 ? monthLabel(t) : dayLabel(t, true));

type NwPoint = { t: string; net: number; assets: number; liabilities: number };

/** The inputs behind net worth, for its popover: assets, debts and the Portfolio share. */
export function netWorthInputs(ov: FinanceOverview | undefined) {
  if (!ov) return undefined;
  return [
    { label: "Assets", value: fmtWhole(ov.assets.amount, { currency: ov.assets.currency }) },
    { label: "Debts", value: fmtWhole(ov.liabilities.amount, { currency: ov.liabilities.currency }) },
    ...(ov.investments ? [{ label: "of which Portfolio", value: fmtWhole(ov.investments.amount, { currency: ov.investments.currency }) }] : []),
  ];
}

/** The hero chart's height (`.fh-nw-chart-pending` holds its room before it mounts). */
const NW_CHART_HEIGHT = 208;

function NetWorthHero({ chart }: { chart: boolean }) {
  const { instanceId, overview, go } = useMoney();
  const l = useLedgerCtx();
  const [range, setRange] = useState<Range>("1y");
  const s = useAsync(() => api.finance.networthSeries(nwReq(instanceId, range)), [instanceId, range], { cacheKey: readKey("finance_networth_series", nwReq(instanceId, range)) });
  useDbChanged(l.dbIds, s.reload, 400);
  const data = useMemo<NwPoint[]>(() => (s.data ? s.data.t.map((t, i) => ({ t, net: s.data!.net[i], assets: s.data!.assets[i], liabilities: s.data!.liabilities[i] })) : []), [s.data]);
  const long = range === "3y" || range === "5y";
  // The scrub index lives outside this component's state: only the readouts re-render while scrubbing, not the chart.
  const scrub = useScrubStore();
  const c = useCharts(chart);
  return (
    <section className="fh-card fh-hero" ref={scrub.hostRef}>
      <div className="fh-hero-head">
        <NetWorthReadout scrub={scrub} data={data} periodLabel={sinceLabel(data)} overview={overview} onAccounts={() => go("accounts")} />
        <Segmented
          size="sm"
          value={range}
          onValueChange={(v) => setRange(v)}
          aria-label="Range"
          options={[
            { value: "6m", label: "6M" },
            { value: "1y", label: "1Y" },
            { value: "3y", label: "3Y" },
            { value: "5y", label: "5Y" },
          ]}
        />
      </div>
      <div className="mt-3">
        {/* The chart is secondary (see the top of this file): the figure above paints first, the chart a frame later. */}
        {chart && c ? (
          <c.LineChart
            data={data}
            x="t"
            series={NW_SERIES}
            height={NW_CHART_HEIGHT}
            area
            curve="monotoneX"
            xFormat={long ? xfLong : xfShort}
            tooltip={false}
            onScrub={scrub.set}
            summaryLabel="Net worth"
            currency={l.currency || baseCurrency()}
            loading={s.loading && !s.data}
            // One point per month: in your first month there is nothing to compare yet (fix1 e2e-b#5).
            empty={data.length < 2 ? "Your trend appears once there’s a second month to compare" : undefined}
            hero
          />
        ) : (
          <div className="fh-nw-chart-pending" aria-hidden />
        )}
      </div>
      <div className="fh-groove mt-1" />
      <div className="fh-hero-foot">
        <NetWorthMinis scrub={scrub} data={data} />
        <span className="ml-auto text-caption text-tertiary">
          {overview ? (
            <>
              <Figure id="networth.30d">
                <Sensitive>{fmtWhole(overview.netWorthDelta30d.amount, { signed: true, currency: overview.netWorthDelta30d.currency })}</Sensitive>
              </Figure>{" "}
              in the last 30 days
            </>
          ) : null}
        </span>
      </div>
    </section>
  );
}

function NetWorthReadout({ scrub, data, periodLabel, overview, onAccounts }: { scrub: ScrubStore; data: NwPoint[]; periodLabel: string; overview: FinanceOverview | undefined; onAccounts: () => void }) {
  const idx = useScrubIdx(scrub);
  const cur = data[idx ?? data.length - 1];
  const first = data[0];
  const change = cur && first && first.net ? (cur.net - first.net) / Math.abs(first.net) : 0;
  const delta = cur && first ? cur.net - first.net : 0;
  const scrubbing = idx !== null;
  const currency = overview?.netWorth.currency;
  // With a single month there is no change to report: "$0.00 (0.0%) since Dec" beside the 30-day change would
  // contradict it (fix1 walk-plain#9). The 30-day figure under the chart is the change until a second month exists.
  const comparable = data.length >= 2;
  return (
    <div className="min-w-0">
      <div className="text-body-sm text-secondary">Net worth</div>
      <div className="mt-1 h-[40px] flex items-center">
        {cur ? (
          <Figure id="networth" block inputs={netWorthInputs(overview)} action={{ label: "See accounts", onSelect: onAccounts }}>
            <HeroMoney value={cur.net} cents={false} currency={currency} scrubbing={scrubbing} />
          </Figure>
        ) : (
          <Skeleton width={220} height={34} radius={6} />
        )}
      </div>
      <div className="flex items-center gap-2 h-6 mt-1">
        {cur && comparable ? (
          <>
            <span className="text-body-sm">
              <Figure id="networth.change" inputs={first ? [{ label: pointLabel(first.t), value: fmtWhole(first.net, { currency }) }, { label: pointLabel(cur.t), value: fmtWhole(cur.net, { currency }) }] : undefined}>
                <Delta money={toMoney(delta, currency)} percent={change} />
              </Figure>
            </span>
            <span className="text-body-sm text-secondary">{scrubbing ? pointLabel(cur.t) : periodLabel}</span>
          </>
        ) : null}
      </div>
    </div>
  );
}

function NetWorthMinis({ scrub, data }: { scrub: ScrubStore; data: NwPoint[] }) {
  const idx = useScrubIdx(scrub);
  const cur = data[idx ?? data.length - 1];
  const scrubbing = idx !== null;
  return (
    <>
      <MiniStat id="assets" label="Assets" value={cur?.assets} scrubbing={scrubbing} />
      {/* Debts are shown positive, as everywhere else (N-MO3 `debts`). */}
      <MiniStat id="debts" label="Debts" value={cur?.liabilities} scrubbing={scrubbing} />
    </>
  );
}

function MiniStat({ id, label, value, scrubbing }: { id: "assets" | "debts"; label: string; value: number | undefined; scrubbing?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-caption text-secondary">{label}</span>
      <span className="text-body-sm tabular" data-sensitive="">
        {value === undefined ? (
          "—"
        ) : (
          <Figure id={id}>
            <RollingNumber value={value} format={(n) => fmtWhole(n)} scrubbing={scrubbing} countUp={false} sensitive />
          </Figure>
        )}
      </span>
    </span>
  );
}

// ───────────────────────────────────────────────────────────────────────────── side metrics

/**
 * The Debt-free figure, one scenario per label (definitions.ts):
 *   - `debtFree.plan` "Debt-free with your plan" when the Debt planner has a saved choice — computed here with the
 *     same inputs the planner uses (ledger debts, that strategy and extra, from next month);
 *   - otherwise `debtFree.minimum` "Debt-free at minimum payments" — `FinanceOverview.debtFreeDate`, the planner's
 *     "At minimum payments" line.
 * `month`: undefined while loading, "" with nothing owed, null when the scenario never clears the debts.
 */
export function useDebtFree(debtFreeDate: string | undefined, loaded: boolean): { kind: "plan" | "minimum"; month: string | null | undefined; detail: string } {
  const { instanceId } = useMoney();
  const l = useLedgerCtx();
  // `undefined` while the saved choice loads from the vault: the figure waits rather than show the wrong scenario.
  const saved = useDebtPlanChoice(instanceId);
  useEffect(() => void loadDebtPlanChoice(instanceId), [instanceId]);
  const choice = saved ?? undefined;
  const kind = debtFreeKind(saved);
  const debts = l.loading ? [] : debtInputs(l.accounts);
  const key = JSON.stringify({ debts: debts.map((d) => [d.balance, d.aprPct, d.minPayment]), choice });
  const plan = useAsync(
    async () => {
      if (!choice || !debts.length) return null;
      const res = await api.finance.debtPlan({ debts: debts.map(({ name, balance, aprPct, minPayment }) => ({ name, balance, aprPct, minPayment })), strategy: choice.strategy, extraMonthly: String(choice.extra), startMonth: debtPlanStart() });
      return res.strategies.find((x) => x.strategy === choice.strategy) ?? null;
    },
    [key],
    { enabled: !l.loading },
  );
  if (!loaded || l.loading || saved === undefined) return { kind, month: undefined, detail: "" };
  if (!debts.length) return { kind, month: "", detail: "" };
  if (choice) {
    const p = plan.data;
    const detail = `${STRATEGY_LABEL[choice.strategy]} · ${choice.extra > 0 ? `${fmtWhole(choice.extra)}/mo extra` : "no extra"}`;
    if (p === undefined || (plan.loading && !p)) return { kind: "plan", month: undefined, detail };
    return { kind: "plan", month: p && p.months < 600 ? p.payoffDate.slice(0, 7) : null, detail };
  }
  return { kind: "minimum", month: debtFreeDate ?? null, detail: "" };
}

function SideMetrics() {
  const { overview: ov, go } = useMoney();
  const l = useLedgerCtx();
  const debtFree = useDebtFree(ov?.debtFreeDate, !!ov);
  if (!ov) {
    return (
      <div className="flex flex-col gap-3 h-full">
        {[0, 1, 2, 3].map((k) => (
          <Skeleton key={k} height={64} radius={6} />
        ))}
      </div>
    );
  }
  const tba = ov.toBeAssigned ? num(ov.toBeAssigned.amount) : null;
  const rate = ov.savingsRate3m;
  // No income in the window: there is nothing to keep from, so no rate (not 0.0%).
  const noIncome = ov.income3m !== undefined && num(ov.income3m.amount) <= 0;
  const cur = ov.netWorth.currency;
  // While the scenario is still loading the label names no scenario (it would otherwise guess "at minimum payments").
  const dfLabel = debtFree.month === undefined ? "Debt-free" : figureLabel(debtFree.kind === "plan" ? "debtFree.plan" : "debtFree.minimum");
  // No card or loan balance, yet net worth counts debts: an account is overdrawn. Say that, with the same amount as the
  // net-worth "Debts" figure, rather than "Nothing owed" beside it (fix1 e2e-a#7).
  const owed = num(ov.liabilities.amount);
  const overdrawn = overdrawnAccounts(l.accounts);
  const showOverdrawn = debtFree.month === "" && owed > 0.004;
  return (
    <div className="fh-metrics flex flex-col -mt-3">
      {tba !== null ? (
        <MetricCard
          label="To be assigned"
          tone={tba < 0 ? "warn" : undefined}
          value={
            <Figure id="budget.toAssign" action={{ label: "Open budget", onSelect: () => go("budget") }}>
              <Amount value={toMoney(tba, ov.toBeAssigned?.currency ?? cur)} />
            </Figure>
          }
          sub={tba > 0.005 ? "Not in a category yet" : tba < -0.005 ? "More assigned than you have" : "All assigned"}
          visual={
            tba > 0.005 ? (
              <Button size="sm" variant="primary" onClick={() => go("budget")}>
                Assign
              </Button>
            ) : tba < -0.005 ? (
              <Badge tone="warning">Fix</Badge>
            ) : (
              <CheckCircle2 size={16} strokeWidth={1.875} className="text-secondary" />
            )
          }
        />
      ) : ov.leftToSpend ? (
        // 50/30/20, pay yourself first and track only have no "To be assigned": the figure is Budget's hero, left to
        // spend (`leftBudget − leftSpent`), not what empty envelopes have left (MO-15).
        <MetricCard
          label={figureLabel("budget.leftToSpend")}
          tone={num(ov.leftToSpend.amount) < -0.004 ? "warn" : undefined}
          value={
            <Figure
              id="budget.leftToSpend"
              inputs={ov.leftBudget ? [{ label: "You can spend", value: fmtWhole(ov.leftBudget.amount, { currency: cur }) }, { label: "Spent", value: fmtWhole(ov.leftSpent?.amount ?? 0, { currency: cur }) }] : undefined}
              action={{ label: "Open budget", onSelect: () => go("budget") }}
            >
              <Amount value={toMoney(num(ov.leftToSpend.amount), cur)} />
            </Figure>
          }
          sub={
            ov.leftBudget ? (
              <>
                Spent <Sensitive>{fmtWhole(num(ov.leftSpent?.amount), { currency: cur })}</Sensitive> of <Sensitive>{fmtWhole(num(ov.leftBudget.amount), { currency: cur })}</Sensitive>
              </>
            ) : undefined
          }
        />
      ) : (
        <MetricCard
          label="Left this month"
          value={
            <Figure id="budget.left">
              <Amount value={toMoney(budgetLeft(ov.budget), cur)} noCents />
            </Figure>
          }
        />
      )}
      <MetricCard
        label="Kept from income · 3 months"
        value={
          // Income counts once it is categorised: until then a 0% would only reflect the missing categories. With no
          // transactions, or no income in these 3 months, there is nothing to measure either.
          rate === 0 && (l.counts.txns === 0 || l.counts.uncategorized > 0 || noIncome) ? (
            "—"
          ) : (
            <Figure id="savingsRate3m" action={{ label: "See cash flow by month", onSelect: () => document.getElementById("fh-cashflow")?.scrollIntoView({ block: "start" }) }}>
              {fmtPct(rate, 1)}
            </Figure>
          )
        }
        sub={rate === 0 && l.counts.txns === 0 ? "Add income and spending to see this" : rate === 0 && l.counts.uncategorized > 0 ? "Categorise your income to see this" : noIncome ? "No income in the last 3 months" : "Income minus spending"}
      />
      <MetricCard
        label="Emergency fund"
        value={
          <Figure id="efMonths" inputs={[...(ov.efBalance ? [{ label: "Fund balance", value: fmtWhole(ov.efBalance.amount, { currency: ov.efBalance.currency }) }] : []), ...(ov.essentialMonthly ? [{ label: "Essentials a month", value: fmtWhole(ov.essentialMonthly.amount, { currency: ov.essentialMonthly.currency }) }] : [])]} action={{ label: "Open goals", onSelect: () => go("goals") }}>
            {num(ov.essentialMonthly?.amount) > 0 ? `${ov.efMonths.toFixed(1)} months` : "—"}
          </Figure>
        }
        // Months need a monthly figure: with no spending in categories marked essential, say so instead of "0.0".
        sub={num(ov.essentialMonthly?.amount) > 0 ? (ov.efMonths >= 6 ? "of essentials · goal reached" : "of essentials · goal 6 months") : `${fmtWhole(ov.efBalance?.amount ?? 0, { currency: ov.efBalance?.currency })} saved · mark essential categories to count months`}
      />
      {showOverdrawn ? (
        <MetricCard
          label={figureLabel("overdrawn")}
          tone="warn"
          value={
            <Figure id="overdrawn" inputs={overdrawn.map((a) => ({ label: a.name, value: fmtWhole(-a.balance, { currency: a.currency || cur }) }))} action={{ label: "See accounts", onSelect: () => go("accounts") }}>
              <Amount value={toMoney(owed, ov.liabilities.currency)} noCents />
            </Figure>
          }
          sub={overdrawn.length === 1 ? `${overdrawn[0].name} is below zero` : overdrawn.length > 1 ? `${overdrawn.length} accounts are below zero` : "An account is below zero"}
        />
      ) : (
        <MetricCard
          label={dfLabel}
          value={
            debtFree.month === undefined ? (
              <span className="flex items-center h-[28px]">
                <Skeleton width={110} height={20} radius={6} />
              </span>
            ) : (
              <Figure id={debtFree.kind === "plan" ? "debtFree.plan" : "debtFree.minimum"} inputs={debtFree.detail ? [{ label: "Plan", value: debtFree.detail, sensitive: false }] : undefined} action={{ label: "Open the debt planner", onSelect: () => go("debt") }}>
                {debtFree.month ? monthLabel(debtFree.month) : debtFree.month === "" ? "Nothing owed" : "Never"}
              </Figure>
            )
          }
          sub={debtFree.month === undefined ? "\u00a0" : debtFree.month === "" ? "No balances owed" : debtFree.month === null ? "Payments never clear the balance" : debtFree.kind === "plan" ? debtFree.detail : "Paying only the minimums"}
        />
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── envelopes

function Envelopes() {
  const { overview: ov, go, month } = useMoney();
  const l = useLedgerCtx();
  const list: EnvelopeData[] = useMemo(() => {
    if (!ov) return [];
    return ov.budget
      .filter((b) => !isSavingGroup(b.group) && num(b.assigned.amount) > 0)
      .map((b) => ({ category: l.cat.get(b.categoryId) ?? { id: b.categoryId, name: b.name, group: b.group, color: b.color, icon: "circle-dollar-sign", essential: false, rollover: false, target: 0 }, assigned: num(b.assigned.amount), spent: -num(b.activity.amount), available: num(b.available.amount), pace: b.pace }))
      .sort((a, b) => b.spent / Math.max(1, b.assigned) - a.spent / Math.max(1, a.assigned))
      .slice(0, 8);
  }, [ov, l.cat]);
  const sb = spendingBudget(ov?.budget);
  const pace = ov?.budget[0]?.pace ?? 0;
  const cur = ov?.netWorth.currency;
  // 50/30/20, pay yourself first and track only: the card reads Budget's own figures (MO-15).
  const left = ov && !ov.toBeAssigned && ov.leftToSpend && ov.leftBudget ? { budget: num(ov.leftBudget.amount), spent: num(ov.leftSpent?.amount), left: num(ov.leftToSpend.amount) } : null;
  return (
    <Section
      title="Budget"
      subtitle={
        ov && left ? (
          <>
            <Sensitive>{fmtWhole(left.spent, { currency: cur })}</Sensitive> spent of <Sensitive>{fmtWhole(left.budget, { currency: cur })}</Sensitive> you can spend ·{" "}
            <Figure id="budget.leftToSpend" inputs={[{ label: "You can spend", value: fmtWhole(left.budget, { currency: cur }) }, { label: "Spent", value: fmtWhole(left.spent, { currency: cur }) }]}>
              <Sensitive>{fmtWhole(left.left, { currency: cur })}</Sensitive>
            </Figure>{" "}
            left to spend · {Math.round(pace * 100)}% through {monthLabel(month, true)}
          </>
        ) : ov && sb.assigned <= 0 ? (
          // Envelopes and zero-based with nothing assigned this month: no budget to have anything "left" of (Home
          // suggests setting one, and Budget's categories show what each has spent), so no "$0 left this month".
          <>
            <Figure id="budget.spent">
              <Sensitive>{fmtWhole(sb.spent, { currency: cur })}</Sensitive>
            </Figure>{" "}
            spent · nothing assigned this month · {Math.round(pace * 100)}% through {monthLabel(month, true)}
          </>
        ) : ov ? (
          <>
            <Figure id="budget.spent" inputs={[{ label: "Assigned to spending", value: fmtWhole(sb.assigned, { currency: cur }) }, { label: "Spent in budget", value: fmtWhole(sb.spent, { currency: cur }) }]}>
              <Sensitive>{fmtWhole(sb.spent, { currency: cur })}</Sensitive>
            </Figure>{" "}
            spent in budget of <Sensitive>{fmtWhole(sb.assigned, { currency: cur })}</Sensitive> ·{" "}
            <Figure id="budget.left">
              <Sensitive>{fmtWhole(sb.remaining, { currency: cur })}</Sensitive>
            </Figure>{" "}
            left this month · {Math.round(pace * 100)}% through {monthLabel(month, true)}
          </>
        ) : (
          "\u00a0"
        )
      }
      actions={
        <Button size="xs" variant="ghost" iconRight={ArrowRight} onClick={() => go("budget")}>
          Budget
        </Button>
      }
    >
      {!ov ? (
        <div className="grid grid-cols-2 gap-2">
          {Array.from({ length: 8 }, (_, k) => (
            <Skeleton key={k} height={44} radius={6} />
          ))}
        </div>
      ) : list.length === 0 ? (
        left ? (
          <Quiet icon={PiggyBank} title="No category has its own amount" body="Your budget works from this month’s income. Give a category an amount on the Budget tab to follow it here." />
        ) : (
          <Quiet icon={PiggyBank} title="Nothing assigned to categories this month" body="Give each category an amount on the Budget tab, and its progress shows here." />
        )
      ) : (
        <div className="fh-env-grid -mx-2">
          {list.map((e, i) => (
            <Envelope key={e.category.id} e={e} index={i} onClick={() => go("budget")} />
          ))}
        </div>
      )}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── spending donut

/** The first and last day of a month ("2026-09" → 2026-09-01 … 2026-09-30). */
function monthSpan(month: string): { from: string; to: string } {
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** How far back the Spending card looks for the latest month with spending. */
const SPENDING_LOOKBACK_MONTHS = 12;

/**
 * The latest month before `thisMonth` with money going out, and its breakdown; `null` when the last
 * {@link SPENDING_LOOKBACK_MONTHS} months had none. With a `hint` (from the ledger's newest rows) that month is read
 * directly. Otherwise one read covers the whole look-back window (nothing there: done), then months are read back
 * from last month until one has spending, usually the first.
 */
async function latestSpending(instanceId: Id, thisMonth: string, hint: string | null): Promise<{ month: string; rows: SpendingSlice[] } | null> {
  if (hint) {
    const rows = await api.finance.spendingBreakdown(spendReq(instanceId, hint));
    if (allSpending(rows) > 0) return { month: hint, rows };
  }
  const oldest = addMonths(thisMonth, -SPENDING_LOOKBACK_MONTHS);
  const whole = await api.finance.spendingBreakdown({ instanceId, from: monthSpan(oldest).from, to: monthSpan(addMonths(thisMonth, -1)).to, by: "category" });
  if (allSpending(whole) <= 0) return null;
  for (let k = 1; k <= SPENDING_LOOKBACK_MONTHS; k++) {
    const month = addMonths(thisMonth, -k);
    if (month === hint) continue;
    const rows = await api.finance.spendingBreakdown(spendReq(instanceId, month));
    if (allSpending(rows) > 0) return { month, rows };
  }
  return null;
}

function SpendingDonut() {
  const { instanceId, month: chosen } = useMoney();
  const l = useLedgerCtx();
  const t = useChartTheme();
  const thisMonth = todayIso().slice(0, 7);
  // A hint for the latest earlier month with money going out: the ledger's newest transactions (newest first). When
  // one of them is spending from an earlier month, no later month can have any (every newer row is in the list too).
  const hint = useMemo(() => l.recent.find((x) => x.amount < 0 && !x.transferId && x.date.slice(0, 7) < thisMonth)?.date.slice(0, 7) ?? null, [l.recent, thisMonth]);
  // The chosen month is asked at once. Only when it is this month with nothing spent yet does the card wait for the
  // ledger and cover the latest month that has spending (and say so), so it never flashes "No spending yet this
  // month" before that fallback. A statement imported from an earlier period shows there, not as "$0 spent" in a
  // month that has barely started (FV-15, FV-N13), however many income, transfer or future rows came after it.
  const firstReq = spendReq(instanceId, chosen);
  const first = useAsync(() => api.finance.spendingBreakdown(firstReq), [instanceId, chosen], { cacheKey: readKey("finance_spending_breakdown", firstReq) });
  const wantEarlier = !!first.data && chosen === thisMonth && allSpending(first.data) <= 0;
  const earlierKey = readKey("money_latest_spending", { instanceId, thisMonth, hint });
  const earlier = useAsync(() => latestSpending(instanceId, thisMonth, hint), [instanceId, thisMonth, hint], { enabled: wantEarlier && !l.loading, cacheKey: earlierKey });
  const s = useMemo(() => {
    if (!first.data) return { data: undefined, loading: true };
    if (!wantEarlier) return { data: { month: chosen, rows: first.data, fallback: false }, loading: false };
    if (l.loading || (earlier.data === undefined && !earlier.error)) return { data: undefined, loading: true };
    const e = earlier.data;
    return { data: e ? { month: e.month, rows: e.rows, fallback: true } : { month: chosen, rows: first.data, fallback: false }, loading: false };
  }, [first.data, wantEarlier, chosen, l.loading, earlier.data, earlier.error]);
  const reloadFirst = first.reload;
  const reloadEarlier = earlier.reload;
  useDbChanged(l.dbIds, () => {
    reloadFirst();
    reloadEarlier();
  }, 400);
  const month = s.data?.month ?? chosen;
  const rows = s.data?.rows ?? [];
  // `spending.all` — "All spending" (definitions.ts allSpending): the breakdown's total, uncategorised included.
  const total = allSpending(rows);
  // Last month's all-spending total, from its own breakdown (not reconstructed from per-category changes). While the
  // month is under way, it is compared with the same days of last month, not with a whole month.
  const prevMonth = addMonths(month, -1);
  const prevLast = new Date(Number(prevMonth.slice(0, 4)), Number(prevMonth.slice(5, 7)), 0).getDate();
  const partial = month === thisMonth;
  const prevTo = partial ? Math.min(Number(todayIso().slice(8, 10)), prevLast) : prevLast;
  const psReq = prevSpendReq(instanceId, month);
  const ps = useAsync(() => api.finance.spendingBreakdown(psReq), [instanceId, prevMonth, prevTo], { cacheKey: readKey("finance_spending_breakdown", psReq) });
  useDbChanged(l.dbIds, ps.reload, 400);
  const prev = ps.data ? allSpending(ps.data) : 0;
  const slices = useMemo(() => {
    const sorted = rows.map((x) => ({ id: x.key, label: x.label, value: num(x.amount) })).sort((a, b) => b.value - a.value);
    const top = sorted.slice(0, 6);
    const rest = sorted.slice(6).reduce((a, x) => a + x.value, 0);
    const colors = assignColors(top.map((x) => x.id));
    const out = top.map((x) => ({ ...x, color: x.id === "uncategorized" ? t.other : seriesColor(t, colors.get(x.id) ?? 0) }));
    if (rest > 0) out.push({ id: "__other", label: "Everything else", value: rest, color: t.other });
    return out;
  }, [rows, t]);
  const { go, overview: ov } = useMoney();
  const max = slices.reduce((a, x) => Math.max(a, x.value), 0) || 1;
  const open = (id: string) => go("transactions", id === "uncategorized" ? { filter: "uncategorized" } : undefined);
  return (
    <Section
      title="Spending by category"
      subtitle={
        s.data ? (
          <span className="inline-flex items-center gap-2 flex-wrap">
            <span>
              {/* "Spent in budget" is the chosen month's budget: it only sits beside the month it belongs to. */}
              <Figure id="spending.all" inputs={[...(s.data.fallback ? [] : [{ label: "Spent in budget", value: fmtWhole(budgetSpent(ov?.budget)) }]), ...rows.filter((x) => x.key === "uncategorized").map((x) => ({ label: "Uncategorised", value: fmtWhole(x.amount) })), { label: "All spending", value: fmtWhole(total) }]}>
                <Sensitive>{fmtWhole(total)}</Sensitive>
              </Figure>{" "}
              all spending in {monthLabel(month, true)}
              {s.data.fallback ? <span data-spending-fallback="">, your latest month with spending (nothing spent in {monthLabel(chosen, true)} yet)</span> : null}
            </span>
            {prev > 0 ? <Delta percent={(total - prev) / prev} invert label={partial ? "vs this point last month" : "vs last month"} /> : null}
          </span>
        ) : (
          "\u00a0"
        )
      }
    >
      {s.loading && !s.data ? (
        <PendingRows />
      ) : slices.length === 0 ? (
        <Quiet icon={CheckCircle2} title={month === thisMonth ? "No spending yet this month" : `No spending in ${monthLabel(month)}`} />
      ) : (
        <ul className="fh-share" aria-label={`Spending by category, ${monthLabel(month)}`}>
          {slices.map((x) => (
            <li key={x.id}>
              <button type="button" className="fh-share-row" onClick={() => open(x.id)}>
                <span className="fh-share-label">
                  <span className="truncate">{x.label}</span>
                </span>
                <span className="fh-share-val" data-sensitive="">
                  {fmtWhole(x.value)}
                </span>
                <span className="fh-share-bar" aria-hidden>
                  <i style={{ transform: `scaleX(${x.value / max})` }} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── cash flow

function CashFlow() {
  const { instanceId, month: shownMonth } = useMoney();
  const l = useLedgerCtx();
  const t = useChartTheme();
  const c = useCharts(true);
  // Last month by default (this one has barely started); picking a month above shows that month here too.
  const [month, setMonth] = useState(() => cashflowMonth(shownMonth));
  const firstMonth = useRef(shownMonth);
  useEffect(() => {
    if (shownMonth === firstMonth.current) return;
    firstMonth.current = shownMonth;
    setMonth(shownMonth);
  }, [shownMonth]);
  const s = useAsync(() => api.finance.cashflowSankey({ instanceId, month }), [instanceId, month], { cacheKey: readKey("finance_cashflow_sankey", { instanceId, month }) });
  useDbChanged(l.dbIds, s.reload, 400);
  const data = useMemo(() => (s.data ? simplifySankey(sankeyWithHub(s.data)) : undefined), [s.data]);
  const nodes = useMemo(() => {
    if (!data) return [];
    const groupColor = new Map<string, string>();
    let gi = 0;
    const incomeNames = new Set<number>();
    for (const lk of data.links) if (data.nodes[lk.target]?.name === "Income") incomeNames.add(lk.source);
    const hub = data.nodes.findIndex((n) => n.name === "Income");
    const parentOf = new Map<number, number>();
    for (const lk of data.links) parentOf.set(lk.target, lk.source);
    return data.nodes.map((n, i) => {
      if (i === hub || incomeNames.has(i)) return { name: n.name, color: t.gain };
      if (n.name === "Saved & paid down") return { name: n.name, color: t.accent };
      const parent = parentOf.get(i);
      if (parent === hub) {
        const c = seriesColor(t, [1, 3, 4, 5][gi++ % 4]);
        groupColor.set(n.name, c);
        return { name: n.name, color: c };
      }
      const pn = parent !== undefined ? data.nodes[parent]?.name : undefined;
      if (pn === "Saved & paid down") return { name: n.name, color: t.accent };
      return { name: n.name, color: (pn && groupColor.get(pn)) || t.textTertiary };
    });
  }, [data, t]);
  // `cashflow.kept` — the 3-month savings-rate definition for one month (definitions.ts keptFromSankey).
  const kept = keptFromSankey(s.data);
  return (
    <Section
      id="fh-cashflow"
      title="Where the money went"
      subtitle={
        s.data && kept.income ? (
          <>
            In <Sensitive>{fmtWhole(kept.income)}</Sensitive> · Kept{" "}
            <Figure id="cashflow.kept" range={monthLabel(month)} inputs={[{ label: "Income", value: fmtWhole(kept.income) }, { label: "Spending", value: fmtWhole(kept.spending) }, { label: "Kept", value: fmtWhole(kept.kept) }]}>
              <Sensitive>{fmtWhole(kept.kept)}</Sensitive> ({fmtPct(kept.ratio, 0)})
            </Figure>{" "}
            in {monthLabel(month)}
          </>
        ) : (
          monthLabel(month)
        )
      }
      actions={
        <Segmented
          size="sm"
          value={month}
          onValueChange={setMonth}
          aria-label="Month"
          options={[...new Set([month, ...[-3, -2, -1, 0].map((k) => addMonths(todayIso().slice(0, 7), k))])]
            .sort()
            .slice(-5)
            .map((mm) => ({ value: mm, label: monthLabel(mm, true) }))}
        />
      }
    >
      {s.data && !data?.links.length ? (
        // Nothing to draw: say why rather than show an empty chart.
        <Quiet title={`No money in or out to chart for ${monthLabel(month)}`} body="Income and spending appear here once transactions in this month have categories." />
      ) : !s.data || !c ? (
        // A secondary card: its placeholder does not count as loading for the Overview's route-ready (top of file).
        <Pending kind="chart" />
      ) : (
        <c.Sankey nodes={nodes} links={data?.links ?? []} height={SANKEY_HEIGHT} currency={l.currency || baseCurrency()} summaryLabel={`Cash flow, ${monthLabel(month)}`} />
      )}
    </Section>
  );
}

/** Fold tiny flows so every label has room: small income sources merge, each group keeps its top 3 categories. */
function simplifySankey(d: SankeyData): SankeyData {
  const name = (i: number) => d.nodes[i]?.name ?? "";
  const hub = d.nodes.findIndex((n) => n.name === "Income");
  const income = d.links.filter((l) => l.target === hub).reduce((a, l) => a + l.value, 0) || 1;
  const nodes: SankeyData["nodes"] = [];
  const links: SankeyData["links"] = [];
  const idx = new Map<string, number>();
  const node = (n: string) => {
    if (!idx.has(n)) {
      idx.set(n, nodes.length);
      nodes.push({ name: n });
    }
    return idx.get(n)!;
  };
  const add = (a: string, b: string, v: number) => {
    const s = node(a);
    const t = node(b);
    const ex = links.find((l) => l.source === s && l.target === t);
    if (ex) ex.value += v;
    else links.push({ source: s, target: t, value: v });
  };
  const sources = d.links.filter((l) => l.target === hub).sort((a, b) => b.value - a.value);
  const big = sources.filter((l, i) => i === 0 || l.value / income >= 0.06);
  const smallSum = sources.filter((l) => !big.includes(l)).reduce((a, l) => a + l.value, 0);
  big.forEach((l, i) => {
    const merge = smallSum > 0 && big.length > 1 && i === big.length - 1;
    add(merge ? `${name(l.source)} & other` : name(l.source), "Income", l.value + (merge ? smallSum : 0));
  });
  if (smallSum > 0 && big.length === 1) add("Other income", "Income", smallSum);
  for (const g of d.links.filter((l) => l.source === hub)) {
    const gName = name(g.target);
    add("Income", gName, g.value);
    const kids = d.links.filter((l) => l.source === g.target).sort((a, b) => b.value - a.value);
    // tiny groups (< 4% of income) stay a single node so their leaf labels can't collide at the bottom of the column
    const keep = gName === "Saved & paid down" ? kids : g.value / income < 0.04 ? [] : kids.filter((k, i) => i < 3 && k.value / income >= 0.04);
    const rest = kids.filter((k) => !keep.includes(k)).reduce((a, k) => a + k.value, 0);
    for (const k of keep) add(gName, name(k.target), k.value);
    if (rest > 0 && keep.length) add(gName, gName === "Fun" ? "Other fun" : `Other ${gName.toLowerCase()}`, rest);
  }
  return { nodes, links: links.filter((l) => l.value > 0) };
}

// ───────────────────────────────────────────────────────────────────────────── recent + upcoming

function Recent() {
  const l = useLedgerCtx();
  const { go } = useMoney();
  const recent = l.recent.slice(0, 7);
  return (
    <Section
      title="Recent transactions"
      actions={
        <Button size="xs" variant="ghost" iconRight={ArrowRight} onClick={() => go("transactions")}>
          All transactions
        </Button>
      }
    >
      <div className="-mx-3 -my-1">
        {l.loading && !l.recent.length
          ? Array.from({ length: 6 }, (_, k) => (
              <div key={k} className="flex items-center gap-3 px-3 py-2.5">
                <Skeleton width={24} height={24} radius={6} />
                <div className="flex-1">
                  <Skeleton width="40%" height={11} />
                  <Skeleton width="25%" height={9} className="mt-2" />
                </div>
                <Skeleton width={60} height={11} />
              </div>
            ))
          : recent.map((t) => <TxnLine key={t.id} t={t} category={t.categoryId ? l.cat.get(t.categoryId) : undefined} accountName={t.accountId ? l.acct.get(t.accountId)?.name : undefined} onClick={() => go("transactions")} />)}
      </div>
    </Section>
  );
}

function Upcoming() {
  const { overview: ov, go } = useMoney();
  const l = useLedgerCtx();
  // Bills only: money going out in the next 7 days (scheduled income is not netted against it).
  const total = (ov?.upcoming.filter((u) => u.due <= addDays7() && num(u.amount.amount) < 0).reduce((a, u) => a + Math.round(num(u.amount.amount) * 100), 0) ?? 0) / 100;
  return (
    <Section
      title="Upcoming bills"
      subtitle={
        ov ? (
          <>
            <Figure id="upcoming.7d">
              <Sensitive>{fmtWhole(-total)}</Sensitive>
            </Figure>{" "}
            due in the next 7 days
          </>
        ) : null
      }
      actions={
        <Button size="xs" variant="ghost" iconRight={ArrowRight} onClick={() => go("recurring")}>
          Recurring
        </Button>
      }
    >
      {!ov ? (
        <Skeleton height={220} radius={10} />
      ) : ov.upcoming.length === 0 ? (
        <Quiet icon={CalendarClock} title="Nothing due in the next two weeks" />
      ) : (
        <ul className="m-0 p-0 list-none -mx-3 -my-1">
          {ov.upcoming.slice(0, 7).map((u) => {
            const rec = l.recurring.find((r) => r.id === u.rowId);
            const cat = rec?.categoryId ? l.cat.get(rec.categoryId) : undefined;
            const soon = relDays(u.due);
            return (
              <li key={u.rowId + u.due} className="fh-row">
                <span className="fh-date-chip" aria-hidden>
                  <span>{dayLabel(u.due).split(" ")[0]}</span>
                  <b>{Number(u.due.slice(8, 10))}</b>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body-sm">{u.name}</span>
                  <span className="block text-caption text-tertiary truncate">
                    {soon}
                    {cat ? ` · ${cat.name}` : ""}
                  </span>
                </span>
                {u.autopay ? (
                  <Badge tone="neutral" icon={Repeat} className="fh-bill-autopay">
                    Autopay
                  </Badge>
                ) : null}
                <Amount value={toMoney(Math.abs(num(u.amount.amount)))} role="row" className="text-body-sm" align="end" />
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function addDays7(): string {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ───────────────────────────────────────────────────────────────────────────── insights

/** Advisor rules that judge spending or cash flow: before any transaction there is nothing to judge. */
const NEEDS_DATA = new Set(["ef-below-starter", "ef-below-target", "forecast-breach", "savings-rate-down-3m", "debt-vs-savings", "cat-90pct", "cat-over", "uncategorized"]);

function Insights() {
  const { instanceId, overview, go } = useMoney();
  const l = useLedgerCtx();
  // Advisor actions open Money's own tabs, not the raw databases behind them; a guide page the setup didn't make
  // (the route falls back to the hub itself) opens the matching tab instead of doing nothing.
  const act = (a: Insight["actions"][number]) => {
    const r = a.route as { t: string; id?: string; instanceId?: string };
    const byDb: [string | null, MoneyDest][] = [
      [l.dbs.accounts, "accounts"],
      [l.dbs.transactions, "transactions"],
      [l.dbs.budgets, "budget"],
      [l.dbs.categories, "budget"],
      [l.dbs.recurring, "recurring"],
      [l.dbs.goals, "goals"],
    ];
    const dest = r.t === "db" ? byDb.find(([id]) => id && id === r.id)?.[1] : undefined;
    if (dest) return go(dest);
    if (r.t === "app" && r.instanceId === instanceId) {
      const label = a.label.toLowerCase();
      return go(/debt/.test(label) ? "debt" : /goal|emergency/.test(label) ? "goals" : /subscription|bill|recurring/.test(label) ? "recurring" : /budget/.test(label) ? "budget" : /account|reconcil/.test(label) ? "accounts" : /transaction|categor/.test(label) ? "transactions" : "overview");
    }
    navigate(a.route);
  };
  const remote = useAsync(() => api.lifeapp.insights({ instanceId }).catch(() => [] as Insight[]), [instanceId], { cacheKey: readKey("lifeapp_insights", { instanceId }) });
  const fc = useAsync(() => api.finance.forecast(forecastReq(instanceId)), [instanceId], { cacheKey: readKey("finance_forecast", forecastReq(instanceId)) });
  const [muted, setMuted] = useState<Set<string>>(new Set());
  const list = useMemo(() => {
    // Before any transaction there is nothing to judge: no "emergency fund is low" or "cash may dip" on day one.
    // The gate applies to the advisor's list and to the local fallback alike: filtering only the advisor's list left
    // it empty on day one, and the fallback then raised the same "may dip below" warning it had just dropped.
    const r = (remote.data ?? []).filter((i) => i.appInstanceId === instanceId && !i.mutedUntil);
    const base = r.length ? r : localInsights(instanceId, overview, l, fc.data);
    return base.filter((i) => !muted.has(i.ruleId) && (l.counts.txns > 0 || !NEEDS_DATA.has(i.ruleId)));
  }, [remote.data, overview, l, fc.data, muted, instanceId]);
  const mute = (i: Insight) => {
    setMuted((s) => new Set(s).add(i.ruleId));
    api.lifeapp.insightMute({ instanceId, ruleId: i.ruleId, until: Date.now() + 30 * 86_400_000 }).catch(() => undefined);
  };
  return (
    <Section title="Insights">
      {/* The advisor's list once it answered (the local fallback is for when it has nothing): no list that changes
          under the reader a moment after it appeared. A secondary card: its placeholder is not counted as loading. */}
      {!overview || remote.data === undefined ? (
        <PendingInsights />
      ) : list.length === 0 ? (
        <Quiet icon={CheckCircle2} title="Nothing to flag" />
      ) : (
        <div className="fh-insights">
          {list.slice(0, 6).map((i) => (
            <InsightCard key={i.id} insight={i} onMute={mute} onAction={act} />
          ))}
        </div>
      )}
    </Section>
  );
}
