/**
 * Holding page (§16.3 template): live quote, candlestick chart (SMA overlays at "Advanced" experience), your
 * position and lots, dividends received, and a research note (thesis, what would change my mind, risks, review
 * date) saved per holding in kv `ui.portfolio`.
 */
import { appName } from "@/features/lifeapps/identity";
import { ArrowLeft, NotebookPen } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioSummary } from "@/backend/types";
import { navigate } from "@/app/router";
import { useQuote } from "@/stores/market";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Delta } from "@/ui/Delta";
import { Input } from "@/ui/Input";
import { PriceFlash } from "@/ui/PriceFlash";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Textarea } from "@/ui/Textarea";
import { daysBetween, dayLabel, fmtPct, fmtPrice, fmtPriceMove, fmtQty, num, todayIso, fmtWhole, plural } from "../finance/shared/format";
import { Disclaimer, FreshnessBadge, MarketStateChip, Section, Signed, Stat } from "../finance/shared/ui";
import PriceChart from "../markets/CandleChart";
import { ticker, useMarketAvailability, useSymbolInfo } from "../markets/data";
import { useSettings } from "@/stores/settings";
import "../markets/markets.css";
import { basisLabel, usePortfolioBook } from "./data";
import "./portfolio.css";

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
  const divs = useMemo(() => book.income.filter((t) => t.symbol === symbol && t.kind === "dividend"), [book.income, symbol]);
  const divTotal = divs.reduce((a, t) => a + Math.round(Math.abs(t.amount) * 100), 0) / 100;
  // Without a quote the holding is valued at cost by the backend (`h.value`); lots then show no gain.
  const price: number | null = q?.price ?? h?.price ?? null;
  const value = h ? (price === null ? num(h.value.amount) : price * num(h.qty)) : 0;
  const [experience, setExperience] = useState<string>("advanced");
  useEffect(() => {
    api.kv.get({ ns: "ui.portfolio", key: "experience" }).then((v) => typeof v === "string" && setExperience(v)).catch(() => undefined);
  }, []);
  return (
    <div className="fh-page">
      <div className="flex items-center gap-2 mb-4">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => navigate({ t: "app", instanceId, tab: "holdings" })}>
          {appName("portfolio")}
        </Button>
      </div>
      <header className="flex items-start gap-4 mb-5">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="fh-title">{info?.name ?? ticker(symbol)}</h1>
            <Badge tone="outline">{ticker(symbol)}</Badge>
            {h ? <Badge tone="neutral">{h.assetClass}</Badge> : null}
          </div>
          <div className="flex items-baseline gap-3 mt-1">
            {q ? (
              <>
                <span className="mk-price">
                  <PriceFlash value={q.price} symbol={symbol}>{fmtPrice(q.price, q.currency)}</PriceFlash>
                </span>
                <Delta text={fmtPriceMove(q.change, q.price, q.currency)} percent={q.changePct} digits={2} label="today" />
                <FreshnessBadge freshness={q.freshness} source={q.source} delayedMin={q.delayedMin} />
                <MarketStateChip state={q.marketState} asOf={q.asOf} />
              </>
            ) : down ? (
              <span className="text-body-sm text-tertiary">
                {market.status === "offline" ? "No price: offline mode is on" : "No price right now"}
                {h?.price === null || h?.price === undefined ? " · valued at cost" : ""}
              </span>
            ) : market.waiting ? (
              <span className="text-body-sm text-tertiary">No price yet</span>
            ) : (
              <Skeleton width={220} height={30} />
            )}
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={() => navigate({ t: "markets", symbol })}>
          Open in Markets
        </Button>
      </header>
      <div className="fh-grid">
        <Section className="fh-span-8">
          <PriceChart symbol={symbol} height={320} defaultRange="1y" defaultMode={experience === "advanced" ? "candles" : "line"} indicators={experience === "advanced"} unavailable={down && !q ? (market.status as "offline" | "unavailable") : undefined} waiting={market.waiting} />
        </Section>
        <div className="fh-span-4 flex flex-col gap-3">
          <div className="fh-card">
            <div className="text-caption text-secondary" style={{ fontWeight: 500 }}>Your position</div>
            <div className="tabular mt-1 text-kpi-xl">
              <Sensitive>{h ? fmtWhole(value) : "—"}</Sensitive>
            </div>
            {h ? (
              <div className="text-body-sm text-secondary">
                <Sensitive>{fmtQty(h.qty)} shares</Sensitive> · {(h.weight * 100).toFixed(1)}% of portfolio
              </div>
            ) : (
              <div className="text-body-sm text-tertiary">You don’t hold this right now.</div>
            )}
            {h ? (
              <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-subtle">
                <Stat label="Cost basis" value={<Sensitive>{fmtWhole(h.costBasis.amount, { currency: h.costBasis.currency })}</Sensitive>} size="sm" />
                {price === null ? (
                  <Stat label="Unrealised" value={<span className="text-tertiary">—</span>} sub="No price yet" size="sm" />
                ) : (
                  <Stat label="Unrealised" value={<Signed value={value - num(h.costBasis.amount)}><Sensitive>{fmtWhole(value - num(h.costBasis.amount), { signed: true })}</Sensitive></Signed>} sub={fmtPct(num(h.costBasis.amount) ? (value - num(h.costBasis.amount)) / num(h.costBasis.amount) : 0, 1, true)} size="sm" />
                )}
                <Stat label="Avg cost" value={fmtPrice(num(h.costBasis.amount) / Math.max(1e-9, num(h.qty)))} size="sm" />
                <Stat label="Dividends received" value={<Sensitive>{fmtWhole(divTotal)}</Sensitive>} sub={plural(divs.length, "payment")} size="sm" />
              </div>
            ) : null}
          </div>
          <ResearchNote symbol={symbol} />
        </div>
        <Section className="fh-span-12" title="Lots" subtitle={book.loading ? undefined : `${lots.length} open ${lots.length === 1 ? "lot" : "lots"} · ${basisLabel(lots.length ? lots.map((l) => book.basisOf(l.accountId)) : book.accountList.map((a) => book.basisOf(a.id)), book.basisDefault)}`} pad={false}>
          {book.loading ? (
            <div className="p-4"><Skeleton height={120} /></div>
          ) : (
            <div className="fh-table-scroll">
              <table className="fh-table">
                <thead>
                  <tr>
                    <th>Acquired</th>
                    <th>Account</th>
                    <th className="num">Quantity</th>
                    <th className="num">Cost / share</th>
                    <th className="num">Basis</th>
                    <th className="num">Value</th>
                    <th className="num">Gain</th>
                    <th>Holding period</th>
                  </tr>
                </thead>
                <tbody>
                  {lots.slice().reverse().map((l, i) => {
                    const g = price === null ? null : price * l.qty - l.basis;
                    const days = daysBetween(l.acquired, todayIso());
                    return (
                      <tr key={i}>
                        <td>{dayLabel(l.acquired, true)}</td>
                        <td className="text-secondary">{l.accountName}</td>
                        <td className="num"><Sensitive align="end">{fmtQty(l.qty)}</Sensitive></td>
                        <td className="num text-secondary">{fmtPrice(l.costPerUnit)}</td>
                        <td className="num"><Sensitive align="end">{fmtWhole(l.basis)}</Sensitive></td>
                        <td className="num">{price === null ? <span className="text-tertiary">—</span> : <Sensitive align="end">{fmtWhole(price * l.qty)}</Sensitive>}</td>
                        <td className="num">{g === null ? <span className="text-tertiary">—</span> : <Signed value={g}><Sensitive align="end">{fmtWhole(g, { signed: true })}</Sensitive></Signed>}</td>
                        <td>
                          {l.taxTreatment !== "taxable" ? (
                            <span className="text-caption text-tertiary">Sheltered account</span>
                          ) : days > 365 ? (
                            <Badge tone="neutral">Long-term</Badge>
                          ) : (
                            <Badge tone="warning">Short-term · long in {365 - days + 1}d</Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
      <Disclaimer>For your own records and education. Not investment advice. Ultranote never places trades.</Disclaimer>
    </div>
  );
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
  if (!note) return <Skeleton height={240} radius={10} />;
  return (
    <Section title={<span className="inline-flex items-center gap-2"><NotebookPen size={14} />Research note</span>} subtitle={state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Why you own it, in your own words"}>
      <div className="flex flex-col gap-2.5">
        <Textarea placeholder="Thesis: why I own this" value={note.thesis} onChange={(e) => update({ thesis: e.target.value })} aria-label="Thesis" />
        <Textarea placeholder="What would change my mind" value={note.change} onChange={(e) => update({ change: e.target.value })} aria-label="What would change my mind" />
        <Textarea placeholder="Risks I’m accepting" value={note.risks} onChange={(e) => update({ risks: e.target.value })} aria-label="Risks" />
        <Input type="date" label="Review by" value={note.review} onChange={(e) => update({ review: e.target.value })} />
      </div>
    </Section>
  );
}
