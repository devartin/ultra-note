/**
 * Taxes (§16.4, calm plan E): what will I owe, and what is next? One sentence, one figure with its working one click away,
 * and a short list of what needs you. Then the Estimator, Payments, Documents and Deductions. The key in the band follows the
 * tab. Copy never says "you owe": every figure is an estimate, and one quiet line on every tab says so.
 */
import { AppMenuFor } from "@/features/lifeapps/AppMenuFor";
import { appName } from "@/features/lifeapps/identity";
import { MoreHorizontal, Plus } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { navigate } from "@/app/router";
import { useUi } from "@/stores/ui";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { MadeMenu } from "@/ui/lists/MadeMenu";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { MoneyField } from "@/ui/MoneyField";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import type { TabItem } from "@/ui/Tabs";
import "../finance/shared/finance.css";
import "../finance/MoneyHQ/money.css";
import { dayLabel, num, plural, todayIso } from "../finance/shared/format";
import { Fold, useRemembered } from "../finance/shared/Fold";
import { Disclaimer, HubPage, Quiet } from "../finance/shared/ui";
import { DOC_FLOW, DOC_LABEL, TaxCtx, dueAtFilingText, taxMoney, useTax, useTaxData, type DocRow, type TaxData } from "./data";
import { LEFT_OUT, borrowedRules, documentCount, isPriorReturn, itemiseReasons, yearChoices } from "./model";
import { FirstFigures, Problem, Sentence } from "./parts";
import { Figure } from "../finance/shared/Figure";
import { itemisedComparison, noPaymentNeeded, safeHarbourKnown } from "../finance/shared/definitions";
import Estimator, { Result } from "./Estimator";
import QuarterlyPlan, { useQuarterly } from "./QuarterlyPlan";
import { taxRequest, type TaxAction } from "./request";
import { isLateDoc, nextSteps, taxSentence } from "./sentence";
import "./taxes.css";
import { RouteSkeleton } from "@/features/shell/RouteSkeleton";

/** Outside the US (r1-apps-r4#2): loaded only for the Generic organizer, so the US hub's chunk does not carry it. */
const TaxOrganizer = lazy(() => import("@/features/lifeapps/apps/TaxOrganizer"));

export interface TaxHubProps {
  instanceId: Id;
  tab?: string;
}

type TTab = "overview" | "estimator" | "quarterly" | "documents" | "deductions";
const TABS: TTab[] = ["overview", "estimator", "quarterly", "documents", "deductions"];

