/**
 * Dividends (calm plan C3): what do my holdings pay me? The last 12 months in one figure, what is still to come in one
 * sentence, and the year by month: what was paid in full colour, what is expected paler.
 */
import { useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioSummary } from "@/backend/types";
import { BarChart } from "@/charts/Bar";
import { withAlpha } from "@/charts/axis";
import { useChartTheme } from "@/charts/theme";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Figure } from "../finance/shared/Figure";
import { fmtPct, fmtWhole, monthLabel, num } from "../finance/shared/format";
import { useAsync } from "../finance/shared/hooks";
import { ChartKey } from "../finance/shared/ui";
import { HeroMoney } from "../finance/MoneyHQ/widgets";
import { useBookRev } from "./data";

export default function Dividends({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const t = useChartTheme();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const d = useAsync(() => api.portfolio.dividends({ instanceId, year: Number(year) }), [instanceId, year, useBookRev(s)]);
  const rows = (d.data ?? []).map((x) => ({ m: monthLabel(x.month, true), paid: num(x.paid), projected: num(x.projected) }));
  // Twelve decimal strings from Rust (`portfolio_dividends`, an array per SPEC §11): added in whole cents, exact.
  const paid = (d.data ?? []).reduce((a, x) => a + Math.round(num(x.paid) * 100), 0) / 100;
  const due = (d.data ?? []).reduce((a, x) => a + Math.round(num(x.projected) * 100), 0) / 100;
  const cur = s?.divTtm.currency;
  const value = s ? num(s.totalValue.amount) : 0;
  const whole = (v: number | string) => <Sensitive>{fmtWhole(v, { currency: cur })}</Sensitive>;
  return (
    <div className="mb">
      <section aria-label="Dividends">
        <div className="pf-hero-head">
          <div className="mo-stand">
            <p className="mo-label">Dividends in the last 12 months</p>
            <div className="mo-figure">
              {s ? (
                <Figure id="pf.div12" block inputs={[...(value ? [{ label: "Of what you hold", value: fmtPct(num(s.divTtm.amount) / value, 2), sensitive: false }] : []), { label: "Expected in the next 12 months", value: fmtWhole(s.divFwd12m.amount, { currency: cur }) }]} note="What is expected follows each holding’s latest payout.">
                  <HeroMoney value={num(s.divTtm.amount)} currency={cur} />
                </Figure>
              ) : (
                <Skeleton width={160} height={36} radius={6} />
              )}
            </div>
            <p className="mo-said">
              {!d.data ? (
                "\u00a0"
              ) : (
                <>
                  {whole(paid)} paid in {year}
                  {due > 0.5 ? <>, {whole(due)} more expected</> : null}.
                </>
              )}
            </p>
          </div>
          <Segmented value={year} onValueChange={setYear} aria-label="Year" options={[thisYear - 2, thisYear - 1, thisYear].map((y) => ({ value: String(y), label: String(y) }))} />
        </div>
        <BarChart data={rows} x="m" series={[{ key: "paid", label: "Paid", color: t.accent }, { key: "projected", label: "Expected", color: withAlpha(t.accent, 0.3) }]} stacked height={260} yAxis="right" currency={cur} loading={d.loading && !d.data} summaryLabel={`Dividends by month, ${year}`} />
        {due > 0.5 ? <ChartKey items={[{ label: "Paid", color: t.accent }, { label: "Expected", color: withAlpha(t.accent, 0.3) }]} /> : null}
      </section>
    </div>
  );
}
