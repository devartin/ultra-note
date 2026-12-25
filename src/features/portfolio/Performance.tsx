/**
 * Growth (calm plan C3): am I doing well? One figure, the growth of the investments themselves, beside the market in the
 * same chart, said in one plain sentence. The other ways to measure are a closed section, and so are the sales of the year
 * once there are any to list.
 */
import { useMemo, useState } from "react";
import { api } from "@/backend";
import { backendMode } from "@/backend/runtime";
import type { Id, PerfRange, PortfolioSummary } from "@/backend/types";
import { LineChart } from "@/charts/Line";
import { Button } from "@/ui/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { dayLabel, fmtPct, fmtPp, fmtQty, fmtWhole, num, todayIso } from "../finance/shared/format";
import { Figure } from "../finance/shared/Figure";
import { Fold } from "../finance/shared/Fold";
import { periodReturn, rangeYears, twrFigures, vsBenchmarkPts } from "../finance/shared/definitions";
import { useAsync } from "../finance/shared/hooks";
import { ChartKey, Signed } from "../finance/shared/ui";
import { ticker } from "../markets/data";
import { basisLabel, useBookRev } from "./data";
import { benchName, chartDay, chartFullDay, chartMonth, emptyChart, returnSince } from "./words";

/** The benchmark: the S&P 500 ETF on desktop (real market data), the demo index in the browser preview. */
const BENCHMARK = backendMode === "tauri" ? "SPY:ARCX" : "EMP500:INDEX";
const PERF_RANGES: { value: PerfRange; label: string; words: string }[] = [
  { value: "3m", label: "3M", words: "in the past 3 months" },
  { value: "ytd", label: "YTD", words: "so far this year" },
  { value: "1y", label: "1Y", words: "in the past year" },
  { value: "5y", label: "5Y", words: "in the past 5 years" },
  { value: "all", label: "All", words: "since you started" },
];
/** Sales at rest. */
const SALES = 7;

