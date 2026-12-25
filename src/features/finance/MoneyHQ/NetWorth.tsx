/**
 * Net worth over time (§15.5), one view at a time: the lines, how each month changed it, or every month-end in a table
 * (backfilled before the ledger starts).
 */
import { useMemo, useState } from "react";
import { api } from "@/backend";
import { LineChart } from "@/charts/Line";
import { BarChart } from "@/charts/Bar";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Delta } from "@/ui/Delta";
import { monthLabel, fmtWhole, toMoney } from "../shared/format";
import { useAsync, useDbChanged } from "../shared/hooks";
import { ChartKey } from "../shared/ui";
import { useLedgerCtx } from "./ledger";
import { baseCurrency } from "../shared/currency";
import { useMoney } from "./MoneyHQ";

type Range = "1y" | "3y" | "5y" | "all";

export default function NetWorth() {
  const { instanceId } = useMoney();
  const l = useLedgerCtx();
  const [range, setRange] = useState<Range>("3y");
  const s = useAsync(() => api.finance.networthSeries({ instanceId, range }), [instanceId, range]);
  useDbChanged(l.dbIds, s.reload, 500);
  const data = useMemo(() => (s.data ? s.data.t.map((t, i) => ({ t, net: s.data!.net[i], assets: s.data!.assets[i], liabilities: s.data!.liabilities[i] })) : []), [s.data]);
  // Month-end points for the waterfall + table.
  const monthly = useMemo(() => {
    const byMonth = new Map<string, (typeof data)[number]>();
    for (const d of data) byMonth.set(d.t.slice(0, 7), d);
    return [...byMonth.entries()].map(([m, d]) => ({ m, ...d }));
  }, [data]);
  const last12 = monthly.slice(-13);
  const changes = last12.slice(1).map((d, i) => ({ m: monthLabel(d.m, true), change: d.net - last12[i].net }));
  const first = data[0];
  const lastPt = data[data.length - 1];
  const long = range !== "1y";
  const cur = l.currency || baseCurrency();
  const [view, setView] = useState<"time" | "month" | "table">("time");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented value={view} onValueChange={setView} aria-label="Show" options={[{ value: "time", label: "Over time" }, { value: "month", label: "By month" }, { value: "table", label: "Table" }]} />
        <Segmented value={range} onValueChange={setRange} aria-label="Range" options={[{ value: "1y", label: "1Y" }, { value: "3y", label: "3Y" }, { value: "5y", label: "5Y" }, { value: "all", label: "All" }]} />
        {first && lastPt ? (
          <span className="ml-auto text-body-sm text-secondary">
            <Delta money={toMoney(Math.round((lastPt.net - first.net) * 100) / 100, cur)} percent={first.net ? (lastPt.net - first.net) / Math.abs(first.net) : undefined} label={`since ${monthLabel(first.t.slice(0, 7))}`} />
          </span>
        ) : null}
      </div>
      {view === "time" ? (
        <div>
          <LineChart
            data={data}
            x="t"
            xLabel="Month"
            series={[
              { key: "net", label: "Net worth", color: "var(--accent-solid)", area: true },
              { key: "assets", label: "Assets", color: "var(--c-green)" },
              { key: "liabilities", label: "Debts", color: "var(--c-coral)", dashed: true },
            ]}
            colorBySign={false}
            startReference={false}
            height={300}
            xFormat={(v) => (long ? `${monthLabel(String(v).slice(0, 7), true)} ’${String(v).slice(2, 4)}` : monthLabel(String(v).slice(0, 7), true))}
            // The month in words ("December 2026"), not the data's month key (MO-30).
            xTooltipFormat={(v) => monthLabel(String(v).slice(0, 7))}
            summaryLabel="Net worth"
            currency={cur}
            loading={s.loading && !s.data}
            includeZero
          />
          <ChartKey items={[{ label: "Net worth", color: "var(--accent-solid)" }, { label: "Assets", color: "var(--c-green)" }, { label: "Debts", color: "var(--c-coral)", dashed: true }]} />
        </div>
      ) : view === "month" ? (
        <BarChart data={changes} x="m" series={[{ key: "change", label: "Change" }]} colorBySign height={300} yAxis="right" currency={cur} summaryLabel="Net worth change by month" loading={s.loading && !s.data} />
      ) : (
        <div className="fh-table-scroll">
          <table className="fh-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Assets</th>
                <th className="num">Debts</th>
                <th className="num">Net worth</th>
              </tr>
            </thead>
            <tbody>
              {monthly
                .slice()
                .reverse()
                .map((r) => (
                  <tr key={r.m}>
                    <td>{monthLabel(r.m)}</td>
                    <td className="num text-secondary">
                      <Sensitive align="end">{fmtWhole(r.assets, { currency: cur })}</Sensitive>
                    </td>
                    <td className="num text-secondary">
                      <Sensitive align="end">{fmtWhole(r.liabilities, { currency: cur })}</Sensitive>
                    </td>
                    <td className="num font-medium">
                      <Sensitive align="end">{fmtWhole(r.net, { currency: cur })}</Sensitive>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
