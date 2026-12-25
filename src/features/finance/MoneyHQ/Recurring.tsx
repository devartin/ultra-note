/**
 * Bills (§15.4, §16.2, calm plan of Money C5): what is due this week in one figure, what a normal month looks like in one
 * sentence, the next 30 days as a strip, everything scheduled by date, and what subscriptions cost, dearest first. A row
 * opens the item to correct it. Payments found in the transactions are offered in one line and opened on request.
 */
import { X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import { navigate } from "@/app/router";
import type { Id, RecurringCadence, RecurringCandidate, RecurringItemKind } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Tooltip } from "@/ui/Tooltip";
import { Figure } from "../shared/Figure";
import { useSpoken } from "../shared/spoken";
import { dayLabel, fmtMoney, fmtPct, fmtWhole, num, plural, todayIso, toMoney, weekdayLabel } from "../shared/format";
import { useAsync, useDbChanged } from "../shared/hooks";
import { comingUp, isMove } from "./coming";
import { amountStr, DEBT_TYPES, useLedgerCtx, type RecurringRow } from "./ledger";
import { useMoney, useMoneyAction } from "./MoneyHQ";
import { cadenceLabel, cadenceOf, cadenceWords, nextDue, occurrences, parseRule, perYear, monthDayName } from "./recurrence";
import { HeroMoney } from "./widgets";
import { checklistEvent } from "../shared/checklist";

/** Rows at rest; the others open in place. */
const ROWS = 8;

