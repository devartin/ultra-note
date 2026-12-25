/**
 * Investments (§16.3, calm plan C): what they are worth, and whether anything needs you. Four tabs: Overview (the value
 * and its chart, three figures, the holdings, the mix against its targets), Holdings (every position, its lots, what you
 * did), Returns (growth, dividends) and Plan (the trades back to target, your own rules). The six old addresses still
 * work. One sentence under the band says the most useful thing; the other notes open below it.
 * `tab = "holding:<SYMBOL>"` opens a holding page.
 */
import { CandlestickChart, FileDown, Plus, RefreshCw, SlidersHorizontal } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "@/backend";
import { ROUTE_READY_EVENT } from "@/app/routeReady";
import { navigate } from "@/app/router";
import type { Id, Insight, PerfRange, PortfolioSummary } from "@/backend/types";
import { LineChart } from "@/charts/Line";
import { Treemap } from "@/charts/Treemap";
import { AppMenuFor } from "@/features/lifeapps/AppMenuFor";
import { appName } from "@/features/lifeapps/identity";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { useQuotes } from "@/stores/market";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { MadeMenu } from "@/ui/lists/MadeMenu";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { MenuItem } from "@/ui/Menu";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import type { TabItem } from "@/ui/Tabs";
import { Figure } from "../finance/shared/Figure";
import { useRemembered } from "../finance/shared/Fold";
import { periodReturn, portfolioParts, rangeYears } from "../finance/shared/definitions";
import { fmtPct, fmtPp, fmtWhole, num, plural, todayIso, toMoney } from "../finance/shared/format";
import { useAsync, useDbChanged, useScrubIdx, useScrubStore, type ScrubStore } from "../finance/shared/hooks";
import { readyLazy } from "../finance/shared/readyLazy";
import { ChartKey, Disclaimer, HubPage, Signed } from "../finance/shared/ui";
import { baseCurrency } from "../finance/shared/currency";
import { HeroMoney } from "../finance/MoneyHQ/widgets";
import { ticker } from "../markets/data";
import { moveLabel, pricesFrom } from "../markets/session";
import { CLASS_ORDER, priceIn, unpriced, useBookRev, usePortfolioBook, usePortfolioSummary } from "./data";
import type { MarkKind } from "./MarkDialog";
import { investRequest } from "./request";
import { notesOf, type Note } from "./sentence";
import { chartDay, chartFullDay, chartMonth, classLabel, emptyChart, returnSince } from "./words";
import "../finance/MoneyHQ/money.css";
import "./portfolio.css";

type TabProps = { instanceId: Id; summary?: PortfolioSummary };
const Waiting = () => <Skeleton height={420} radius={10} />;
const HoldingPage = readyLazy<TabProps & { symbol: string }>(() => import("./HoldingPage"), <Waiting />);
const RebalancePlanner = readyLazy<TabProps>(() => import("./RebalancePlanner"), <Waiting />);
const IPS = readyLazy<TabProps>(() => import("./IPS"), <Waiting />);
const Performance = readyLazy<TabProps>(() => import("./Performance"), <Waiting />);
const Dividends = readyLazy<TabProps>(() => import("./Dividends"), <Waiting />);
const Holdings = readyLazy<TabProps>(() => import("./Holdings"), <Waiting />);
const TradeDialog = lazy(() => import("./TradeDialog"));
const OwnedDialog = lazy(() => import("./OwnedDialog"));
const ImportTrades = lazy(() => import("./ImportTrades"));
const MarkDialog = lazy(() => import("./MarkDialog"));

export interface PortfolioDashboardProps {
  instanceId: Id;
  tab?: string;
}

/** The addresses, old and new: links, insights, guide steps and the palette keep working. */
type Place = "overview" | "holdings" | "performance" | "dividends" | "rebalance" | "ips";
type PTab = "overview" | "holdings" | "returns" | "plan";
const PLACES: Place[] = ["overview", "holdings", "performance", "dividends", "rebalance", "ips"];
const TAB_OF: Record<Place, PTab> = { overview: "overview", holdings: "holdings", performance: "returns", dividends: "returns", rebalance: "plan", ips: "plan" };

