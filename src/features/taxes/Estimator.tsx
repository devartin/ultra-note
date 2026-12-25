/**
 * Estimator (§15.6, §16.4, calm plan E2): change my numbers, watch the answer. At the left what goes in, each part closed
 * under one line that says what is in it; a part that still needs an answer opens by itself. At the right, always in
 * sight, the figure and what it is made of, where the income lands, and a few what-ifs. Never "you owe": an estimate.
 */
import { appName } from "@/features/lifeapps/identity";
import { Plus, X } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Id, TaxEstimate, TaxInput } from "@/backend/types";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { IconButton } from "@/ui/IconButton";
import { MoneyField } from "@/ui/MoneyField";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { spring } from "@/ui/motion/tokens";
import { NumberField } from "@/ui/NumberField";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Slider } from "@/ui/Slider";
import { Switch } from "@/ui/Switch";
import { fmtPct, num, plural } from "../finance/shared/format";
import { Fold } from "../finance/shared/Fold";
import { useAsync } from "../finance/shared/hooks";
import { Quiet } from "../finance/shared/ui";
import { STATUS_LABEL, taxCurrency, taxMoney, useTax, type TaxData } from "./data";
import { bracketsWords, contributionLimit, rangeWords, withinLimits, working } from "./model";
import { Problem, Sentence, STATUS_OPTIONS } from "./parts";
import { Figure } from "../finance/shared/Figure";
import { checklistEvent } from "../finance/shared/checklist";
import { useSpoken } from "../finance/shared/spoken";

const INCOME_KINDS: { value: TaxInput["incomes"][number]["kind"]; label: string }[] = [
  { value: "wages", label: "Wages" },
  { value: "self_employment", label: "Self-employment, after costs" },
  { value: "interest", label: "Interest" },
  { value: "ordinary_dividends", label: "Ordinary dividends" },
  { value: "qualified_dividends", label: "Qualified dividends" },
  { value: "stcg", label: "Short-term gains" },
  { value: "ltcg", label: "Long-term gains" },
  { value: "retirement", label: "Retirement distributions" },
  { value: "social_security", label: "Social Security" },
  { value: "unemployment", label: "Unemployment" },
  { value: "rental", label: "Rent, after costs" },
  { value: "other", label: "Other income" },
];
const ADJ_KINDS: { value: TaxInput["adjustments"][number]["kind"]; label: string }[] = [
  { value: "ira", label: "Traditional IRA" },
  { value: "hsa", label: "HSA" },
  { value: "student_loan_interest", label: "Student loan interest" },
  { value: "se_health", label: "Self-employed health insurance" },
  { value: "other", label: "Other adjustment" },
];