export default function TaxHub({ instanceId, tab }: TaxHubProps) {
  const data = useTaxData(instanceId);
  const [action, setAction] = useState<TaxAction | null>(null);
  const root = useWorkspace((st) => st.lifeapps.find((i) => i.id === instanceId)?.rootPageId);
  const current = (TABS.includes(tab as TTab) ? tab : "overview") as TTab;
  const key: TaxAction | null = current === "quarterly" ? { do: "recordPayment" } : current === "documents" ? { do: "addDocument" } : current === "estimator" ? null : { do: "logDeduction" };
  const us = !!data.profile && !data.organizer;
  useScreenKeys({ n: () => key && setAction(key) }, { enabled: us && !!key });
  taxRequest.useRequest(us ? instanceId : null, setAction);
  // Outside the US: the Generic organizer, no US federal screens (r1-apps-r4#2). Which one is known once the profile
  // is read, so neither shows before then (the app's loading placeholder stays).
  if (!data.profile) return <RouteSkeleton variant="dashboard" label="Loading app" />;
  if (data.organizer)
    return (
      <Suspense fallback={<RouteSkeleton variant="dashboard" label="Loading app" />}>
        <TaxOrganizer instanceId={instanceId} data={data} />
      </Suspense>
    );
  const go = (t: TTab) => navigate({ t: "app", instanceId, tab: t === "overview" ? undefined : t });
  const late = data.docs.filter((d) => isLateDoc(d, todayIso())).length;
  const years = yearChoices(new Date(), data.year, data.packs);
  const tabs: TabItem<TTab>[] = [
    { value: "overview", label: "Overview" },
    { value: "estimator", label: "Estimator" },
    { value: "quarterly", label: "Payments" },
    { value: "documents", label: late ? `Documents, ${late} late` : "Documents" },
    { value: "deductions", label: "Deductions" },
  ];
  const label = key?.do === "recordPayment" ? "Record payment" : key?.do === "addDocument" ? "Add document" : "Log deduction";
  return (
    <TaxCtx.Provider value={data}>
      <HubPage
        title={appName("tax-organizer")}
        menu={<AppMenuFor instanceId={instanceId} title={appName("tax-organizer")} extra={<MadeMenu rootPageId={root} first={current === "documents" ? data.dbs.documents : current === "deductions" ? data.dbs.deductions : null} />} />}
        actions={
          <>
            {years.length > 1 ? <Select size="md" aria-label="Tax year" value={String(data.year)} onValueChange={(v) => v && data.setYear(Number(v))} options={years.map((y) => ({ value: String(y), label: String(y) }))} /> : <span className="tx-year">{data.year}</span>}
            {key ? (
              <Button size="md" variant="primary" icon={Plus} onClick={() => setAction(key)}>
                {label}
              </Button>
            ) : null}
          </>
        }
        tabs={tabs}
        tab={current}
        onTab={go}
        // SPEC §15 keeps the disclaimer on every tab; the Estimator says it right under its figure.
        footer={current === "estimator" ? undefined : <FootLine />}
      >
        {data.profile.startedFrom && (current === "overview" || current === "estimator") ? <NewYear data={data} onCheck={current === "estimator" ? undefined : () => go("estimator")} /> : null}
        {current === "overview" ? <Overview go={go} /> : null}
        {current === "estimator" ? <Estimator instanceId={instanceId} foot={<FootLine />} /> : null}
        {current === "quarterly" ? <QuarterlyPlan instanceId={instanceId} onEstimator={() => go("estimator")} recording={action?.do === "recordPayment"} onRecorded={() => setAction(null)} /> : null}
        {current === "documents" ? <Documents adding={action?.do === "addDocument"} onAdded={() => setAction(null)} instanceId={instanceId} /> : null}
        {current === "deductions" ? <Deductions instanceId={instanceId} onLog={() => setAction({ do: "logDeduction" })} /> : null}
        {action?.do === "logDeduction" ? <AddDeduction onClose={() => setAction(null)} /> : null}
      </HubPage>
    </TaxCtx.Provider>
  );
}

/** The one quiet line every tab ends with: an estimate, whose rules, and what it leaves out. */
function FootLine() {
  const { pack, estimate, year } = useTax();
  const borrowed = borrowedRules(pack, year);
  const rules = pack ? (borrowed ? `${borrowed}.` : `${pack.name} rules, ${pack.verifiedOn ? `checked ${dayLabel(pack.verifiedOn, true)}` : "not checked against official figures"}.`) : "";
  return (
    <Disclaimer>
      An estimate for planning, not tax advice. {rules}
      {estimate?.stale && !borrowed ? " They may be out of date." : ""}{" "}
      {pack?.tier === "estimator" ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="mo-inline">
              What it leaves out
            </button>
          </PopoverTrigger>
          <PopoverContent className="fh-figure-pop">
            <div className="fh-figure-title">What this estimate leaves out</div>
            <ul className="tx-left">
              {LEFT_OUT.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <p className="fh-figure-def">Check important figures with official sources or a tax professional.</p>
          </PopoverContent>
        </Popover>
      ) : null}
    </Disclaimer>
  );
}

