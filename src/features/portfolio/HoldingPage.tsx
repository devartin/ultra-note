/**
 * A holding (calm plan C5): its price and chart, what you hold of it and why, and the lots. The chart opens as a plain line;
 * candles and moving averages are for those who said "Advanced" in setup, or choose them. "Why I own this" is saved for each
 * holding (kv `ui.portfolio`); risks and a review date join it on request and then stay.
 */
import { ArrowLeft, Plus, Split, Tag } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioSummary } from "@/backend/types";
import { navigate } from "@/app/router";
import { AppMenuFor } from "@/features/lifeapps/AppMenuFor";
import { appName } from "@/features/lifeapps/identity";
import { useQuote } from "@/stores/market";
import { useSettings } from "@/stores/settings";
import { Button } from "@/ui/Button";
import { Delta } from "@/ui/Delta";
import { Input } from "@/ui/Input";
import { MenuItem } from "@/ui/Menu";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { PriceFlash } from "@/ui/PriceFlash";
import { Section } from "@/ui/Section";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Textarea } from "@/ui/Textarea";
import { daysBetween, dayLabel, fmtPct, fmtPrice, fmtPriceMove, fmtQty, fmtWhole, num, plural, todayIso } from "../finance/shared/format";
import { Disclaimer, FreshnessBadge, HubPage, Signed } from "../finance/shared/ui";
import { LineChart } from "@/charts/Line";
import PriceChart from "../markets/CandleChart";
import { hasHours, ticker, useMarketAvailability, useSymbolInfo } from "../markets/data";
import { priceState } from "../markets/session";
import { PriceDay } from "../markets/PriceDay";
import "../markets/markets.css";
import { baseCurrency } from "../finance/shared/currency";
import { basisLabel, priceIn, usePortfolioBook } from "./data";
import type { MarkKind } from "./MarkDialog";
import { chartDay, chartFullDay, classLabel, ownPoints } from "./words";
import "../finance/MoneyHQ/money.css";
import "./portfolio.css";

const TradeDialog = lazy(() => import("./TradeDialog"));
const MarkDialog = lazy(() => import("./MarkDialog"));

const OWN_SERIES = [{ key: "price", label: "Your price" }];

/** Lots at rest; the others open in place. */
const LOTS = 7;

interface Note {
  thesis: string;
  change: string;
  risks: string;
  review: string;
}

