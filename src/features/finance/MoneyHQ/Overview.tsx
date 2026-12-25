/**
 * Money's Overview: "where do I stand this month?" (docs/design/LOOK.md §6, calm plan of Money C1). One figure, one
 * sentence, one chart with the budget as its key, what waits to be looked over, what is coming up, and the few things
 * that need a decision. Net worth is one figure at the side; its history lives in Accounts. Where the money went and the
 * latest transactions are closed sections that stay the way they were left.
 *
 * Every number is a `<Figure>` (shared/Figure.tsx): one label and one definition, its inputs one click away.
 *
 * First frame (1.0 brief §5, 3d M1: ≤ 300 ms with 20k transactions): the hub asks for the primary reads while it renders
 * (`primeOverview`); the figure, the sentence and what is coming up paint first. The chart, the rows to review and the
 * advisor's facts mount once that frame is on screen, one per painted frame (`useSecondaryStage`): their placeholders
 * (`Pending`) do not count as loading for `emp:route-ready`.
 */
import { FileUp, Plus } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api } from "@/backend";
import { navigate } from "@/app/router";
import type { Id, Insight } from "@/backend/types";
import type { MonthStack as MonthStackC } from "@/charts/MonthStack";
import type { Sankey as SankeyC } from "@/charts/Sankey";
import { hue } from "@/charts/hue";
import { NowRows } from "@/charts/NowRows";
import { useChartTheme, seriesColor } from "@/charts/theme";
import { appName } from "@/features/lifeapps/identity";
import { notify } from "@/stores/toasts";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { MoneyField } from "@/ui/MoneyField";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { categoryHues } from "../shared/categoryColor";
import { addMonths, dayLabel, daysBetween, fmtMoney, fmtPct, fmtWhole, monthLabel, num, plural, toMoney, todayIso } from "../shared/format";
import { figureLabel, keptFromSankey } from "../shared/definitions";
import { useSpoken } from "../shared/spoken";
import { cashflowShape } from "../shared/cashflowShape";
import { isIncomeGroup, spendingBudget } from "../shared/figures";
import { Figure } from "../shared/Figure";
import { Fold, useRemembered } from "../shared/Fold";
import { debtFreeKind, loadDebtPlanChoice, STRATEGY_LABEL, useDebtPlanChoice } from "../shared/debtPlanChoice";
import { prefetchRead, readKey, useAsync, useDbChanged } from "../shared/hooks";
import { InsightRow, Pending, Quiet } from "../shared/ui";
import { baseCurrency } from "../shared/currency";
import { CategoryPicker } from "./CategoryPicker";
import { comingUp } from "./coming";
import { localInsights } from "./insights";
import { debtInputs, debtPlanStart, ledgerRead, needsBalance, overdrawnAccounts, toTxn, useLedgerCtx, type Account, type Txn } from "./ledger";
import { useMoney, useMoneyAction, type MoneyDest } from "./MoneyHQ";
import { chartMonths, chartValues, fromFirstSpending, REST, shownCategories, UNCATEGORIZED, type MonthSpending } from "./months";
import { monthDays } from "./txnView";
import { HeroMoney, longMonth, MonthSwitch, TxnLine } from "./widgets";

const AddAccount = lazy(() => import("./AddAccount"));
const CategoryHistory = lazy(() => import("./CategoryHistory"));

// ───────────────────────────────────────────────────────────────────────────── reads

/** Spending by category for every month of the chart, one read for the whole year (Rust answers from the ledger in memory). */
const monthsKey = (instanceId: Id, months: readonly string[]) => readKey("money_months", { instanceId, from: months[0], to: months[months.length - 1] });
const readMonths = (instanceId: Id, months: readonly string[]): Promise<MonthSpending[]> =>
  Promise.all(months.map(async (month) => ({ month, slices: await api.finance.spendingBreakdown({ instanceId, ...monthDays(month), by: "category" }) })));
/** How many rows wait under "To review". */
const REVIEW_ROWS = 5;
const reviewReq = (instanceId: Id, filter: "review" | "uncategorized") => ({ instanceId, filter, offset: 0, limit: REVIEW_ROWS });
/** Cash flow shows last month while this one is under way. */
const cashflowMonth = (shown: string) => (shown < todayIso().slice(0, 7) ? shown : addMonths(todayIso().slice(0, 7), -1));
const forecastReq = (instanceId: Id) => ({ instanceId, horizonDays: 45, band: false });

/**
 * Asks the reads behind the Overview's first frame (the ledger, `finance_overview`, and on the Overview tab the saved
 * debt plan choice) as the hub starts to render, instead of from the cards' effects after the skeleton frame has painted
 * (3d M1: ~100 ms from the route change to the first read). Home calls it too, as soon as it shows Money's glance.
 */
export function primeOverview(instanceId: Id, month = todayIso().slice(0, 7), overviewTab = true): void {
  const ledger = ledgerRead(instanceId);
  void prefetchRead(ledger.key, ledger.fn);
  void prefetchRead(readKey("finance_overview", { instanceId, month }), () => api.finance.overview({ instanceId, month }));
  if (!overviewTab) return;
  void loadDebtPlanChoice(instanceId).catch(() => undefined);
}

/** Overviews on screen now: an open one asks its secondary reads itself, after its first frame (see `prefetchOverview`). */
let openOverviews = 0;
/** How long the secondary reads of a prefetch wait after its first-frame reads (a Money visit may start meanwhile). */
const SECONDARY_PREFETCH_DELAY_MS = 1000;

/**
 * Asks Money's Overview reads for this month ahead of a visit (Home calls it at idle after its first paint), so the
 * Overview opens with its figures on the first frame. The secondary reads follow a moment later, unless an Overview is
 * open by then: it asks them once its first frame is on screen, so they never run beside its first reads (3d M2).
 */
