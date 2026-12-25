/** Small pieces the Taxes tabs share: a sentence with amounts in it, "no estimate" with its way out, and the first figures. */
import { useState } from "react";
import { Button } from "@/ui/Button";
import { MoneyField } from "@/ui/MoneyField";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { num } from "../finance/shared/format";
import { checklistEvent } from "../finance/shared/checklist";
import { Quiet } from "../finance/shared/ui";
import { STATUS_LABEL, taxMoney, useTax } from "./data";
import type { Words } from "./model";

export const STATUS_OPTIONS = Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }));

/** A sentence whose amounts are money (hidden with Hide numbers). */
export function Sentence({ words, currency }: { words: Words; currency: string }) {
  const { whole } = taxMoney(currency);
  return (
    <>
      {words.map((w, i) => (typeof w === "number" ? <Sensitive key={i}>{whole(Math.round(w))}</Sensitive> : <span key={i}>{w}</span>))}
    </>
  );
}

/** The estimate could not be worked out: why, and asking again. Never an endless placeholder. */
export function Problem({ title = "The estimate couldn’t be worked out", message, onRetry }: { title?: string; message: string; onRetry: () => void }) {
  return (
    <section role="alert">
      <Quiet title={title} body={message} action={<Button variant="secondary" onClick={onRetry}>Try again</Button>} />
    </section>
  );
}

/**
 * The first figures an estimate needs. Kept here until "See my estimate", so the card does not turn into an estimate
 * of the first digit typed.
 */
export function FirstFigures({ onMore }: { onMore: () => void }) {
  const tx = useTax();
  const p = tx.profile!;
  const at = Math.max(0, p.incomes.findIndex((x) => x.kind === "wages"));
  const [status, setStatus] = useState(p.filingStatus);
  const [wages, setWages] = useState<string | null>(null);
  const [withheld, setWithheld] = useState<string | null>(num(p.withheld) ? p.withheld : null);
  const show = () => {
    const line = { kind: "wages" as const, amount: wages ?? "0" };
    tx.setProfile({ filingStatus: status, withheld: withheld ?? "0", incomes: p.incomes.some((x) => x.kind === "wages") ? p.incomes.map((x, i) => (i === at ? { ...x, ...line } : x)) : [line, ...p.incomes] });
    checklistEvent("tax.status_confirmed");
  };
  return (
    <section className="tx-start">
      <h2>Add your income to see an estimate</h2>
      <p className="mo-said">For {p.year}. A rough figure for the whole year is enough, and you can change it any time.</p>
      <form
        className="flex flex-col gap-4"
        data-tax-start=""
        onSubmit={(e) => {
          e.preventDefault();
          if (num(wages) > 0) show();
        }}
      >
        <Select label="Filing status" value={status} onValueChange={(v) => v && setStatus(v)} options={STATUS_OPTIONS} />
        <div className="grid grid-cols-2 gap-3">
          <MoneyField label="Wages before tax" currency={tx.currency} value={wages} onChange={setWages} placeholder="0" />
          <MoneyField label="Tax withheld this year" currency={tx.currency} value={withheld} onChange={setWithheld} placeholder="0" helper="From your pay slip" />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" variant="primary" size="md" disabled={!(num(wages) > 0)}>
            See my estimate
          </Button>
          <Button type="button" variant="link" size="md" onClick={onMore}>
            I have other income
          </Button>
        </div>
      </form>
    </section>
  );
}
