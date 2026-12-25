/**
 * Payments (§15.6, calm plan E3): what do I pay next, and by when? One figure, the four quarters, and, closed, how the
 * amount is worked out (last year's tax, 90% of this year's, or an even split). It opens by itself while last year's
 * figures are missing. Ultranote never pays: a payment made at the IRS is recorded here.
 */
import { useEffect, useState } from "react";
import { api } from "@/backend";
import type { Id, QuarterlyPlan as Plan } from "@/backend/types";
import { navigate } from "@/app/router";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { dayLabel, num, plural, todayIso } from "../finance/shared/format";
import { Fold } from "../finance/shared/Fold";
import { useAsync } from "../finance/shared/hooks";
import { Quiet } from "../finance/shared/ui";
import { dueAtFilingText, taxMoney, useTax } from "./data";
import { filingDeadline } from "./model";
import { noPaymentNeeded, safeHarbourKnown } from "../finance/shared/definitions";
import { checklistEvent } from "../finance/shared/checklist";

const METHODS = [
  { value: "safe_harbor", label: "Match last year’s tax", say: "matches last year’s tax", help: "Pay as much as last year’s tax (110% of it with an income above $150,000). Then there is no underpayment penalty, even if this year comes out higher. Tax people call it the safe harbor." },
  { value: "current_90", label: "90% of this year’s", say: "90% of this year’s tax", help: "Pay 90% of this year’s estimated tax. Less if your income fell, but only as good as the estimate." },
  { value: "even_split", label: "Even split", say: "split evenly", help: "Spread what the estimate says is due evenly over the payments that are left." },
] as const;

export function useQuarterly() {
  const tx = useTax();
  const p = tx.profile;
  const est = tx.estimate;
  // A payment recorded on a period's row counts toward that period even when it was paid after the due date (the
  // backends allocate by date, and the IRS applies a late payment to the earliest unpaid installment).
  const paid = tx.payments.filter((x) => x.paidOn && x.amount).map((x) => ({ date: x.due && x.paidOn! > x.due ? x.due : x.paidOn!, amount: x.amount.toFixed(2) }));
  return useAsync(
    () => (p && est ? api.tax.quarterlyPlan({ packId: tx.pack?.id ?? p.packId, year: p.year, method: p.method, estimate: est, priorYearTax: p.priorYearTax, priorYearAgi: p.priorYearAgi, paid }) : Promise.resolve(null as Plan | null)),
    [tx.pack?.id, p?.year, p?.method, p?.priorYearTax, p?.priorYearAgi, est?.totalTax, est?.balance, est?.withheld, JSON.stringify(paid)],
  );
}