export default function Estimator({ instanceId, foot }: { instanceId: Id; foot?: ReactNode }) {
  const tx = useTax();
  // "Confirm filing status" (checklist `tax.status_confirmed`): picking a status confirms it, and so does saying the
  // one already shown is right (the wizard's default needs no change to be correct).
  const statusConfirmed = useWorkspace((st) => !!st.lifeapps.find((a) => a.id === instanceId)?.checklist.find((c) => c.id === "status")?.done);
  const [confirmedHere, setConfirmedHere] = useState(false);
  const confirmStatus = () => {
    setConfirmedHere(true);
    checklistEvent("tax.status_confirmed");
  };
  const { whole: fmtWhole, compact } = taxMoney(tx.currency);
  const p = tx.profile;
  // Without income there is nothing to estimate: $0 due at 10% would read as an answer.
  const est = tx.hasIncome ? tx.estimate : undefined;
  const [scenario, setScenario] = useState<{ se: boolean; retire: boolean; retireAmt: string }>({ se: false, retire: false, retireAmt: "3000" });
  const scenarioInput = useMemo(() => {
    if (!tx.input || (!scenario.se && !scenario.retire)) return null;
    return {
      ...tx.input,
      incomes: scenario.se ? [...tx.input.incomes, { kind: "self_employment" as const, amount: "5000", source: "Scenario" }] : tx.input.incomes,
      adjustments: scenario.retire ? withinLimits([...tx.input.adjustments, { kind: "ira" as const, amount: scenario.retireAmt || "0" }], tx.input.filingStatus, tx.pack) : tx.input.adjustments,
    };
  }, [tx.input, tx.pack, scenario]);
  const alt = useAsync(() => (scenarioInput ? tx.tryOut(scenarioInput) : Promise.resolve(null)), [JSON.stringify(scenarioInput), tx.workPlan]);
  const altEst = alt.data?.estimate;
  // The contribution changes nothing at this income: say why instead of showing a saving of $0.
  const iraNoHelp = scenario.retire && num(scenario.retireAmt) > 0 && !!alt.data && alt.data.ira.entered > 0 && alt.data.ira.deductible <= tx.ira.deductible;

  // S18 income scrub: dragging the slider re-estimates live; the result rolls in scrub mode and the brackets morph.
  const [wageDelta, setWageDelta] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<TaxEstimate | null>(null);
  const reqId = useRef(0);
  useEffect(() => {
    if (!tx.input || wageDelta === 0) {
      setPreview(null);
      return;
    }
    const id = ++reqId.current;
    const incomes = tx.input.incomes.slice();
    const wi = Math.max(0, incomes.findIndex((x) => x.kind === "wages"));
    if (incomes[wi]) incomes[wi] = { ...incomes[wi], amount: Math.max(0, num(incomes[wi].amount) + wageDelta).toFixed(2) };
    tx.tryOut({ ...tx.input, incomes })
      .then((e) => id === reqId.current && setPreview(e.estimate))
      .catch(() => undefined);
  }, [wageDelta, tx.input, tx.tryOut]);
  const shownEst = preview ?? est;
  if (!p) return <Skeleton height={480} radius={10} />;
  const setIncome = (i: number, patch: Partial<TaxInput["incomes"][number]>) => tx.setProfile({ incomes: p.incomes.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const setAdj = (i: number, patch: Partial<TaxInput["adjustments"][number]>) => tx.setProfile({ adjustments: p.adjustments.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const whole = (v: number | string, opts?: { signed?: boolean }) => <Sensitive>{fmtWhole(v, opts)}</Sensitive>;
  const confirmed = statusConfirmed || confirmedHere;
  const pulledOn = p.pullPortfolio && tx.pulled.length > 0;
  const income = (tx.input?.incomes ?? []).reduce((a, x) => a + Math.round(num(x.amount) * 100), 0) / 100;
  const adjusted = (tx.input?.adjustments ?? []).filter((x) => num(x.amount) > 0);
  const paid = num(tx.input?.estimatedPaid ?? p.estimatedPaid);
  const hasWages = p.incomes.some((x) => x.kind === "wages" && num(x.amount) > 0);
  const noWithheld = hasWages && num(p.withheld) <= 0;
  const itemised = est?.deduction.kind === "itemized";
  return (
    <div className="tx-est">
      <div className="tx-form-col">
        <Fold key={`you:${confirmed}`} scope={instanceId} name="tax:you" title="You" initial={!confirmed} summary={`${STATUS_LABEL[p.filingStatus] ?? p.filingStatus}, ${p.dependents ? plural(p.dependents, "dependent") : "no dependents"}`}>
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Filing status"
              value={p.filingStatus}
              onValueChange={(v) => {
                tx.setProfile({ filingStatus: v });
                confirmStatus();
              }}
              options={STATUS_OPTIONS}
            />
            <NumberField label="Dependents under 17" value={p.dependents} onChange={(v) => tx.setProfile({ dependents: Math.max(0, Math.round(v ?? 0)) })} min={0} max={12} />
          </div>
          {!confirmed ? (
            <p className="mo-none tx-ask">
              Is {STATUS_LABEL[p.filingStatus] ?? p.filingStatus} right for {p.year}?{" "}
              <Button size="sm" variant="secondary" onClick={confirmStatus}>
                Yes
              </Button>
            </p>
          ) : null}
        </Fold>

        <Fold scope={instanceId} name="tax:income" title="Income" initial summary={income > 0 ? <>{whole(income)} for the year</> : "For the whole year"}>
          <div className="tx-lines">
            {p.incomes.map((x, i) => (
              <div key={i} className="tx-line">
                <Select size="sm" value={x.kind} onValueChange={(v) => setIncome(i, { kind: v })} options={INCOME_KINDS} className="flex-1" aria-label="Kind of income" />
                {p.incomes.some((y) => y.source) ? <span className="tx-source" title={x.source}>{x.source ? `from ${x.source.split(" · ")[0]}` : null}</span> : null}
                <MoneyField size="sm" currency={tx.currency} value={x.amount} onChange={(v) => setIncome(i, { amount: v ?? "0" })} wrapperClassName="w-[128px]" aria-label="Amount" />
                <IconButton icon={X} size="sm" label="Remove this income" className="mo-quietkey" onClick={() => tx.setProfile({ incomes: p.incomes.filter((_, j) => j !== i) })} />
              </div>
            ))}
          </div>
          <Button size="sm" variant="link" icon={Plus} onClick={() => tx.setProfile({ incomes: [...p.incomes, { kind: "other", amount: "0" }] })}>
            Add income
          </Button>
          <LoggedCostsRow tx={tx} />
          {tx.pulled.length ? (
            <div className="tx-pulled">
              <Switch size="sm" checked={p.pullPortfolio} onCheckedChange={(v) => tx.setProfile({ pullPortfolio: v })} label={<>Include figures from {appName("portfolio")}</>} />
              {pulledOn ? tx.pulled.map((x) => <LinkedRow key={x.label} label={x.label} note={x.source.replace(/^.*? · /, "")} value={fmtWhole(x.amount, { signed: x.amount < 0 })} />) : null}
            </div>
          ) : null}
        </Fold>

        <Fold scope={instanceId} name="tax:off" title="Taken off your income" summary={adjusted.length ? <>{whole(adjusted.reduce((a, x) => a + num(x.amount), 0))} for {adjusted.map((x) => ADJ_KINDS.find((k) => k.value === x.kind)?.label ?? "other").join(", ")}</> : "Nothing yet"}>
          <div className="tx-lines">
            {p.adjustments.map((x, i) => (
              <div key={i} className="tx-line">
                <Select size="sm" value={x.kind} onValueChange={(v) => setAdj(i, { kind: v })} options={ADJ_KINDS} className="flex-1" aria-label="What it is" />
                <MoneyField size="sm" currency={tx.currency} value={x.amount} onChange={(v) => setAdj(i, { amount: v ?? "0" })} wrapperClassName="w-[128px]" aria-label="Amount" />
                <IconButton icon={X} size="sm" label="Remove this line" className="mo-quietkey" onClick={() => tx.setProfile({ adjustments: p.adjustments.filter((_, j) => j !== i) })} />
                {overLimit(x.kind, x.amount, tx) ? <span className="tx-limit">{limitText(x.kind, tx)} The rest doesn’t count.</span> : null}
              </div>
            ))}
          </div>
          <Button size="sm" variant="link" icon={Plus} onClick={() => tx.setProfile({ adjustments: [...p.adjustments, { kind: "ira", amount: "0" }] })}>
            Add a line
          </Button>
          <LoggedContributions tx={tx} />
        </Fold>

        <Fold key={`paid:${noWithheld}`} scope={instanceId} name="tax:paid" title="Already paid" initial={noWithheld} summary={num(p.withheld) > 0 || paid > 0 ? <>{num(p.withheld) > 0 ? <>{whole(p.withheld)} withheld</> : null}{num(p.withheld) > 0 && paid > 0 ? ", " : null}{paid > 0 ? <>{whole(paid)} in payments</> : null}</> : "Nothing yet"}>
          <div className="grid grid-cols-2 gap-3">
            <MoneyField label="Withheld from your pay, whole year" currency={tx.currency} value={p.withheld} onChange={(v) => tx.setProfile({ withheld: v ?? "0" })} />
            <MoneyField label="Payments you made" currency={tx.currency} value={tx.input?.estimatedPaid ?? p.estimatedPaid} onChange={(v) => tx.setProfile({ estimatedPaid: v ?? "0" })} helper="Counted from Payments" readOnly />
          </div>
        </Fold>

        <Fold scope={instanceId} name="tax:ded" title="Deductions" summary={est ? <>{itemised ? "Itemised" : "Standard"}, {whole(est.deduction.amount)}</> : "Standard"}>
          <Segmented className="fh-seg-wrap" value={p.deductions} onValueChange={(v) => tx.setProfile({ deductions: v })} options={[{ value: "auto", label: "Use the larger" }, { value: "standard", label: "Standard" }, { value: "itemized", label: "Itemise" }]} aria-label="Deductions" />
          {est ? (
            <p className="mo-none">
              {itemised && num(est.deduction.amount) < num(est.deduction.standardWouldBe) ? (
                <>Itemising takes off {whole(num(est.deduction.standardWouldBe) - num(est.deduction.amount))} less than the standard deduction this year.</>
              ) : itemised ? (
                <>The standard deduction would be {whole(est.deduction.standardWouldBe)}.</>
              ) : (
                <>
                  {num(est.deduction.amount) > num(est.deduction.standardWouldBe) + 0.5 ? <>{whole(est.deduction.standardWouldBe)}, and {whole(num(est.deduction.amount) - num(est.deduction.standardWouldBe))} of cash gifts on top. </> : null}
                  {est.deduction.itemizedWouldBe !== undefined ? <>If you itemised: {whole(est.deduction.itemizedWouldBe)}.</> : null}
                </>
              )}
            </p>
          ) : null}
        </Fold>
      </div>

      <div className="tx-answer">
        {tx.input && !tx.hasIncome ? (
          <section role="status">
            <Quiet title="Enter your income to see your estimate" body="Type your wages for the whole year. A rough figure is enough to start with." />
          </section>
        ) : tx.problem ? (
          <Problem message={tx.problem} onRetry={tx.retry} />
        ) : (
          <Result est={shownEst ?? undefined} loading={!est} unsure={p.unsure} scrubbing={dragging} live={dragging || preview !== null} />
        )}
        {foot}
        {est && tx.logged.costs.income > 0 ? <p className="mo-none">You may qualify for a 20% business income deduction, which is not included. Your tax could be lower.</p> : null}
        {est ? <Switch size="sm" checked={p.unsure} onCheckedChange={(v) => tx.setProfile({ unsure: v })} label="Not sure of a number? Show a range" /> : null}
        {shownEst && num(shownEst.taxable) > 0 ? <Brackets est={shownEst} scrubbing={dragging} /> : null}
        {!est ? null : (
          <Section title="What if">
            <div className="flex items-baseline justify-between gap-3">
              <span>If your wages change by</span>
              <span className="tabular font-medium" data-sensitive="">
                <RollingNumber value={wageDelta} format={(n) => (Math.round(n) === 0 ? fmtWhole(0) : fmtWhole(Math.round(n), { signed: true }))} scrubbing={dragging} countUp={false} sensitive />
              </span>
            </div>
            <div className="mt-3" onPointerUp={() => setDragging(false)} onBlur={() => setDragging(false)}>
              <Slider
                value={[wageDelta]}
                min={-30000}
                max={30000}
                step={500}
                onValueChange={(v) => {
                  setDragging(true);
                  setWageDelta(v[0]);
                }}
                onValueCommit={() => setDragging(false)}
                formatValue={(n) => fmtWhole(n, { signed: true })}
                aria-label="Change in wages"
              />
            </div>
            <div className="tx-ends">
              <span>{compact(-30000)}</span>
              {wageDelta !== 0 ? (
                <button type="button" className="mo-inline" onClick={() => setWageDelta(0)}>
                  Back to your figures
                </button>
              ) : null}
              <span>{compact(30000, true)}</span>
            </div>
            <Fold scope={instanceId} name="tax:more" title="More what-ifs" className="tx-more">
              <div className="flex flex-col gap-3">
                <Switch size="sm" checked={scenario.se} onCheckedChange={(v) => setScenario((s) => ({ ...s, se: v }))} label={`${fmtWhole(5000)} more from self-employment`} />
                <div className="flex items-center gap-3">
                  <Switch size="sm" checked={scenario.retire} onCheckedChange={(v) => setScenario((s) => ({ ...s, retire: v }))} label="Pay into a traditional IRA" className="flex-1" />
                  <MoneyField size="sm" currency={tx.currency} value={scenario.retireAmt} onChange={(v) => setScenario((s) => ({ ...s, retireAmt: v ?? "0" }))} wrapperClassName="w-[120px]" aria-label="Contribution" />
                </div>
                {scenario.retire ? (
                  <div className="tx-ira">
                    {tx.pack?.limits ? <Checkbox checked={tx.workPlan} onCheckedChange={(v) => tx.setProfile({ workPlan: !!v })} label="I have a retirement plan at work" description="A 401(k) or similar. Above a certain income, a traditional IRA then no longer lowers your tax." /> : null}
                    {limitText("ira", tx) ? <p className="mo-none">{limitText("ira", tx)}</p> : null}
                    {iraNoHelp ? <p className="mo-said">{alt.data!.ira.deductible === 0 ? "At your income a traditional IRA would not lower this year’s tax." : "You already count the most an IRA can take off this year."}</p> : null}
                  </div>
                ) : null}
                {altEst && !(iraNoHelp && !scenario.se) ? (
                  <p className="mo-said">
                    With these changes your tax would be {whole(Math.abs(Math.round(num(altEst.totalTax) - num(est.totalTax))))} {num(altEst.totalTax) >= num(est.totalTax) ? "more" : "less"}: {num(altEst.balance) >= 0 ? <>{whole(num(altEst.balance))} due</> : <>a refund of {whole(-num(altEst.balance))}</>}.
                  </p>
                ) : null}
              </div>
            </Fold>
          </Section>
        )}
      </div>
    </div>
  );
}

/** "Limit $7,500, or $8,600 from age 50." for a kind with a yearly limit, else null. */
function limitText(kind: string, tx: TaxData): string | null {
  const l = tx.pack?.limits;
  if (!l || !tx.profile) return null;
  const { whole } = taxMoney(tx.currency);
  const each = tx.profile.filingStatus === "mfj" ? " each" : "";
  if (kind === "ira") return `Limit ${whole(l.ira)}${each}, or ${whole(num(l.ira) + num(l.iraCatchUp))} from age 50.`;
  if (kind === "hsa") return `Limit ${whole(l.hsaSelf)} for yourself or ${whole(l.hsaFamily)} for a family, and ${whole(l.hsaCatchUp)} more from age 55.`;
  return null;
}

function overLimit(kind: string, amount: string, tx: TaxData): boolean {
  const limit = contributionLimit(kind, tx.profile?.filingStatus ?? "single", tx.pack);
  return limit !== null && num(amount) > limit;
}

/** HSA and IRA contributions logged in Deductions, and whether the estimate counts them. */
function LoggedContributions({ tx }: { tx: TaxData }) {
  const { whole } = taxMoney(tx.currency);
  const rows = ([["hsa", "HSA contributions"], ["ira", "IRA contributions"]] as const).filter(([k]) => tx.logged[k].logged > 0);
  if (!rows.length) return null;
  return (
    <div className="tx-pulled flex flex-col gap-1" data-tax-logged="">
      {rows.map(([k, label]) => {
        const x = tx.logged[k];
        const limit = contributionLimit(k, tx.profile!.filingStatus, tx.pack);
        const note =
          x.used === 0
            ? "Not added again: the amount typed above is used"
            : k === "ira" && tx.ira.deductible < tx.ira.entered
              ? tx.ira.deductible === 0
                ? "Not deductible at your income with a retirement plan at work"
                : `Deductible in part at your income: ${whole(tx.ira.deductible)}`
              : limit !== null && x.used > limit
                ? `Counted up to the limit. ${limitText(k, tx)}`
                : "From Deductions";
        return <LinkedRow key={k} label={label} note={note} value={whole(x.logged)} off={x.used === 0} />;
      })}
    </div>
  );
}

/** Business and home-office costs logged in Deductions, taken off the self-employment figure when that is before costs. */
function LoggedCostsRow({ tx }: { tx: TaxData }) {
  const { whole } = taxMoney(tx.currency);
  const { costs } = tx.logged;
  if (costs.logged <= 0) return null;
  return (
    <div className="tx-pulled" data-tax-costs="">
      {costs.income > 0 ? (
        <>
          <Switch size="sm" checked={!!tx.profile?.costsFromLog} onCheckedChange={(v) => tx.setProfile({ costsFromLog: v })} label={<>My self-employment figure is before costs: take off the <Sensitive>{whole(costs.logged)}</Sensitive> I logged</>} />
          {costs.used > 0 ? <div className="mt-2"><LinkedRow label="Costs you logged" note={costs.used < costs.logged ? "Business and home office, up to your self-employment income" : "Business and home office, from Deductions"} value={whole(-costs.used, { signed: true })} /></div> : null}
        </>
      ) : (
        <p className="mo-none">The <Sensitive>{whole(costs.logged)}</Sensitive> of business costs you logged count only against self-employment income.</p>
      )}
    </div>
  );
}

function LinkedRow({ label, note, value, off }: { label: string; note: string; value: string; off?: boolean }) {
  return (
    <div className="tx-linked" data-off={off ? "" : undefined}>
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        <span className="block mo-note">{note}</span>
      </span>
      <span className="tabular">
        <Sensitive>{value}</Sensitive>
      </span>
    </div>
  );
}

/**
 * The estimate figure. It is set as plain text on arrival and on every refetch; it rolls only while the wage slider
 * is being scrubbed (`live`), where the movement is the point.
 */
export function Result({ est, loading, unsure, scrubbing, live, said, action }: { est: TaxEstimate | undefined; loading?: boolean; unsure?: boolean; scrubbing?: boolean; live?: boolean; /** The hub's sentence, over the figure. */ said?: ReactNode; action?: ReactNode }) {
  const { whole: fmtWhole } = taxMoney(taxCurrency(est));
  if (loading || !est) return <Skeleton height={140} radius={10} />;
  const bal = num(est.balance);
  const refund = bal < 0;
  const whole = (v: number | string) => <Sensitive>{fmtWhole(v)}</Sensitive>;
  const withheld = num(est.withheld);
  const paid = num(est.estimatedPaid);
  return (
    <section className="tx-result mo-stand" data-refund={refund ? "" : undefined}>
      {said ? (
        <p className="tx-said">
          {said} {action}
        </p>
      ) : null}
      <p className="mo-label tx-status">{refund ? "Estimated refund" : "Estimated balance due"}</p>
      <div className="mo-figure md-when tx-big">
        {est.range || unsure ? <span className="tx-approx">about</span> : null}
        {/* The figure discloses its own working (N-MO3): from income to balance, with the two rates at the end. */}
        <Figure id="tax.due" block inputs={taxWorking(est)}>
          {live ? <RollingNumber value={Math.abs(Math.round(bal))} format={(n) => fmtWhole(n)} scrubbing={scrubbing} sensitive countUp={false} /> : whole(Math.abs(Math.round(bal)))}
        </Figure>
      </div>
      <p className="mo-said">
        {whole(est.totalTax)} tax{withheld > 0.5 ? <>, less {whole(withheld)} withheld</> : null}{paid > 0.5 ? <>{withheld > 0.5 ? " and" : ", less"} {whole(paid)} already paid</> : null}.
      </p>
      {est.range ? (
        <p className="mo-said">
          <Sentence words={rangeWords(num(est.range.low), num(est.range.high))} currency={taxCurrency(est)} />.
        </p>
      ) : null}
    </section>
  );
}

/** The working behind the estimate, as popover rows (replaces the old "Show math" toggle). */
function taxWorking(est: TaxEstimate) {
  const { whole } = taxMoney(taxCurrency(est));
  return [
    ...working(est).map((r) => ({ label: r.label, value: whole(Math.round(r.value)) })),
    { label: "Of your income, overall", value: fmtPct(est.effectiveRate, 1), sensitive: false },
    { label: "On the next dollar", value: fmtPct(est.marginalRate, 0), sensitive: false },
  ];
}

/** Ordinary-income brackets as a staircase: segment width = bracket span, fill = income taxed there. */
export function Brackets({ est, scrubbing }: { est: TaxEstimate; scrubbing?: boolean }) {
  const { whole: fmtWhole, compact } = taxMoney(taxCurrency(est));
  const say = useSpoken();
  // Compact labels keep the tax figure inside narrow (low-bracket) segments.
  const fmtCompactTax = (n: number) => compact(n);
  const fmtCompactK = (n: number) => compact(n >= 1000 ? Math.round(n / 1000) * 1000 : Math.round(n));
  const taxable = num(est.taxable);
  const pref = num(est.preferentialTax) > 0;
  const bands = est.brackets.filter((b, i) => num(b.taxed) > 0 || i === 0 || num(b.from) <= taxable * 1.25);
  const lastShown = bands[bands.length - 1];
  const cap = Math.max(taxable * 1.15, lastShown?.to ? num(lastShown.to) : taxable * 1.3);
  const span = (b: TaxEstimate["brackets"][number]) => (b.to === null ? cap : Math.min(num(b.to), cap)) - num(b.from);
  const total = bands.reduce((a, b) => a + Math.max(0, span(b)), 0) || 1;
  const ordinaryTaxable = bands.reduce((a, b) => a + num(b.taxed), 0);
  return (
    <Section title="Where your income lands">
      <div className="tx-brackets" role="img" aria-label={`Taxable income of ${say(fmtWhole(taxable))} reaches the ${fmtPct(est.marginalRate, 0)} bracket`}>
        {bands.map((b, i) => {
          const w = (Math.max(0, span(b)) / total) * 100;
          const fill = span(b) > 0 ? Math.min(1, num(b.taxed) / span(b)) : 0;
          const rate = Number(b.rate);
          return (
            <div key={i} className="tx-br" style={{ flex: `${w} 1 0%` }}>
              <span className="tx-br-rate" data-active={num(b.taxed) > 0 ? "" : undefined}>{Math.round(rate * 100)}%</span>
              <div className="tx-br-bar" style={{ height: 14 + rate * 120 }}>
                <m.i initial={false} animate={{ scaleX: fill }} transition={scrubbing ? spring.glide : { duration: 0.24, ease: [0.2, 0, 0, 1] }} style={{ ["--a" as string]: Math.min(1, 0.35 + rate * 1.6) }} data-full={fill >= 0.999 ? "" : undefined} />
              </div>
              <span className="tx-br-range tabular">{fmtCompactK(num(b.from))}</span>
              {num(b.taxed) > 0 ? (
                <span className="tx-br-taxed tabular">
                  <Sensitive>{w < 18 ? fmtCompactTax(num(b.taxed) * rate) : fmtWhole(num(b.taxed) * rate)}</Sensitive>{w < 18 ? "" : " tax"}
                </span>
              ) : (
                <span className="tx-br-taxed" />
              )}
            </div>
          );
        })}
      </div>
      <p className="mo-none">
        The next dollar is taxed at {fmtPct(est.marginalRate, 0)}; overall you pay {fmtPct(est.effectiveRate, 0)}. <Sensitive>{fmtWhole(ordinaryTaxable)}</Sensitive> of your income is taxed, {bracketsWords(bands.filter((b) => num(b.taxed) > 0).length)}{pref ? "; long-term gains and qualified dividends come on top, at lower rates" : ""}.
      </p>
    </Section>
  );
}