/** A new tax year, started from the last one's figures: what still needs its own. */
function NewYear({ data, onCheck }: { data: TaxData; onCheck?: () => void }) {
  return (
    <div className="tx-newyear" role="status">
      <span className="flex-1 min-w-0">These figures start from your {data.profile!.startedFrom} ones. Check your income, and enter the tax withheld in {data.year}.</span>
      {onCheck ? (
        <Button size="sm" variant="secondary" onClick={onCheck}>
          Check my figures
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" onClick={() => data.setProfile({ startedFrom: undefined })}>
        They’re right
      </Button>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── overview

function Overview({ go }: { go: (t: TTab) => void }) {
  const tx = useTax();
  const { whole } = taxMoney(tx.currency);
  const plan = useQuarterly();
  const est = tx.estimate;
  const today = todayIso();
  const dueAtFiling = dueAtFilingText(est, tx.year, (v) => whole(v), (d) => dayLabel(d));
  const noPayment = noPaymentNeeded(dueAtFiling?.amount ?? 0, dueAtFiling?.text ?? "", safeHarbourKnown(tx.profile));
  // With no income there is nothing to estimate: $0 due, 10% and "None needed" would read as an answer.
  const start = !!tx.input && !tx.hasIncome;
  const due = plan.data?.due ?? [];
  const words = start || !est ? [] : taxSentence({ year: tx.year, today, balance: num(est.balance), due, needsLastYear: noPayment.needsInput, borrowed: borrowedRules(tx.pack, tx.year), stale: !!est.stale });
  const steps = useMemo(
    () =>
      nextSteps({
        year: tx.year,
        today,
        due: start ? [] : due,
        docs: tx.docs,
        noReceipt: tx.deductions.filter((d) => d.amount > 250 && !d.receipt).length,
        selfEmployed: !start && !!tx.input?.incomes.some((i) => i.kind === "self_employment" && num(i.amount) > 0),
        paid: tx.payments.some((p) => p.paidOn),
      }),
    [tx.year, today, due, start, tx.docs, tx.deductions, tx.input, tx.payments],
  );
  return (
    <div className="mb">
      {start ? (
        <FirstFigures onMore={() => go("estimator")} />
      ) : tx.problem ? (
        <Problem message={tx.problem} onRetry={tx.retry} />
      ) : (
        <Result
          est={est}
          loading={!est}
          unsure={tx.profile?.unsure}
          said={words.length ? <Sentence words={words} currency={tx.currency} /> : null}
          action={
            noPayment.needsInput && words[0] !== undefined && String(words[0]).startsWith("Add last year") ? (
              <button type="button" className="mo-inline" onClick={() => go("quarterly")}>
                Add it
              </button>
            ) : null
          }
        />
      )}
      <Section title="What’s next">
        <ul className="mo-list">
          {steps.map((x) => (
            <li key={x.key}>
              <button type="button" className="mo-due" onClick={() => go(x.go)} data-late={x.late ? "" : undefined}>
                <span className="mo-who">
                  <Sentence words={x.words} currency={tx.currency} />
                </span>
                <span className="tx-when">{x.when}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── documents

/** The document checklist's "For" column in words: whose form it is (`self` → "For you"). */
function forLabel(v: string | null | undefined): string {
  const t = (v ?? "").trim();
  if (!t) return "";
  const k = t.toLowerCase();
  if (k === "self" || k === "me" || k === "you") return "For you";
  if (k === "spouse" || k === "partner") return "For your spouse";
  if (k === "joint" || k === "both") return "For both of you";
  return t;
}

/** A form that has come is ticked; what happens to it after that is a word at the end of its row. */
function Documents({ instanceId, adding, onAdded }: { instanceId: Id; adding: boolean; onAdded: () => void }) {
  const tx = useTax();
  const today = todayIso();
  const { dbs } = tx;
  const [starting, setStarting] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // "Add document" makes the row and opens it at the side, its name ready to type.
  useEffect(() => {
    if (!adding) return;
    onAdded();
    if (!dbs.documents) return;
    api.db
      .rowCreate({ databaseId: dbs.documents })
      .then((r) => {
        useUi.getState().openPeek({ t: "row", id: r.id });
        tx.reload();
      })
      .catch((e) => notify.fromError(e, "Couldn’t add a document"));
  }, [adding]); // eslint-disable-line react-hooks/exhaustive-deps
  // A ticked row stays where it is until the pointer or the focus leaves the list, so ten ticks in a row never land on a
  // row that has just moved up. `held`: the row, and whether it is still listed as waiting.
  const [held, setHeld] = useState<ReadonlyMap<string, boolean>>(new Map());
  const release = () => setHeld((h) => (h.size ? new Map() : h));
  const listed = (d: DocRow) => held.get(d.id) ?? d.status === "expected";
  const groups = useMemo(() => {
    const m = new Map<string, DocRow[]>();
    const put = (k: string, d: DocRow) => m.set(k, [...(m.get(k) ?? []), d]);
    const waiting = tx.docs.filter((d) => d.status !== "n_a" && listed(d)).sort((a, b) => ((a.expected ?? "9") < (b.expected ?? "9") ? -1 : 1));
    for (const d of waiting) put(isLateDoc({ ...d, status: "expected" }, today) ? "Late" : d.expected && !isPriorReturn(d.name) ? `By ${dayLabel(d.expected, true)}` : "Any time", d);
    const late = m.get("Late");
    const rest = [...m.entries()].filter(([k]) => k !== "Late" && k !== "Any time");
    const any = m.get("Any time");
    return [...(late ? [["Late", late] as const] : []), ...rest, ...(any ? [["Any time", any] as const] : [])];
  }, [tx.docs, today, held]); // eslint-disable-line react-hooks/exhaustive-deps
  const inHand = tx.docs.filter((d) => d.status !== "n_a" && !listed(d));
  const not = tx.docs.filter((d) => d.status === "n_a");
  const byId = new Map(tx.docs.map((d) => [d.id, d]));
  const tick = (id: string) => {
    const d = byId.get(id);
    if (!d) return;
    setHeld((h) => new Map(h).set(id, listed(d)));
    void tx.setDocStatus(id, d.status === "expected" ? "received" : "expected");
  };
  const keys = useRowKeys({ ids: [...groups.flatMap(([, l]) => l), ...inHand].map((d) => d.id), onToggle: tick, onOpen: (id) => useUi.getState().openPeek({ t: "row", id }), onMenu: (id) => setMenuFor(id) });
  if (!tx.loaded) return tx.problem ? <Problem title="Your documents couldn’t be read" message={tx.problem} onRetry={tx.retry} /> : <Skeleton height={360} radius={10} />;
  const { received, expected } = documentCount(tx.docs);
  const before = tx.docsBefore.filter((d) => d.status !== "n_a").length;
  const none = !tx.docs.some((d) => d.expected && !isPriorReturn(d.name));
  const row = (d: DocRow) => {
    const next = d.status === "received" ? "reviewed" : d.status === "reviewed" ? "sent_to_preparer" : null;
    const more = [d.issuer || isPriorReturn(d.name) ? forLabel(d.purpose) : "", d.notes].filter(Boolean).join(", ");
    return (
      <li key={d.id} className="mo-fact tx-form" data-in={d.status === "expected" ? undefined : ""}>
        <Checkbox tabIndex={-1} checked={d.status !== "expected"} onCheckedChange={() => tick(d.id)} aria-label={`${d.name}${d.issuer ? ` from ${d.issuer}` : ""} has come`} />
        <button type="button" className="mo-who" {...keys.row(d.id)} onClick={() => useUi.getState().openPeek({ t: "row", id: d.id })}>
          <b>{d.name}</b> <span className="tx-issuer">{isPriorReturn(d.name) ? "" : d.issuer || "Add who sends it"}</span>
          {more ? <span className="mo-note tx-more-words">{more}</span> : null}
        </button>
        {next ? (
          <Button size="sm" variant="link" className="mo-quietkey" onClick={() => void tx.setDocStatus(d.id, next)}>
            {next === "reviewed" ? "Mark reviewed" : "Mark sent"}
          </Button>
        ) : null}
        <Menu open={menuFor === d.id} onOpenChange={(o) => setMenuFor(o ? d.id : null)}>
          <MenuTrigger asChild>
            <IconButton icon={MoreHorizontal} size="sm" tabIndex={-1} label={`More for ${d.name}`} className="mo-quietkey" />
          </MenuTrigger>
          <MenuContent align="end" width={210}>
            {DOC_FLOW.map((x) => (
              <MenuCheckboxItem key={x} checked={d.status === x} onCheckedChange={() => void tx.setDocStatus(d.id, x)}>
                {DOC_LABEL[x]}
              </MenuCheckboxItem>
            ))}
            <MenuSeparator />
            <MenuItem onSelect={() => void tx.setDocStatus(d.id, "n_a")}>Not needed this year</MenuItem>
            <MenuItem onSelect={() => navigate({ t: "row", id: d.id })}>Open as a page</MenuItem>
          </MenuContent>
        </Menu>
        {d.status !== "expected" && d.status !== "received" ? <span className="mo-note">{DOC_LABEL[d.status]}</span> : null}
      </li>
    );
  };
  const openDb = dbs.documents ? () => navigate({ t: "db", id: dbs.documents! }) : undefined;
  return (
    <div className="mb">
      {none ? (
        !openDb ? (
          <Quiet title="The document checklist was deleted" body="If it is in the Trash, you can restore it from there." />
        ) : before ? (
          <Quiet
            title={`No documents for ${tx.year} yet`}
            body={`Start with the ${before} ${before === 1 ? "form" : "forms"} from your ${tx.year - 1} checklist, then change what is different.`}
            action={
              <Button variant="secondary" icon={Plus} loading={starting} onClick={() => { setStarting(true); void tx.startChecklist().finally(() => setStarting(false)); }}>
                Start from {tx.year - 1}
              </Button>
            }
          />
        ) : (
          <Quiet title={`No documents for ${tx.year} yet`} body="Add the forms you expect, such as a W-2 from each employer and a 1099 from each bank or broker." />
        )
      ) : (
        <p className="mo-said">{received === expected ? "Everything has come." : received === 0 ? "Nothing has come yet. Tick each form as it arrives." : `${received} of ${expected} ${expected === 1 ? "form has" : "forms have"} come. Tick each one as it arrives.`}</p>
      )}
      <div
        className="flex flex-col gap-7"
        {...keys.list}
        onPointerLeave={release}
        onBlur={(e) => {
          keys.list.onBlur(e);
          if (!e.currentTarget.contains(e.relatedTarget)) release();
        }}
      >
        {groups.map(([g, list]) => (
          <Section key={g} title={g} className={g === "Late" ? "tx-late" : undefined}>
            <ul className="mo-list">{list.map(row)}</ul>
          </Section>
        ))}
        {inHand.length ? (
          <Section title="In hand">
            <ul className="mo-list">{inHand.map(row)}</ul>
          </Section>
        ) : null}
      </div>
      {not.length ? (
        <Fold scope={instanceId} name="docs:not" title={plural(not.length, "form") + " not needed"}>
          <ul className="mo-list">
            {not.map((d) => (
              <li key={d.id} className="mo-fact">
                <span className="mo-who">
                  {d.name} <span className="tx-issuer">{d.issuer}</span>
                </span>
                <Button size="sm" variant="link" onClick={() => void tx.setDocStatus(d.id, "expected")}>
                  Needed after all
                </Button>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
      {openDb ? (
        <Button size="sm" variant="link" className="self-start" onClick={openDb}>
          Open as a table
        </Button>
      ) : null}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── deductions

const DED_CATS = [
  { value: "charity", label: "Charitable gifts" },
  { value: "medical", label: "Medical & dental" },
  { value: "salt", label: "State & local taxes" },
  { value: "mortgage", label: "Mortgage interest" },
  { value: "home_office", label: "Home office" },
  { value: "business", label: "Business expense" },
  { value: "education", label: "Education" },
  { value: "hsa", label: "HSA contribution" },
  { value: "ira", label: "IRA contribution" },
];

function Deductions({ instanceId, onLog }: { instanceId: Id; onLog: () => void }) {
  const tx = useTax();
  const { whole, money: fmtMoney } = taxMoney(tx.currency);
  const [byCategory, setByCategory] = useRemembered(instanceId, "tax:bycat");
  const view = byCategory ? "category" : "list";
  const [logging, setLogging] = useState<string | null>(null);
  const est = tx.hasIncome ? tx.estimate : undefined;
  // `tax.itemised` (definitions.ts): the engine's own itemised total, floors and caps applied (the 7.5% of AGI medical
  // floor, the SALT cap). The raw sum is only a fallback, under its own label "Logged so far".
  const cmp = itemisedComparison(est, tx.deductionTotals.itemisable);
  const reasons = est ? itemiseReasons(est, tx.itemized, tx.pack?.itemizedFloors, !!tx.input?.incomes.some((x) => x.kind === "wages" && num(x.amount) > 0)) : [];
  // Summed in Rust in decimals (`tax_records`, 3c perf P2-13).
  const total = tx.deductionTotals.all;
  const amount = (v: number) => <Sensitive>{whole(v)}</Sensitive>;
  const groups: [string, { name: string; total: number }, typeof tx.deductions][] = view === "category" ? tx.deductionTotals.byCategory.map(([k, v]) => [k, v, tx.deductions.filter((d) => d.key === k || d.categoryName === v.name)]) : [["all", { name: "", total }, tx.deductions]];
  const ids = groups.flatMap(([, , l]) => l.map((d) => d.id));
  const open = (id: string) => useUi.getState().openPeek({ t: "row", id });
  const keys = useRowKeys({ ids, onOpen: open });
  if (!tx.deductions.length)
    return (
      <div className="mb">
        <Quiet title="No deductions yet" body="Log gifts, medical bills and business costs as they happen, and see what they change." action={<Button variant="secondary" onClick={onLog}>Log the first one</Button>} />
      </div>
    );
  const wins = cmp ? cmp.itemised - cmp.standard : 0;
  return (
    <div className="mb">
      <section className="mo-stand">
        <p className="mo-label">Logged in {tx.year}</p>
        <div className="mo-figure md-when">
          <Figure
            id="tax.logged"
            block
            inputs={
              cmp
                ? [
                    { label: "If you itemised", value: whole(cmp.itemised) },
                    { label: "Standard deduction", value: whole(cmp.standardBase) },
                    ...(cmp.nonItemiserCharity > 0.5 ? [{ label: "Cash gifts on top of it", value: whole(cmp.nonItemiserCharity) }] : []),
                  ]
                : undefined
            }
            note={<CountsHow />}
          >
            {amount(total)}
          </Figure>
        </div>
        <p className="mo-said">
          {!cmp ? (
            "Add your income in the Estimator to see what they change."
          ) : wins > 0 ? (
            <>Itemising takes off {amount(wins)} more than the standard deduction this year.</>
          ) : (
            <>
              The standard deduction still takes off <Figure id="tax.standard">{amount(-wins)}</Figure> more than itemising would.
            </>
          )}
        </p>
        {reasons.map((x, i) => (
          <p key={i} className="mo-none tx-reason">
            <Sentence words={x.words} currency={tx.currency} />{" "}
            {x.log ? (
              <button type="button" className="mo-inline" onClick={() => setLogging(x.log!)}>
                Log it
              </button>
            ) : null}
          </p>
        ))}
      </section>
      <section>
        <div className="flex items-center justify-between gap-4 mb-2">
          <Segmented value={view} onValueChange={(v) => setByCategory(v === "category")} aria-label="Show as" options={[{ value: "list", label: "List" }, { value: "category", label: "By category" }]} />
          {tx.dbs.deductions ? (
            <Button size="sm" variant="link" onClick={() => navigate({ t: "db", id: tx.dbs.deductions! })}>
              Open as a table
            </Button>
          ) : null}
        </div>
        <div {...keys.list}>
          {groups.map(([k, g, list]) => (
            <div key={k} className={view === "category" ? "tx-cat" : undefined}>
              {view === "category" ? (
                <div className="ma-head">
                  <h2 className="t-section">{g.name}</h2>
                  <span className="ma-sum tabular">{amount(g.total)}</span>
                </div>
              ) : null}
              <ul className="mo-list">
                {list.map((d) => (
                  <li key={d.id}>
                    <button type="button" className="mo-due" {...keys.row(d.id)} onClick={() => open(d.id)}>
                      <span className="mo-when tx-day">{d.date ? dayLabel(d.date) : ""}</span>
                      <span className="mo-who mo-named">
                        <span className="truncate">{d.desc}</span>
                        {d.payee ? <span className="mo-note truncate">{d.payee}</span> : null}
                      </span>
                      {!d.receipt && d.amount > 250 ? <span className="tx-noreceipt">No receipt</span> : null}
                      {view === "list" ? <span className="tx-kind">{d.categoryName}</span> : null}
                      <span className="mo-amt tx-amt">
                        <Sensitive align="end">{fmtMoney(d.deductible)}</Sensitive>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      {logging ? <AddDeduction category={logging} onClose={() => setLogging(null)} /> : null}
    </div>
  );
}

/** What the logged costs do to the estimate, said as it is for the year's own figures. */
function CountsHow() {
  const tx = useTax();
  const { costs, hsa, ira } = tx.logged;
  const both = [hsa, ira].some((x) => x.typed > 0 && x.logged > 0);
  return (
    <>
      Gifts, medical bills, state taxes and mortgage interest count if you itemise. HSA and IRA contributions lower your taxable income{both ? "; one you also typed in the Estimator counts once, as typed there" : ""}.{" "}
      {costs.income > 0 ? (tx.profile?.costsFromLog ? "Business and home-office costs come off your self-employment income." : "Business and home-office costs count when the Estimator is told your self-employment figure is before costs.") : "Business and home-office costs count only against self-employment income."}
    </>
  );
}

function AddDeduction({ onClose, category = "charity" }: { onClose: () => void; category?: string }) {
  const tx = useTax();
  const [desc, setDesc] = useState("");
  const [cat, setCat] = useState<string | null>(category);
  const [amount, setAmount] = useState<string | null>(null);
  const [date, setDate] = useState(todayIso());
  const [payee, setPayee] = useState("");
  const [receipt, setReceipt] = useState(true);
  const valid = desc.trim() && cat && num(amount) > 0;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Log a deduction"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={() => void tx.addDeduction({ desc: desc.trim(), date, category: cat!, amount: num(amount), payee, receipt }).then(onClose)}>
            Log
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label="What was it?" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="For example, a gift to the food bank" autoFocus />
        <div className="grid grid-cols-2 gap-3">
          <Select label="Category" value={cat} onValueChange={setCat} options={DED_CATS} />
          <MoneyField label="Amount" currency={tx.currency} value={amount} onChange={setAmount} />
          <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Input label="Paid to" value={payee} onChange={(e) => setPayee(e.target.value)} />
        </div>
        {tx.receiptField === "checkbox" ? (
          <Checkbox checked={receipt} onCheckedChange={(v) => setReceipt(!!v)} label="I have a receipt" description="Keep receipts for gifts of $250 or more." />
        ) : tx.receiptField === "files" ? (
          <p className="text-caption text-secondary">Attach the receipt to the row in Deductions &amp; credits. Keep receipts for gifts of $250 or more.</p>
        ) : null}
      </div>
    </Dialog>
  );
}

