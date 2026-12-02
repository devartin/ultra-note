/**
 * Quarterly estimated payments (§15.6): safe harbor / 90% of this year / even split, a four-period timeline with
 * due dates and status as ruled rows, and recording a payment into the Estimated payments database.
 */
import { CalendarCheck, Check, Clock, Info } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/backend";
import type { QuarterlyPlan as Plan } from "@/backend/types";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Segmented } from "@/ui/Segmented";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { daysBetween, dayLabel, num, todayIso } from "../finance/shared/format";
import { useAsync } from "../finance/shared/hooks";
import { Section } from "../finance/shared/ui";
import { dueAtFilingText, taxMoney, useTax } from "./data";
import { noPaymentNeeded, safeHarbourKnown } from "../finance/shared/definitions";
import { checklistEvent } from "../finance/shared/checklist";

const METHODS = [
  { value: "safe_harbor", label: "Safe harbor", help: "Pay 100% of last year's tax (110% above $150k AGI). No underpayment penalty even if this year is higher." },
  { value: "current_90", label: "90% of this year", help: "Pay 90% of this year's estimated tax. Lower if income fell, but relies on the estimate." },
  { value: "even_split", label: "Even split", help: "Spread the estimated balance due evenly over the remaining periods." },
] as const;

export function useQuarterly() {
  const tx = useTax();
  const p = tx.profile;
  const est = tx.estimate;
  // A payment recorded on a period's row counts toward that period even when it was paid after the due date (the
  // backends allocate by date, and the IRS applies a late payment to the earliest unpaid installment).
  const paid = tx.payments.filter((x) => x.paidOn && x.amount).map((x) => ({ date: x.due && x.paidOn! > x.due ? x.due : x.paidOn!, amount: x.amount.toFixed(2) }));
  return useAsync(
    () => (p && est ? api.tax.quarterlyPlan({ packId: p.packId, year: p.year, method: p.method, estimate: est, priorYearTax: p.priorYearTax, priorYearAgi: p.priorYearAgi, paid }) : Promise.resolve(null as Plan | null)),
    [p?.method, p?.priorYearTax, p?.priorYearAgi, JSON.stringify(est?.totalTax), JSON.stringify(paid)],
  );
}