export function prefetchOverview(instanceId: Id): Promise<void> {
  const month = todayIso().slice(0, 7);
  const ledger = ledgerRead(instanceId);
  const read = <R,>(cmd: string, req: R, fn: (req: R) => Promise<unknown>) => prefetchRead(readKey(cmd, req), () => fn(req));
  return Promise.all([
    prefetchRead(ledger.key, ledger.fn),
    read("finance_overview", { instanceId, month }, api.finance.overview),
    // The Debt-free figure waits for the saved planner choice (kept in memory once loaded).
    loadDebtPlanChoice(instanceId).catch(() => undefined),
  ])
    .then(() => new Promise<void>((done) => window.setTimeout(done, SECONDARY_PREFETCH_DELAY_MS)))
    .then(() => {
      if (openOverviews > 0) return;
      void loadOverviewCharts().catch(() => undefined);
      const months = chartMonths(month, month);
      return Promise.all([
        prefetchRead(monthsKey(instanceId, months), () => readMonths(instanceId, months)),
        read("lifeapp_insights", { instanceId }, api.lifeapp.insights),
        read("finance_forecast", forecastReq(instanceId), api.finance.forecast),
      ]).then(() => undefined);
    });
}

export function Overview() {
  const stage = useSecondaryStage();
  const { instanceId } = useMoney();
  const l = useLedgerCtx();
  useEffect(() => {
    openOverviews += 1;
    return () => {
      openOverviews -= 1;
    };
  }, []);
  const flow = useRef<HTMLDivElement>(null);
  const [flowOpen, setFlowOpen] = useState(0);
  // "One month" (in and out) or "12 months" (one category over time); what was read last is there again.
  const [span, setSpan] = useRemembered(instanceId, "flow.year");
  useMoneyAction((a) => {
    if (a.do !== "flow" && a.do !== "history") return false;
    setSpan(a.do === "history");
    setFlowOpen((n) => n + 1);
    return true;
  });
  useEffect(() => {
    if (flowOpen) flow.current?.scrollIntoView({ block: "start" });
  }, [flowOpen]);
  if (!l.loading && l.counts.txns === 0) return <FirstSteps />;
  return (
    <div className="mo">
      <ThisMonth chart={stage >= 1} />
      <div className="mo-two">
        <ToReview ready={stage >= 2} />
        <ComingUp />
        <WorthALook ready={stage >= 3} />
        <NetWorth />
      </div>
      <div className="mo-folds" ref={flow}>
        <Fold key={flowOpen} scope={instanceId} name="flow" id="fh-cashflow" title="Where the money went" summary={span ? "Category by category, 12 months" : "In and out, one month"} initial={flowOpen > 0}>
          <Segmented size="sm" className="mb-4" value={span ? "year" : "month"} onValueChange={(v) => setSpan(v === "year")} aria-label="Period" options={[{ value: "month", label: "One month" }, { value: "year", label: "12 months" }]} />
          {span ? (
            <Suspense fallback={<Pending kind="chart" />}>
              <CategoryHistory />
            </Suspense>
          ) : (
            <CashFlow />
          )}
        </Fold>
        {l.hasReviewed && (l.counts.toReview ?? 0) > 0 ? (
          <Fold scope={instanceId} name="recent" title="Latest transactions">
            <Latest rows={l.recent.slice(0, 7)} />
          </Fold>
        ) : null}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── first steps

/**
 * A new Money: every figure would read zero, so it asks one thing at a time instead: what is in the account today, then
 * what was spent. The first transaction brings the Overview.
 */
function FirstSteps() {
  const { instanceId, openImport, addTxn, reloadOverview } = useMoney();
  const l = useLedgerCtx();
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const open = l.accounts.filter((a) => !a.closed);
  const filled = open.filter((a) => Math.abs(a.balance) > 0.004);
  const ask = open.find((a) => a.type === "checking" && needsBalance(a)) ?? open.find(needsBalance) ?? null;
  const save = async () => {
    if (value === null || busy) return;
    setBusy(true);
    try {
      if (ask) await api.finance.accountUpdate({ instanceId, id: ask.id, balanceToday: value });
      else await api.finance.accountCreate({ instanceId, name: "Checking", type: "checking", opening: value });
      l.reload();
      reloadOverview();
    } catch (e) {
      notify.fromError(e, "Couldn’t save the balance");
    } finally {
      setBusy(false);
    }
  };
  const ways = (
    <>
      <Button variant={filled.length ? "primary" : "link"} size="md" icon={filled.length ? FileUp : undefined} onClick={openImport}>
        Import a bank file
      </Button>
      <Button variant={filled.length ? "secondary" : "link"} size="md" icon={filled.length ? Plus : undefined} onClick={addTxn}>
        Add a transaction
      </Button>
    </>
  );
  return (
    <section className="mo-first" aria-label="First steps">
      {filled.length ? (
        <>
          <p className="mo-label">You have</p>
          <HeroMoney value={filled.reduce((a, x) => a + Math.round(x.balance * 100), 0) / 100} currency={l.currency || undefined} />
          <h2>Now bring in what you spend.</h2>
          <p className="mo-said">A file from your bank fills in months at once (CSV, OFX, QFX or QIF). Or add things by hand as they happen.</p>
          <div className="mo-first-ways">{ways}</div>
          <Button variant="link" size="md" onClick={() => setAdding(true)}>
            Add another account or card
          </Button>
        </>
      ) : (
        <>
          <h2>How much is in your {ask && ask.name !== "Checking" ? ask.name : "main account"} today?</h2>
          <p className="mo-said">As your bank shows it. Everything else starts from this, and you can change it any time.</p>
          <form
            className="mo-first-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <MoneyField value={value} onChange={setValue} aria-label="Balance today" autoFocus wrapperClassName="w-[200px]" />
            <Button variant="primary" size="md" type="submit" loading={busy} disabled={value === null}>
              Save
            </Button>
          </form>
          <div className="mo-first-ways" data-quiet="">
            {ways}
          </div>
        </>
      )}
      {adding ? (
        <Suspense fallback={null}>
          <AddAccount
            instanceId={instanceId}
            onClose={() => setAdding(false)}
            onCreated={() => {
              l.reload();
              reloadOverview();
            }}
          />
        </Suspense>
      ) : null}
    </section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── charts and stages

/**
 * The Overview's two charts. Their code loads with the secondary parts, after the first frame, instead of with the hub
 * (3d M1). Kept once loaded; the components render directly from then on (no Suspense fallback, no reveal delay).
 */
interface Charts {
  MonthStack: typeof MonthStackC;
  Sankey: typeof SankeyC;
}
let charts: Charts | null = null;
let chartsLoad: Promise<Charts> | null = null;

export function loadOverviewCharts(): Promise<Charts> {
  chartsLoad ??= import("./overviewCharts").then(
    (m) => (charts = { MonthStack: m.MonthStack, Sankey: m.Sankey }),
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

/** The secondary parts, in the order they mount: the months chart, the rows to review, what is worth a look. */
const SECONDARY_STAGES = 3;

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

// ───────────────────────────────────────────────────────────────────────────── this month

/** The chart is as tall as the seven rows beside it. */
const CHART_HEIGHT = 252;

function ThisMonth({ chart }: { chart: boolean }) {
  const { instanceId, month, setMonth, overview: ov, go } = useMoney();
  const l = useLedgerCtx();
  const c = useCharts(chart);
  const thisMonth = todayIso().slice(0, 7);
  const months = useMemo(() => chartMonths(month, thisMonth), [month, thisMonth]);
  const s = useAsync(() => readMonths(instanceId, months), [instanceId, months[0]], { cacheKey: monthsKey(instanceId, months), enabled: chart });
  useDbChanged(l.dbIds, s.reload, 400);
  const hues = useMemo(() => categoryHues(l.categories), [l.categories]);
  const scheduled = useMemo(() => new Set(l.recurring.filter((r) => r.kind !== "income" && r.categoryId).map((r) => r.categoryId!)), [l.recurring]);
  const cur = ov?.netWorth.currency;
  const rows = useMemo(() => (s.data && ov ? shownCategories({ months: s.data, month, budget: ov.budget, hues, scheduled }) : null), [s.data, ov, month, hues, scheduled]);
  const parts = useMemo(() => (rows ?? []).map((r) => ({ key: r.key, label: r.label, color: r.hue ?? "var(--ch-quiet)" })), [rows]);
  const columns = useMemo(() => (rows && s.data ? fromFirstSpending(s.data).map((m) => ({ key: m.month, label: monthLabel(m.month, true), title: longMonth(m.month, true), values: chartValues(m, rows) })) : []), [rows, s.data]);
  const stand = useStand();
  // Cents matter while a month is small: $4.50 is not $5.
  const whole = (v: number) => (top < 100 && !Number.isInteger(v) ? fmtMoney(v, cur) : fmtWhole(v, { currency: cur }));
  const say = useSpoken();
  const noBudget = !!rows && rows.every((r) => r.budget === null);
  const top = Math.max(1, ...(rows ?? []).map((r) => r.spent));
  const past = month < thisMonth;
  const open = (key: string) => (key === UNCATEGORIZED ? go("transactions", { filter: "uncategorized", month }) : key === REST ? go("budget") : go("transactions", { categoryId: key, month }));
  return (
    <section aria-label={longMonth(month, true)}>
      <div className="mo-stand">
        <p className="mo-label">{stand?.label ?? "\u00a0"}</p>
        {stand ? (
          <>
            <div className="mo-figure" data-over={stand.over ? "" : undefined}>
              {stand.figure}
            </div>
            <p className="mo-said">{stand.said}</p>
          </>
        ) : (
          <>
            <Skeleton width={180} height={36} radius={6} />
            <p className="mo-said">{"\u00a0"}</p>
          </>
        )}
      </div>
      <div className="mo-months">
        <div className="min-w-0">
          {c && rows ? (
            <c.MonthStack
              months={columns}
              parts={parts}
              current={Math.max(0, columns.findIndex((m) => m.key === month))}
              left={!past && stand && !stand.over ? stand.left : 0}
              height={CHART_HEIGHT}
              currency={l.currency || baseCurrency()}
              onSelect={setMonth}
            />
          ) : (
            <span aria-hidden className="mo-chart-room" />
          )}
        </div>
        <div className="min-w-0">
          {rows ? (
            <NowRows
              label={noBudget ? `Spending in ${longMonth(month, true)}` : `Budget, ${longMonth(month, true)}`}
              onSelect={open}
              rows={rows.map((r) => ({
                id: r.key,
                label: r.label,
                color: r.hue ? hue(r.hue) : undefined,
                value: r.spent,
                max: r.budget ?? (noBudget ? top : undefined),
                near: r.budget === null ? false : undefined,
                over: r.state === "over",
                done: r.state === "paid",
                title: r.budget === null ? `${r.label}, ${say(whole(r.spent))} spent` : r.state === "over" ? `${r.label}, ${say(whole(-r.left))} over ${say(whole(r.budget))}` : `${r.label}, ${say(whole(r.left))} left of ${say(whole(r.budget))}`,
                note:
                  r.budget === null ? (
                    <b><Sensitive>{whole(r.spent)}</Sensitive></b>
                  ) : r.state === "over" ? (
                    <><b><Sensitive>{whole(-r.left)}</Sensitive></b> over</>
                  ) : r.state === "paid" ? (
                    "Paid"
                  ) : (
                    <><b><Sensitive>{whole(r.left)}</Sensitive></b> left{r.key === REST ? null : <> of <Sensitive>{whole(r.budget)}</Sensitive></>}</>
                  ),
              }))}
            />
          ) : (
            <div className="flex flex-col gap-3" aria-hidden>
              {Array.from({ length: 7 }, (_, k) => (
                <Pending key={k} kind="row" />
              ))}
            </div>
          )}
          <Button variant="link" size="sm" className="mo-all" onClick={() => go("budget")}>
            {noBudget ? "Set a budget" : `All ${l.categories.filter((x) => !isIncomeGroup(x.group)).length} categories`}
          </Button>
        </div>
      </div>
    </section>
  );
}

interface Stand {
  label: string;
  figure: ReactNode;
  said: ReactNode;
  over: boolean;
  /** What is left, for the outline on the chart. */
  left: number;
}

/**
 * The one figure and its sentence: what is left of the month's budget, in Home's words and by Home's rule (`restOfMonth`,
 * home/data.ts), so the two screens never say two things.
 */
function useStand(): Stand | null {
  const { overview: ov, month, go } = useMoney();
  const l = useLedgerCtx();
  if (!ov || l.loading) return null;
  const today = todayIso();
  const cur = ov.netWorth.currency;
  const past = month < today.slice(0, 7);
  const next = `${addMonths(month, 1)}-01`;
  const daysLeft = past ? 0 : daysBetween(today, next) - 1;
  const whole = (v: number) => <Sensitive>{fmtWhole(v, { currency: cur })}</Sensitive>;
  const sb = spendingBudget(ov.budget, ov.uncategorizedOut);
  // 50/30/20, pay yourself first and track only work from this month's income (`leftToSpend`), the others, and those without an
  // income, from what is assigned: there `leftBudget` is that plan, and both ways give one figure.
  const byIncome = !!ov.leftToSpend && !!ov.leftBudget && Math.abs(num(ov.leftBudget.amount) - sb.assigned) > 0.004;
  const id = byIncome ? "budget.leftToSpend" : "budget.left";
  const budget = byIncome ? num(ov.leftBudget!.amount) : sb.assigned;
  const spent = byIncome ? num(ov.leftSpent?.amount) : sb.spent + sb.uncategorized;
  const left = byIncome ? num(ov.leftToSpend!.amount) : Math.round((sb.assigned - spent) * 100) / 100;
  const loose =
    sb.uncategorized > 0.004 ? (
      <>
        {" "}
        That counts {whole(sb.uncategorized)} with{" "}
        <button type="button" className="mo-inline" onClick={() => go("transactions", { filter: "uncategorized", month })}>
          no category yet
        </button>
        .
      </>
    ) : null;
  // Nothing to be left of: no plan, and (by income) nothing came in to spend from.
  if (budget <= 0.004) {
    const all = sb.spent + sb.uncategorized;
    return {
      label: `Spent in ${longMonth(month)}`,
      over: false,
      left: 0,
      figure: (
        <Figure id="budget.spent" block inputs={sb.uncategorized > 0.004 ? [{ label: "In a category", value: fmtWhole(sb.spent, { currency: cur }) }, { label: "No category yet", value: fmtWhole(sb.uncategorized, { currency: cur }) }] : undefined}>
          <HeroMoney value={all} currency={cur} />
        </Figure>
      ),
      said: past ? (
        "There was no budget."
      ) : (
        <>
          <button type="button" className="mo-inline" onClick={() => go("budget")}>
            Set a budget
          </button>{" "}
          to see what is left.
        </>
      ),
    };
  }
  const over = left < -0.004;
  const pace = Math.round((ov.budget[0]?.pace ?? 0) * 100);
  return {
    label: past ? `Left at the end of ${longMonth(month)}` : figureLabel(id),
    over,
    left: Math.max(0, left),
    figure: (
      <Figure
        id={id}
        block
        inputs={[
          { label: byIncome ? "You can spend" : "Assigned to spending", value: fmtWhole(budget, { currency: cur }) },
          { label: byIncome ? "Spent" : "Spent in budget", value: fmtWhole(byIncome ? spent : sb.spent, { currency: cur }) },
          ...(sb.uncategorized > 0.004 ? [{ label: byIncome ? "of it with no category yet" : "No category yet", value: fmtWhole(sb.uncategorized, { currency: cur }) }] : []),
          ...(past ? [] : [{ label: `${longMonth(month)} so far`, value: `${pace}%`, sensitive: false }]),
        ]}
        action={{ label: "Open budget", onSelect: () => go("budget") }}
      >
        <HeroMoney value={left} currency={cur} />
      </Figure>
    ),
    said: past ? (
      <>
        You spent {whole(spent)} of {whole(budget)}.
      </>
    ) : over ? (
      <>
        You have spent more than you planned, with {daysLeft > 0 ? `${plural(daysLeft, "day")} to go` : "the month over today"}.{loose}
      </>
    ) : daysLeft > 0 ? (
      <>
        {whole(Math.floor(left / daysLeft))} a day until {dayLabel(next)}.{loose}
      </>
    ) : (
      <>That is for today.{loose}</>
    ),
  };
}

// ───────────────────────────────────────────────────────────────────────────── to review

/** "Today", "Yesterday", "Nov 24". */
function dayWord(d: string): string {
  const n = daysBetween(d, todayIso());
  return n === 0 ? "Today" : n === 1 ? "Yesterday" : dayLabel(d);
}

/** The newest rows nobody has looked over, each a category away from done; the latest transactions when there are none. */
function ToReview({ ready }: { ready: boolean }) {
  const { instanceId, go, reloadOverview } = useMoney();
  const l = useLedgerCtx();
  const filter = l.hasReviewed ? "review" : "uncategorized";
  const waiting = l.hasReviewed ? (l.counts.toReview ?? 0) : l.counts.uncategorized;
  const req = reviewReq(instanceId, filter);
  const s = useAsync(() => api.finance.txnsQuery(req), [instanceId, filter], { cacheKey: readKey("finance_txns_query", req), enabled: ready && waiting > 0 });
  useDbChanged(l.dbIds, s.reload, 200);
  const hues = useMemo(() => categoryHues(l.categories), [l.categories]);
  const [gone, setGone] = useState<ReadonlySet<Id>>(new Set());
  const rows = (s.data?.rows ?? []).filter((t) => !gone.has(t.id)).map(toTxn);
  const hide = (id: Id, on: boolean) =>
    setGone((g) => {
      const n = new Set(g);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const set = async (t: Txn, categoryId: Id | null) => {
    hide(t.id, true);
    const review = l.hasReviewed ? { reviewed: true } : {};
    if (!(await l.updateTxns([{ id: t.id, categoryId, ...review }]))) return hide(t.id, false);
    l.reload();
    reloadOverview();
    notify.undo(`${t.payee || "Transaction"} is in ${l.cat.get(categoryId ?? "")?.name ?? "no category"}`, async () => {
      hide(t.id, false);
      await l.updateTxns([{ id: t.id, categoryId: t.categoryId, ...(l.hasReviewed ? { reviewed: false } : {}) }]);
      l.reload();
      reloadOverview();
    });
  };
  if (!l.loading && waiting === 0)
    return (
      <Section title="Latest" action={<Button variant="link" size="sm" onClick={() => go("transactions")}>All transactions</Button>}>
        <Latest rows={l.recent.slice(0, REVIEW_ROWS)} />
      </Section>
    );
  return (
    <Section title={l.hasReviewed ? "To review" : "No category yet"} action={waiting ? <Button variant="link" size="sm" onClick={() => go("transactions", { filter })}>All {waiting}</Button> : undefined}>
      {!s.data ? (
        <div className="flex flex-col gap-3" aria-hidden>
          {Array.from({ length: Math.min(REVIEW_ROWS, Math.max(1, waiting)) }, (_, k) => (
            <Pending key={k} kind="row" />
          ))}
        </div>
      ) : (
        <ul className="mo-list">
          {rows.map((t) => {
            const cat = t.categoryId ? l.cat.get(t.categoryId) : undefined;
            const others = l.accounts.filter((a) => !a.closed && a.id !== t.accountId);
            return (
              <li key={t.id} className="mo-txn">
                <span className="mo-when">{dayWord(t.date)}</span>
                <button type="button" className="mo-who" onClick={() => go("transactions", { edit: t })} aria-label={`Edit ${t.payee || "transaction"}`}>
                  {t.payee || "Unknown payee"}
                </button>
                <CategoryPicker
                  categories={l.categories}
                  value={t.categoryId}
                  onChange={(c) => void set(t, c)}
                  income={t.amount > 0}
                  transfer={{ accounts: others, out: t.amount < 0, onPick: (to) => void l.linkTransfer(t, to).then((ok) => ok && reloadOverview()) }}
                  trigger={
                    <button type="button" className="mo-cat" data-none={cat ? undefined : ""} aria-label={`Category for ${t.payee || "transaction"}: ${cat?.name ?? "none"}`}>
                      <i className="mo-dot" style={cat ? ({ "--c": hue(hues.get(cat.id)) } as CSSProperties) : undefined} data-none={cat ? undefined : ""} aria-hidden />
                      <span className="truncate">{cat?.name ?? "Add category"}</span>
                    </button>
                  }
                />
                <Amount value={toMoney(t.amount, l.acct.get(t.accountId ?? "")?.currency || l.currency || undefined)} signed={t.amount > 0} className={t.amount > 0 ? "mo-amt emp-gain" : "mo-amt"} align="end" />
              </li>
            );
          })}
          {rows.length === 0 ? <li className="mo-none">That was the last one here.</li> : null}
        </ul>
      )}
    </Section>
  );
}

function Latest({ rows }: { rows: Txn[] }) {
  const l = useLedgerCtx();
  const { go } = useMoney();
  const hues = useMemo(() => categoryHues(l.categories), [l.categories]);
  return (
    <ul className="mo-list">
      {rows.map((t) => (
        <li key={t.id}>
          <TxnLine t={t} when={dayWord(t.date)} category={t.categoryId ? l.cat.get(t.categoryId) : undefined} hue={t.categoryId ? hues.get(t.categoryId) : undefined} currency={l.acct.get(t.accountId ?? "")?.currency || l.currency || undefined} onClick={() => go("transactions", { edit: t })} />
        </li>
      ))}
    </ul>
  );
}

// ───────────────────────────────────────────────────────────────────────────── coming up

/** Rows at rest; the others open in place. */
const COMING_ROWS = 5;

function ComingUp() {
  const { overview: ov, go } = useMoney();
  const l = useLedgerCtx();
  const [all, setAll] = useState(false);
  const { due, week: total, moves } = useMemo(() => comingUp(ov, l.recurring), [ov, l.recurring]);
  // Worth a word only where some bills do pay themselves: otherwise every one of them would carry it.
  const some = l.recurring.some((r) => r.autopay);
  const shown = all ? due : due.slice(0, COMING_ROWS);
  return (
    <Section
      title="Coming up"
      summary={
        ov && total > 0 ? (
          <>
            <Figure id="upcoming.7d">
              <Sensitive>{fmtWhole(total, { currency: ov.netWorth.currency })}</Sensitive>
            </Figure>{" "}
            in 7 days
          </>
        ) : null
      }
      action={
        <Button variant="link" size="sm" onClick={() => go("recurring")}>
          {l.recurring.length ? "All bills" : "Add a bill"}
        </Button>
      }
    >
      {!ov ? (
        <Skeleton height={180} radius={8} />
      ) : due.length === 0 ? (
        <p className="mo-none">{l.recurring.length ? "Nothing due in the next two weeks." : "Bills and subscriptions show here before they are due."}</p>
      ) : (
        <ul className="mo-list">
          {shown.map((u, i) => (
            <li key={u.rowId + u.due}>
              <button type="button" className="mo-due" onClick={() => go("recurring")}>
                <span className="mo-when">{shown[i - 1]?.due === u.due ? "" : dayLabel(u.due)}</span>
                <span className="mo-who mo-named">
                  <span className="truncate">{u.name.split(" · ")[0]}</span>
                  {moves(u.rowId) ? <span className="mo-note">Transfer</span> : some && !u.autopay ? <span className="mo-note">Pay by hand</span> : null}
                </span>
                <Amount value={toMoney(Math.abs(num(u.amount.amount)), u.amount.currency)} className="mo-amt" align="end" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!all && due.length > COMING_ROWS ? (
        <Button variant="link" size="sm" onClick={() => setAll(true)}>
          {due.length - COMING_ROWS} more
        </Button>
      ) : null}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── worth a look

/** Advisor rules that judge spending or cash flow: before any transaction there is nothing to judge. */
const NEEDS_DATA = new Set(["ef-below-starter", "ef-below-target", "forecast-breach", "savings-rate-down-3m", "debt-vs-savings", "cat-90pct", "cat-over", "uncategorized"]);
/** Said on this screen already: over budget is a row beside the chart, what has no category is in the sentence and the list. */
const SAID = new Set(["cat-over", "uncategorized"]);
/** Advice, not something that needs you today. */
const TIPS = new Set(["cat-90pct", "ef-below-starter", "ef-below-target", "sub-renewal-14d", "util-30", "debt-vs-savings", "savings-rate-down-3m"]);
const FACTS = 3;

function WorthALook({ ready }: { ready: boolean }) {
  const { instanceId, overview: ov, go, month } = useMoney();
  const l = useLedgerCtx();
  const [more, setMore] = useState(false);
  const [tips, setTips] = useState(false);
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
      return go(/debt/.test(label) ? "debt" : /goal|emergency/.test(label) ? "goals" : /subscription|bill|recurring/.test(label) ? "recurring" : /budget/.test(label) ? "budget" : /account|reconcil/.test(label) ? "accounts" : /forecast/.test(label) ? "forecast" : /transaction|categor/.test(label) ? "transactions" : "overview");
    }
    navigate(a.route);
  };
  const remote = useAsync(() => api.lifeapp.insights({ instanceId }).catch(() => [] as Insight[]), [instanceId], { cacheKey: readKey("lifeapp_insights", { instanceId }), enabled: ready });
  const fc = useAsync(() => api.finance.forecast(forecastReq(instanceId)), [instanceId], { cacheKey: readKey("finance_forecast", forecastReq(instanceId)), enabled: ready });
  const [muted, setMuted] = useState<Set<string>>(new Set());
  const list = useMemo(() => {
    const r = (remote.data ?? []).filter((i) => i.appInstanceId === instanceId && !i.mutedUntil);
    const base = r.length ? r : localInsights(instanceId, ov, l, fc.data);
    // A forecast that starts from a balance nobody entered warns of nothing.
    const unknown = l.accounts.some(needsBalance);
    return base.filter((i) => !muted.has(i.ruleId) && !SAID.has(i.ruleId) && (l.counts.txns > 0 || !NEEDS_DATA.has(i.ruleId)) && !(unknown && i.ruleId === "forecast-breach"));
  }, [remote.data, ov, l, fc.data, muted, instanceId]);
  const mute = (i: Insight) => {
    setMuted((s) => new Set(s).add(i.ruleId));
    api.lifeapp.insightMute({ instanceId, ruleId: i.ruleId, until: Date.now() + 30 * 86_400_000 }).catch(() => undefined);
  };
  const waiting = !ov || !ready || remote.data === undefined;
  const cur = ov?.netWorth.currency;
  const whole = (v: number) => <Sensitive>{fmtWhole(v, { currency: cur })}</Sensitive>;
  const rows: { key: string; fact: ReactNode; action: string; run: () => void }[] = [];
  if (ov) {
    const tba = ov.toBeAssigned ? num(ov.toBeAssigned.amount) : 0;
    // A finished month's surplus has moved on into the next one: there is nothing to assign in it.
    if (month >= todayIso().slice(0, 7) && Math.abs(tba) > 0.5)
      rows.push({
        key: "assign",
        fact: (
          <>
            <Figure id="budget.toAssign">{whole(Math.abs(tba))}</Figure> {tba > 0 ? "to assign" : "more assigned than you have"}
          </>
        ),
        action: tba > 0 ? "Assign" : "Fix",
        run: () => go("budget"),
      });
    // Below zero only because nobody said what was in it is no overdraft: Net worth asks for it, right beside.
    for (const a of overdrawnAccounts(l.accounts)) if (!needsBalance(a)) rows.push({ key: a.id, fact: `${a.name} is below zero`, action: "See account", run: () => go("accounts") });
  }
  const facts = list.filter((i) => !TIPS.has(i.ruleId));
  const advice = list.filter((i) => TIPS.has(i.ruleId));
  const room = Math.max(0, FACTS - rows.length);
  const shown = more ? facts : facts.slice(0, room);
  const hidden = facts.length - shown.length;
  return (
    <Section title="Needs you">
      {waiting ? (
        <div className="flex flex-col gap-3" aria-hidden>
          {[0, 1].map((k) => (
            <Pending key={k} kind="row" />
          ))}
        </div>
      ) : (
        <>
          <ul className="mo-list">
            {rows.map((r) => (
              <li key={r.key} className="mo-fact">
                <span className="mo-who">{r.fact}</span>
                <Button variant="link" size="sm" onClick={r.run}>
                  {r.action}
                </Button>
              </li>
            ))}
            {shown.map((i) => (
              <InsightRow key={i.id} insight={i} onMute={mute} onAction={act} />
            ))}
            {!rows.length && !facts.length ? <li className="mo-none">Nothing needs you right now.</li> : null}
          </ul>
          <div className="mo-more">
            {hidden > 0 ? (
              <Button variant="link" size="sm" onClick={() => setMore(true)}>
                {hidden} more
              </Button>
            ) : null}
            {advice.length ? (
              <Button variant="link" size="sm" aria-expanded={tips} onClick={() => setTips((v) => !v)}>
                {tips ? "Hide tips" : plural(advice.length, "tip")}
              </Button>
            ) : null}
          </div>
          {tips ? (
            <ul className="mo-list">
              {advice.map((i) => (
                <InsightRow key={i.id} insight={i} onMute={mute} onAction={act} />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── net worth

/** The inputs behind net worth, for its popover: assets, debts and the Investments share. */
export function netWorthInputs(ov: { assets: { amount: string; currency: string }; liabilities: { amount: string; currency: string }; investments?: { amount: string; currency: string } } | undefined) {
  if (!ov) return undefined;
  return [
    { label: "Assets", value: fmtWhole(ov.assets.amount, { currency: ov.assets.currency }) },
    { label: "Debts", value: fmtWhole(ov.liabilities.amount, { currency: ov.liabilities.currency }) },
    ...(ov.investments ? [{ label: `of which ${appName("portfolio")}`, value: fmtWhole(ov.investments.amount, { currency: ov.investments.currency }) }] : []),
  ];
}

/** What you have in all, and three figures that move slowly; each stands here only once it can be worked out. */
function NetWorth() {
  const { instanceId, overview: ov, go, ask, reloadOverview } = useMoney();
  const l = useLedgerCtx();
  const debt = useDebtFree(ov?.debtFreeDate, !!ov);
  const [setting, setSetting] = useState<Account | null>(null);
  const unknown = l.accounts.filter(needsBalance);
  if (!ov)
    return (
      <Section title="Net worth">
        <Skeleton height={120} radius={8} />
      </Section>
    );
  const cur = ov.netWorth.currency;
  const moved = num(ov.netWorthDelta30d.amount);
  // Income counts once it is categorised: until then a 0% would only reflect the missing categories.
  const keeps = !(ov.savingsRate3m === 0 && (l.counts.uncategorized > 0 || (ov.income3m !== undefined && num(ov.income3m.amount) <= 0)));
  const essentials = num(ov.essentialMonthly?.amount) > 0;
  return (
    <Section
      title="Net worth"
      action={
        unknown.length ? undefined : (
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              ask({ do: "networth" });
              go("accounts");
            }}
          >
            History
          </Button>
        )
      }
    >
      {unknown.length ? <AskBalance unknown={unknown} onAsk={setSetting} /> : null}
      <div className="mo-worth" hidden={unknown.length > 0}>
        <Figure id="networth" block inputs={netWorthInputs(ov)} action={{ label: "See accounts", onSelect: () => go("accounts") }}>
          <Amount value={ov.netWorth} role="lg" noCents />
        </Figure>
        {Math.abs(moved) >= 1 ? (
          <p className="mo-said">
            {moved > 0 ? "Up" : "Down"}{" "}
            <Figure id="networth.30d">
              <Sensitive>{fmtWhole(Math.abs(moved), { currency: cur })}</Sensitive>
            </Figure>{" "}
            in 30 days
          </p>
        ) : null}
      </div>
      {ov.investmentsLeftOut ? (
        // Money and Investments keep their own currencies and no exchange rates are kept, so they are not added up.
        <p className="mo-none">
          {appName("portfolio")} isn’t counted: it’s in {ov.investmentsLeftOut} and {appName("money-hq")} is in {cur}.
        </p>
      ) : null}
      <dl className="mo-slow">
        {keeps ? (
          <div>
            <dt>You keep</dt>
            <dd>
              <Figure id="savingsRate3m" action={{ label: "See where it went", onSelect: () => ask({ do: "flow" }) }}>
                {/* Below zero nothing is kept; how far below is no share of anything ("−6,021%"). */}
                {ov.savingsRate3m < 0 ? "nothing" : fmtPct(ov.savingsRate3m, 0)}
              </Figure>{" "}
              of your income
            </dd>
          </div>
        ) : null}
        {essentials ? (
          <div>
            <dt>Emergency fund</dt>
            <dd>
              <Figure id="efMonths" inputs={[...(ov.efBalance ? [{ label: "Fund balance", value: fmtWhole(ov.efBalance.amount, { currency: ov.efBalance.currency }) }] : []), { label: "Essentials a month", value: fmtWhole(ov.essentialMonthly!.amount, { currency: ov.essentialMonthly!.currency }) }]} action={{ label: "Open goals", onSelect: () => go("goals") }}>
                {ov.efMonths.toFixed(1)} months
              </Figure>
            </dd>
          </div>
        ) : null}
        {debt.month ? (
          <div>
            <dt>Debt-free</dt>
            <dd>
              <Figure id={debt.kind === "plan" ? "debtFree.plan" : "debtFree.minimum"} inputs={debt.detail ? [{ label: "Plan", value: debt.detail, sensitive: false }] : undefined} action={{ label: "Open the debt planner", onSelect: () => go("debt") }}>
                {monthLabel(debt.month)}
              </Figure>{" "}
              {debt.kind === "plan" ? "with your plan" : "paying the minimums"}
            </dd>
          </div>
        ) : null}
      </dl>
      {setting ? (
        <Suspense fallback={null}>
          <AddAccount
            instanceId={instanceId}
            account={setting}
            onClose={() => setSetting(null)}
            onCreated={() => {
              l.reload();
              reloadOverview();
            }}
          />
        </Suspense>
      ) : null}
    </Section>
  );
}

/** In the place of net worth while an account has no balance: what it takes to see it, one press away. */
export function AskBalance({ unknown, onAsk }: { unknown: readonly Account[]; /** Left out where the account's own row has the key. */ onAsk?: (a: Account) => void }) {
  return (
    <p className="mo-ask">
      <span>Add what is in {unknown.length === 1 ? `your ${unknown[0].name} account` : unknown.map((a) => a.name).join(" and ")} to see this.</span>
      {onAsk ? (
        <Button size="sm" variant="secondary" onClick={() => onAsk(unknown[0])}>
          Set balance
        </Button>
      ) : null}
    </p>
  );
}

// ───────────────────────────────────────────────────────────────────────────── where the money went

/** The cash-flow chart's height (`.fh-pending[data-kind="chart"]` holds its room before it mounts). */
const SANKEY_HEIGHT = 400;

/**
 * The Debt-free figure, one scenario per label (definitions.ts):
 *   - `debtFree.plan` "Debt-free with your plan" when the Debt planner has a saved choice — computed here with the
 *     same inputs the planner uses (ledger debts, that strategy and extra, from next month);
 *   - otherwise `debtFree.minimum` "Debt-free at minimum payments" — `FinanceOverview.debtFreeDate`, the planner's
 *     "At minimum payments" line.
 * `month`: undefined while loading, "" with nothing owed, null when the scenario never clears the debts.
 */
export function useDebtFree(debtFreeDate: string | undefined, loaded: boolean): { kind: "plan" | "minimum"; month: string | null | undefined; detail: ReactNode } {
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
    const detail = (
      <>
        {STRATEGY_LABEL[choice.strategy]} · {choice.extra > 0 ? <><Sensitive>{fmtWhole(choice.extra)}</Sensitive>/mo extra</> : "no extra"}
      </>
    );
    if (p === undefined || (plan.loading && !p)) return { kind: "plan", month: undefined, detail };
    return { kind: "plan", month: p && p.months < 600 ? p.payoffDate.slice(0, 7) : null, detail };
  }
  return { kind: "minimum", month: debtFreeDate ?? null, detail: "" };
}

function CashFlow() {
  const { instanceId, month: shownMonth } = useMoney();
  const l = useLedgerCtx();
  const t = useChartTheme();
  const c = useCharts(true);
  // Last month by default (this one has barely started); picking a month above shows that month here too.
  const [month, setMonth] = useState(() => cashflowMonth(shownMonth));
  // Nobody picked it yet: a first month with nothing in it gives way to the one that has something (newcomer 6).
  const auto = useRef(true);
  const firstMonth = useRef(shownMonth);
  useEffect(() => {
    if (shownMonth === firstMonth.current) return;
    firstMonth.current = shownMonth;
    auto.current = false;
    setMonth(shownMonth);
  }, [shownMonth]);
  const s = useAsync(() => api.finance.cashflowSankey({ instanceId, month }), [instanceId, month], { cacheKey: readKey("finance_cashflow_sankey", { instanceId, month }) });
  useDbChanged(l.dbIds, s.reload, 400);
  const data = useMemo(() => (s.data ? cashflowShape(s.data) : undefined), [s.data]);
  useEffect(() => {
    if (!auto.current || !s.data || s.data.links.length || month === shownMonth) return;
    auto.current = false;
    setMonth(shownMonth);
  }, [s.data, month, shownMonth]);
  const nodes = useMemo(() => {
    let gi = 0;
    const colors: string[] = [];
    for (const n of data?.nodes ?? []) {
      if (n.role === "source" || (n.role === "hub" && n.name !== "Spent")) colors.push(t.gain);
      else if (n.role === "hub") colors.push(t.textTertiary);
      else if (n.role === "saved") colors.push(t.accent);
      else if (n.name === "No category yet") colors.push(t.textTertiary);
      else if (n.role === "group") colors.push(seriesColor(t, [1, 3, 4, 5][gi++ % 4]));
      else colors.push(n.parent === undefined ? t.textTertiary : colors[n.parent]);
    }
    return (data?.nodes ?? []).map((n, i) => ({ name: n.name, color: colors[i] }));
  }, [data, t]);
  // `cashflow.kept` — the 3-month savings-rate definition for one month (definitions.ts keptFromSankey).
  const kept = keptFromSankey(s.data);
  return (
    <>
      <div className="mo-flow-head">
        <MonthSwitch
          month={month}
          last={todayIso().slice(0, 7)}
          onChange={(m) => {
            auto.current = false;
            setMonth(m);
          }}
        />
        {s.data && kept.income ? (
          <p className="mo-said">
            {kept.kept >= 0 ? "You kept" : "You spent"}{" "}
            <Figure id="cashflow.kept" range={monthLabel(month)} inputs={[{ label: "Income", value: fmtWhole(kept.income) }, { label: "Spending", value: fmtWhole(kept.spending) }, { label: "Kept", value: fmtWhole(kept.kept) }]}>
              <Sensitive>{fmtWhole(Math.abs(kept.kept))}</Sensitive>
            </Figure>{" "}
            {kept.kept >= 0 ? "of" : "more than the"} <Sensitive>{fmtWhole(kept.income)}</Sensitive>{kept.kept >= 0 ? "" : " that came in"}.
          </p>
        ) : null}
      </div>
      {s.data && !data?.links.length ? (
        // Nothing to draw: say why rather than show an empty chart.
        <Quiet title={`No money in or out to chart for ${monthLabel(month)}`} body="Income and spending appear here once transactions in this month have categories." />
      ) : !s.data || !c ? (
        // A secondary card: its placeholder does not count as loading for the Overview's route-ready (top of file).
        <Pending kind="chart" />
      ) : (
        <c.Sankey nodes={nodes} links={data?.links ?? []} height={SANKEY_HEIGHT} currency={l.currency || baseCurrency()} summaryLabel={`Cash flow, ${monthLabel(month)}`} />
      )}
    </>
  );
}