export default function PortfolioDashboard({ instanceId, tab }: PortfolioDashboardProps) {
  const holding = tab?.startsWith("holding:") ? tab.slice(8) : null;
  const place = (PLACES.includes(tab as Place) ? tab : tab === "returns" ? "performance" : tab === "plan" ? "rebalance" : "overview") as Place;
  const current = TAB_OF[place];
  const summary = usePortfolioSummary(instanceId);
  const book = usePortfolioBook(instanceId);
  // The summary follows the book: a trade (here, in the database or elsewhere) refreshes both.
  useDbChanged(Object.values(book.dbs).filter(Boolean) as Id[], summary.reload, 300);
  // Returns and Plan open on the half used last.
  const last = useRef<{ returns: Place; plan: Place }>({ returns: "performance", plan: "rebalance" });
  if (current === "returns" || current === "plan") last.current[current] = place;
  const goTo = (t: string) => navigate({ t: "app", instanceId, tab: t === "overview" ? undefined : t });
  const go = (t: PTab) => goTo(t === "returns" || t === "plan" ? last.current[t] : t);
  const [trading, setTrading] = useState(false);
  const [owned, setOwned] = useState(false);
  const [importing, setImporting] = useState(false);
  const [marking, setMarking] = useState<{ kind: MarkKind; symbol?: string } | null>(null);
  const [more, setMore] = useState(false);
  const offline = useSettings((st) => st.vault?.offline ?? false);
  const root = useWorkspace((st) => st.lifeapps.find((i) => i.id === instanceId)?.rootPageId);
  const [rebuilding, setRebuilding] = useState(false);
  const s = summary.data;
  const empty = !!s && !s.holdings.length && !book.txns.length;
  // Maintenance, not a first step: it lives in the app menu (fix1 walk-plain#14), in plain words.
  const rebuild = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    try {
      const job = await api.portfolio.rebuild({ instanceId });
      const r = await job.result;
      notify.success("Cost basis worked out again", { description: `${plural(r.lots, "open lot")}, ${plural(r.realizedEvents, "sale")} matched` });
      summary.reload();
    } catch (e) {
      notify.fromError(e, "Couldn’t work out the cost basis");
    } finally {
      setRebuilding(false);
    }
  };
  const targets = () => {
    if (book.dbs.targets) navigate({ t: "db", id: book.dbs.targets });
  };
  investRequest.useRequest(instanceId, (a) => {
    if (a.do === "addTrade") setTrading(true);
    else if (a.do === "addOwned") setOwned(true);
    else if (a.do === "import") setImporting(true);
    else if (a.do === "split" || a.do === "price") setMarking({ kind: a.do, symbol: a.symbol });
    else if (a.do === "rebuild") void rebuild();
    else if (a.do === "targets") targets();
  });
  useScreenKeys({ n: () => (empty ? setOwned(true) : setTrading(true)) });
  // The other tabs' code, once the first screen has settled: the first opening shows them at once.
  useEffect(() => {
    let idle = 0;
    const load = () => {
      window.removeEventListener(ROUTE_READY_EVENT, load);
      cancelIdle(idle);
      idle = requestIdle(() => void Promise.all([Holdings, Performance, Dividends, RebalancePlanner, IPS, HoldingPage].map((x) => x.load())).catch(() => undefined), { timeout: 1500 });
    };
    window.addEventListener(ROUTE_READY_EVENT, load);
    const cap = window.setTimeout(load, 3000);
    return () => {
      window.removeEventListener(ROUTE_READY_EVENT, load);
      window.clearTimeout(cap);
      cancelIdle(idle);
    };
  }, []);

  // The advisor judges the book as this page shows it: asked again when the valuation changes (prices arriving).
  const priced = s ? s.holdings.filter((h) => h.price != null).length : 0;
  const remote = useAsync(() => api.lifeapp.insights({ instanceId }).catch(() => [] as Insight[]), [instanceId, priced]);
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const notes = useMemo(() => notesOf(s, (remote.data ?? []).filter((i) => i.appInstanceId === instanceId)).filter((n) => !muted.has(n.key) && !(n.insight?.mutedUntil && n.insight.mutedUntil > Date.now())), [s, remote.data, instanceId, muted]);
  const mute = (n: Note) => {
    setMuted((m) => new Set(m).add(n.key));
    if (n.insight) api.lifeapp.insightMute({ instanceId, ruleId: n.insight.ruleId, until: Date.now() + 30 * 86_400_000 }).catch(() => undefined);
  };

  const changed = () => {
    summary.reload();
    book.reload();
  };
  const dialogs = (
    <Suspense fallback={null}>
      {importing ? <ImportTrades instanceId={instanceId} book={book} onClose={() => setImporting(false)} onDone={changed} /> : null}
      {marking ? <MarkDialog instanceId={instanceId} book={book} kind={marking.kind} symbol={marking.symbol} onClose={() => setMarking(null)} onDone={changed} /> : null}
      {owned ? <OwnedDialog instanceId={instanceId} book={book} onClose={() => setOwned(false)} onDone={() => { summary.reload(); book.reload(); }} /> : null}
      {trading ? <TradeDialog instanceId={instanceId} book={book} onClose={() => setTrading(false)} onDone={() => { summary.reload(); book.reload(); }} /> : null}
    </Suspense>
  );
  const menu = (
    <AppMenuFor
      instanceId={instanceId}
      title={appName("portfolio")}
      extra={
        <>
          <MenuItem icon={Plus} onSelect={() => setOwned(true)}>
            Add what you own…
          </MenuItem>
          <MenuItem icon={FileDown} onSelect={() => setImporting(true)}>
            Import trades…
          </MenuItem>
          {book.dbs.targets ? (
            <MenuItem icon={SlidersHorizontal} onSelect={targets}>
              Edit targets
            </MenuItem>
          ) : null}
          <MenuItem icon={CandlestickChart} onSelect={() => navigate({ t: "markets" })}>
            Open Markets
          </MenuItem>
          <MadeMenu rootPageId={root} />
          <MenuItem icon={RefreshCw} onSelect={() => void rebuild()} disabled={rebuilding || empty}>
            Work out cost basis again
          </MenuItem>
        </>
      }
    />
  );
  if (holding)
    return (
      <>
        <HoldingPage.C instanceId={instanceId} symbol={holding} summary={s} />
        {dialogs}
      </>
    );

  if (empty && place !== "ips")
    return (
      <HubPage title={appName("portfolio")} menu={menu}>
        {/* Nothing held yet: one invitation instead of empty charts and alarms about a mix nobody has. */}
        <section className="mo-first">
          <h2>Add what you own.</h2>
          <p className="mo-said">Then see what it is worth and how it is doing. Only ticker symbols leave this device, never how much you have.</p>
          <div className="mo-first-ways">
            <Button variant="primary" size="md" icon={Plus} onClick={() => setOwned(true)}>
              Add what you own
            </Button>
          </div>
          <div className="mo-first-ways" data-quiet="">
            <Button variant="link" size="md" onClick={() => setImporting(true)}>
              Import from your broker
            </Button>
            <Button variant="link" size="md" onClick={() => setTrading(true)}>
              Record a buy or sale
            </Button>
            <Button variant="link" size="md" onClick={() => goTo("ips")}>
              Write your investing rules
            </Button>
          </div>
        </section>
        {dialogs}
      </HubPage>
    );

  const tabs: TabItem<PTab>[] = [
    { value: "overview", label: "Overview" },
    { value: "holdings", label: "Holdings" },
    { value: "returns", label: "Returns" },
    { value: "plan", label: "Plan" },
  ];
  const first = notes[0];
  const act = (n: Note) =>
    n.go && n.go.tab !== place ? (
      <button type="button" className="mo-inline" onClick={() => goTo(n.go!.tab)}>
        {n.go.label}
      </button>
    ) : null;
  const stale = offline && s && !unpriced(s).all ? `Offline, prices from ${pricesFrom(s.asOf)}. ` : "";
  return (
    <HubPage
      title={appName("portfolio")}
      menu={menu}
      subtitle={
        place === "ips" ? undefined : !s || !remote.data ? null : first || stale ? (
          <>
            {stale}
            {first?.text} {first ? act(first) : null}
            {notes.length > 1 ? (
              <button type="button" className="mo-inline ml-3" aria-expanded={more} onClick={() => setMore((v) => !v)}>
                {more ? "Fewer notes" : plural(notes.length - 1, "more note")}
              </button>
            ) : null}
          </>
        ) : undefined
      }
      actions={
        <Button variant="primary" size="md" icon={Plus} onClick={() => setTrading(true)}>
          Add trade
        </Button>
      }
      tabs={tabs}
      tab={current}
      onTab={go}
      footer={
        <Disclaimer>
          {current === "plan" ? "Example starting points, not recommendations. " : ""}Ultranote never places trades. Only ticker symbols leave this device, never quantities, costs, account names or balances.
        </Disclaimer>
      }
    >
      {more && notes.length > 1 && place !== "ips" ? (
        <ul className="mo-list pf-notes">
          {notes.slice(1).map((n) => (
            <li key={n.key} className="mo-fact">
              <span className="mo-who">
                {n.text} {act(n)}
              </span>
              {n.insight ? (
                <Button variant="link" size="sm" onClick={() => mute(n)}>
                  Hide for 30 days
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {current === "returns" ? (
        <Halves value={place} onChange={goTo} label="Returns" options={[["performance", "Growth"], ["dividends", "Dividends"]]} />
      ) : current === "plan" ? (
        <Halves value={place} onChange={goTo} label="Plan" options={[["rebalance", "Rebalance"], ["ips", "My rules"]]} />
      ) : null}
      {place === "overview" ? <Overview instanceId={instanceId} summary={s} go={goTo} /> : null}
      {place === "holdings" ? <Holdings.C instanceId={instanceId} summary={s} /> : null}
      {place === "performance" ? <Performance.C instanceId={instanceId} summary={s} /> : null}
      {place === "dividends" ? <Dividends.C instanceId={instanceId} summary={s} /> : null}
      {place === "rebalance" ? <RebalancePlanner.C instanceId={instanceId} summary={s} /> : null}
      {place === "ips" ? <IPS.C instanceId={instanceId} summary={s} /> : null}
      {dialogs}
    </HubPage>
  );
}

/** The two halves of a tab, as quiet words (Money's Plan has the same). */
function Halves({ value, onChange, label, options }: { value: Place; onChange: (p: Place) => void; label: string; options: [Place, string][] }) {
  return (
    <nav className="mp-tabs" aria-label={label}>
      {options.map(([p, name]) => (
        <button key={p} type="button" aria-current={p === value ? "page" : undefined} onClick={() => onChange(p)}>
          {name}
        </button>
      ))}
    </nav>
  );
}

// ───────────────────────────────────────────────────────────────────────────── overview

function Overview({ instanceId, summary: s, go }: { instanceId: Id; summary?: PortfolioSummary; go: (t: string) => void }) {
  return (
    <div className="mo">
      <div className="mo-two">
        <ValueHero instanceId={instanceId} summary={s} />
        <SideFigures instanceId={instanceId} summary={s} go={go} />
      </div>
      <TopHoldings instanceId={instanceId} summary={s} go={go} />
      <Mix summary={s} go={go} />
    </div>
  );
}

/** Three figures beside the chart: what it has gained, how fast it grew, what it paid. */
function SideFigures({ instanceId, summary: s, go }: { instanceId: Id; summary?: PortfolioSummary; go: (t: string) => void }) {
  // `pf.mwr.ytd` is the YTD range's money-weighted figure (annualised XIRR from portfolio_performance, the same on both
  // backends) turned into this year's own return.
  const rev = useBookRev(s);
  const ytd = useAsync(() => api.portfolio.performance({ instanceId, range: "ytd" }), [instanceId, rev]);
  const ytdMwr = ytd.data?.xirr !== undefined ? periodReturn(ytd.data.xirr, rangeYears(ytd.data.t)) : null;
  if (!s) return <Skeleton height={220} radius={10} />;
  const parts = portfolioParts(s);
  const cur = s.totalValue.currency;
  // How long the money has been in decides the words: no yearly rate in the first year, nothing on the first day.
  const all = returnSince(s.xirrAll, s.since, todayIso());
  const none = unpriced(s);
  const fees = num(s.feesPerYear.amount);
  return (
    <dl className="pf-figs">
      <div>
        <dt>Gain</dt>
        <dd>
          {none.all ? (
            <span className="text-tertiary">Not yet</span>
          ) : (
            <Signed value={num(s.unrealized.amount)}>
              <Figure id="pf.unrealised" inputs={[{ label: "Holdings value", value: fmtWhole(parts.holdings, { currency: cur }) }, { label: "What they cost", value: fmtWhole(parts.cost, { currency: cur }) }, ...(parts.cash ? [{ label: "Uninvested cash", value: fmtWhole(parts.cash, { currency: cur }) }] : []), ...(fees > 0 ? [{ label: "Fund fees a year", value: fmtWhole(fees, { currency: cur }) }] : [])]} action={{ label: "See holdings", onSelect: () => go("holdings") }}>
                <Sensitive>{fmtWhole(s.unrealized.amount, { signed: true, currency: cur })}</Sensitive>
              </Figure>
            </Signed>
          )}
        </dd>
        <dd className="pf-figs-note">{none.all ? "No prices yet" : `${fmtPct(Math.abs(s.unrealizedPct), 1)} ${s.unrealizedPct < 0 ? "under" : "over"} their cost${none.count ? `, ${plural(none.count, "holding")} at cost` : ""}`}</dd>
      </div>
      <div>
        <dt>Return</dt>
        <dd>
          {all.value !== null ? (
            <Figure id="pf.mwr.all" inputs={ytdMwr ? [{ label: "This year", value: fmtPct(ytdMwr.value, 1, true), sensitive: false }] : undefined} action={{ label: "See returns", onSelect: () => go("performance") }}>
              {all.value}
              {all.yearly ? " a year" : ""}
            </Figure>
          ) : (
            <span className="text-tertiary">Not yet</span>
          )}
        </dd>
        <dd className="pf-figs-note">{all.note || "Since your first buy"}</dd>
      </div>
      <div>
        <dt>Dividends</dt>
        <dd>
          <button type="button" className="fh-figure" onClick={() => go("dividends")}>
            <Sensitive>{fmtWhole(s.divTtm.amount, { currency: s.divTtm.currency })}</Sensitive>
          </button>
        </dd>
        <dd className="pf-figs-note">In the last 12 months</dd>
      </div>
    </dl>
  );
}

const RANGES: { value: PerfRange; label: string }[] = [
  { value: "1m", label: "1M" },
  { value: "3m", label: "3M" },
  { value: "ytd", label: "YTD" },
  { value: "1y", label: "1Y" },
  { value: "5y", label: "5Y" },
  { value: "all", label: "All" },
];

const HERO_SERIES = [
  { key: "value", label: "Value", color: "var(--accent-solid)", area: true },
  { key: "contributions", label: "You put in", color: "var(--text-tertiary)" },
];

type HeroPoint = { t: number; value: number; contributions: number };

function ValueHero({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const [range, setRange] = useState<PerfRange>("1y");
  const rev = useBookRev(s);
  const perf = useAsync(() => api.portfolio.performance({ instanceId, range }), [instanceId, range, rev]);
  const data = useMemo<HeroPoint[]>(() => (perf.data ? perf.data.t.map((t, i) => ({ t: Number(t), value: perf.data!.value[i], contributions: perf.data!.contributions[i] })) : []), [perf.data]);
  const long = range === "5y" || range === "all";
  // The scrub index lives in a tiny store, so only the readouts re-render while scrubbing, never the chart.
  const scrub = useScrubStore();
  const put = data.length ? data[data.length - 1].contributions : s?.contributed ? num(s.contributed.amount) : null;
  const cur = s?.totalValue.currency ?? baseCurrency();
  return (
    <section className="min-w-0" ref={scrub.hostRef} aria-label="Total value">
      <div className="pf-hero-head">
        <HeroReadout scrub={scrub} data={data} summary={s} />
        <Segmented value={range} onValueChange={setRange} options={RANGES} aria-label="Range" />
      </div>
      <LineChart
        data={data}
        x="t"
        series={HERO_SERIES}
        colorBySign={false}
        startReference={false}
        height={220}
        curve="linear"
        xFormat={long ? chartMonth : chartDay}
        xTooltipFormat={chartFullDay}
        onScrub={scrub.set}
        tooltip={false}
        hero
        currency={cur}
        loading={perf.loading && !perf.data}
        empty={perf.data && perf.data.t.length < 2 ? emptyChart(s, todayIso()) : undefined}
        summaryLabel="Value of your investments, and what you put in"
      />
      {data.length > 1 && put !== null ? (
        <ChartKey items={[{ label: "Value", color: "var(--accent-solid)" }, { label: <>You put in <Sensitive>{fmtWhole(put, { currency: cur })}</Sensitive></>, color: "var(--text-tertiary)" }]} />
      ) : null}
    </section>
  );
}

/** The popover inputs for `pf.value`: holdings at market value, uninvested cash when there is any, and the count. */
function valueInputs(s: PortfolioSummary) {
  const p = portfolioParts(s);
  const cur = s.totalValue.currency;
  return [
    { label: "Holdings at market value", value: fmtWhole(p.holdings, { currency: cur }) },
    ...(p.cash !== 0 ? [{ label: "Uninvested cash", value: fmtWhole(p.cash, { currency: cur }) }] : []),
    { label: "Holdings", value: String(s.holdings.length), sensitive: false },
    { label: "Prices from", value: pricesFrom(s.asOf), sensitive: false },
  ];
}

function HeroReadout({ scrub, data, summary: s }: { scrub: ScrubStore; data: HeroPoint[]; summary?: PortfolioSummary }) {
  const idx = useScrubIdx(scrub);
  const cur = idx !== null ? data[idx] : null;
  // At rest the hero and the chart's end both read the series' last point (the live total once loaded).
  const value = cur ? cur.value : s ? num(s.totalValue.amount) : null;
  const currency = s?.totalValue.currency ?? baseCurrency();
  const grown = cur ? cur.value - cur.contributions : 0;
  const down = num(s?.dayChange.amount) < 0;
  return (
    <div className="mo-stand">
      <p className="mo-label">Total value</p>
      <div className="mo-figure">
        {value !== null ? (
          <Figure id="pf.value" block inputs={s ? valueInputs(s) : undefined}>
            <HeroMoney value={value} currency={currency} />
          </Figure>
        ) : (
          <Skeleton width={220} height={38} />
        )}
      </div>
      <p className="mo-said">
        {cur ? (
          <>
            {chartFullDay(cur.t)}: you had put in <Sensitive>{fmtWhole(cur.contributions, { currency })}</Sensitive>, and it had {grown < 0 ? "lost" : "grown by"} <Sensitive>{fmtWhole(Math.abs(grown), { currency })}</Sensitive>.
          </>
        ) : s && s.holdings.some((h) => h.price !== null && h.price !== undefined) ? (
          <>
            {down ? "Down" : "Up"} <Sensitive>{fmtWhole(Math.abs(num(s.dayChange.amount)), { currency })}</Sensitive> ({fmtPct(Math.abs(s.dayChangePct), 2)}) {moveLabel({ asOf: s.asOf })}.
          </>
        ) : s?.holdings.length ? (
          // Nothing priced yet (offline, or before the first quotes): no change is claimed for today (fix1 review).
          "The day’s change shows once prices arrive."
        ) : (
          "\u00a0"
        )}
      </p>
    </div>
  );
}

/** Rows at rest; Holdings has them all. */
const TOP = 8;

function TopHoldings({ instanceId, summary: s, go }: { instanceId: Id; summary?: PortfolioSummary; go: (t: string) => void }) {
  const [map, setMap] = useRemembered(instanceId, "map");
  const all = s?.holdings ?? [];
  const list = all.slice(0, TOP);
  const quotes = useQuotes(list.map((h) => h.symbol));
  const keys = useRowKeys({ ids: list.map((h) => h.symbol), onOpen: (id) => go(`holding:${id}`) });
  const moves = all.some((h) => h.dayPct !== undefined && h.dayPct !== null);
  return (
    <Section
      title="Holdings"
      summary={all.length > TOP ? `The ${TOP} biggest of ${all.length}` : undefined}
      action={
        <Button variant="link" size="sm" aria-pressed={map} onClick={() => setMap(!map)}>
          {map ? "List" : "Map"}
        </Button>
      }
    >
      {!s ? (
        <Skeleton height={320} radius={10} />
      ) : map ? (
        <>
          <Treemap
            data={all.map((h) => ({ id: h.symbol, label: ticker(h.symbol), value: num(h.value.amount), ...(moves ? { change: h.dayPct ?? undefined, sub: h.dayPct !== undefined && h.dayPct !== null ? fmtPct(h.dayPct, 2, true) : undefined } : {}) }))}
            colorBy={moves ? "change" : undefined}
            changeScale={0.03}
            currency={s.totalValue.currency}
            height={300}
            summaryLabel={moves ? "Holdings by value, coloured by today’s move" : "Holdings by value"}
          />
          <p className="mo-none">Size is value{moves ? ", colour is the latest day’s move" : ""}.</p>
        </>
      ) : (
        <ul className="mo-list" {...keys.list} aria-label="Holdings. Enter opens one.">
          {list.map((h, i) => {
            const q = quotes[i];
            // No quote (offline, never fetched): the price is unknown, not zero, and the value is what it cost.
            const price = priceIn(s.totalValue.currency, q, h);
            const day = q ? q.changePct : h.dayPct;
            return (
              <li key={h.symbol}>
                <button type="button" className="mo-due pf-hold" {...keys.row(h.symbol)} onClick={() => go(`holding:${h.symbol}`)}>
                  <span className="mo-who mo-named">
                    <span className="truncate">{h.name}</span>
                    {h.name === ticker(h.symbol) ? null : <span className="mo-note">{ticker(h.symbol)}</span>}
                  </span>
                  <span className="pf-day">{day !== undefined && day !== null ? <Signed value={day}>{fmtPct(day, 2, true)}</Signed> : null}</span>
                  <Amount value={toMoney(Math.round((price === null ? num(h.value.amount) : price * num(h.qty)) * 100) / 100, s.totalValue.currency)} align="end" noCents className="mo-amt" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Button variant="link" size="sm" onClick={() => go("holdings")}>
        {all.length > TOP ? `All ${all.length} holdings` : "Lots, costs and activity"}
      </Button>
    </Section>
  );
}

/** What it is made of, against the targets: one bar a class, a small line where the target is. */
function Mix({ summary: s, go }: { summary?: PortfolioSummary; go: (t: string) => void }) {
  const rows = useMemo(() => (s ? s.allocation.slice().sort((a, b) => CLASS_ORDER.indexOf(a.assetClass) - CLASS_ORDER.indexOf(b.assetClass)) : []), [s]);
  if (!s) return null;
  const off = rows.filter((r) => r.status === "outside_band").length;
  const planned = rows.some((r) => r.target > 0);
  const top = Math.max(1, ...rows.map((r) => Math.max(r.current, r.target)));
  return (
    <Section
      title="Mix"
      summary={planned ? (off ? `${off} of ${rows.length} off target` : "Close to your targets") : undefined}
      action={
        planned ? (
          <Button variant="link" size="sm" onClick={() => go("rebalance")}>
            Rebalance
          </Button>
        ) : undefined
      }
    >
      <ul className="mo-list pf-mix">
        {rows.map((r) => (
          <li key={r.assetClass} data-off={r.status === "outside_band" ? "" : undefined} style={{ "--now-at": share(r.target, top) } as CSSProperties}>
            <span className="mo-who">{classLabel(r.assetClass)}</span>
            <span className="mb-track" aria-hidden style={{ "--c": "var(--accent-solid)" } as CSSProperties}>
              {r.current > 0 ? <i style={{ "--k": share(r.current, top) } as CSSProperties} /> : null}
              {planned ? <b /> : null}
            </span>
            <span className="pf-mix-now">
              <Figure
                id="pf.drift"
                inputs={[
                  { label: "Now", value: fmtPct(r.current / 100, 1), sensitive: false },
                  { label: "Target", value: fmtPct(r.target / 100, 1), sensitive: false },
                  { label: "Difference", value: fmtPp(r.drift), sensitive: false },
                ]}
              >
                {fmtPct(r.current / 100, 0)}
              </Figure>
            </span>
            {planned ? <span className="pf-mix-goal">target {fmtPct(r.target / 100, 0)}</span> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** A length on the bars' shared scale. */
const share = (v: number, top: number): string => `${Math.round((v / top) * 1000) / 10}%`;
