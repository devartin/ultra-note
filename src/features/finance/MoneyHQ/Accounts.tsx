/**
 * Accounts (§16.2, calm plan of Money C4): "what do I have, what do I owe?". One figure and its sentence, then the
 * accounts by kind, one line each, with at most one note and only when it asks for something. A row opens in place for
 * the rest (90 days, cleared balance, last check, limit, interest) and stays open. Balances come from the transactions;
 * investment accounts are valued by Investments when it is installed (§16.8). Net worth over time is a closed section at
 * the foot.
 */
import { appName } from "@/features/lifeapps/identity";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Sparkline } from "@/charts/Sparkline";
import { navigate } from "@/app/router";
import { useWorkspace } from "@/stores/workspace";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { Caret, Collapse } from "@/ui/Disclosure";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { dayLabel, daysBetween, fmtMoney, fmtPct, fmtWhole, num, toMoney, todayIso } from "../shared/format";
import { Figure } from "../shared/Figure";
import { Fold, useRememberedAll } from "../shared/Fold";
import { baseCurrency } from "../shared/currency";
import { ACCOUNT_TYPE_LABEL, DEBT_TYPES, needsBalance, sumCents, useLedgerCtx, type Account } from "./ledger";
import { useMoney, useMoneyAction } from "./MoneyHQ";
import { AskBalance, netWorthInputs } from "./Overview";
import { HeroMoney } from "./widgets";

const NetWorth = lazy(() => import("./NetWorth"));
const ReconcileDialog = lazy(() => import("./ReconcileDialog"));
const AddAccount = lazy(() => import("./AddAccount"));

const GROUPS: { key: string; title: string; types: string[] }[] = [
  { key: "cash", title: "Cash", types: ["checking", "savings", "cash"] },
  { key: "credit", title: "Credit cards", types: ["credit_card"] },
  { key: "loans", title: "Loans", types: ["student_loan", "auto_loan", "mortgage", "personal_loan", "other_liability"] },
  { key: "invest", title: "Investments and other assets", types: ["investment", "other_asset"] },
];
/** An account checked this long ago is worth checking again. Only for accounts checked before: nobody is nagged about a word they never met. */
const CHECK_AGAIN_DAYS = 35;