export default function HoldingPage({ instanceId, symbol, summary }: { instanceId: Id; symbol: string; summary?: PortfolioSummary }) {
  const q = useQuote(symbol);
  const info = useSymbolInfo(symbol);
  // Offline (or no provider) the quote never arrives: say so instead of an endless skeleton (as Markets does).
  const offlineMode = useSettings((st) => st.vault?.offline ?? false);
  const market = useMarketAvailability([symbol], offlineMode);
  const down = market.status === "offline" || market.status === "unavailable";
  const book = usePortfolioBook(instanceId);
  const h = summary?.holdings.find((x) => x.symbol === symbol);
  const lots = useMemo(() => book.lotsFor(symbol), [book, symbol]);
  const own = useMemo(() => ownPoints(book.txns, symbol), [book.txns, symbol]);
  const divs = useMemo(() => book.income.filter((t) => t.symbol === symbol && t.kind === "dividend"), [book.income, symbol]);
  const divTotal = divs.reduce((a, t) => a + Math.round(Math.abs(t.amount) * 100), 0) / 100;
  // Without a quote the holding is valued at cost by the backend (`h.value`); lots then show no gain.
  const currency = summary?.totalValue.currency ?? baseCurrency();
  const price = priceIn(currency, q, h);
  const value = h ? (price === null ? num(h.value.amount) : price * num(h.qty)) : 0;
  const advanced = useAdvanced(instanceId);
  const [trading, setTrading] = useState(false);
  const [marking, setMarking] = useState<MarkKind | null>(null);
  const [all, setAll] = useState(false);
  useScreenKeys({ n: () => setTrading(true) });
  const cost = h ? num(h.costBasis.amount) : 0;
  const gain = value - cost;
  const whole = (v: number, signed = false) => <Sensitive align="end">{fmtWhole(v, { signed, currency })}</Sensitive>;
  const shown = all ? lots.slice().reverse() : lots.slice().reverse().slice(0, LOTS);
  return (
    <HubPage
      title={info?.name ?? h?.name ?? ticker(symbol)}
      subtitle={
        <>
          {[(info?.name ?? h?.name ?? ticker(symbol)) === ticker(symbol) ? null : ticker(symbol), h ? classLabel(h.assetClass) : null].filter(Boolean).join(", ")}.{" "}
          {!summary ? null : !h ? (
            "You don’t hold this right now."
          ) : price === null ? (
            "No price yet, so it is shown at what it cost."
          ) : (
            <>
              {gain < 0 ? "Down" : "Up"} <Sensitive>{fmtWhole(Math.abs(gain), { currency })}</Sensitive>
              {cost > 0 ? <> ({fmtPct(Math.abs(gain) / cost, 0)}) on a cost of <Sensitive>{fmtWhole(cost, { currency })}</Sensitive></> : null}.
            </>
          )}
        </>
      }
      actions={
        <>
          <Button size="md" variant="ghost" icon={ArrowLeft} onClick={() => navigate({ t: "app", instanceId, tab: "holdings" })}>
            Holdings
          </Button>
          <Button size="md" variant="secondary" onClick={() => navigate({ t: "markets", symbol })}>
            Open in Markets
          </Button>
          <Button size="md" variant="primary" icon={Plus} onClick={() => setTrading(true)}>
            Add trade
          </Button>
        </>
      }
      menu={
        <AppMenuFor
          instanceId={instanceId}
          title={appName("portfolio")}
          extra={
            <>
              <MenuItem icon={Split} onSelect={() => setMarking("split")} disabled={!h}>
                Stock split…
              </MenuItem>
              {q ? null : (
                <MenuItem icon={Tag} onSelect={() => setMarking("price")}>
                  Set price…
                </MenuItem>
              )}
            </>
          }
        />
      }
      footer={<Disclaimer>For your own records. Not investment advice. Ultranote never places trades.</Disclaimer>}
    >
      <div className="mo-two">
        <section className="min-w-0" aria-label="Price">
          <div className="mo-stand">
            <p className="mo-label">Price</p>
            {q ? (
              <>
                <div className="mo-figure md-when">
                  <PriceFlash value={q.price} symbol={symbol}>{fmtPrice(q.price, q.currency)}</PriceFlash>
                </div>
                <p className="mo-said pf-status">
                  <Delta text={fmtPriceMove(q.change, q.price, q.currency)} percent={q.changePct} digits={2} label={<PriceDay quote={q} hours={hasHours(symbol)} />} />
                  {priceState(q, hasHours(symbol)) ? null : <FreshnessBadge freshness={q.freshness} source={q.source} delayedMin={q.delayedMin} />}
                </p>
              </>
            ) : price !== null ? (
              <>
                <div className="mo-figure md-when">{fmtPrice(price, currency)}</div>
                <p className="mo-said pf-status">
                  {h?.ownPriceOn ? `Your price, ${dayLabel(h.ownPriceOn, true)}` : null}
                  <Button size="sm" variant="link" onClick={() => setMarking("price")}>
                    Set a new price
                  </Button>
                </p>
              </>
            ) : down || market.waiting ? (
              <p className="mo-said">{market.status === "offline" ? "No price: offline mode is on." : market.waiting ? "No price yet." : "No price right now."}{" "}
                {h ? (
                  <Button size="sm" variant="link" onClick={() => setMarking("price")}>
                    Set price
                  </Button>
                ) : null}
              </p>
            ) : (
              <Skeleton width={180} height={36} radius={6} />
            )}
          </div>
          <div className="mt-4">
            {!q && own.length ? (
              <LineChart data={own} x="t" series={OWN_SERIES} height={300} curve="linear" colorBySign={false} xFormat={chartDay} xTooltipFormat={chartFullDay} format={(n) => fmtPrice(n, currency)} empty={own.length < 2 ? "Set a price now and then, and your chart grows here." : undefined} summaryLabel="The prices you set" />
            ) : (
            <PriceChart symbol={symbol} currency={q?.currency} height={300} defaultRange="1y" key={String(advanced)} defaultMode={advanced ? "candles" : "line"} indicators={advanced} unavailable={down && !q ? (market.status as "offline" | "unavailable") : undefined} waiting={market.waiting} />
            )}
          </div>
        </section>
        <div className="flex flex-col gap-8 min-w-0">
          {h ? (
            <Section title="What you hold">
              <dl className="mo-slow pf-hold-facts">
                <div><dt>Worth</dt><dd><b>{whole(value)}</b></dd></div>
                <div><dt>Shares</dt><dd><Sensitive>{fmtQty(h.qty)}</Sensitive></dd></div>
                <div><dt>Cost</dt><dd>{whole(cost)}</dd></div>
                <div><dt>Average price</dt><dd><Sensitive>{fmtPrice(cost / Math.max(1e-9, num(h.qty)), currency)}</Sensitive></dd></div>
                {price !== null ? <div><dt>Gain</dt><dd><Signed value={gain}>{whole(gain, true)}</Signed></dd></div> : null}
                {divTotal > 0 ? <div><dt>Dividends received</dt><dd>{whole(divTotal)} <span className="text-tertiary">in {plural(divs.length, "payment")}</span></dd></div> : null}
                <div><dt>Share of it all</dt><dd>{fmtPct(h.weight, 1)}</dd></div>
              </dl>
            </Section>
          ) : null}
          <ResearchNote symbol={symbol} />
        </div>
      </div>
      {lots.length ? (
        <Section title="Lots" summary={`${lots.length}, sold ${basisLabel(lots.map((l) => book.basisOf(l.accountId)), book.basisDefault)}`}>
          <div className="fh-table-scroll">
            <table className="fh-table pf-table">
              <thead>
                <tr>
                  <th>Bought</th>
                  <th>Account</th>
                  <th className="num">Shares</th>
                  <th className="num fh-col-opt">Cost a share</th>
                  <th className="num">Cost</th>
                  <th className="num fh-col-opt">Value</th>
                  <th className="num">Gain</th>
                  <th>For tax</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l, i) => {
                  const g = price === null ? null : price * l.qty - l.basis;
                  const days = daysBetween(l.acquired, todayIso());
                  return (
                    <tr key={i}>
                      <td>{dayLabel(l.acquired, true)}</td>
                      <td className="text-secondary">{l.accountName}</td>
                      <td className="num"><Sensitive align="end">{fmtQty(l.qty)}</Sensitive></td>
                      <td className="num text-secondary fh-col-opt"><Sensitive align="end">{fmtPrice(l.costPerUnit, currency)}</Sensitive></td>
                      <td className="num">{whole(l.basis)}</td>
                      <td className="num fh-col-opt">{price === null ? null : whole(price * l.qty)}</td>
                      <td className="num">{g === null ? null : <Signed value={g}>{whole(g, true)}</Signed>}</td>
                      <td className={l.taxTreatment === "taxable" && days <= 365 ? "" : "text-tertiary"}>{l.taxTreatment !== "taxable" ? "No tax on a sale" : days > 365 ? "Long-term" : `Short-term, long in ${plural(366 - days, "day")}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {lots.length > shown.length ? (
            <Button size="sm" variant="link" onClick={() => setAll(true)}>
              {lots.length - shown.length} more
            </Button>
          ) : null}
        </Section>
      ) : null}
      <Suspense fallback={null}>{trading ? <TradeDialog instanceId={instanceId} book={book} start={{ symbol }} onClose={() => setTrading(false)} onDone={book.reload} /> : null}</Suspense>
      <Suspense fallback={null}>{marking ? <MarkDialog instanceId={instanceId} book={book} kind={marking} symbol={symbol} onClose={() => setMarking(null)} onDone={book.reload} /> : null}</Suspense>
    </HubPage>
  );
}

/**
 * Whether setup was told "Advanced" (kv ui.lifeapps answers:<instance>): only then do charts open as candles with moving
 * averages. Everyone else gets a line, and the Candles switch.
 */
function useAdvanced(instanceId: Id): boolean {
  const [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    let live = true;
    api.kv
      .get({ ns: "ui.lifeapps", key: `answers:${instanceId}` })
      .then((v) => live && setAdvanced((v as { experience?: unknown } | null)?.experience === "advanced"))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [instanceId]);
  return advanced;
}

function ResearchNote({ symbol }: { symbol: string }) {
  const key = `note:${symbol}`;
  const [note, setNote] = useState<Note | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    api.kv
      .get({ ns: "ui.portfolio", key })
      .then((v) => setNote({ thesis: "", change: "", risks: "", review: "", ...((v as Partial<Note> | null) ?? {}) }))
      .catch(() => setNote({ thesis: "", change: "", risks: "", review: "" }));
  }, [key]);
  const update = (patch: Partial<Note>) =>
    setNote((n) => {
      const next = { ...(n ?? { thesis: "", change: "", risks: "", review: "" }), ...patch };
      if (t.current) clearTimeout(t.current);
      setState("saving");
      t.current = setTimeout(() => api.kv.set({ ns: "ui.portfolio", key, value: next }).then(() => setState("saved")).catch(() => setState("idle")), 500);
      return next;
    });
  const [more, setMore] = useState(false);
  if (!note) return <Skeleton height={96} radius={10} />;
  // Once one of them is filled in, they stay in sight.
  const open = more || !!(note.change || note.risks || note.review);
  return (
    <Section title="Why I own this" summary={state === "saving" ? "Saving" : state === "saved" ? "Saved" : undefined}>
      <div className="flex flex-col gap-3">
        <Textarea placeholder="In your own words" value={note.thesis} onChange={(e) => update({ thesis: e.target.value })} aria-label="Why I own this" />
        {open ? (
          <>
            <Textarea placeholder="What would change my mind" value={note.change} onChange={(e) => update({ change: e.target.value })} aria-label="What would change my mind" />
            <Textarea placeholder="Risks I’m accepting" value={note.risks} onChange={(e) => update({ risks: e.target.value })} aria-label="Risks" />
            <Input type="date" label="Look at it again on" value={note.review} onChange={(e) => update({ review: e.target.value })} />
          </>
        ) : (
          <Button size="sm" variant="link" className="self-start" onClick={() => setMore(true)}>
            Add risks and a review date
          </Button>
        )}
      </div>
    </Section>
  );
}
