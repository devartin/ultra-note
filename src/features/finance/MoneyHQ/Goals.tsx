/**
 * Goals (§15.5, §16.2, calm plan of Money C5): what is saved in one figure, what a month needs in one sentence, then a row
 * a goal: name, bar, how far, how much a month until when (`finance_goal_plan`). A row opens in place for the rest: add
 * money, where the figure comes from, change or delete it.
 */
import { useRef, useState, type CSSProperties } from "react";
import { api } from "@/backend";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Caret, Collapse } from "@/ui/Disclosure";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { markUserEdit, RollingNumber } from "@/ui/motion/RollingNumber";
import { usePrivacy } from "@/ui/motion/useReducedEffects";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { daysBetween, dayLabel, fmtPct, fmtWhole, monthLabel, num, plural, todayIso } from "../shared/format";
import { useRememberedAll } from "../shared/Fold";
import { useAsync } from "../shared/hooks";
import { amountStr, useLedgerCtx, type GoalRow } from "./ledger";
import { useMoney, useMoneyAction } from "./MoneyHQ";
import { HeroMoney } from "./widgets";

export default function Goals() {
  const l = useLedgerCtx();
  const { overview, instanceId } = useMoney();
  const [editing, setEditing] = useState<GoalRow | "new" | null>(null);
  const [isOpen, setOpen] = useRememberedAll(instanceId);
  useMoneyAction((a) => {
    if (a.do !== "addGoal") return false;
    setEditing("new");
    return true;
  });
  const saved = (g: GoalRow) => (g.accountId ? (l.acct.get(g.accountId)?.balance ?? g.saved) : g.saved);
  const plans = useAsync(
    () =>
      Promise.all(
        // A date that has passed has no monthly plan (it would ask for the whole gap in one month).
        l.goals.map((g) => (g.date && g.date > todayIso() ? api.finance.goalPlan({ target: amountStr(g.target), by: g.date, current: amountStr(saved(g)), annualYieldPct: g.accountId ? "4.1" : "0" }) : Promise.resolve(null))),
      ),
    [l.goals.map((g) => `${g.id}:${g.target}:${saved(g)}:${g.date}`).join("|")],
  );
  // Summed in Rust in decimals (3c perf P2-13), the monthly plan of each dated goal too (`goalsMonthly`).
  const totalTarget = num(l.totals?.goalsTarget);
  const totalSaved = num(l.totals?.goalsSaved);
  const monthly = num(l.totals?.goalsMonthly);
  const cur = l.currency || undefined;
  const whole = (v: number | string) => <Sensitive>{fmtWhole(v, { currency: cur })}</Sensitive>;

  if (l.loading) return <Skeleton height={360} radius={10} />;
  return (
    <>
      <section className="mo-stand">
        <p className="mo-label">{l.goals.length ? "Saved toward your goals" : "Goals"}</p>
        {l.goals.length ? (
          <>
            <div className="mo-figure">
              <HeroMoney value={totalSaved} currency={cur} />
            </div>
            <p className="mo-said">
              Of {whole(totalTarget)}.{monthly > 0.5 ? <> {whole(monthly)} a month keeps the ones with a date on time.</> : null}
            </p>
          </>
        ) : (
          <p className="mo-said">Name something you are saving for, how much it takes and by when. Ultranote works out what to put aside each month.</p>
        )}
      </section>
      {l.goals.length ? (
        <ul className="mo-list mg">
          {l.goals.map((g, i) => (
            <Goal key={g.id} g={g} saved={saved(g)} plan={plans.data?.[i] ?? null} currency={cur} months={g.kind === "emergency" && num(overview?.essentialMonthly?.amount) > 0 ? overview!.efMonths : null} open={isOpen(`goal:${g.id}`)} onOpen={(o) => setOpen(`goal:${g.id}`, o)} onEdit={() => setEditing(g)} />
          ))}
        </ul>
      ) : null}
      {editing ? <GoalDialog goal={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

type Plan = Awaited<ReturnType<typeof api.finance.goalPlan>> | null;

/** What a goal asks for, in a few words. */
function need(g: GoalRow, saved: number, plan: Plan, whole: (v: number | string) => string): string {
  if (saved >= g.target - 0.004) return "Reached";
  if (plan) return plan.monthsLeft > 1 ? `${whole(plan.monthlyRequired)} a month until ${monthLabel(g.date!.slice(0, 7))}` : `${whole(plan.monthlyRequired)} by ${dayLabel(g.date!)}`;
  if (g.date) return daysBetween(todayIso(), g.date) === 0 ? "Due today" : `Its date passed on ${dayLabel(g.date)}`;
  return `${whole(g.target - saved)} to go`;
}

function Goal({ g, saved: s, plan, currency, months, open, onOpen, onEdit }: { g: GoalRow; saved: number; plan: Plan; currency?: string; months: number | null; open: boolean; onOpen: (o: boolean) => void; onEdit: () => void }) {
  const l = useLedgerCtx();
  const { instanceId } = useMoney();
  const [amount, setAmount] = useState<string | null>(null);
  // The money field commits on blur or Enter; a ref holds what is typed, so submitting reads it at once.
  const latest = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hidden = usePrivacy();
  const ratio = g.target ? Math.max(0, Math.min(1, s / g.target)) : 0;
  const done = s >= g.target - 0.004;
  const from = g.accountId ? l.acct.get(g.accountId) : undefined;
  const canAdd = !done && !g.accountId && !!l.dbs.goals;
  const whole = (v: number | string) => fmtWhole(v, { currency });

  const contribute = async (v: string | null) => {
    const amt = num(v);
    if (amt <= 0 || busy) return;
    setBusy(true);
    const was = amountStr(s);
    const write = async (value: string) => {
      await api.finance.goalUpsert({ instanceId, id: g.id, saved: value });
      markUserEdit(); // the person's own edit: saved and the total roll (brief §4)
      l.reload();
    };
    try {
      await write(amountStr(s + amt));
      setAmount(null);
      notify.undo(s + amt >= g.target - 0.004 ? `${g.name} has reached its goal` : `${whole(amt)} added to ${g.name}`, () => write(was));
    } catch (e) {
      notify.fromError(e, "Couldn’t add to the goal");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="ma-item" data-open={open ? "" : undefined}>
      <div className="ma-row mg-row">
        <button type="button" className="ma-key" aria-expanded={open} onClick={() => onOpen(!open)}>
          <span className="mo-who mo-named">
            <span className="truncate">{g.name}</span>
            <Caret open={open} />
          </span>
        </button>
        <span className="mg-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)} aria-label={`${g.name}, saved so far`}>
          <span className="mb-track" style={{ "--c": "var(--accent-solid)" } as CSSProperties}>
            {ratio > 0 ? <i style={{ "--k": `${Math.round(ratio * 1000) / 10}%` } as CSSProperties} /> : null}
          </span>
        </span>
        <span className="mg-sum">
          <b>
            <RollingNumber value={Math.min(s, Math.max(g.target, 0))} format={(n) => whole(Math.round(n))} countUp={false} sensitive />
          </b>{" "}
          of <Sensitive>{whole(g.target)}</Sensitive>
        </span>
        <span className="mg-need">
          <Sensitive align="end">{need(g, s, plan, whole)}</Sensitive>
        </span>
      </div>
      <Collapse open={open}>
        {open ? (
          <div className="ma-more">
            <dl>
              <div>
                <dt>Comes from</dt>
                <dd>{from ? `The balance of ${from.name}` : "Entered by you"}</dd>
              </div>
              <div>
                <dt>Saved so far</dt>
                <dd>{fmtPct(ratio, 0)}</dd>
              </div>
              {!done ? (
                <div>
                  <dt>To go</dt>
                  <dd>
                    <Sensitive>{whole(g.target - s)}</Sensitive>
                    {plan && plan.monthsLeft > 1 ? `, in ${plural(plan.monthsLeft, "payment")}` : ""}
                  </dd>
                </div>
              ) : null}
              {months !== null ? (
                <div>
                  <dt>Covers</dt>
                  <dd>{months.toFixed(1)} months of essentials</dd>
                </div>
              ) : null}
            </dl>
            <div className="ma-keys">
              {canAdd ? (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    // The field commits on blur; read what is typed at once.
                    (document.activeElement as HTMLElement | null)?.blur();
                    window.setTimeout(() => void contribute(latest.current), 0);
                  }}
                >
                  <MoneyField
                    size="sm"
                    value={amount}
                    onChange={(v) => {
                      latest.current = v;
                      setAmount(v);
                    }}
                    aria-label={`Amount to add to ${g.name}`}
                    placeholder={hidden ? undefined : amountStr(g.target - s)}
                    wrapperClassName="w-[132px]"
                  />
                  <Button size="sm" variant="secondary" type="submit" loading={busy}>
                    Add money
                  </Button>
                </form>
              ) : null}
              <Button size="sm" variant="secondary" onClick={onEdit}>
                Edit goal
              </Button>
            </div>
          </div>
        ) : null}
      </Collapse>
    </li>
  );
}

/** A new goal, or a change to one: name, target, date; what is saved unless an account says it. */
function GoalDialog({ goal, onClose }: { goal?: GoalRow; onClose: () => void }) {
  const l = useLedgerCtx();
  const { instanceId } = useMoney();
  const [name, setName] = useState(goal?.name ?? "");
  const [target, setTarget] = useState<string | null>(goal ? amountStr(goal.target) : null);
  const [saved, setSaved] = useState<string | null>(goal && !goal.accountId ? amountStr(goal.saved) : null);
  const [date, setDate] = useState(goal?.date ?? "");
  const [busy, setBusy] = useState(false);
  // A target date lies ahead (the backend refuses a past one too); one that has passed may stay as it was.
  const pastDate = !!date && date < todayIso() && date !== goal?.date;
  const valid = !!l.dbs.goals && !!name.trim() && num(target) > 0 && !pastDate;
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const mine = !goal?.accountId;
      await api.finance.goalUpsert({
        instanceId,
        ...(goal ? { id: goal.id } : { kind: "sinking" as const }),
        name: name.trim(),
        target: amountStr(num(target)),
        ...(mine && (!goal || num(saved) !== goal.saved) ? { saved: amountStr(num(saved)) } : {}),
        ...((date || null) !== (goal?.date ?? null) ? { date: date || null } : {}),
      });
      notify.success(goal ? `${name.trim()} updated` : `${name.trim()} added`);
      l.reload();
      onClose();
    } catch (e) {
      notify.fromError(e, goal ? "Couldn’t change the goal" : "Couldn’t add the goal");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (g: GoalRow) => {
    setBusy(true);
    try {
      await api.db.rowsDelete({ ids: [g.id] });
      l.reload();
      onClose();
      notify.undo(`${g.name} deleted`, async () => {
        await api.db.rowsRestore({ ids: [g.id] });
        l.reload();
      });
    } catch (e) {
      notify.fromError(e, "Couldn’t delete the goal");
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={goal ? "Edit goal" : "New goal"}
      size="sm"
      footer={
        <>
          {goal ? (
            <Button variant="destructive-ghost" className="mr-auto" disabled={busy} onClick={() => void remove(goal)}>
              Delete
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={save}>
            {goal ? "Save" : "Add goal"}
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
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example, winter holiday" autoFocus />
        <div className="grid grid-cols-2 gap-3">
          <MoneyField label="How much it takes" value={target} onChange={setTarget} />
          <Input label="By" type="date" value={date} min={goal?.date ? undefined : todayIso()} onChange={(e) => setDate(e.target.value)} error={pastDate ? "Choose a date from today on" : undefined} />
        </div>
        {goal?.accountId ? <p className="m-0 text-body-sm text-secondary">What is saved is the balance of {l.acct.get(goal.accountId)?.name ?? "an account"}.</p> : <MoneyField label="Saved so far" value={saved} onChange={setSaved} />}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