export default function QuarterlyPlan({ instanceId, onEstimator, recording, onRecorded }: { instanceId: Id; onEstimator?: () => void; recording: boolean; onRecorded: () => void }) {
  const tx = useTax();
  const { whole } = taxMoney(tx.currency);
  const p = tx.profile;
  const plan = useQuarterly();
  const [forQuarter, setForQuarter] = useState<string | null>(null);
  // Looking at the plan is the "Review quarterly plan" step.
  const planReady = !!plan.data && tx.hasIncome;
  useEffect(() => {
    if (planReady) checklistEvent("tax.quarterly_reviewed");
  }, [planReady]);
  if (!p) return <Skeleton height={360} radius={10} />;
  const method = METHODS.find((x) => x.value === p.method) ?? METHODS[0];
  const today = todayIso();
  const due = plan.data?.due ?? [];
  const next = due.find((d) => d.status !== "paid" && (d.status === "late" ? num(d.suggested) > 0.5 : d.date >= today));
  // A $0 suggestion is "no penalty expected" only when the method's inputs are known (a default "0" for last year's
  // tax is not), and even then it is not "nothing owed": say what is still due at filing (definitions.ts noPaymentNeeded).
  const dueAtFiling = dueAtFilingText(tx.estimate, tx.year, (v) => whole(v), (d) => dayLabel(d));
  const noPayment = noPaymentNeeded(dueAtFiling?.amount ?? 0, dueAtFiling?.text ?? "", safeHarbourKnown(p));
  const suggested = next ? num(next.suggested) : 0;
  const ask = recording || forQuarter !== null;
  const close = () => {
    setForQuarter(null);
    onRecorded();
  };
  const dialog = ask ? <RecordDialog due={due} period={forQuarter ?? next?.period ?? due[due.length - 1]?.period ?? "Q4"} onClose={close} /> : null;
  if (tx.input && !tx.hasIncome)
    return (
      <div className="mb">
        <Quiet title="Add your income first" body="What to pay, and when, follows from your estimate." action={<Button variant="primary" onClick={onEstimator}>Open the estimator</Button>} />
        {dialog}
      </div>
    );
  if ((tx.problem || plan.error) && !plan.data)
    return (
      <div className="mb">
        <Quiet title="The plan couldn’t be worked out" body={tx.problem ?? plan.error} action={<Button variant="secondary" onClick={tx.problem ? tx.retry : plan.reload}>Try again</Button>} />
        {dialog}
      </div>
    );
  const missing = noPayment.needsInput;
  return (
    <div className="mb">
      <section className="mo-stand">
        <p className="mo-label">{suggested > 0.5 ? (next!.status === "late" ? `The ${next!.period} payment is late` : `Your next payment, by ${dayLabel(next!.date)}`) : "Your next payment"}</p>
        {!plan.data ? <Skeleton width={180} height={36} radius={6} /> : <div className="mo-figure md-when" data-over={next?.status === "late" ? "" : undefined}>{suggested > 0.5 ? <Sensitive>{whole(suggested)}</Sensitive> : missing ? "Not known yet" : "Nothing to pay"}</div>}
        <p className="mo-said">
          {!plan.data ? (
            "\u00a0"
          ) : suggested > 0.5 ? (
            "Pay at IRS Direct Pay or EFTPS, then record it here. Ultranote never pays."
          ) : missing ? (
            "Add last year’s tax below to see whether a payment is due before you file."
          ) : dueAtFiling ? (
            <>
              No penalty expected. <Sensitive>{whole(dueAtFiling.amount)}</Sensitive> is due when you file, by {dayLabel(filingDeadline(tx.year))}.
            </>
          ) : (
            "What was withheld and paid covers this year’s tax."
          )}
        </p>
      </section>
      <Section
        title={`Paid for ${p.year}`}
        action={
          tx.dbs.payments ? (
            <Button size="sm" variant="link" onClick={() => navigate({ t: "db", id: tx.dbs.payments! })}>
              Open as a table
            </Button>
          ) : undefined
        }
      >
        {!plan.data ? (
          <Skeleton height={150} radius={8} />
        ) : (
          <ul className="mo-list tx-quarters">
            {plan.data.due.map((d) => {
              // Every payment recorded for the period (a second payment is a row of its own); the latest date shows.
              const paidRows = tx.payments.filter((x) => x.period === d.period && x.paidOn);
              const last = paidRows.map((x) => x.paidOn!).sort().at(-1);
              const isPaid = d.status === "paid";
              const some = num(d.suggested) > 0.5;
              return (
                <li key={d.period} className="mo-fact" data-late={d.status === "late" && some ? "" : undefined}>
                  <span className="tx-q">{d.period}</span>
                  <span className="mo-who">
                    {isPaid ? `Paid${last ? ` ${dayLabel(last)}` : ""}${paidRows.length > 1 ? `, in ${plural(paidRows.length, "payment")}` : ""}` : d.status === "late" && some ? "Past due" : some ? "To pay" : missing ? "Not known yet" : "Nothing to pay"}
                    <span className="mo-note">due {dayLabel(d.date)}</span>
                  </span>
                  {/* A payment can always be recorded: one the plan did not suggest, or a second one for a period. */}
                  <Button size="sm" variant="link" className={d.period === next?.period ? undefined : "mo-quietkey"} onClick={() => setForQuarter(d.period)}>
                    {isPaid ? "Add payment" : "Record payment"}
                  </Button>
                  {isPaid || some ? (
                    <span className="mo-amt tx-amt">
                      <Sensitive align="end">{whole(isPaid ? d.paid : d.suggested)}</Sensitive>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {plan.data ? (
        <Fold key={String(missing)} scope={instanceId} name="tax:method" title="How the amount is worked out" summary={method.say} initial={missing}>
          <div className="tx-method">
            <Segmented value={p.method} onValueChange={(v) => tx.setProfile({ method: v })} options={METHODS.map(({ value, label }) => ({ value, label }))} aria-label="How the amount is worked out" className="fh-seg-wrap" />
            <p className="mo-none">{method.help}</p>
            <div className="tx-lastyear">
              <MoneyField label="Last year’s total tax" currency={tx.currency} value={p.priorYearTax} onChange={(v) => tx.setProfile({ priorYearTax: v ?? "0" })} />
              <MoneyField label="Last year’s income after adjustments" currency={tx.currency} value={p.priorYearAgi} onChange={(v) => tx.setProfile({ priorYearAgi: v ?? "0" })} />
            </div>
            <p className="mo-none">Both are on last year’s return: “total tax” and “adjusted gross income”.{plan.data.note ? ` ${plan.data.note}` : ""}</p>
          </div>
        </Fold>
      ) : null}
      {dialog}
    </div>
  );
}

function RecordDialog({ due, period: first, onClose }: { due: Plan["due"]; period: string; onClose: () => void }) {
  const tx = useTax();
  const [period, setPeriod] = useState(first);
  const at = due.find((d) => d.period === period);
  const [amount, setAmount] = useState<string | null>(() => (at && at.status !== "paid" && num(at.suggested) ? num(at.suggested).toFixed(2) : null));
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const valid = num(amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const save = () => {
    if (!valid || busy) return;
    setBusy(true);
    void tx.recordPayment(period, num(amount), date, at?.date).then(onClose, () => setBusy(false));
  };
  const periods = due.length ? due.map((d) => ({ value: d.period, label: `${d.period}, due ${dayLabel(d.date)}` })) : ["Q1", "Q2", "Q3", "Q4"].map((q) => ({ value: q, label: q }));
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Record a payment"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save}>
            Record
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Select label="Quarter" value={period} onValueChange={(v) => v && setPeriod(v)} options={periods} />
        <div className="grid grid-cols-2 gap-3">
          <MoneyField label="Amount paid" currency={tx.currency} value={amount} onChange={setAmount} autoFocus />
          <Input label="Paid on" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
