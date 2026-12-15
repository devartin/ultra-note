/** Dividends: monthly calendar (paid vs projected), TTM / forward 12 months and yield by holding. */
import { useState } from "react";
import { api } from "@/backend";
import type { Id, PortfolioSummary } from "@/backend/types";
import { BarChart } from "@/charts/Bar";
import { withAlpha } from "@/charts/axis";
import { useChartTheme } from "@/charts/theme";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { fmtPct, monthLabel, num, fmtWhole } from "../finance/shared/format";
import { useAsync } from "../finance/shared/hooks";
import { Section, Stat } from "../finance/shared/ui";

export default function Dividends({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const t = useChartTheme();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const d = useAsync(() => api.portfolio.dividends({ instanceId, year: Number(year) }), [instanceId, year]);
  const rows = (d.data ?? []).map((x) => ({ m: monthLabel(x.month, true), paid: num(x.paid), projected: num(x.projected) }));
  // Twelve decimal strings from Rust (`portfolio_dividends`, an array per SPEC §11): added in whole cents, exact.
  const paid = (d.data ?? []).reduce((a, x) => a + Math.round(num(x.paid) * 100), 0) / 100;
  const proj = (d.data ?? []).reduce((a, x) => a + Math.round(num(x.projected) * 100), 0) / 100;
  const value = s ? num(s.totalValue.amount) : 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="fh-kpis">
        {[
          { l: "Last 12 months", v: s ? fmtWhole(s.divTtm.amount, { currency: s.divTtm.currency }) : "—", sub: s && value ? `${fmtPct(num(s.divTtm.amount) / value, 2)} trailing yield` : "" },
          { l: "Next 12 months", v: s ? fmtWhole(s.divFwd12m.amount, { currency: s.divFwd12m.currency }) : "—", sub: "last regular dividend × frequency" },
          { l: `Paid in ${year}`, v: fmtWhole(paid), sub: (() => { const n = rows.filter((r) => r.paid > 0).length; return `${n} ${n === 1 ? "month" : "months"} with payouts`; })() },
          { l: `Still expected in ${year}`, v: fmtWhole(proj), sub: "based on last year’s calendar" },
        ].map((k) => (
          <div key={k.l} className="fh-card">
            <Stat label={k.l} value={<Sensitive>{k.v}</Sensitive>} sub={k.sub} size="lg" />
          </div>
        ))}
      </div>
      <Section
        title="Dividend calendar"
        subtitle="Paid and projected by month"
        actions={<Segmented size="sm" value={year} onValueChange={setYear} aria-label="Year" options={[thisYear - 2, thisYear - 1, thisYear].map((y) => ({ value: String(y), label: String(y) }))} />}
      >
        <BarChart data={rows} x="m" series={[{ key: "paid", label: "Paid", color: t.accent }, { key: "projected", label: "Projected", color: withAlpha(t.accent, 0.3) }]} stacked height={260} yAxis="right" loading={d.loading && !d.data} summaryLabel={`Dividends by month, ${year}`} />
      </Section>
    </div>
  );
}
