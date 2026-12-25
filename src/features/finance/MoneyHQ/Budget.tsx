/**
 * Budget (§15.3, calm plan of Money C3): "give this month's money a job". One figure and its sentence with the one key
 * that would change something, then the table: what is set aside, what went out, a bar in the category's own colour, what
 * is left. The totals stay in sight at the foot. Assigned is a field you click (`=120+30`, arrows); Enter saves and goes
 * to the next category, Shift+Enter to the one above. The name edits the category, Money out opens its transactions,
 * Available says how it was worked out. Every line adds up in front of the reader: what was carried over (its own column,
 * there only when something was) plus Assigned less Money out is Available; rows make their group, groups the total.
 * "Left in your budget" is another figure, Overview's: this month's spending money only. The total explains it.
 */
import { ChevronRight, CopyPlus, Plus, Target } from "lucide-react";
import { lazy, Suspense, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { api } from "@/backend";
import { hue } from "@/charts/hue";
import { openWizard } from "@/features/lifeapps/wizardStore";
import type { BudgetMonth } from "@/backend/types";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { Collapse } from "@/ui/Disclosure";
import { MoneyField } from "@/ui/MoneyField";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { markUserEdit, RollingNumber } from "@/ui/motion/RollingNumber";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { Tooltip } from "@/ui/Tooltip";
import { categoryHues } from "../shared/categoryColor";
import { useSpoken } from "../shared/spoken";
import { addMonths, fmtMoney, fmtWhole, monthLabel, num, toMoney, todayIso } from "../shared/format";
import { useRememberedAll } from "../shared/Fold";
import { useAsync, useDbChanged } from "../shared/hooks";
import { figureLabel } from "../shared/definitions";
import { Figure } from "../shared/Figure";
import { isIncomeGroup, isSavingGroup } from "../shared/figures";
import { savingsBar, toCover, toEmpty, toTargets, undoOf, type Assignment, type BudgetRow } from "./budgetActions";
import { useLedgerCtx, type Category, type GoalRow } from "./ledger";
import { useMoney, useMoneyAction } from "./MoneyHQ";
import { HeroMoney, longMonth } from "./widgets";
import { checklistEvent } from "../shared/checklist";
import { monthDays } from "./txnView";

const CategoryDialog = lazy(() => import("./CategoryDialog"));

export default function Budget() {
  const say = useSpoken();
  const { instanceId, month, reloadOverview, overview, go } = useMoney();
  const l = useLedgerCtx();
  const bm = useAsync(() => api.finance.budgetMonth({ instanceId, month }), [instanceId, month]);
  // Zero-based and envelope budgets report "to be assigned"; the other methods report what is left to spend.
  const method = bm.data?.method;
  const usesTba = method ? method === "zero_based" || method === "envelopes" : !overview || overview.toBeAssigned !== undefined;
  useDbChanged(l.dbIds, bm.reload, 300);
  const [isOpen, setOpen] = useRememberedAll(instanceId);
  const hues = useMemo(() => categoryHues(l.categories), [l.categories]);
  const scheduled = useMemo(() => new Set(l.recurring.filter((x) => x.kind !== "income" && x.categoryId).map((x) => x.categoryId!)), [l.recurring]);
  const tableRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const byCat = new Map((bm.data?.categories ?? []).map((c) => [c.categoryId, c]));
    const groups = new Map<string, (BudgetRow & Pick<Category, "icon" | "color">)[]>();
    for (const c of l.categories) {
      if (isIncomeGroup(c.group)) continue;
      const b = byCat.get(c.id);
      const list = groups.get(c.group) ?? [];
      list.push({ id: c.id, name: c.name, icon: c.icon, color: c.color, target: c.target, rollover: c.rollover, assigned: num(b?.assigned), activity: num(b?.activity), available: num(b?.available), carry: num(b?.rollover) });
      groups.set(c.group, list);
    }
    return [...groups.entries()];
  }, [bm.data, l.categories]);

  const tba = num(bm.data?.toBeAssigned);
  // Summed in Rust in decimals (3c perf P2-13); the screen only formats them.
  const totals = { assigned: num(bm.data?.totals?.assigned), spent: num(bm.data?.totals?.spent), available: num(bm.data?.totals?.available) };
  // What came over from last month, and whether there is anything to say about it at all.
  const carried = all_(rows).reduce((a, c) => a + Math.round(c.carry * 100), 0) / 100;
  const carries = all_(rows).some((c) => Math.abs(c.carry) > 0.004);
  const groupTotals = new Map((bm.data?.groups ?? []).map((g) => [g.group, { assigned: num(g.assigned), activity: num(g.activity), available: num(g.available) }]));
  const savingGroups = rows.map(([g]) => g).filter(isSavingGroup);
  const saved = savingGroups.reduce((a, g) => a + (groupTotals.get(g)?.available ?? 0), 0);
  const thisMonth = todayIso().slice(0, 7);
  const isPast = month < thisMonth;
  // The "Today" mark reads against the bars; with nothing assigned there are none.
  const anyAssigned = totals.assigned > 0.004 || totals.spent > 0.004;
  const pace = isPast ? 1 : month > todayIso().slice(0, 7) ? 0 : Number(todayIso().slice(8, 10)) / new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();

  const assign = async (categoryId: string, amount: string) => {
    markUserEdit(); // the person's own edit: Available and To assign roll (brief §4)
    const group = l.cat.get(categoryId)?.group;
    bm.set((prev) => (prev ? patchLocal(prev, categoryId, amount, group) : prev));
    try {
      const res = await api.finance.budgetAssign({ instanceId, month, categoryId, amount });
      markUserEdit();
      bm.set((prev) => {
        if (!prev) return prev;
        // Rust's Available for the category may differ from the optimistic one (rollover): move the totals by that too.
        const shown = prev.categories.find((c) => c.categoryId === categoryId);
        const dAvailable = shown ? cents(res.available) - cents(shown.available) : 0;
        return {
          ...prev,
          ...shiftTotals(prev, group, 0, dAvailable),
          toBeAssigned: res.toBeAssigned,
          categories: prev.categories.map((c) => (c.categoryId === categoryId ? { ...c, available: res.available } : c)),
        };
      });
      // Without "to assign" the figure above follows the plan: Rust says what it is now.
      if (!usesTba) bm.reload();
      reloadOverview();
      if (Number(amount) > 0) checklistEvent("budget.assigned");
    } catch (e) {
      notify.fromError(e, "Couldn’t assign");
      bm.reload();
    }
  };

  const all = rows.flatMap(([, cs]) => cs);
  /** Writes several amounts at once, with an Undo that puts back what was there. */
  const assignMany = async (items: Assignment[], done: string) => {
    if (!items.length) return;
    const back = undoOf(all, items);
    const write = async (list: Assignment[]) => {
      markUserEdit();
      await api.finance.budgetAssignMany({ instanceId, month, items: list });
      bm.reload();
      reloadOverview();
    };
    try {
      await write(items);
      notify.undo(done, () => write(back));
    } catch (e) {
      notify.fromError(e, "Couldn’t assign");
      bm.reload();
    }
  };
  const categories = (n: number) => `${n} ${n === 1 ? "category" : "categories"}`;
  // Last month's amounts and the average of the three months before this one: what the fill button offers while no
  // category has a target (a new budget has none). Asked only then.
  const hasTargets = all.some((c) => c.target > 0);
  const lastMonth = addMonths(month, -1);
  const earlier = useAsync(
    async () => {
      const [last, spent] = await Promise.all([
        api.finance.budgetMonth({ instanceId, month: lastMonth }),
        api.finance.spendingBreakdown({ instanceId, from: monthDays(addMonths(month, -3)).from, to: monthDays(lastMonth).to, by: "category" }),
      ]);
      return { last: new Map(last.categories.map((c) => [c.categoryId, num(c.assigned)])), average: new Map(spent.map((x) => [x.key, num(x.amount) / 3])) };
    },
    [instanceId, month, hasTargets],
    { enabled: !!bm.data && !hasTargets && !isPast },
  );
  // One fill button, named for what it will do; none when there is nothing to fill. It never lowers an amount.
  const fill = (() => {
    if (!bm.data || isPast) return null;
    const targets = toTargets(all);
    if (targets.length) return { label: "Fill to targets", icon: Target, run: () => assignMany(targets, `${categories(targets.length)} raised to target`).then(() => checklistEvent("budget.assigned")) };
    if (!earlier.data) return null;
    const last = toEmpty(all, earlier.data.last);
    if (last.length) return { label: `Copy ${longMonth(lastMonth)}`, icon: CopyPlus, run: () => assignMany(last, `Copied ${categories(last.length)} from ${monthLabel(lastMonth)}`).then(() => checklistEvent("budget.assigned")) };
    const average = toEmpty(all, earlier.data.average);
    if (average.length) return { label: "Use my average spending", icon: CopyPlus, run: () => assignMany(average, `${categories(average.length)} set to your 3-month average`).then(() => checklistEvent("budget.assigned")) };
    return null;
  })();
  // By income (50/30/20 and the like) a category without an amount has no limit to be over: only what went out is said.
  const unset = (c: BudgetRow) => !usesTba && Math.abs(c.assigned) <= 0.004 && c.carry <= 0.004;
  const over = isPast ? [] : toCover(all.filter((c) => !unset(c)));
  const [dialog, setDialog] = useState<{ category?: Category; group: string } | null>(null);
  const savedOf = (g: GoalRow) => (g.accountId ? (l.acct.get(g.accountId)?.balance ?? g.saved) : g.saved);
  const uncategorized = num(bm.data?.uncategorizedOut);
  // The one "left" of Home, Overview and this page (Rust `left_to_spend`): of this month's income by the plan's method, or of
  // what was planned. Neither income nor a plan: there is no figure yet, only the first amounts to type.
  const hasLeft = bm.data?.leftToSpend !== undefined;
  const planned = all.reduce((a, c) => a + (isSavingGroup(l.cat.get(c.id)?.group ?? "") ? 0 : Math.round(c.assigned * 100)), 0) / 100;
  const byPlan = !usesTba && hasLeft && Math.abs(num(bm.data?.leftBudget) - planned) < 0.005;
  const blank = !!bm.data && !usesTba && !hasLeft;
  // "Left" is said of one thing on this page: of the plan, unless the figure above is what an income leaves.
  const words = usesTba ? { assigned: "Assigned", left: "Available" } : { assigned: "Planned", left: hasLeft && !byPlan ? "Available" : "Left" };
  // What went out without a category is spent from the plan too: a row of its own, so the column adds up to the figure.
  const loose = usesTba ? 0 : uncategorized;

  const cover = () => assignMany(over, `Covered ${categories(over.length)}`);
  useMoneyAction((a) => {
    if (a.do === "addCategory") {
      if (!rows.length) return false;
      setDialog({ group: rows[0][0] });
      return true;
    }
    if (!bm.data) return false;
    if (a.do === "fill") {
      if (!fill && !hasTargets && !earlier.data && !isPast) return false;
      if (fill) void fill.run();
      else notify.info("Every category has its amount already.");
      return true;
    }
    if (a.do === "cover") {
      if (over.length) void cover();
      else notify.info("No category is over its budget.");
      return true;
    }
    return false;
  });
  // Enter saves (the field does that) and goes on to the next amount, Shift+Enter to the one above.
  const onEnter = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Enter" || e.altKey || e.metaKey || e.ctrlKey || !(e.target instanceof HTMLInputElement)) return;
    const fields = [...(tableRef.current?.querySelectorAll<HTMLInputElement>("[data-assigned] input") ?? [])];
    const to = fields[fields.indexOf(e.target) + (e.shiftKey ? -1 : 1)];
    if (to) window.setTimeout(() => (to.focus(), to.select()));
  };
  const cur = bm.data?.currency;
  const next = longMonth(addMonths(month, 1));
  const last = longMonth(lastMonth);

  return (
    <div className="mb">
      <section className="mb-stand">
        <div className="mo-stand">
          <p className="mo-label">{usesTba ? "To assign" : blank ? `Planned for ${longMonth(month)}` : byPlan ? figureLabel("budget.left") : "Left to spend"}</p>
          {!bm.data ? (
            <Skeleton width={180} height={36} radius={6} />
          ) : usesTba ? (
            <div className="mo-figure" data-over={tba < -0.004 ? "" : undefined}>
              <Figure
                id="budget.toAssign"
                block
                inputs={[
                  { label: "Income this month", value: fmtMoney(num(bm.data.income), cur) },
                  { label: "Assigned this month", value: fmtMoney(totals.assigned, cur) },
                  { label: "To assign", value: fmtMoney(tba, cur) },
                ]}
                note="Money left in a category comes back here next month, unless the category rolls over. Overspending is carried into the next month until you cover it."
              >
                <HeroMoney value={tba} currency={cur} />
              </Figure>
            </div>
          ) : blank ? (
            <div className="mo-figure">
              <HeroMoney value={totals.assigned} currency={cur} />
            </div>
          ) : (
            <div className="mo-figure" data-over={num(bm.data.leftToSpend) < -0.004 ? "" : undefined}>
              <Figure
                id={byPlan ? "budget.left" : "budget.leftToSpend"}
                block
                inputs={[
                  ...(byPlan
                    ? [{ label: "Planned for spending", value: fmtMoney(planned, cur) }]
                    : [
                        { label: "Income", value: fmtMoney(num(bm.data.income), cur) },
                        { label: method === "track_only" ? "To spend" : "You can spend", value: fmtMoney(num(bm.data.leftBudget), cur) },
                      ]),
                  { label: "Spent", value: fmtMoney(num(bm.data.leftSpent), cur) },
                  { label: byPlan ? "Left" : "Left to spend", value: fmtMoney(num(bm.data.leftToSpend), cur) },
                ]}
                note={byPlan ? undefined : leftCaption(bm.data)}
              >
                <HeroMoney value={num(bm.data.leftToSpend)} currency={cur} />
              </Figure>
            </div>
          )}
          <p className="mo-said">
            {!bm.data ? (
              "\u00a0"
            ) : usesTba ? (
              tba > 0.004 ? (isPast ? `Left over at the end of ${longMonth(month)}, and carried on.` : `Give it to a category, or leave it for ${next}.`) : tba < -0.004 ? "You have given out more than you have. Lower an amount below." : "All assigned."
            ) : blank ? (
              isPast ? "There was no budget." : "Type what you want to spend on each line."
            ) : (
              <>
                {byPlan ? "You planned" : "You can spend"} <Sensitive>{fmtWhole(num(bm.data.leftBudget), { currency: cur })}</Sensitive> {isPast ? `in ${longMonth(month)}` : "this month"}; <Sensitive>{fmtWhole(num(bm.data.leftSpent), { currency: cur })}</Sensitive> is spent.
              </>
            )}
            {uncategorized > 0.004 && !blank ? (
              <>
                {" "}
                <Sensitive>{fmtWhole(uncategorized, { currency: cur })}</Sensitive> went out with{" "}
                <button type="button" className="mo-inline" onClick={() => go("transactions", { filter: "uncategorized", month })}>
                  no category yet
                </button>
                .
              </>
            ) : null}
            {/* Which plan this is, and how to choose another: setup picked one, and nothing else on screen names it. */}
            {method && !usesTba ? (
              <>
                {" "}
                {PLAN_NAME[method] ?? "Your plan"}:{" "}
                <button type="button" className="mo-inline" onClick={() => openWizard("money-hq", { tuneup: instanceId, step: "method" })}>
                  change plan
                </button>
                .
              </>
            ) : null}
          </p>
        </div>
        {fill || over.length ? (
          <div className="mb-keys">
            {over.length ? (
              <Button size="md" variant={fill ? "ghost" : "primary"} onClick={cover}>
                Cover {over.length} overspent
              </Button>
            ) : null}
            {fill ? (
              <Button size="md" variant="primary" icon={fill.icon} onClick={fill.run}>
                {fill.label}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="mb-table" data-carries={carries ? "" : undefined} data-blank={blank && !isPast && totals.assigned <= 0.004 ? "" : undefined} ref={tableRef} onKeyDown={onEnter} role="group" aria-label={`Budget, ${longMonth(month, true)}`} style={{ "--now-at": `${Math.round(pace * 100)}%`, "--now-n": pace } as CSSProperties}>
        <div className="mb-row mb-head">
          <span className="mb-name">Category</span>
          {carries ? (
            <Tooltip content={`What was left, or overspent, at the end of ${last} in categories that carry over`}>
              <span className="mb-num mb-carry">From {monthShort(lastMonth)}</span>
            </Tooltip>
          ) : null}
          <Tooltip content="What you set aside for it this month">
            <span className="mb-num">{words.assigned}</span>
          </Tooltip>
          <Tooltip content="What was spent or paid from it this month. Click a figure to see the transactions.">
            <span className="mb-num">Money out</span>
          </Tooltip>
          <span className="mb-bar-col">{month === thisMonth && anyAssigned ? <i className="mb-today">Today</i> : null}</span>
          <Tooltip content="What is there for it now, with what it carried over">
            <span className="mb-num">{words.left}</span>
          </Tooltip>
        </div>
        {!bm.data
          ? Array.from({ length: 12 }, (_, k) => (
              <div key={k} className="mb-row">
                <Skeleton width={120 + ((k * 37) % 60)} height={12} />
              </div>
            ))
          : rows.map(([group, cs]) => {
              const open = isOpen(`group:${group}`, true);
              const g = groupTotals.get(group) ?? { assigned: 0, activity: 0, available: 0 };
              const savings = isSavingGroup(group);
              return (
                <div key={group} className="mb-group" data-open={open ? "" : undefined}>
                  <button type="button" className="mb-row mb-ghead" aria-expanded={open} onClick={() => setOpen(`group:${group}`, !open)}>
                    <span className="mb-name">
                      {group}
                      <ChevronRight size={14} className="emp-caret" data-open={open ? "" : undefined} aria-hidden />
                    </span>
                    {carries ? <span className="mb-num mb-carry">{carryText(cs.reduce((a, c) => a + Math.round(c.carry * 100), 0) / 100, cur)}</span> : null}
                    <span className="mb-num">
                      <Sensitive align="end">{bare(g.assigned, cur)}</Sensitive>
                    </span>
                    <span className="mb-num">
                      <Out value={g.activity} currency={cur} />
                    </span>
                    <span className="mb-bar-col" />
                    <span className="mb-num">{blank ? null : <Sensitive align="end">{bare(g.available, cur)}</Sensitive>}</span>
                  </button>
                  <Collapse open={open}>
                    {open
                      ? cs.map((c) => {
                          const none = unset(c);
                          const paid = !none && c.available > -0.004 && scheduled.has(c.id) && c.assigned > 0 && -c.activity >= (c.assigned + Math.max(0, c.carry)) * 0.93;
                          const tone = none ? "none" : c.available < -0.004 ? "over" : c.available < 0.004 ? "zero" : "ok";
                          const below = c.target > 0 && c.assigned < c.target - 0.004;
                          return (
                            <div key={c.id} className="mb-row" data-tone={tone} data-paid={paid ? "" : undefined} style={{ "--c": hue(hues.get(c.id)) } as CSSProperties}>
                              <span className="mb-name">
                                <i className="mo-dot" aria-hidden />
                                <button type="button" className="mb-namekey" onClick={() => setDialog({ category: l.cat.get(c.id), group })} aria-label={`Edit ${c.name}`}>
                                  {c.name}
                                </button>
                                {below && !isPast ? (
                                  <button type="button" className={cn("mb-fill", tba > 0.004 && "is-shown")} onClick={() => void assign(c.id, c.target.toFixed(2))} aria-label={`Fill ${c.name} to its target, ${say(fmtWhole(c.target, { currency: cur }))}`}>
                                    Fill to <Sensitive>{fmtWhole(c.target, { currency: cur })}</Sensitive>
                                  </button>
                                ) : null}
                              </span>
                              {carries ? <span className="mb-num mb-carry">{carryText(c.carry, cur)}</span> : null}
                              <span className="mb-num" data-assigned="">
                                <MoneyField size="sm" value={blank && Math.abs(c.assigned) <= 0.004 ? null : c.assigned.toFixed(2)} placeholder={(0).toFixed(2)} onChange={noop} onCommit={(v) => v !== null && Math.abs(num(v) - c.assigned) > 0.004 && void assign(c.id, v)} aria-label={`${words.assigned} ${usesTba ? "to" : "for"} ${c.name}`} wrapperClassName="mb-input" />
                              </span>
                              <span className="mb-num mb-out">
                                {Math.abs(c.activity) > 0.004 ? (
                                  <button type="button" onClick={() => go("transactions", { categoryId: c.id, month })} aria-label={`See ${c.name} transactions in ${longMonth(month, true)}`}>
                                    <Out value={c.activity} currency={cur} />
                                  </button>
                                ) : null}
                              </span>
                              <span className="mb-bar-col">{savings ? <SavingsBar row={c} goals={l.goals} savedOf={savedOf} /> : none ? null : <Bar spent={-c.activity} budget={c.assigned + Math.max(0, c.carry)} tick={month === thisMonth} over={tone === "over"} />}</span>
                              <span className="mb-num">
                                {none ? (
                                  <span className="sr-only">No amount set</span>
                                ) : (
                                  <Popover>
                                    <PopoverTrigger asChild>
                                      <button type="button" className="mb-left" aria-label={`${c.name}: how ${say(fmtMoney(c.available, cur))} available is worked out`}>
                                        <RollingNumber value={c.available} format={(n) => bare(n, cur)} countUp={false} sensitive />
                                      </button>
                                    </PopoverTrigger>
                                    <PopoverContent align="end" className="fh-figure-pop">
                                      <div className="fh-figure-title">{c.name}</div>
                                      <dl className="fh-figure-inputs">
                                        <Line label={words.assigned} value={fmtMoney(c.assigned, cur)} />
                                        {Math.abs(c.carry) > 0.004 ? <Line label={c.carry > 0 ? `Left from ${last}` : `Overspent in ${last}`} value={fmtMoney(c.carry, cur, { signed: true })} /> : null}
                                        <Line label="Money out" value={fmtMoney(c.activity, cur)} />
                                        <Line label={words.left} value={fmtMoney(c.available, cur)} />
                                        {c.target > 0 ? <Line label="Target a month" value={fmtMoney(c.target, cur)} /> : null}
                                      </dl>
                                      <p className="fh-figure-def">{c.rollover ? `What is left rolls over into ${next}.` : usesTba ? `What is left goes back to To assign in ${next}.` : `What is left does not carry over into ${next}.`}</p>
                                      <button type="button" className="fh-figure-action" onClick={() => setDialog({ category: l.cat.get(c.id), group })}>
                                        Edit category
                                      </button>
                                    </PopoverContent>
                                  </Popover>
                                )}
                              </span>
                            </div>
                          );
                        })
                      : null}
                  </Collapse>
                </div>
              );
            })}
        {bm.data && rows.length ? (
          <>
            {loose > 0.004 ? (
              <div className="mb-row" data-tone="none">
                <span className="mb-name">
                  <i className="mo-dot" data-none="" aria-hidden />
                  <button type="button" className="mb-namekey" onClick={() => go("transactions", { filter: "uncategorized", month })}>
                    No category yet
                  </button>
                </span>
                {carries ? <span className="mb-num mb-carry" /> : null}
                <span className="mb-num" />
                <span className="mb-num mb-out">
                  <Out value={-loose} currency={cur} />
                </span>
                <span className="mb-bar-col" />
                <span className="mb-num">
                  <Sensitive align="end">{bare(-loose, cur)}</Sensitive>
                </span>
              </div>
            ) : null}
            <div className="mb-row mb-add">
              <Button size="sm" variant="link" icon={Plus} onClick={() => setDialog({ group: rows[0][0] })}>
                Add category
              </Button>
            </div>
            <div className="mb-row mb-total">
              <span className="mb-name">Total</span>
              {carries ? <span className="mb-num mb-carry">{carryText(carried, cur)}</span> : null}
              <span className="mb-num">
                <Amount value={toMoney(totals.assigned, cur)} align="end" />
              </span>
              <span className="mb-num">
                <Out value={-totals.spent - loose} currency={cur} symbol />
              </span>
              <span className="mb-bar-col" />
              <span className="mb-num">
                {/* Nothing planned: nothing is left, and nothing is over. */}
                {blank ? null : (
                  <Popover>
                    <PopoverTrigger asChild>
                      <button type="button" className="mb-left" aria-label={`${say(fmtMoney(totals.available - loose, cur))} ${words.left.toLowerCase()}: how it is worked out`}>
                        <Amount value={toMoney(totals.available - loose, cur)} align="end" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" side="top" className="fh-figure-pop">
                      <div className="fh-figure-title">{words.left} in all categories</div>
                      <dl className="fh-figure-inputs">
                        {carries ? <Line label={`From ${last}`} value={fmtMoney(carried, cur, { signed: true })} /> : null}
                        <Line label={words.assigned} value={fmtMoney(totals.assigned, cur)} />
                        <Line label="Money out" value={fmtMoney(-totals.spent - loose, cur)} />
                        <Line label={words.left} value={fmtMoney(totals.available - loose, cur)} />
                      </dl>
                      <p className="fh-figure-def">
                        {saved > 0.004 ? (
                          <>
                            <Sensitive>{fmtMoney(saved, cur)}</Sensitive> of it is put by in {savingGroups.join(" and ")}.{" "}
                          </>
                        ) : null}
                        {usesTba ? "Left in your budget, on Overview, is a smaller figure: only this month’s money for spending, less what has no category yet." : null}
                      </p>
                    </PopoverContent>
                  </Popover>
                )}
              </span>
            </div>
          </>
        ) : null}
      </div>
      {dialog ? (
        <Suspense fallback={null}>
          <CategoryDialog
            category={dialog.category}
            group={dialog.group}
            onClose={() => setDialog(null)}
            onSaved={() => {
              l.reload();
              bm.reload();
              reloadOverview();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

/** Every category of the table, group by group. */
const all_ = <T,>(rows: [string, T[]][]): T[] => rows.flatMap(([, cs]) => cs);
/** "Nov": the head of the narrow column of what came over. */
const monthShort = (month: string): string => monthLabel(month).split(" ")[0].slice(0, 3);
/** What came over, quiet; nothing where nothing did. */
const carryText = (v: number, currency?: string) => (Math.abs(v) > 0.004 ? <Sensitive align="end">{bare(v, currency)}</Sensitive> : null);

const Line = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt>{label}</dt>
    <dd className="tabular" data-sensitive="">
      {value}
    </dd>
  </div>
);

/** An amount without its currency sign: a column of them says it once, in the total. */
function bare(n: number, currency?: string): string {
  return fmtMoney(n, currency).replace(/[^\d.,\u2212\-\s\u00a0\u202f’']/g, "").trim();
}

/** Money out of a category: a plain figure, because the column says "out"; money that came back carries a plus. */
function Out({ value, currency, whole, symbol }: { value: number; currency?: string; whole?: boolean; symbol?: boolean }) {
  const back = value > 0.004;
  const text = whole ? fmtWhole(Math.abs(value), { currency }) : symbol ? fmtMoney(Math.abs(value), currency) : bare(Math.abs(value), currency);
  return (
    <Sensitive align="end">
      {back ? "+" : ""}
      {text}
    </Sensitive>
  );
}

/** What is used, in the category's own colour: amber near the end, coral over it, and a small tick where today is. */
function Bar({ spent, budget, tick, over }: { spent: number; budget: number; tick: boolean; over?: boolean }) {
  const k = budget > 0 ? Math.min(1, Math.max(0, spent / budget)) : over ? 1 : 0;
  return (
    <span className="mb-track" data-state={over ? "over" : k >= 0.93 ? "near" : undefined} aria-hidden>
      {k > 0 ? <i style={{ "--k": `${Math.round(k * 1000) / 10}%` } as CSSProperties} /> : null}
      {tick ? <b /> : null}
    </span>
  );
}

/** A savings row's bar: this month's payments, or its goal of the same name; nothing when neither says anything. */
function SavingsBar({ row, goals, savedOf }: { row: BudgetRow; goals: GoalRow[]; savedOf: (g: GoalRow) => number }) {
  const bar = savingsBar(row, goals, savedOf);
  return bar ? <Bar spent={bar.spent} budget={bar.budget} tick={false} /> : null;
}

const PLAN_NAME: Partial<Record<NonNullable<BudgetMonth["method"]>, string>> = {
  fifty_thirty_twenty: "The 50/30/20 plan",
  pay_yourself_first: "Pay yourself first",
  track_only: "Tracking only",
};

/** How "Left to spend" is made, per method (the same parts as Rust `BudgetMonth::left_budget` / `left_spent`). */
function leftCaption(b: BudgetMonth | undefined): string {
  if (!b) return "";
  const f = (v?: string) => fmtWhole(num(v), { currency: b.currency });
  switch (b.method) {
    case "fifty_thirty_twenty":
      return `Needs and wants get 80% of this month’s income (${f(b.income)}), less what was spent (${f(b.leftSpent)}).`;
    case "pay_yourself_first":
      return `This month’s income (${f(b.income)}) less your ${Math.round((b.savingsShare ?? 0.2) * 100)}% savings target, less spending other than saving (${f(b.leftSpent)}).`;
    case "track_only":
      return `This month’s income (${f(b.income)}) less everything spent (${f(b.leftSpent)}).`;
    default:
      return "";
  }
}

/** Exact cents of a two-decimal amount string. */
const cents = (s: string | undefined): number => Math.round(num(s) * 100);
const fromCents = (c: number): string => (c / 100).toFixed(2);

/**
 * The summary and group totals (summed in Rust, 3c perf P2-13) moved by one category's change in whole cents, so they
 * move with an assignment instead of after the next reload, which replaces them with Rust's figures.
 */
function shiftTotals(prev: BudgetMonth, group: string | undefined, dAssigned: number, dAvailable: number): Pick<BudgetMonth, "totals" | "groups"> {
  if (!group || isIncomeGroup(group) || (!dAssigned && !dAvailable)) return { totals: prev.totals, groups: prev.groups };
  const shift = <T extends { assigned: string; available: string }>(t: T): T => ({ ...t, assigned: fromCents(cents(t.assigned) + dAssigned), available: fromCents(cents(t.available) + dAvailable) });
  return {
    totals: prev.totals ? shift(prev.totals) : prev.totals,
    groups: prev.groups?.map((g) => (g.group === group ? shift(g) : g)),
  };
}

function patchLocal(prev: BudgetMonth, categoryId: string, amount: string, group: string | undefined): BudgetMonth {
  const before = prev.categories.find((c) => c.categoryId === categoryId);
  if (!before) return prev;
  const d = cents(amount) - cents(before.assigned);
  return {
    ...prev,
    ...shiftTotals(prev, group, d, d),
    toBeAssigned: fromCents(cents(prev.toBeAssigned) - d),
    categories: prev.categories.map((c) => (c.categoryId === categoryId ? { ...c, assigned: fromCents(cents(amount)), available: fromCents(cents(c.available) + d) } : c)),
  };
}

/** The Assigned field writes on commit only (blur / Enter), not per keystroke. */
const noop = () => undefined;
