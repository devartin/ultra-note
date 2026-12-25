/**
 * One category over time: "how much on groceries each month?" (in "Where the money went", behind "12 months"). A table with
 * the months across and the budget's groups down, closed until opened; the row that is picked is drawn above it. A cell
 * opens its transactions. One read (`finance_category_history`), summed in Rust.
 */
import { Copy } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import { api } from "@/backend";
import { hue } from "@/charts/hue";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Caret } from "@/ui/Disclosure";
import { Sensitive } from "@/ui/Sensitive";
import { Tooltip } from "@/ui/Tooltip";
import { categoryHues } from "../shared/categoryColor";
import { fmtMoney, fmtWhole, monthLabel, num, plural, todayIso } from "../shared/format";
import { readKey, useAsync, useDbChanged } from "../shared/hooks";
import { Pending, Quiet } from "../shared/ui";
import { historyGroups, historyText, type HistoryLine } from "./historyRows";
import { useLedgerCtx } from "./ledger";
import { useMoney } from "./MoneyHQ";

const MONTHS = 12;
const ALL = "all";
const short = (m: string) => monthLabel(m, true);

const toEnd = (el: HTMLDivElement | null) => {
  if (el) el.scrollLeft = el.scrollWidth;
};

export default function CategoryHistory() {
  const { instanceId, go } = useMoney();
  const l = useLedgerCtx();
  const month = todayIso().slice(0, 7);
  const req = { instanceId, month, months: MONTHS };
  const h = useAsync(() => api.finance.categoryHistory(req), [instanceId, month], { cacheKey: readKey("finance_category_history", req) });
  useDbChanged(l.dbIds, h.reload, 400);
  const hues = useMemo(() => categoryHues(l.categories), [l.categories]);
  const groups = useMemo(() => (h.data ? historyGroups(h.data) : []), [h.data]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<string>(ALL);
  if (!h.data && h.error)
    return (
      <Quiet
        title="The 12 months could not be read"
        body={h.error}
        action={
          <Button size="sm" variant="secondary" onClick={h.reload}>
            Try again
          </Button>
        }
      />
    );
  if (!h.data) return <Pending kind="chart" />;
  const cur = h.data.currency;
  if (!h.data.rows.length) return <Quiet title="No spending in the last 12 months" body="Each category gets a row here once money goes out." />;
  const total: HistoryLine = { key: ALL, name: "All spending", amounts: h.data.totals.map(num), total: h.data.totals.reduce((a, x) => a + Math.round(num(x) * 100), 0) / 100, average: groups.reduce((a, g) => a + g.average, 0) };
  const lines = [total, ...groups, ...groups.flatMap((g) => g.rows)];
  const line = lines.find((x) => x.key === picked) ?? total;
  const max = Math.max(1, ...line.amounts);
  const copy = () =>
    navigator.clipboard.writeText(historyText(h.data!.months, groups, total)).then(
      () => notify.success("Table copied", { description: "Paste it into a spreadsheet." }),
      () => notify.error("Couldn’t copy the table"),
    );
  const cells = (x: HistoryLine, categoryId?: string) => (
    <>
      {x.amounts.map((a, i) => {
        const m = h.data!.months[i];
        const text = Math.abs(a) < 0.5 ? "" : fmtWhole(a, { currency: cur }).replace(/[^\d.,\u2212\-\s\u00a0\u202f’']/g, "").trim();
        return (
          <td key={m} className="num">
            {text && categoryId ? (
              <button type="button" className="mh-cell" tabIndex={-1} onClick={() => go("transactions", { categoryId, month: m })} aria-label={`${x.name}, ${monthLabel(m)}: ${fmtMoney(a, cur)}. See the transactions`}>
                <Sensitive align="end">{text}</Sensitive>
              </button>
            ) : (
              <Sensitive align="end">{text}</Sensitive>
            )}
          </td>
        );
      })}
      <td className="num mh-usual">
        <Sensitive align="end">{fmtWhole(x.average, { currency: cur })}</Sensitive>
      </td>
      <td className="num">
        <Sensitive align="end">{fmtWhole(x.total, { currency: cur })}</Sensitive>
      </td>
    </>
  );
  return (
    <div className="mh">
      <div className="mh-head">
        <p className="mo-said">
          <b>{line.name}</b>: <Sensitive>{fmtWhole(line.average, { currency: cur })}</Sensitive> in a usual month, <Sensitive>{fmtWhole(line.total, { currency: cur })}</Sensitive> in the 12 months.
        </p>
        <Button size="sm" variant="ghost" icon={Copy} onClick={() => void copy()}>
          Copy table
        </Button>
      </div>
      <div className="mh-bars" role="img" aria-label={`${line.name} per month: ${h.data.months.map((m, i) => `${short(m)} ${fmtWhole(line.amounts[i], { currency: cur })}`).join(", ")}`} style={{ "--c": hue(line.categoryId ? hues.get(line.categoryId) : undefined), "--usual": Math.min(1, line.average / max) } as CSSProperties}>
        {line.amounts.map((a, i) => (
          <Tooltip key={h.data!.months[i]} content={<span className="tabular">{monthLabel(h.data!.months[i])}: <Sensitive>{fmtMoney(a, cur)}</Sensitive></span>}>
            <span className="mh-bar" data-now={h.data!.months[i] === month ? "" : undefined}>
              <i style={{ "--k": Math.max(0, a) / max } as CSSProperties} />
              <span>{short(h.data!.months[i])}</span>
            </span>
          </Tooltip>
        ))}
      </div>
      {/* Where there is no room for a year, the latest months are the ones in sight. */}
      <div className="fh-table-scroll" ref={toEnd}>
        <table className="fh-table mh-table">
          <thead>
            <tr>
              <th scope="col">Category</th>
              {h.data.months.map((m) => (
                <th key={m} scope="col" className="num">
                  {short(m)}
                </th>
              ))}
              <th scope="col" className="num" title={`Over ${plural(h.data.averageOver, "finished month")}`}>
                Average
              </th>
              <th scope="col" className="num">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const shown = open.has(g.key);
              const single = g.rows.length === 1 && g.rows[0].name === g.name;
              return [
                <tr key={g.key} className="mh-group" data-picked={picked === g.key ? "" : undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      aria-expanded={single ? undefined : shown}
                      onClick={() => {
                        setPicked(g.key);
                        setOpen((s) => {
                          const n = new Set(s);
                          if (!n.delete(g.key)) n.add(g.key);
                          return n;
                        });
                      }}
                    >
                      {single ? null : <Caret open={shown} size={14} />}
                      <span className="truncate">{g.name}</span>
                    </button>
                  </th>
                  {cells(g)}
                </tr>,
                ...(shown && !single
                  ? g.rows.map((r) => (
                      <tr key={r.key} data-picked={picked === r.key ? "" : undefined}>
                        <th scope="row">
                          <button type="button" className="mh-sub" aria-pressed={picked === r.key} onClick={() => setPicked(picked === r.key ? ALL : r.key)}>
                            <i className="mo-dot" style={{ "--c": hue(r.categoryId ? hues.get(r.categoryId) : undefined) } as CSSProperties} data-none={r.categoryId ? undefined : ""} aria-hidden />
                            <span className="truncate">{r.name}</span>
                          </button>
                        </th>
                        {cells(r, r.categoryId)}
                      </tr>
                    ))
                  : []),
              ];
            })}
            <tr className={cn("mh-group", "mh-total")} data-picked={picked === ALL ? "" : undefined}>
              <th scope="row">
                <button type="button" onClick={() => setPicked(ALL)}>
                  All spending
                </button>
              </th>
              {cells(total)}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