export default function Accounts() {
  const l = useLedgerCtx();
  const { reloadOverview, overview, instanceId, go } = useMoney();
  const pfInstance = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "portfolio")?.id);
  const [reconciling, setReconciling] = useState<Account | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [isOpen, setOpen] = useRememberedAll(instanceId);
  const history = useRef<HTMLDivElement>(null);
  const [toHistory, setToHistory] = useState(0);
  useMoneyAction((a) => {
    if (a.do === "addAccount") setAdding(true);
    else if (a.do === "networth") {
      setOpen("networth", true);
      setToHistory((n) => n + 1);
    } else if (a.do === "reconcile") {
      if (l.loading) return false;
      const open = l.accounts.filter((x) => !x.closed);
      setReconciling(open.find((x) => x.id === a.accountId) ?? open.find((x) => x.type === "checking") ?? open[0] ?? null);
    } else return false;
    return true;
  });
  useEffect(() => {
    if (toHistory) history.current?.scrollIntoView({ block: "start" });
  }, [toHistory]);
  const closed = l.accounts.filter((a) => a.closed);
  // One source of truth: the headline is the backend's net worth (`finance_overview`), never re-derived here. Investment
  // accounts are replaced by Investments' market value when the backend counted it (`investments`), shown once on the
  // first open investment account: the same rule the backend applies (see FinanceOverview.netWorth).
  const pfValue = overview?.investments ? num(overview.investments.amount) : null;
  const firstInvestment = l.accounts.find((a) => a.type === "investment" && !a.closed)?.id;
  const valueOf = (a: Account): number | null => (a.type === "investment" && pfValue !== null ? (a.id === firstInvestment ? pfValue : null) : a.balance);
  // Foreign-currency accounts are not in net worth (no FX conversion yet): say so rather than drop them silently.
  const base = overview?.netWorth.currency ?? baseCurrency();
  const foreign = l.accounts.filter((a) => !a.closed && a.currency && a.currency !== base);
  const foreignNote = foreign.length ? `Not in net worth: ${foreign.map((a) => `${a.name} ${fmtMoney(a.balance, a.currency)}`).join(", ")}.` : undefined;
  const moved = overview ? num(overview.netWorthDelta30d.amount) : 0;
  const unknown = l.accounts.filter(needsBalance);
  const whole = (v: string | number) => <Sensitive>{fmtWhole(v, { currency: base })}</Sensitive>;
  const invest = pfInstance ? () => navigate({ t: "app", instanceId: pfInstance }) : undefined;
  return (
    <div className="mb">
      <section className="mo-stand">
        <p className="mo-label">Net worth</p>
        {overview && unknown.length ? (
          <AskBalance unknown={unknown} />
        ) : overview ? (
          <>
            <div className="mo-figure">
              <Figure id="networth" block inputs={netWorthInputs(overview)} note={foreignNote}>
                <HeroMoney value={num(overview.netWorth.amount)} currency={base} />
              </Figure>
            </div>
            <p className="mo-said">
              You own <Figure id="assets">{whole(overview.assets.amount)}</Figure>
              {num(overview.liabilities.amount) > 0.004 ? (
                <>
                  {" "}
                  and owe <Figure id="debts">{whole(overview.liabilities.amount)}</Figure>
                </>
              ) : (
                " and owe nothing"
              )}
              .
              {Math.abs(moved) >= 1 ? (
                <>
                  {" "}
                  {moved > 0 ? "Up" : "Down"} <Figure id="networth.30d">{whole(Math.abs(moved))}</Figure> in 30 days.
                </>
              ) : null}
            </p>
            {foreignNote ? <p className="mo-none">{foreignNote}</p> : null}
            {overview.investmentsLeftOut ? (
              <p className="mo-none">
                {appName("portfolio")} isn’t counted: it’s in {overview.investmentsLeftOut} and {appName("money-hq")} is in {base}.
              </p>
            ) : null}
          </>
        ) : (
          <Skeleton width={220} height={36} radius={6} />
        )}
      </section>
      {l.loading ? (
        <Skeleton height={320} radius={10} />
      ) : !l.accounts.length ? (
        <p className="mo-none">Add the accounts, cards and loans you want to keep an eye on.</p>
      ) : (
        <div className="ma">
          {GROUPS.map((g) => {
            const list = l.accounts.filter((a) => g.types.includes(a.type) && !a.closed);
            if (!list.length) return null;
            return (
              <section key={g.key}>
                <GroupHead title={g.title} total={list.length > 1 && !list.some(needsBalance) ? sumCents(list.map((a) => valueOf(a) ?? 0)) : null} currency={base} action={g.key === "loans" ? <Button variant="link" size="sm" onClick={() => go("debt")}>Payoff plan</Button> : undefined} />
                <ul className="mo-list">
                  {list.map((a) => (
                    <AccountRow
                      key={a.id}
                      a={a}
                      base={base}
                      value={valueOf(a)}
                      viaInvestments={a.type === "investment" && pfValue !== null}
                      onInvest={invest}
                      open={isOpen(`acct:${a.id}`)}
                      onOpen={(o) => setOpen(`acct:${a.id}`, o)}
                      onReconcile={() => setReconciling(a)}
                      onEdit={() => setEditing(a)}
                      onSee={() => go("transactions", { accountId: a.id })}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          {pfValue !== null && !firstInvestment ? (
            // Investments counts in net worth even without an investment account in Money: show where it went.
            <section>
              <GroupHead title="Investments" total={null} currency={base} />
              <ul className="mo-list">
                <li>
                  <button type="button" className="ma-row" onClick={invest}>
                    <span className="mo-who">{appName("portfolio")}</span>
                    <span className="ma-note">Valued in {appName("portfolio")}</span>
                    <Amount value={toMoney(pfValue, base)} className="mo-amt" align="end" />
                  </button>
                </li>
              </ul>
            </section>
          ) : null}
        </div>
      )}
      <div className="mo-folds" ref={history} id="networth">
        {/* Its line would be the sum of the rows, not what anybody had. */}
        {unknown.length ? null : (
          <Fold scope={instanceId} name="networth" title="Net worth history">
            <Suspense fallback={<Skeleton height={320} radius={10} />}>
              <NetWorth />
            </Suspense>
          </Fold>
        )}
        {closed.length ? (
          <Fold scope={instanceId} name="closed" title="Closed accounts" summary={closed.length}>
            <ul className="mo-list">
              {closed.map((a) => (
                <li key={a.id}>
                  <button type="button" className="ma-row" onClick={() => setEditing(a)} aria-label={`Edit ${a.name}`}>
                    <span className="mo-who">{a.name}</span>
                    <Amount value={toMoney(a.balance, a.currency || base)} className="mo-amt" align="end" />
                  </button>
                </li>
              ))}
            </ul>
          </Fold>
        ) : null}
      </div>
      {adding || editing ? (
        <Suspense fallback={null}>
          <AddAccount key={editing?.id ?? "new"} instanceId={instanceId} account={editing ?? undefined} onClose={() => { setAdding(false); setEditing(null); }} onCreated={() => { l.reload(); reloadOverview(); }} />
        </Suspense>
      ) : null}
      {reconciling ? (
        <Suspense fallback={null}>
          <ReconcileDialog
            account={reconciling}
            onClose={() => setReconciling(null)}
            onDone={() => {
              setReconciling(null);
              l.reload();
              reloadOverview();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

/** A kind of account and what it adds up to, over the amounts below it (null: there is only one, which says it). */
function GroupHead({ title, total, currency, action }: { title: string; total: number | null; currency: string; action?: ReactNode }) {
  return (
    <div className="ma-head">
      <h2 className="t-section">{title}</h2>
      {action}
      {total === null ? null : <Amount value={toMoney(total, currency)} className="ma-sum" align="end" />}
    </div>
  );
}

/** The one thing worth saying about an account, if any. */
function noteOf(a: Account): string | null {
  const days = a.reconciled ? daysBetween(a.reconciled, todayIso()) : 0;
  if (days > CHECK_AGAIN_DAYS) return `Not checked against your bank for ${days} days`;
  const used = a.type === "credit_card" && a.limit ? Math.max(0, -a.balance) / a.limit : 0;
  if (used > 0.3) return `${fmtPct(used, 0)} of its limit used`;
  if (!a.onBudget && ["checking", "savings", "cash", "credit_card"].includes(a.type)) return "Not in the budget";
  return null;
}

function AccountRow({ a, base, value, viaInvestments, onInvest, open, onOpen, onReconcile, onEdit, onSee }: { a: Account; base: string; value: number | null; viaInvestments: boolean; onInvest?: () => void; open: boolean; onOpen: (o: boolean) => void; onReconcile: () => void; onEdit: () => void; onSee: () => void }) {
  const cur = a.currency || base;
  const debt = DEBT_TYPES.has(a.type);
  const used = a.type === "credit_card" && a.limit ? Math.max(0, -a.balance) / a.limit : null;
  const pending = Math.round((a.balance - a.cleared) * 100) / 100;
  const checked = a.reconciled ? daysBetween(a.reconciled, todayIso()) : null;
  const note = viaInvestments ? null : noteOf(a);
  const ask = needsBalance(a);
  return (
    <li className="ma-item" data-open={open ? "" : undefined}>
      <div className="ma-row">
        <button type="button" className="ma-key" aria-expanded={open} onClick={() => onOpen(!open)}>
          <span className="mo-who mo-named">
            <span className="truncate">{a.name}</span>
            {a.institution ? <span className="ma-bank truncate">{a.institution}</span> : null}
            <Caret open={open} />
          </span>
        </button>
        {ask ? (
          <Button size="sm" variant="secondary" onClick={onEdit}>
            Set balance
          </Button>
        ) : viaInvestments ? (
          <Button size="sm" variant="link" onClick={onInvest}>
            Valued in {appName("portfolio")}
          </Button>
        ) : (
          <>
            {a.onBudget ? (
              <Button size="sm" variant="link" className="ma-check" onClick={onReconcile} title="Check this account against your bank statement">
                Reconcile
              </Button>
            ) : null}
            {note ? <span className="ma-note">{note}</span> : null}
          </>
        )}
        {ask ? null : value === null ? <span className="ma-note">Counted above</span> : <Amount value={toMoney(value, cur)} className="mo-amt" align="end" />}
      </div>
      <Collapse open={open}>
        {open ? (
          <div className="ma-more">
            <dl>
              <div>
                <dt>Kind</dt>
                <dd>{ACCOUNT_TYPE_LABEL[a.type] ?? "Account"}</dd>
              </div>
              {!viaInvestments && !debt ? (
                <div>
                  <dt>Cleared at the bank</dt>
                  <dd>
                    <Figure id="acct.cleared" inputs={[{ label: "Balance", value: fmtMoney(a.balance, cur) }, { label: "Not cleared yet", value: fmtMoney(pending, cur) }]}>
                      <Sensitive>{fmtMoney(a.cleared, cur)}</Sensitive>
                    </Figure>
                  </dd>
                </div>
              ) : null}
              {!viaInvestments && a.type === "credit_card" ? (
                <div>
                  <dt>Cleared at the bank</dt>
                  <dd>
                    <Figure id="acct.cleared" inputs={[{ label: "Balance", value: fmtMoney(a.balance, cur) }, { label: "Not cleared yet", value: fmtMoney(pending, cur) }]}>
                      <Sensitive>{fmtMoney(a.cleared, cur)}</Sensitive>
                    </Figure>
                  </dd>
                </div>
              ) : null}
              {a.onBudget && !viaInvestments ? (
                <div>
                  <dt>Last checked</dt>
                  <dd>
                    <Figure id="acct.reconciled" inputs={a.reconciled ? [{ label: "Checked on", value: dayLabel(a.reconciled, true), sensitive: false }] : undefined}>
                      {checked === null ? "Not yet" : checked === 0 ? "Today" : checked === 1 ? "Yesterday" : `${checked} days ago`}
                    </Figure>
                  </dd>
                </div>
              ) : null}
              {used !== null ? (
                <div>
                  <dt>Limit used</dt>
                  <dd>
                    {fmtPct(used, 0)} of <Sensitive>{fmtWhole(a.limit ?? 0, { currency: cur })}</Sensitive>
                  </dd>
                </div>
              ) : null}
              {a.apr !== null ? (
                <div>
                  <dt>Interest a year</dt>
                  <dd>{fmtPct(a.apr / 100, 2)}</dd>
                </div>
              ) : null}
              {debt && a.minPayment ? (
                <div>
                  <dt>Minimum payment</dt>
                  <dd>
                    <Sensitive>{fmtMoney(a.minPayment, cur)}</Sensitive> a month
                  </dd>
                </div>
              ) : null}
            </dl>
            {!viaInvestments && a.history.length > 1 ? (
              <figure className="ma-spark">
                <Sparkline data={a.history} height={40} color="ink" aria-label={`${a.name} balance, last 90 days`} />
                <figcaption>Last 90 days</figcaption>
              </figure>
            ) : null}
            <div className="ma-keys">
              {a.onBudget && !viaInvestments ? (
                <Button size="sm" variant="secondary" onClick={onReconcile}>
                  Reconcile
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={onSee}>
                See transactions
              </Button>
              <Button size="sm" variant="secondary" onClick={onEdit}>
                Edit account
              </Button>
            </div>
          </div>
        ) : null}
      </Collapse>
    </li>
  );
}