export default function Recurring() {
  const l = useLedgerCtx();
  const { instanceId, overview } = useMoney();
  const today = todayIso();
  const [adding, setAdding] = useState<RecurringItemKind | null>(null);
  const [editing, setEditing] = useState<RecurringRow | null>(null);
  const [all, setAll] = useState(false);
  useMoneyAction((a) => {
    if (a.do !== "addBill") return false;
    setAdding("bill");
    return true;
  });
  const detected = useAsync(() => api.finance.recurringDetect({ instanceId }), [instanceId]);
  useDbChanged(l.dbIds, detected.reload, 400);
  const items = useMemo(() => l.recurring.map((r) => ({ r, next: nextDue(r.rrule, r.dtstart, today) })).sort((a, b) => (a.next ?? "9") < (b.next ?? "9") ? -1 : 1), [l.recurring, today]);
  const subs = useMemo(() => items.filter((x) => x.r.kind === "subscription").sort((a, b) => perYear(Math.abs(b.r.amount), b.r.rrule) - perYear(Math.abs(a.r.amount), a.r.rrule)), [items]);
  // Bills, transfers and paychecks, whatever else a row is called in the database: nothing scheduled is left off this screen.
  const rows = items.filter((x) => x.r.kind !== "subscription");
  const shown = all ? rows : rows.slice(0, ROWS);
  // Summed in Rust in decimals (3c perf P2-13).
  const monthlyOut = num(l.totals?.monthlyOut);
  const monthlyIn = num(l.totals?.monthlyIn);
  const subsYear = num(l.totals?.subscriptionsYear);
  const week = comingUp(overview, l.recurring).week;
  const cur = l.currency || undefined;
  const whole = (v: number) => <Sensitive>{fmtWhole(v, { currency: cur })}</Sensitive>;
  const some = l.recurring.some((r) => r.autopay);
  const moved = l.recurring.some((r) => isMove(r.kind));
  if (l.loading) return <Skeleton height={360} radius={10} />;
  return (
    <>
      <section className="mo-stand">
        <p className="mo-label">Due in the next 7 days</p>
        <div className="mo-figure">
          <Figure id="upcoming.7d" block>
            <HeroMoney value={week} currency={cur} />
          </Figure>
        </div>
        <p className="mo-said">
          {!l.recurring.length ? (
            "Add the bills, subscriptions and income that repeat, and see what is coming."
          ) : monthlyIn > 0 ? (
            <>
              In a normal month {whole(monthlyIn)} comes in, {whole(monthlyOut)} goes to bills{moved ? ", subscriptions and transfers" : " and subscriptions"}, and {whole(monthlyIn - monthlyOut)} is left for everything else.
            </>
          ) : (
            <>In a normal month {whole(monthlyOut)} goes to bills{moved ? ", subscriptions and transfers" : " and subscriptions"}.</>
          )}
        </p>
      </section>
      {l.recurring.length ? <CashCalendar items={l.recurring} currency={cur} /> : null}
      {detected.data?.length ? <Detected list={detected.data} onAccepted={() => { detected.reload(); l.reload(); }} /> : null}
      <div className="mo-two">
        <Section title="Coming up">
          {rows.length ? (
            <ul className="mo-list">
              {shown.map(({ r, next }, i) => {
                const words = [cadenceOf(r.rrule) === "monthly" ? null : cadenceLabel(r.rrule).toLowerCase(), isMove(r.kind) ? "transfer" : null, r.variable ? "amount varies" : null, some && !r.autopay && r.kind !== "income" && !isMove(r.kind) ? "pay by hand" : null].filter(Boolean).join(", ");
                return (
                  <li key={r.id}>
                    {/* The whole row opens the item: a wrong amount or date is corrected here. */}
                    <button type="button" className="mo-due" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`}>
                      <span className="mo-when mp-when">{next && shown[i - 1]?.next !== next ? `${weekdayLabel(next)}, ${dayLabel(next)}` : ""}</span>
                      <span className="mo-who mo-named">
                        <span className="truncate">{r.name}</span>
                        {words ? <span className="mo-note">{words[0].toUpperCase() + words.slice(1)}</span> : null}
                      </span>
                      <Amount value={toMoney(r.kind === "income" ? r.amount : Math.abs(r.amount), cur)} signed={r.kind === "income"} className={r.kind === "income" ? "mo-amt emp-gain" : "mo-amt"} align="end" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mo-none">Nothing is scheduled yet.</p>
          )}
          {rows.length > shown.length ? (
            <Button variant="link" size="sm" onClick={() => setAll(true)}>
              {rows.length - shown.length} more
            </Button>
          ) : null}
        </Section>
        <Section title="Subscriptions" summary={subs.length ? <>{whole(subsYear)} a year</> : undefined}>
          {subs.length ? (
            <ul className="mo-list">
              {subs.map(({ r }) => (
                <SubRow key={r.id} r={r} currency={cur} onEdit={() => setEditing(r)} />
              ))}
            </ul>
          ) : (
            <p className="mo-none">
              None yet.{" "}
              <button type="button" className="mo-inline" onClick={() => setAdding("subscription")}>
                Add one
              </button>
            </p>
          )}
        </Section>
      </div>
      {adding || editing ? (
        <RecurringDialog
          key={editing?.id ?? "new"}
          item={editing ?? undefined}
          initialKind={adding ?? "bill"}
          share={editing?.kind === "subscription" && subsYear ? perYear(Math.abs(editing.amount), editing.rrule) / subsYear : undefined}
          onClose={() => {
            setAdding(null);
            setEditing(null);
          }}
          onSaved={() => {
            l.reload();
            detected.reload();
          }}
        />
      ) : null}
    </>
  );
}

function SubRow({ r, currency, onEdit }: { r: RecurringRow; currency?: string; onEdit: () => void }) {
  const rise = r.prevAmount !== null && Math.abs(r.amount) > Math.abs(r.prevAmount) + 0.005;
  return (
    <li className="mp-sub">
      <button type="button" className="mo-due" onClick={onEdit} aria-label={`Edit ${r.name}`}>
        <span className="mo-who mo-named">
          <span className="truncate">{r.name}</span>
          {rise ? <span className="mo-note">Up {fmtPct((Math.abs(r.amount) - Math.abs(r.prevAmount!)) / Math.abs(r.prevAmount!), 0)}</span> : null}
        </span>
        <span className="mp-price">
          <b>
            <Sensitive>{fmtMoney(Math.abs(r.amount), currency)}</Sensitive>
          </b>{" "}
          {cadenceWords(r.rrule)}
        </span>
      </button>
    </li>
  );
}

const CADENCES: { value: RecurringCadence; label: string }[] = [
  { value: "weekly", label: "Every week" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "semimonthly", label: "Twice a month" },
  { value: "monthly", label: "Every month" },
  { value: "quarterly", label: "Every 3 months" },
  { value: "yearly", label: "Every year" },
];

const KINDS: { value: RecurringItemKind; label: string }[] = [
  { value: "bill", label: "Bill" },
  { value: "subscription", label: "Subscription" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: i === 30 ? "The last day" : monthDayName(i + 1).replace(/^t/, "T") }));
/** A schedule the six choices cannot say (every 6 months, a rule edited in the database): kept as it is. */
const KEEP = "keep";
const ANY_ACCOUNT = "__any";

/**
 * Add a bill, subscription, income or a transfer to your own account, or correct one. A transfer names where it goes, so
 * the forecast moves the money instead of spending it.
 */
function RecurringDialog({ item, initialKind, share, onClose, onSaved }: { item?: RecurringRow; initialKind: RecurringItemKind; /** Of a year of subscriptions. */ share?: number; onClose: () => void; onSaved: () => void }) {
  const { instanceId } = useMoney();
  const l = useLedgerCtx();
  const [kind, setKind] = useState<RecurringItemKind>(item ? (KINDS.find((k) => k.value === item.kind)?.value ?? (item.kind === "savings" ? "transfer" : "bill")) : initialKind);
  const [name, setName] = useState(item?.name ?? "");
  const [amount, setAmount] = useState<string | null>(item ? amountStr(Math.abs(item.amount)) : null);
  const was = item ? cadenceOf(item.rrule) : null;
  const [cadence, setCadence] = useState<RecurringCadence | typeof KEEP>(item ? (was ?? KEEP) : "monthly");
  // The two days of "twice a month", 31 for the last day of the month.
  const [days, setDays] = useState<[number, number]>(() => {
    const d = item ? parseRule(item.rrule).monthDays : [];
    return d.length === 2 ? [d[0], d[1]] : [15, 31];
  });
  const wasDays = useRef(days);
  const due = item ? (nextDue(item.rrule, item.dtstart, todayIso()) ?? item.dtstart) : todayIso();
  const [next, setNext] = useState(due);
  const accounts = l.accounts.filter((a) => !a.closed);
  const [from, setFrom] = useState<Id | null>(item ? item.accountId : (accounts.find((a) => a.type === "checking")?.id ?? null));
  const [to, setTo] = useState<Id | null>(item?.toAccountId ?? null);
  // Where a transfer goes unless another account is chosen: the first savings account (the forecast assumes the same).
  const goesTo = to ?? accounts.find((a) => a.type === "savings" && a.id !== from)?.id ?? null;
  const [busy, setBusy] = useState(false);
  const twice = cadence === "semimonthly";
  const pickDays = (next: [number, number]) => {
    setDays(next);
    // The next date follows the days, so the two never say different things.
    if (next[0] !== next[1]) setNext(nextDue(`FREQ=MONTHLY;BYMONTHDAY=${next.map((d) => (d >= 31 ? -1 : d)).join(",")}`, todayIso(), todayIso()) ?? todayIso());
  };
  const valid = (!twice || days[0] !== days[1]) && !!name.trim() && num(amount ?? "0") > 0 && /^\d{4}-\d{2}-\d{2}$/.test(next) && (kind !== "transfer" || (!!goesTo && goesTo !== from));
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const moved = !item || next !== due || (cadence !== KEEP && cadence !== was) || (twice && days.join() !== wasDays.current.join());
      await api.finance.recurringUpsert({
        instanceId,
        ...(item ? { id: item.id } : {}),
        name: name.trim(),
        amount: (amount ?? "0").trim().replace(/^[-+\u2212]/, ""),
        // An untouched schedule is not written again: it keeps its start and any rule the choices cannot show.
        ...(moved ? { nextDue: next, ...(cadence !== KEEP ? { cadence, ...(twice ? { monthDays: days } : {}) } : {}) } : {}),
        kind,
        accountId: from,
        ...(kind === "transfer" ? { toAccountId: goesTo } : item?.toAccountId ? { toAccountId: null } : {}),
      });
      notify.success(item ? `${name.trim()} updated` : `${name.trim()} added to your bills`);
      if (kind === "subscription") checklistEvent("subscriptions.reviewed");
      onSaved();
      onClose();
    } catch (e) {
      notify.fromError(e, item ? "Couldn’t change it" : "Couldn’t add it");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (r: RecurringRow) => {
    setBusy(true);
    try {
      await api.db.rowsDelete({ ids: [r.id] });
      onSaved();
      onClose();
      notify.undo(`${r.name} deleted`, async () => {
        await api.db.rowsRestore({ ids: [r.id] });
        onSaved();
      });
    } catch (e) {
      notify.fromError(e, "Couldn’t delete it");
      setBusy(false);
    }
  };
  const list = accounts.map((a) => ({ value: a.id, label: a.name }));
  const cur = l.currency || undefined;
  // What the row itself leaves out: a year of it, its share of the subscriptions, what it cost before.
  const facts = item
    ? [
        item.kind === "income" || (parseRule(item.rrule).freq === "YEARLY" && parseRule(item.rrule).interval === 1) ? "" : `${fmtWhole(perYear(Math.abs(item.amount), item.rrule), { currency: cur })} a year${share ? `, ${fmtPct(share, 0)} of your subscriptions` : ""}.`,
        item.prevAmount !== null && Math.abs(item.prevAmount) !== Math.abs(item.amount) ? `It was ${fmtMoney(Math.abs(item.prevAmount), cur)}.` : "",
        item.autopay ? "It pays itself." : "",
      ].filter(Boolean)
    : [];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={item ? `Edit ${item.name}` : "Add a bill or income"}
      description={item ? (facts.length ? <Sensitive>{facts.join(" ")}</Sensitive> : undefined) : "Money that comes or goes on a schedule. It counts in the forecast and shows before it is due."}
      size="sm"
      footer={
        <>
          {item ? (
            <Button variant="destructive-ghost" className="mr-auto" disabled={busy} onClick={() => void remove(item)}>
              Delete
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save} kbd="↵">
            {item ? "Save" : "Add"}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Segmented block value={kind} onValueChange={setKind} aria-label="Kind" options={KINDS} />
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "income" ? "e.g. Salary" : kind === "subscription" ? "e.g. Netflix" : kind === "transfer" ? "e.g. To savings" : "e.g. Rent"} autoFocus />
        <div className="grid grid-cols-2 gap-3">
          <MoneyField label={kind === "income" ? "Amount you get" : kind === "transfer" ? "Amount you move" : "Amount you pay"} value={amount} onChange={setAmount} />
          <Select
            label="How often"
            value={cadence}
            onValueChange={(v) => {
              setCadence(v);
              if (v === "semimonthly") pickDays(days);
            }}
            options={cadence === KEEP || (item && !was) ? [{ value: KEEP, label: cadenceLabel(item!.rrule) }, ...CADENCES] : CADENCES}
          />
        </div>
        {twice ? (
          <div className="grid grid-cols-2 gap-3">
            {([0, 1] as const).map((i) => (
              <Select key={i} label={i ? "And on" : "On"} value={String(days[i])} onValueChange={(v) => pickDays(i ? [days[0], Number(v)] : [Number(v), days[1]])} options={MONTH_DAYS} error={i === 1 && days[0] === days[1] ? "Choose two different days." : undefined} />
            ))}
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Input label="Next date" type="date" value={next} onChange={(e) => setNext(e.target.value)} />
          <Select label={kind === "income" ? "Into" : "From"} value={from ?? ANY_ACCOUNT} onValueChange={(v) => setFrom(v === ANY_ACCOUNT ? null : v)} options={[...(from === null || !item ? [{ value: ANY_ACCOUNT, label: "Any account" }] : []), ...list]} />
        </div>
        {kind === "transfer" ? (
          <Select label="To" value={goesTo} onValueChange={setTo} options={list.filter((a) => a.value !== from)} placeholder="Choose an account" helper={list.length < 2 ? "Add the other account first, on the Accounts tab." : goesTo && DEBT_TYPES.has(l.acct.get(goesTo)?.type ?? "") ? "A payment on what you owe." : undefined} />
        ) : null}
        {item?.cancelUrl || (item && l.dbs.recurring) ? (
          <div className="flex flex-wrap gap-4">
            {item?.cancelUrl ? (
              <a className="emp-btn" data-variant="link" data-size="sm" href={item.cancelUrl} target="_blank" rel="noreferrer noopener">
                Open the cancellation page
              </a>
            ) : null}
            {item ? (
              <Button variant="link" size="sm" type="button" onClick={() => navigate({ t: "row", id: item.id })}>
                Open as a record
              </Button>
            ) : null}
          </div>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** 30-day strip: each day with its scheduled in/outflows, cumulative net along the bottom. */
function CashCalendar({ items, currency }: { items: RecurringRow[]; currency?: string }) {
  const today = todayIso();
  const days = useMemo(() => {
    const out: { day: string; flows: { name: string; amount: number }[] }[] = [];
    for (let k = 0; k < 30; k++) {
      const d = new Date(`${today}T12:00:00`);
      d.setDate(d.getDate() + k);
      out.push({ day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, flows: [] });
    }
    const last = out[out.length - 1].day;
    for (const r of items) for (const d of occurrences(r.rrule, r.dtstart, today, last)) out.find((x) => x.day === d)?.flows.push({ name: r.name, amount: r.amount });
    return out;
  }, [items, today]);
  const say = useSpoken();
  const max = Math.max(1, ...days.map((d) => Math.max(d.flows.filter((f) => f.amount < 0).reduce((s, f) => s - f.amount, 0), d.flows.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0))));
  return (
    <section aria-label="The next 30 days">
      <div className="fh-cal">
        {days.map((d, i) => {
          const out = d.flows.filter((f) => f.amount < 0).reduce((s, f) => s - f.amount, 0);
          const inn = d.flows.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0);
          const dt = new Date(`${d.day}T12:00:00`);
          const weekend = dt.getDay() === 0 || dt.getDay() === 6;
          const said = d.flows.map((f) => `${f.name} ${say(fmtMoney(f.amount, currency, { signed: true }))}`).join(", ");
          const day = (
            <div className="fh-cal-day" data-weekend={weekend ? "" : undefined} data-today={i === 0 ? "" : undefined} tabIndex={d.flows.length ? 0 : undefined} role="img" aria-label={`${dayLabel(d.day)}: ${said || "nothing scheduled"}`}>
              <div className="fh-cal-bars">
                {inn ? <span className="fh-cal-in" style={{ height: `${Math.sqrt(inn / max) * 100}%` }} /> : null}
                {out ? <span className="fh-cal-out" style={{ height: `${Math.sqrt(out / max) * 100}%` }} /> : null}
              </div>
              <span className="fh-cal-num">{dt.getDate()}</span>
            </div>
          );
          return d.flows.length ? (
            <Tooltip
              key={d.day}
              content={
                <div className="flex flex-col gap-0.5">
                  <b>{dayLabel(d.day)}</b>
                  {d.flows.map((f, k) => (
                    <span key={k}>
                      {f.name} <Sensitive>{fmtMoney(f.amount, currency, { signed: true })}</Sensitive>
                    </span>
                  ))}
                </div>
              }
            >
              {day}
            </Tooltip>
          ) : (
            <span key={d.day} className="contents">
              {day}
            </span>
          );
        })}
      </div>
    </section>
  );
}

function Detected({ list, onAccepted }: { list: RecurringCandidate[]; onAccepted: () => void }) {
  const { instanceId } = useMoney();
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const accept = async (c: RecurringCandidate, kind: "bill" | "subscription" | "income") => {
    setBusy(c.payee);
    try {
      await api.finance.recurringAccept({ instanceId, items: [{ payee: c.payee, cadence: c.cadence, amount: c.amount, nextDue: c.nextDue, kind, ...(c.monthDays ? { monthDays: c.monthDays } : {}) }] });
      setGone((s) => new Set(s).add(c.payee));
      notify.success(`${c.payee} added to your bills`);
      if (kind === "subscription") checklistEvent("subscriptions.reviewed");
      onAccepted();
    } catch (e) {
      notify.fromError(e, "Couldn’t add it");
    } finally {
      setBusy(null);
    }
  };
  // "Not recurring" hides a payee for good (groceries every week are regular but not a bill).
  const kvKey = `recurring.dismissed:${instanceId}`;
  const dismissed = useAsync(async () => {
    const v = await api.kv.get({ ns: "ui.money", key: kvKey }).catch(() => null);
    return Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === "string") : [];
  }, [kvKey]);
  const dismiss = (c: RecurringCandidate) => {
    const next = [...new Set([...(dismissed.data ?? []), c.payee])].slice(-500);
    setGone((s) => new Set(s).add(c.payee));
    const save = (value: string[]) => api.kv.set({ ns: "ui.money", key: kvKey, value }).catch((e) => notify.fromError(e, "Couldn’t save that"));
    void save(next);
    notify.undo(`${c.payee} won’t be suggested again`, async () => {
      setGone((s) => new Set([...s].filter((x) => x !== c.payee)));
      await save(next.filter((x) => x !== c.payee));
      dismissed.reload();
    });
  };
  const [open, setOpen] = useState(false);
  const visible = list.filter((c) => !gone.has(c.payee) && !(dismissed.data ?? []).includes(c.payee));
  if (!dismissed.data || !visible.length) return null;
  const every: Record<RecurringCandidate["cadence"], string> = { weekly: "Every week", biweekly: "Every 2 weeks", semimonthly: "Twice a month", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };
  return (
    <section className="mp-found">
      <p className="mo-said">
        {plural(visible.length, "payment")} in your transactions {visible.length === 1 ? "looks" : "look"} like {visible.length === 1 ? "a bill" : "bills"}.{" "}
        <button type="button" className="mo-inline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Close" : "Look"}
        </button>
      </p>
      {open ? (
        <ul className="mo-list">
          {visible.map((c) => (
            <li key={c.payee} className="mo-fact mp-detect">
              <span className="mo-who">
                <span className="block truncate">{c.payee}</span>
                <span className="block mo-note" title={`${Math.round(c.confidence * 100)}% sure`}>
                  {every[c.cadence]}
                  {c.monthDays ? ` on ${c.monthDays.map(monthDayName).join(" and ")}` : ""}, seen {c.rowIds.length} times, next around {dayLabel(c.nextDue)}
                  {c.priceChange ? `. Was ${fmtMoney(Math.abs(num(c.priceChange.from)))}, now ${fmtMoney(Math.abs(num(c.priceChange.to)))}` : ""}
                </span>
              </span>
              <Amount value={c.amount} signed={Number(c.amount.amount) > 0} className={Number(c.amount.amount) > 0 ? "mo-amt emp-gain" : "mo-amt"} align="end" />
              {Number(c.amount.amount) > 0 ? (
                <Button size="sm" variant="secondary" loading={busy === c.payee} onClick={() => accept(c, "income")}>
                  Income
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="secondary" disabled={busy === c.payee} onClick={() => accept(c, "bill")}>
                    Bill
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy === c.payee} onClick={() => accept(c, "subscription")}>
                    Subscription
                  </Button>
                </>
              )}
              <IconButton size="sm" icon={X} label={`${c.payee} is not a bill`} onClick={() => dismiss(c)} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