export default function Performance({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const [range, setRange] = useState<PerfRange>("1y");
  const [all, setAll] = useState(false);
  const rev = useBookRev(s);
  const perf = useAsync(() => api.portfolio.performance({ instanceId, range, benchmark: BENCHMARK }), [instanceId, range, rev]);
  const year = new Date().getFullYear();
  const realized = useAsync(() => api.portfolio.realized({ instanceId, year }), [instanceId, year, rev]);
  const hasBench = !!perf.data?.benchmark?.length;
  const data = useMemo(() => (perf.data ? perf.data.t.map((t, i) => ({ t, twr: perf.data!.twr[i], bench: perf.data!.benchmark?.[i] ?? 0 })) : []), [perf.data]);
  const last = data.length > 1 ? data[data.length - 1] : undefined;
  const long = range === "5y" || range === "all";
  const bench = benchName(BENCHMARK);
  const at = PERF_RANGES.find((r) => r.value === range)!;
  // One definition of growth (definitions.ts `pf.twr`): cumulative over the range; a yearly rate beside it from a year on.
  const years = rangeYears(perf.data?.t);
  const twr = twrFigures(perf.data?.twr, years);
  const mwr = perf.data?.xirr !== undefined ? periodReturn(perf.data.xirr, years) : null;
  const since = returnSince(s?.xirrAll, s?.since, todayIso());
  const cur = s?.totalValue.currency;
  const whole = (v: string | number, signed = true) => <Sensitive align="end">{fmtWhole(v, { signed, currency: cur })}</Sensitive>;
  const pct = (v: number) => fmtPct(Math.abs(v), 1);
  const lots = realized.data?.lots ?? [];
  const shortTerm = num(realized.data?.totals.short);
  const longTerm = num(realized.data?.totals.long);
  return (
    <div className="mb">
      <section aria-label="Growth">
        <div className="pf-hero-head">
          <div className="mo-stand">
            <p className="mo-label">Growth</p>
            <div className="mo-figure md-when">
              {last ? (
                <Figure
                  id="pf.twr"
                  range={at.label}
                  block
                  inputs={[
                    { label: "Your investments", value: fmtPct(last.twr, 1, true), sensitive: false },
                    ...(twr && twr.annual !== null && years > 1.05 ? [{ label: "The same, a year", value: fmtPct(twr.annual, 1, true), sensitive: false }] : []),
                    ...(hasBench ? [{ label: bench, value: fmtPct(last.bench, 1, true), sensitive: false }, { label: "Difference", value: fmtPp(vsBenchmarkPts(last.twr, last.bench)), sensitive: false }] : []),
                  ]}
                >
                  {fmtPct(last.twr, 1, true)}
                </Figure>
              ) : perf.data ? (
                <span className="text-tertiary">Not yet</span>
              ) : (
                <Skeleton width={140} height={36} radius={6} />
              )}
            </div>
            <p className="mo-said">
              {last ? (
                <>
                  {last.twr < 0 ? "Down" : "Up"} {pct(last.twr)} {at.words}.{hasBench ? ` The ${bench} ${last.bench < 0 ? "fell" : "rose"} ${pct(last.bench)}.` : ""}
                </>
              ) : (
                "\u00a0"
              )}
            </p>
          </div>
          <Segmented value={range} onValueChange={setRange} aria-label="Range" options={PERF_RANGES} />
        </div>
        <LineChart
          data={data}
          x="t"
          series={[{ key: "twr", label: "You", color: "var(--accent-solid)", area: true }, ...(hasBench ? [{ key: "bench", label: bench, color: "var(--text-tertiary)" }] : [])]}
          format="percent"
          colorBySign={false}
          startReference={false}
          height={260}
          curve="linear"
          includeZero
          xFormat={long ? chartMonth : chartDay}
          xTooltipFormat={chartFullDay}
          loading={perf.loading && !perf.data}
          empty={perf.data && perf.data.t.length < 2 ? emptyChart(s, todayIso()) : undefined}
          summaryLabel="Growth of your investments compared with the market"
        />
        {last ? <ChartKey items={[{ label: "You", color: "var(--accent-solid)" }, ...(hasBench ? [{ label: bench, color: "var(--text-tertiary)" }] : [])]} /> : null}
      </section>
      <Fold scope={instanceId} name="measures" title="Other ways to measure" summary="Counting when you added money">
        <dl className="mo-slow pf-measures">
          <div>
            <dt>Your return {at.words}</dt>
            <dd>{mwr ? <Figure id="pf.mwr.range" range={at.label}>{fmtPct(mwr.value, 1, true)}{mwr.annualised ? " a year" : ""}</Figure> : "Not yet"}</dd>
          </div>
          <div>
            <dt>Your return since your first buy</dt>
            <dd>{since.value ? <Figure id="pf.mwr.all">{since.value}{since.yearly ? " a year" : ""}</Figure> : since.note || "Not yet"}</dd>
          </div>
        </dl>
      </Fold>
      <Section
        title="Sold this year"
        summary={
          lots.length ? (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="fh-figure">
                  {shortTerm && longTerm ? <>Short-term {whole(shortTerm)}, long-term {whole(longTerm)}</> : <>{whole(shortTerm + longTerm)}, all {shortTerm ? "short-term" : "long-term"}</>}
                </button>
              </PopoverTrigger>
              <PopoverContent className="fh-figure-pop">
                <div className="fh-figure-title">Sold in {year}</div>
                <p className="fh-figure-def">Long-term means held for more than a year. Taxable and tax-sheltered accounts together, matched by {basisLabel(realized.data?.methods ?? [])}.</p>
              </PopoverContent>
            </Popover>
          ) : undefined
        }
      >
        {!realized.data ? (
          <Skeleton height={80} radius={8} />
        ) : lots.length ? (
          <>
            <div className="fh-table-scroll">
              <table className="fh-table pf-table">
                <thead>
                  <tr>
                    <th>Holding</th>
                    <th>Bought</th>
                    <th>Sold</th>
                    <th className="num fh-col-opt">Shares</th>
                    <th className="num">Sold for</th>
                    <th className="num">Cost</th>
                    <th className="num">Gain</th>
                    <th>For tax</th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? lots : lots.slice(0, SALES)).map((l, i) => (
                    <tr key={i}>
                      <td className="font-medium">{ticker(l.symbol)}</td>
                      <td className="text-secondary">{dayLabel(l.acquired, true)}</td>
                      <td className="text-secondary">{dayLabel(l.sold, true)}</td>
                      <td className="num fh-col-opt"><Sensitive align="end">{fmtQty(l.qty)}</Sensitive></td>
                      <td className="num">{whole(l.proceeds, false)}</td>
                      <td className="num text-secondary">{whole(l.basis, false)}</td>
                      <td className="num"><Signed value={num(l.gain)}>{whole(l.gain)}</Signed></td>
                      <td className="text-tertiary">{l.term === "long" ? "Long-term" : "Short-term"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!all && lots.length > SALES ? (
              <Button size="sm" variant="link" onClick={() => setAll(true)}>
                {lots.length - SALES} more
              </Button>
            ) : null}
          </>
        ) : (
          <p className="mo-none">Nothing sold this year.</p>
        )}
      </Section>
    </div>
  );
}