export default function QuarterlyPlan() {
  const tx = useTax();
  const { whole: fmtWhole } = taxMoney(tx.currency);
  const p = tx.profile;
  const plan = useQuarterly();
  const [recording, setRecording] = useState<{ period: string; suggested: string; due: string } | null>(null);
  // Looking at the plan is the "Review quarterly plan" step.
  const planReady = !!plan.data;
  useEffect(() => {
    if (planReady) checklistEvent("tax.quarterly_reviewed");
  }, [planReady]);
  if (!p) return <Skeleton height={360} radius={10} />;
  const method = METHODS.find((x) => x.value === p.method) ?? METHODS[0];
  const next = plan.data?.due.find((d) => d.status !== "paid" && d.date >= todayIso());
  // A $0 suggestion is "no penalty expected" only when the method's inputs are known (a default "0" for last year's
  // tax is not), and even then it is not "nothing owed": say what is still due at filing (definitions.ts noPaymentNeeded).
  const dueAtFiling = dueAtFilingText(tx.estimate, tx.year, (v) => fmtWhole(v), (d) => dayLabel(d));
  const noPayment = noPaymentNeeded(dueAtFiling?.amount ?? 0, dueAtFiling?.text ?? "", safeHarbourKnown(p));
  return (
    <div className="flex flex-col gap-4">
      <Section title="How to size payments" subtitle={method.help} actions={<Segmented size="sm" className="fh-seg-wrap" value={p.method} onValueChange={(v) => tx.setProfile({ method: v })} options={METHODS.map(({ value, label }) => ({ value, label }))} aria-label="Method" />}>
        <div className="tx-q-grid">
          <MoneyField label="Last year's total tax" currency={tx.currency} value={p.priorYearTax} onChange={(v) => tx.setProfile({ priorYearTax: v ?? "0" })} helper="From your prior-year return" />
          <MoneyField label="Last year's AGI" currency={tx.currency} value={p.priorYearAgi} onChange={(v) => tx.setProfile({ priorYearAgi: v ?? "0" })} />
          <div className="tx-next">
            <span className="text-caption text-secondary" style={{ fontWeight: 500 }}>Next payment</span>
            {next ? (
              <>
                <span className="tabular text-kpi">{num(next.suggested) === 0 ? <span>{noPayment.needsInput ? noPayment.short : "No payment needed"}</span> : <Sensitive>{fmtWhole(next.suggested)}</Sensitive>}</span>
                <span className="text-caption text-tertiary">{next.period} · due {dayLabel(next.date, true)} · in {daysBetween(todayIso(), next.date)} days</span>
                {num(next.suggested) === 0 && dueAtFiling ? <span className="text-caption text-secondary tabular"><Sensitive>{noPayment.label}</Sensitive></span> : null}
              </>
            ) : (
              <span className="text-body-sm text-tertiary">Nothing left this year</span>
            )}
          </div>
        </div>
      </Section>
      <Section title={`Estimated payments · ${p.year}`} subtitle={plan.data?.note}>
        {!plan.data ? (
          <Skeleton height={150} />
        ) : (
          <div className="fh-table-scroll">
            <table className="fh-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                  <th className="num"><span className="sr-only">Action</span></th>
                </tr>
              </thead>
              <tbody>
                {plan.data.due.map((d) => {
                  // Every payment recorded for the period (a second payment is a row of its own); the latest date shows.
                  const paidRows = tx.payments.filter((x) => x.period === d.period && x.paidOn);
                  const lastPaid = paidRows.map((x) => x.paidOn!).sort().at(-1);
                  const isPaid = d.status === "paid";
                  return (
                    <tr key={d.period} data-status={d.status}>
                      <td className="font-medium">{d.period}</td>
                      <td className="text-secondary">{dayLabel(d.date, true)}</td>
                      <td>
                        {isPaid ? (
                          <Badge tone="neutral" icon={Check}>Paid {lastPaid ? dayLabel(lastPaid) : ""}{paidRows.length > 1 ? ` · ${paidRows.length} payments` : ""}</Badge>
                        ) : d.status === "late" ? (
                          <Badge tone="danger">Past due</Badge>
                        ) : d.status === "due_soon" ? (
                          <Badge tone="warning" icon={Clock}>Due soon</Badge>
                        ) : num(d.suggested) === 0 ? (
                          <span className={noPayment.needsInput ? "text-warning-text" : "text-tertiary"}>{noPayment.needsInput ? noPayment.short : noPayment.label}</span>
                        ) : (
                          <span className="text-tertiary">Suggested</span>
                        )}
                      </td>
                      <td className="num font-medium">
                        <Sensitive align="end">{isPaid ? fmtWhole(d.paid) : fmtWhole(d.suggested)}</Sensitive>
                      </td>
                      <td className="num">
                        {/* A payment can always be recorded: one the plan did not suggest, or a second one for a period. */}
                        <Button size="xs" variant={isPaid ? "ghost" : "secondary"} icon={CalendarCheck} onClick={() => setRecording({ period: d.period, suggested: isPaid ? "0" : d.suggested, due: d.date })}>
                          {isPaid ? "Add payment" : "Record payment"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <div className="fh-alert" data-tone="info">
        <Info size={16} />
        <span className="text-body-sm">Pay through IRS Direct Pay or EFTPS. Ultranote never makes payments. Record them here to keep the plan and reminders accurate.</span>
      </div>
      {recording ? <RecordDialog period={recording.period} suggested={recording.suggested} due={recording.due} onClose={() => setRecording(null)} /> : null}
    </div>
  );
}

function RecordDialog({ period, suggested, due, onClose }: { period: string; suggested: string; due: string; onClose: () => void }) {
  const tx = useTax();
  const [amount, setAmount] = useState<string | null>(num(suggested) ? num(suggested).toFixed(2) : null);
  const [date, setDate] = useState(todayIso());
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Record ${period} payment`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!amount || num(amount) <= 0} onClick={() => void tx.recordPayment(period, num(amount), date, due).then(onClose)}>
            Record
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <MoneyField label="Amount paid" currency={tx.currency} value={amount} onChange={setAmount} autoFocus />
        <Input label="Paid on" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
    </Dialog>
  );
}
