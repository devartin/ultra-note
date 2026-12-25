/**
 * Transactions (§16.2, calm plan of Money C2): one tool row and the list, which fills the window. Even 40px rows, one
 * line each: when, who, its category's colour and name, the account, how much. The lane to go through what came in,
 * search over everything, one Filter menu for the rest. The "Always categorise {payee} as {category}?" offer comes
 * after the second identical change (§15.2).
 *
 * The hands can stay on the keys: the list is one Tab stop. Up and Down (J, K) move, C chooses a category, R marks
 * reviewed, X or Shift+arrows select, Enter edits, Delete deletes, Shift+F10 opens the row's menu. A row that leaves
 * the lane hands the focus to the one that takes its place.
 */
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeftRight, Check, ChevronDown, CornerDownRight, ListFilter, MoreHorizontal, Paperclip, PenLine, Pencil, Plus, Search, Split, Trash2, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type React from "react";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, runJob } from "@/backend";
import type { FinanceTxnFilter, FinanceTxnPage, Id } from "@/backend/types";
import { hue } from "@/charts/hue";
import { cn } from "@/lib/cn";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { notify } from "@/stores/toasts";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { useRowKeys, type RowProps } from "@/ui/lists/useRowKeys";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/ui/Menu";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { spring } from "@/ui/motion/tokens";
import { Segmented } from "@/ui/Segmented";
import { Skeleton } from "@/ui/Skeleton";
import { categoryHues } from "../shared/categoryColor";
import { addMonths, dayLabel, monthLabel, num, plural, todayIso, toMoney, weekdayLabel } from "../shared/format";
import { useDbChanged, useFlip } from "../shared/hooks";
import { disclose, Quiet } from "../shared/ui";
import { toTxn, useLedgerCtx, type Txn, type TxnPatch } from "./ledger";
import { useMoney, useMoneyAction } from "./MoneyHQ";
import { checklistEvent } from "../shared/checklist";
import { CategoryPicker } from "./CategoryPicker";
import { emptyText, monthDays, shownFilter } from "./txnView";
import { keepReceipts, RECEIPT_TYPES } from "./Receipts";
import { pickFiles } from "@/features/editor/lib/assets";

export { CategoryPicker };

/** The add, split and edit dialogs load on first use (prefetched once the list is idle): the list itself stays small. */
const loadDialogs = () => import("./TxnDialogs");
const SplitDialog = lazy(() => loadDialogs().then((m) => ({ default: m.SplitDialog })));
const EditDialog = lazy(() => loadDialogs().then((m) => ({ default: m.EditDialog })));
const RenameDialog = lazy(() => loadDialogs().then((m) => ({ default: m.RenameDialog })));

type Filter = FinanceTxnFilter;

/** Rows per `finance_txns_query` window; more load as the list scrolls. */
const PAGE = 200;

interface TxnPage {
  rows: Txn[];
  total: number;
  inflow: string;
  outflow: string;
  counts: FinanceTxnPage["counts"];
}

/**
 * The Transactions tab's rows: a filtered, searched window from the backend (`finance_txns_query`, newest first,
 * exact totals), grown page by page as the list scrolls, refreshed when the instance's databases change.
 */
function useTxnPage(instanceId: Id, dbIds: Id[], filter: Filter, accountId: string, search: string, categoryId: Id | null, month: string | null) {
  const [page, setPage] = useState<TxnPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const want = useRef(PAGE);
  const seq = useRef(0);
  // Edits in flight (`pending`) and a count of edits started or finished (`gen`): a read that started before an edit
  // landed may hold the rows as they were and is dropped, or it would put the old values back over the optimistic
  // patch until the next read (fix1 r3: an Undo followed at once by Edit opened the dialog on the values before the
  // Undo, and that edit's Undo then wrote them back). The read after the last edit lands brings the list up to date.
  const writes = useRef({ pending: 0, gen: 0 });
  const key = JSON.stringify([filter, accountId, search, categoryId, month]);
  const query = useMemo(
    () => ({ instanceId, filter, ...(accountId !== "all" ? { accountId } : {}), ...(search ? { search } : {}), ...(categoryId ? { categoryId } : {}), ...(month ? monthDays(month) : {}) }),
    [instanceId, filter, accountId, search, categoryId, month],
  );
  const load = useCallback(
    async (limit: number) => {
      const id = ++seq.current;
      const gen = writes.current.gen;
      setLoading(true);
      try {
        const res = await api.finance.txnsQuery({ ...query, offset: 0, limit: Math.min(limit, 1000) });
        if (id !== seq.current || writes.current.pending > 0 || writes.current.gen !== gen) return;
        setPage({ rows: res.rows.map(toTxn), total: res.total, inflow: res.inflow, outflow: res.outflow, counts: res.counts });
        setError(null);
      } catch (e) {
        if (id === seq.current) setError(errorMessage(e) || "Couldn’t load the transactions");
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [query],
  );
  // The read once an edit lands uses the filter shown then, not the one the edit started under.
  const latestLoad = useRef(load);
  useEffect(() => {
    latestLoad.current = load;
  }, [load]);
  useEffect(() => {
    want.current = PAGE;
    void load(PAGE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, instanceId]);
  useDbChanged(dbIds, () => void load(want.current), 200);
  const loadMore = useCallback(() => {
    if (!page || loading || page.rows.length >= page.total || want.current >= 1000 + page.rows.length) return;
    want.current = page.rows.length + PAGE;
    // Windows past the first 1,000 rows page on from the offset.
    if (want.current > 1000) {
      const id = ++seq.current;
      setLoading(true);
      void api.finance
        .txnsQuery({ ...query, offset: page.rows.length, limit: PAGE })
        .then((res) => {
          if (id !== seq.current) return;
          setPage((p) => (p ? { ...p, rows: [...p.rows, ...res.rows.map(toTxn)], total: res.total } : p));
        })
        .catch((e) => id === seq.current && setError(errorMessage(e) || "Couldn’t load more"))
        .finally(() => id === seq.current && setLoading(false));
      return;
    }
    void load(want.current);
  }, [page, loading, load, query]);
  /** Optimistic edit of loaded rows while `write` saves it; the list is read again once the last write lands. */
  const patch = useCallback(
    (updates: ({ id: Id } & TxnPatch)[], write: Promise<unknown>) => {
      const byId = new Map(updates.map((u) => [u.id, u]));
      setPage((p) => (p ? { ...p, rows: p.rows.map((t) => (byId.has(t.id) ? { ...t, ...byId.get(t.id) } : t)) } : p));
      const w = writes.current;
      w.pending += 1;
      w.gen += 1;
      const landed = () => {
        w.pending -= 1;
        w.gen += 1;
        if (w.pending === 0) void latestLoad.current(want.current);
      };
      void write.then(landed, landed);
    },
    [],
  );
  return { page, error, loading, loadMore, patch, query, reload: () => void load(want.current) };
}

/** The bank's own words are worth reading when they say something the payee does not. */
export function bankText(t: Pick<Txn, "raw" | "payee">): string {
  const raw = t.raw.trim();
  const word = t.payee.trim().toLowerCase().split(/[^\p{L}\p{N}]+/u).find((w) => w.length > 2);
  return raw && !(word && raw.toLowerCase().includes(word)) ? raw : "";
}

export default function Transactions() {
  const l = useLedgerCtx();
  const { instanceId, txnTarget, clearTxnTarget, reloadOverview, openImport, addTxn } = useMoney();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 160);
    return () => clearTimeout(t);
  }, [q]);
  // Lands on the To review lane while it has rows (K4), unless a link asked for another filter.
  const [lane, setFilter] = useState<Filter>(() => txnTarget?.filter ?? (txnTarget ? "all" : l.hasReviewed && (l.counts.toReview ?? 0) > 0 ? "review" : "all"));
  const [account, setAccount] = useState<string>(txnTarget?.accountId ?? "all");
  // A category or month a figure elsewhere linked to, shown as chips that can be taken off.
  const [categoryId, setCategoryId] = useState<Id | null>(txnTarget?.categoryId ?? null);
  const [month, setMonth] = useState<string | null>(txnTarget?.month ?? null);
  const scope = { filter: lane, search, categoryId, month };
  // Looking for something looks through every transaction, not only the lane that was open; the lane comes back after.
  const filter = shownFilter(scope);
  const txq = useTxnPage(instanceId, l.dbIds, filter, account, search, categoryId, month);
  // `review.count` (definitions.ts): rows not yet reviewed, when the Transactions database has the Reviewed property.
  const reviewCount = txq.page?.counts.review ?? l.counts.toReview ?? 0;
  // The weekly check-in (checklist `ritual.weekly_done`) is done when you empty the To review list yourself: the
  // count reaches zero after you marked rows reviewed here, whatever else was selected.
  const markedReviewed = useRef(false);
  const prevReview = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevReview.current;
    prevReview.current = txq.page ? reviewCount : prev;
    if (!txq.page || !l.hasReviewed) return;
    if (markedReviewed.current && prev !== null && prev > 0 && reviewCount === 0) {
      markedReviewed.current = false;
      checklistEvent("ritual.weekly_done");
    }
  }, [reviewCount, txq.page, l.hasReviewed]);
  const [selected, setSelected] = useState<Set<Id>>(new Set());
  const [splitting, setSplitting] = useState<Txn | null>(null);
  const [editing, setEditing] = useState<Txn | null>(txnTarget?.edit ?? null);
  const [renaming, setRenaming] = useState<Txn | null>(null);
  const [suggest, setSuggest] = useState<{ payee: string; categoryId: Id } | null>(null);
  const history = useRef(new Map<string, { categoryId: Id; n: number }>());
  // The dialogs are a separate chunk: fetch it once the list is idle, so Add (N), Edit and Split open at once.
  useEffect(() => {
    const id = requestIdle(() => void loadDialogs().catch(() => undefined), { timeout: 3000 });
    return () => cancelIdle(id);
  }, []);
  // A link that arrives while this tab is open moves it there; one it opened with was read above.
  const first = useRef(true);
  useEffect(() => {
    if (txnTarget && !first.current) {
      setFilter(txnTarget.filter ?? "all");
      setAccount(txnTarget.accountId ?? "all");
      setCategoryId(txnTarget.categoryId ?? null);
      setMonth(txnTarget.month ?? null);
      setQ("");
      if (txnTarget.edit) setEditing(txnTarget.edit);
    }
    first.current = false;
    if (txnTarget) clearTxnTarget();
  }, [txnTarget, clearTxnTarget]);

  const rows = useMemo(() => txq.page?.rows ?? [], [txq.page]);
  const total = txq.page?.total ?? 0;
  const totals = { inflow: num(txq.page?.inflow ?? "0"), outflow: num(txq.page?.outflow ?? "0") };
  const edit = (updates: ({ id: Id } & TxnPatch)[], done?: (r: { alike?: number }) => void) => {
    const write = l.updateTxns(updates, done);
    txq.patch(updates, write);
    return write;
  };
  /** Gives every transaction called `from` the name `to`, and the imports to come; one undo takes all of it back. */
  const renameAll = async (from: string, to: string, first?: { id: Id; back: TxnPatch }) => {
    try {
      const r = await api.finance.payeeRename({ instanceId, from, to });
      txq.reload();
      l.reload();
      notify.undo(
        `${plural(r.renamed + (first ? 1 : 0), "transaction")} renamed to ${to}`,
        async () => {
          for (let i = 0; i < r.undo.length; i += 1000) await api.db.rowsUpdate({ updates: r.undo.slice(i, i + 1000) });
          if (first) await edit([{ id: first.id, ...first.back }]);
          txq.reload();
          l.reload();
        },
        { description: "The next import uses this name too." },
      );
    } catch (e) {
      notify.fromError(e, "Couldn’t rename them");
    }
  };
  /** Keeps files dropped on a row as its receipts. */
  const attach = async (t: Txn, files: File[]) => {
    const kept = await keepReceipts(files);
    if (!kept.length) return;
    const before = t.receipts ?? [];
    if (await edit([{ id: t.id, receipts: [...before, ...kept].slice(0, 20) }])) notify.undo(`Receipt added to ${t.payee || "the transaction"}`, async () => void (await edit([{ id: t.id, receipts: before }])));
  };
  /** Saves the edit dialog's changes, with an undo that puts back what was there. */
  const saveEdit = async (t: Txn, p: TxnPatch) => {
    // Payees are matched without regard to capitals (Rust `txns_update`). A new spelling of this transaction's own
    // payee renames that payee on all of its transactions (the Undo renames them back); a name that is another
    // payee's in other capitals joins that payee as it is spelled and renames nothing else, so the row shows that
    // spelling at once rather than after the reload.
    const typed = p.payee?.toLowerCase();
    const respell = typed !== undefined && typed === t.payee.toLowerCase();
    const known = typed !== undefined && !respell ? rows.find((r) => r.id !== t.id && !r.splitParent && r.payee.toLowerCase() === typed)?.payee : undefined;
    let alike = 0;
    const ok = await edit([{ id: t.id, ...p, ...(known ? { payee: known } : {}) }], (r) => void (alike = r.alike ?? 0));
    if (!ok) return false;
    reloadOverview();
    const back: TxnPatch = {};
    if (p.payee !== undefined && t.payee.trim()) back.payee = t.payee;
    if (p.amount !== undefined) back.amount = t.amount;
    if (p.date !== undefined) back.date = t.date;
    if (p.accountId !== undefined && t.accountId) back.accountId = t.accountId;
    if ("categoryId" in p) back.categoryId = t.categoryId;
    if (p.memo !== undefined) back.memo = t.memo;
    if (p.receipts !== undefined) back.receipts = t.receipts ?? [];
    // The same name stands on other rows too: offered once, here, where the name was just put right.
    if (p.payee !== undefined && !respell && alike > 0) {
      const to = known ?? p.payee;
      notify.success(`Renamed to ${to}`, {
        description: `${plural(alike, "other")} and the next import say “${t.payee}”.`,
        duration: 10_000,
        action: { label: "Rename all", onClick: () => void renameAll(t.payee, to, { id: t.id, back }) },
      });
      return true;
    }
    notify.undo(
      "Transaction updated",
      async () => {
        if (await edit([{ id: t.id, ...back }])) reloadOverview();
      },
      respell ? { description: `“${t.payee}” is now spelled “${p.payee}” on all its transactions.` } : undefined,
    );
    return true;
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  // the ledger glides down/up as the rule suggestion appears/leaves (no height animation)
  const ledgerRef = useFlip<HTMLElement>(!!suggest, { self: true });
  // A split disclosure resizes its row; for a moment the virtual rows below transition their transform to the new spot.
  const virtRef = useRef<HTMLDivElement>(null);
  const glideTimer = useRef<number | undefined>(undefined);
  const glideRows = () => {
    const el = virtRef.current;
    if (!el) return;
    el.setAttribute("data-glide", "");
    window.clearTimeout(glideTimer.current);
    // The rows glide for 200ms (finance.css .fh-txn-virt[data-glide]); drop the attribute just after.
    glideTimer.current = window.setTimeout(() => el.removeAttribute("data-glide"), 240);
  };
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => 40, overscan: 8 });
  const lastIndex = virt.getVirtualItems().at(-1)?.index ?? 0;
  useEffect(() => {
    if (rows.length && lastIndex >= rows.length - 12 && rows.length < total) txq.loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastIndex, rows.length, total]);

  /**
   * Gives transactions a category. Choosing one is looking the transaction over, so it leaves the To review lane too;
   * Undo puts both back. (Clearing a category reviews nothing.)
   */
  const setCategory = async (ts: Txn[], categoryId: Id | null) => {
    const review = !!categoryId && l.hasReviewed;
    if (review) markedReviewed.current = true;
    if (!(await edit(ts.map((t) => ({ id: t.id, categoryId, ...(review ? { reviewed: true } : {}) }))))) return;
    reloadOverview();
    const name = categoryId ? l.cat.get(categoryId)?.name : undefined;
    notify.undo(
      name ? (ts.length === 1 ? `${ts[0].payee || "Transaction"} is in ${name}` : `${ts.length} transactions are in ${name}`) : "Category cleared",
      async () => {
        if (await edit(ts.map((t) => ({ id: t.id, categoryId: t.categoryId, ...(review && t.reviewed !== null ? { reviewed: t.reviewed } : {}) })))) reloadOverview();
      },
    );
  };

  /** Marks transactions looked over, or not. */
  const setReviewed = async (ts: { id: Id }[], reviewed: boolean) => {
    if (reviewed) markedReviewed.current = true;
    if (!(await edit(ts.map((t) => ({ id: t.id, reviewed }))))) return;
    notify.undo(reviewed ? (ts.length === 1 ? "Marked reviewed" : `${ts.length} marked reviewed`) : "Back in To review", async () => void (await edit(ts.map((t) => ({ id: t.id, reviewed: !reviewed })))));
  };

  /** Everything in the lane, also what has not been scrolled to yet. */
  const reviewAll = async () => {
    const ids: { id: Id }[] = [];
    try {
      for (let offset = 0; offset === ids.length; offset += 1000) {
        const page = await api.finance.txnsQuery({ ...txq.query, offset, limit: 1000 });
        ids.push(...page.rows.map((t) => ({ id: t.id })));
        if (ids.length >= page.total) break;
      }
    } catch (e) {
      notify.fromError(e, "Couldn’t mark them reviewed");
      return;
    }
    await setReviewed(ids, true);
  };

  const chosen = () => rows.filter((t) => selected.has(t.id));
  const clearLook = () => {
    setQ("");
    setSearch("");
    setCategoryId(null);
    setMonth(null);
  };

  const categorize = (t: Txn, categoryId: Id | null) => {
    void setCategory([t], categoryId);
    if (!categoryId) return;
    const key = t.payee.toLowerCase();
    const prev = history.current.get(key);
    const n = prev && prev.categoryId === categoryId ? prev.n + 1 : 1;
    history.current.set(key, { categoryId, n });
    if (n >= 2) setSuggest({ payee: t.payee, categoryId });
  };

  const createRule = async () => {
    if (!suggest) return;
    const cat = l.cat.get(suggest.categoryId);
    try {
      await api.finance.ruleUpsert({ instanceId, rule: { name: `${suggest.payee} → ${cat?.name ?? "category"}`, priority: 5, when: { all: [{ field: "payee", op: "equals", value: suggest.payee }] }, then: { categoryId: suggest.categoryId }, continue: false } });
      const res = await runJob(api.finance.rulesApply({ instanceId, scope: "uncategorized", dryRun: false }));
      notify.success(`Rule created`, { description: res.changed ? `Categorised ${res.changed} more ${res.changed === 1 ? "transaction" : "transactions"}.` : undefined });
      setSuggest(null);
      l.reload();
      reloadOverview();
    } catch (e) {
      notify.fromError(e, "Couldn’t create the rule");
    }
  };

  const applyRules = async () => {
    try {
      const res = await runJob(api.finance.rulesApply({ instanceId, scope: "uncategorized", dryRun: false }));
      notify.success(res.changed ? `Rules categorised ${res.changed} ${res.changed === 1 ? "transaction" : "transactions"}` : "No rule matched the uncategorised transactions");
      l.reload();
      reloadOverview();
    } catch (e) {
      notify.fromError(e, "Couldn’t apply rules");
    }
  };

  const toggle = (id: Id) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const uncategorizedCount = txq.page?.counts.uncategorized ?? l.counts.uncategorized;

  useMoneyAction((a) => {
    if (a.do !== "applyRules") return false;
    void applyRules();
    return true;
  });

  const searchRef = useRef<HTMLInputElement>(null);
  useScreenKeys({ "/": () => searchRef.current?.focus(), "mod+f": () => searchRef.current?.focus() });
  const ids = useMemo(() => rows.map((t) => t.id), [rows]);
  const at = (id: Id) => rows.find((t) => t.id === id);
  const rowEl = (id: Id) => scrollRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(id)}"]`);
  const [menuFor, setMenuFor] = useState<Id | null>(null);
  const keys = useRowKeys({
    ids,
    multi: true,
    jk: true,
    selected,
    onSelect: (s) => setSelected(new Set(s)),
    onOpen: (id) => {
      const t = at(id);
      if (t) setEditing(t);
    },
    onDelete: (which) => void l.deleteTxns(which).then(() => setSelected(new Set())),
    onMenu: (id) => setMenuFor(id),
    onTop: () => searchRef.current?.focus(),
    onEmpty: () => searchRef.current?.focus(),
    scrollTo: (i) => virt.scrollToIndex(i),
    keys: {
      c: ([id]) => {
        if (selected.size > 1) bulkPick.current?.click();
        else rowEl(id)?.querySelector<HTMLElement>("[data-cat]")?.click();
      },
      ...(l.hasReviewed
        ? {
            r: (which: string[]) => {
              const ts = rows.filter((t) => which.includes(t.id) && !t.reviewed);
              if (ts.length) void setReviewed(ts, true);
              setSelected(new Set());
            },
          }
        : {}),
    },
  });
  const bulkPick = useRef<HTMLButtonElement>(null);
  const { ref: keysRef } = keys.list;
  // One function for good: a new one at every render would tell the keys that the list went away.
  const listRef = useCallback(
    (el: HTMLDivElement | null) => {
      scrollRef.current = el;
      keysRef(el);
    },
    [keysRef],
  );
  const hues = useMemo(() => categoryHues(l.categories), [l.categories]);

  // One lane more only when it says something the first does not: usually the two hold the same rows.
  const lanes = [
    ...(l.hasReviewed ? [{ value: "review" as const, label: reviewCount ? `To review ${reviewCount}` : "To review" }] : []),
    { value: "all" as const, label: "All" },
    ...(uncategorizedCount && (!l.hasReviewed || uncategorizedCount !== reviewCount) ? [{ value: "uncategorized" as const, label: `No category ${uncategorizedCount}` }] : []),
  ];
  const lane_ = lanes.some((x) => x.value === filter) ? filter : "all";
  const pickLane = (v: Filter) => {
    setFilter(v);
    // Asking for a lane is done looking: its rows are what is wanted.
    if (q || categoryId || month) clearLook();
  };
  const kind = filter === "income" ? "Income" : filter === "transfers" ? "Transfers" : filter === "receipt" ? "Has a receipt" : filter === "uncategorized" && lane_ === "all" ? "No category" : null;
  const narrowed = [kind, account !== "all" ? l.acct.get(account)?.name : null, categoryId ? (l.cat.get(categoryId)?.name ?? "Category") : null, month ? monthLabel(month) : null].filter(Boolean);
  const widen = () => {
    if (kind) setFilter("all");
    setAccount("all");
    setCategoryId(null);
    setMonth(null);
  };
  const oneAccount = account !== "all" || l.accounts.filter((a) => !a.closed).length < 2;

  return (
    <div className="fh-txns">
      <div className="fh-txn-tools">
        <Input ref={searchRef} size="md" icon={Search} placeholder="Search transactions" title="Payee, note, category or amount" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "ArrowDown" && keys.focus() && e.preventDefault()} clearable onClear={() => setQ("")} wrapperClassName="fh-txn-search" aria-label="Search transactions" />
        <Segmented value={lane_} onValueChange={pickLane} aria-label="Show" options={lanes} />
        <span className="inline-flex items-center">
          <Menu>
            <MenuTrigger asChild>
              <Button size="md" variant={narrowed.length ? "secondary" : "ghost"} icon={ListFilter}>
                {narrowed.length ? narrowed.join(", ") : "Filter"}
              </Button>
            </MenuTrigger>
            <MenuContent align="start" width={220}>
              {(
                [
                  ["all", "Everything"],
                  ["uncategorized", "No category"],
                  ["income", "Income"],
                  ["transfers", "Transfers"],
                  ["receipt", "Has a receipt"],
                ] as const
              ).map(([v, label]) => (
                <MenuCheckboxItem key={v} checked={filter === v} onCheckedChange={() => setFilter(v)}>
                  {label}
                </MenuCheckboxItem>
              ))}
              <MenuSeparator />
              <MenuSub>
                <MenuSubTrigger>Account</MenuSubTrigger>
                <MenuSubContent>
                  <MenuCheckboxItem checked={account === "all"} onCheckedChange={() => setAccount("all")}>
                    All accounts
                  </MenuCheckboxItem>
                  {l.accounts.map((a) => (
                    <MenuCheckboxItem key={a.id} checked={account === a.id} onCheckedChange={() => setAccount(a.id)}>
                      {a.name}
                    </MenuCheckboxItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger>Category</MenuSubTrigger>
                <MenuSubContent>
                  <MenuCheckboxItem checked={!categoryId} onCheckedChange={() => setCategoryId(null)}>
                    All categories
                  </MenuCheckboxItem>
                  {l.categories.map((c) => (
                    <MenuCheckboxItem key={c.id} checked={categoryId === c.id} onCheckedChange={() => setCategoryId(c.id)}>
                      {c.name}
                    </MenuCheckboxItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger>Month</MenuSubTrigger>
                <MenuSubContent>
                  <MenuCheckboxItem checked={!month} onCheckedChange={() => setMonth(null)}>
                    Any month
                  </MenuCheckboxItem>
                  {Array.from({ length: 13 }, (_, i) => addMonths(todayIso().slice(0, 7), -i)).map((m) => (
                    <MenuCheckboxItem key={m} checked={month === m} onCheckedChange={() => setMonth(m)}>
                      {monthLabel(m)}
                    </MenuCheckboxItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
            </MenuContent>
          </Menu>
          {narrowed.length ? <IconButton icon={X} size="sm" label={`Show everything, not only ${narrowed.join(", ")}`} onClick={widen} /> : null}
        </span>
        <span className="fh-txn-tools-end">
          {uncategorizedCount && (filter === "review" || filter === "uncategorized") ? (
            <Button size="sm" variant="link" onClick={applyRules}>
              Apply rules
            </Button>
          ) : null}
          {filter === "review" && total > 0 ? (
            <Button size="sm" variant="link" onClick={() => void reviewAll()}>
              Mark all reviewed
            </Button>
          ) : null}
        </span>
      </div>

      <AnimatePresence initial={false} mode="popLayout">
        {suggest ? (
          <m.div key="suggest" {...disclose}>
            <div className="fh-suggest">
              <span className="flex-1">
                Always put <b>{suggest.payee}</b> in <b>{l.cat.get(suggest.categoryId)?.name}</b>?
              </span>
              <Button size="sm" variant="secondary" onClick={createRule}>
                Make it a rule
              </Button>
              <IconButton size="sm" icon={X} label="Not now" onClick={() => setSuggest(null)} />
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>

      <section className="fh-txn-card" ref={ledgerRef} data-oneaccount={oneAccount ? "" : undefined} data-selecting={selected.size ? "" : undefined}>
        <div
          ref={listRef}
          onKeyDown={keys.list.onKeyDown}
          onKeyUp={keys.list.onKeyUp}
          onFocus={keys.list.onFocus}
          onBlur={keys.list.onBlur}
          className="fh-txn-scroll"
          role="grid"
          aria-rowcount={total}
          aria-label="Transactions. C chooses a category, R marks reviewed, Enter edits."
        >
          {txq.error && !txq.page ? (
            <Quiet title="Couldn’t load the transactions" body={txq.error} action={<Button size="sm" onClick={txq.reload}>Try again</Button>} />
          ) : !txq.page ? (
            <div className="flex flex-col">
              {Array.from({ length: 12 }, (_, k) => (
                <span key={k} className="flex items-center h-10">
                  <Skeleton height={12} width={`${64 + ((k * 13) % 30)}%`} />
                </span>
              ))}
            </div>
          ) : rows.length === 0 && !search && l.counts.txns === 0 ? (
            // A newcomer has nothing to filter yet: point at the two ways in.
            <Quiet
              title="No transactions yet"
              body="Import a file from your bank (CSV, OFX, QFX or QIF), or add one by hand."
              action={
                <div className="flex items-center gap-2">
                  <Button size="md" variant="primary" onClick={openImport}>
                    Import a bank file
                  </Button>
                  <Button size="md" variant="secondary" icon={Plus} onClick={addTxn}>
                    Add a transaction
                  </Button>
                </div>
              }
            />
          ) : rows.length === 0 ? (
            (() => {
              const e = emptyText({ ...scope, filter }, categoryId ? l.cat.get(categoryId)?.name : undefined);
              return (
                <Quiet
                  title={e.title}
                  body={e.body}
                  action={
                    e.clear || filter !== "all" || account !== "all" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          clearLook();
                          if (!search) widen();
                          if (!search) setFilter("all");
                        }}
                      >
                        {search ? "Clear search" : "Show all transactions"}
                      </Button>
                    ) : undefined
                  }
                />
              );
            })()
          ) : (
            <div ref={virtRef} className="fh-txn-virt" style={{ height: virt.getTotalSize(), position: "relative" }}>
              {virt.getVirtualItems().map((vi) => {
                const t = rows[vi.index];
                const prev = rows[vi.index - 1];
                return (
                  <div key={t.id} data-index={vi.index} ref={virt.measureElement} className="absolute left-0 right-0" style={{ transform: `translateY(${vi.start}px)` }}>
                    <TxnRow
                      t={t}
                      row={keys.row(t.id)}
                      click={keys.click(t.id)}
                      newDay={!prev || prev.date !== t.date}
                      review={filter === "review"}
                      selected={selected.has(t.id)}
                      hueOf={t.categoryId ? hues.get(t.categoryId) : undefined}
                      menu={menuFor === t.id}
                      onMenu={(o) => setMenuFor(o ? t.id : null)}
                      onToggle={() => toggle(t.id)}
                      onDisclose={glideRows}
                      onCategorize={(c) => categorize(t, c)}
                      onSplit={() => setSplitting(t)}
                      onEdit={() => setEditing(t)}
                      onDelete={() => void l.deleteTxns([t.id])}
                      onReceipt={(files) => void (files ? Promise.resolve(files) : pickFiles(RECEIPT_TYPES, true)).then((f) => attach(t, f))}
                      onRenameAll={() => setRenaming(t)}
                      showPending={account !== "all"}
                      onReviewed={t.reviewed === null ? undefined : () => void setReviewed([t], !t.reviewed)}
                      onTransfer={(to) => void l.linkTransfer(t, to).then((ok) => ok && reloadOverview())}
                      onCleared={() => void edit([{ id: t.id, cleared: t.cleared === "uncleared" ? "cleared" : "uncleared" }]).then(reloadOverview)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {total > 0 ? (
          <div className="fh-txn-foot">
            <span>{filter === "review" ? "Give each one a category, or mark it reviewed." : plural(total, "transaction")}</span>
            <span className="ml-auto tabular">
              In <Amount value={toMoney(totals.inflow, l.currency || undefined)} />, out <Amount value={toMoney(totals.outflow, l.currency || undefined)} />
            </span>
          </div>
        ) : null}
      </section>
      <AnimatePresence>
        {selected.size ? (
          <m.div key="bulk" initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, transition: { duration: 0.12 } }} transition={spring.thumb} className="fh-bulk" role="toolbar" aria-label="Selected transactions">
            <span className="font-medium tabular">
              <RollingNumber value={selected.size} countUp={false} /> selected
            </span>
            <CategoryPicker
              categories={l.categories}
              value={null}
              onChange={(c) => {
                void setCategory(chosen(), c);
                setSelected(new Set());
              }}
              trigger={
                <Button ref={bulkPick} size="sm" variant="secondary" iconRight={ChevronDown}>
                  Categorise
                </Button>
              }
            />
            {l.hasReviewed ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void setReviewed(chosen().filter((t) => !t.reviewed), true);
                  setSelected(new Set());
                }}
              >
                Mark reviewed
              </Button>
            ) : null}
            <Menu>
              <MenuTrigger asChild>
                <IconButton icon={MoreHorizontal} size="sm" label="More for the selected transactions" />
              </MenuTrigger>
              <MenuContent align="end" width={200}>
                <MenuItem
                  icon={Check}
                  onSelect={() => {
                    const open = chosen().filter((t) => t.cleared === "uncleared");
                    if (open.length) void edit(open.map((t) => ({ id: t.id, cleared: "cleared" }))).then((ok) => ok && notify.undo(open.length === 1 ? "Marked cleared" : `${open.length} marked cleared`, async () => void (await edit(open.map((t) => ({ id: t.id, cleared: "uncleared" }))))));
                    setSelected(new Set());
                  }}
                >
                  Mark cleared
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={Trash2} destructive onSelect={() => void l.deleteTxns([...selected]).then(() => setSelected(new Set()))}>
                  Delete
                </MenuItem>
              </MenuContent>
            </Menu>
            <IconButton icon={X} size="sm" label="Clear selection" onClick={() => setSelected(new Set())} />
          </m.div>
        ) : null}
      </AnimatePresence>

      <Suspense fallback={null}>
        {renaming ? <RenameDialog from={renaming.payee} onClose={() => setRenaming(null)} onSave={(to) => renameAll(renaming.payee, to)} /> : null}
        {splitting ? <SplitDialog txn={splitting} onClose={() => setSplitting(null)} /> : null}
        {editing ? <EditDialog txn={editing} onClose={() => setEditing(null)} onSave={(p) => saveEdit(editing, p)} onSplit={() => { setSplitting(editing); setEditing(null); }} /> : null}
      </Suspense>
    </div>
  );
}

interface TxnRowProps {
  t: Txn;
  row: RowProps;
  click: { onMouseDown: React.MouseEventHandler<HTMLElement>; onClick: React.MouseEventHandler<HTMLElement> };
  newDay: boolean;
  /** In the To review lane: the row can be marked reviewed in place. */
  review: boolean;
  selected: boolean;
  /** Its category's colour. */
  hueOf?: string;
  menu: boolean;
  onMenu: (open: boolean) => void;
  /** Mark rows the bank has not cleared: while one account is shown, to compare it with the bank. */
  showPending: boolean;
  onToggle: () => void;
  onDisclose?: () => void;
  onCategorize: (c: Id | null) => void;
  onSplit: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Keeps these files with it, or asks for them. */
  onReceipt: (files?: File[]) => void;
  onRenameAll: () => void;
  onCleared: () => void;
  /** Absent when transactions have no Reviewed column. */
  onReviewed?: () => void;
  /** Makes it a transfer to or from this account; `null`: no transfer any more. */
  onTransfer: (accountId: Id | null) => void;
}

/** The handlers are new at every render and do the same thing for the same row, so an arrow key redraws two rows. */
const sameRow = (a: TxnRowProps, b: TxnRowProps) =>
  a.t === b.t && a.newDay === b.newDay && a.review === b.review && a.selected === b.selected && a.hueOf === b.hueOf && a.menu === b.menu && a.showPending === b.showPending && a.row.tabIndex === b.row.tabIndex && a.row["data-row-active"] === b.row["data-row-active"];

const TxnRow = memo(function TxnRow(p: TxnRowProps) {
  const { t, newDay, selected, showPending } = p;
  const l = useLedgerCtx();
  const [open, setOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const cat = t.categoryId ? l.cat.get(t.categoryId) : undefined;
  const acct = t.accountId ? l.acct.get(t.accountId) : undefined;
  const twinAcct = t.transferAccountId ? l.acct.get(t.transferAccountId) : undefined;
  const others = l.accounts.filter((a) => !a.closed && a.id !== t.accountId);
  const name = t.payee || "Unknown payee";
  const bank = bankText(t);
  // Your own note, else what the bank wrote when the payee alone does not say it.
  const note = t.memo || (p.review ? bank : "");
  return (
    <div
      className={cn("fh-txn", selected && "is-selected", newDay && "is-newday", dropping && "is-dropping")}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        p.onReceipt([...e.dataTransfer.files]);
      }}
    >
      <div className="fh-txn-main" role="row" aria-label={`${name}, ${dayLabel(t.date)}`} {...p.row} {...p.click}>
        <span className="fh-txn-sel">
          <Checkbox tabIndex={-1} checked={selected} onCheckedChange={p.onToggle} aria-label={`Select ${name}`} />
        </span>
        <span className="fh-txn-date tabular">{newDay ? `${weekdayLabel(t.date)}, ${dayLabel(t.date)}` : null}</span>
        {/* The payee opens the edit dialog (fix1 walk-enc#2): a mistyped payee, amount, date or account is fixed in place. */}
        <button type="button" tabIndex={-1} className="fh-txn-payee" onClick={p.onEdit} aria-label={`Edit ${name}`} title={t.raw || undefined}>
          <span className="truncate">{name}</span>
          {t.receipts?.length ? <Paperclip size={12} className="fh-txn-clip" aria-label="Has a receipt" /> : null}
          {note ? <span className="fh-txn-note truncate">{note}</span> : null}
        </button>
        <span className="fh-txn-cat">
          {t.transferId ? (
            <span className="mo-cat">
              <ArrowLeftRight size={12} className="text-icon" aria-hidden />
              <span className="truncate">{twinAcct ? `${t.amount < 0 ? "To" : "From"} ${twinAcct.name}` : "Transfer"}</span>
            </span>
          ) : t.splits.length ? (
            <button type="button" tabIndex={-1} data-cat="" className="mo-cat" onClick={() => { p.onDisclose?.(); setOpen((v) => !v); }} aria-expanded={open}>
              <Split size={12} className="text-icon" aria-hidden />
              <span className="truncate">Split in {t.splits.length}</span>
              <ChevronDown size={12} className="fh-txn-caret" aria-hidden />
            </button>
          ) : (
            <CategoryPicker
              categories={l.categories}
              value={t.categoryId}
              onChange={p.onCategorize}
              income={t.amount > 0}
              transfer={{ accounts: others, out: t.amount < 0, onPick: p.onTransfer }}
              trigger={
                <button type="button" tabIndex={-1} data-cat="" className="mo-cat" data-none={cat ? undefined : ""} aria-label={`Category for ${name}: ${cat?.name ?? "none"}`}>
                  <i className="mo-dot" style={cat ? ({ "--c": hue(p.hueOf) } as React.CSSProperties) : undefined} data-none={cat ? undefined : ""} aria-hidden />
                  <span className="truncate">{cat?.name ?? "Add category"}</span>
                  <ChevronDown size={12} className="fh-txn-caret" aria-hidden />
                </button>
              }
            />
          )}
        </span>
        <span className="fh-txn-acct truncate">
          {acct?.name ?? ""}
          {showPending && t.cleared === "uncleared" ? "Pending" : ""}
        </span>
        <span className="fh-txn-end">
          {p.review && p.onReviewed ? <IconButton tabIndex={-1} icon={Check} size="sm" label={`Mark ${name} reviewed`} className="fh-txn-more" onClick={p.onReviewed} /> : null}
          <Menu open={p.menu} onOpenChange={p.onMenu}>
            <MenuTrigger asChild>
              <IconButton tabIndex={-1} icon={MoreHorizontal} size="sm" label={`More for ${name}`} className="fh-txn-more" />
            </MenuTrigger>
            <MenuContent align="end" width={220}>
              <MenuItem icon={Pencil} shortcut="Enter" onSelect={p.onEdit}>
                Edit…
              </MenuItem>
              <MenuItem icon={Split} onSelect={p.onSplit} disabled={!!t.transferId}>
                {t.splits.length ? "Edit split…" : "Split…"}
              </MenuItem>
              <MenuItem icon={Paperclip} onSelect={() => p.onReceipt()}>
                Add a receipt…
              </MenuItem>
              {t.payee ? (
                <MenuItem icon={PenLine} onSelect={p.onRenameAll}>
                  Rename everywhere…
                </MenuItem>
              ) : null}
              {t.transferId ? (
                <MenuItem icon={ArrowLeftRight} onSelect={() => p.onTransfer(null)}>
                  Not a transfer
                </MenuItem>
              ) : t.splits.length || !others.length ? null : (
                <MenuSub>
                  <MenuSubTrigger icon={ArrowLeftRight}>{t.amount < 0 ? "Transfer to" : "Transfer from"}</MenuSubTrigger>
                  <MenuSubContent>
                    {others.map((a) => (
                      <MenuItem key={a.id} onSelect={() => p.onTransfer(a.id)}>
                        {a.name}
                      </MenuItem>
                    ))}
                  </MenuSubContent>
                </MenuSub>
              )}
              {p.onReviewed ? (
                <MenuItem icon={Check} shortcut={t.reviewed ? undefined : "R"} onSelect={p.onReviewed}>
                  {t.reviewed ? "Back to review" : "Mark reviewed"}
                </MenuItem>
              ) : null}
              <MenuItem icon={Check} onSelect={p.onCleared}>
                {t.cleared === "uncleared" ? "Mark cleared" : "Mark uncleared"}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} destructive onSelect={p.onDelete}>
                Delete
              </MenuItem>
            </MenuContent>
          </Menu>
        </span>
        <span className="fh-txn-amt">
          <Amount value={toMoney(t.amount, acct?.currency || l.currency || undefined)} signed={t.amount > 0} className={cn("font-medium", t.amount > 0 && !t.transferId && "emp-gain")} align="end" />
        </span>
      </div>
      <AnimatePresence initial={false} mode="popLayout">
        {open && t.splits.length ? (
          <m.div key="splits" {...disclose}>
            {t.splits.map((s) => (
              <div key={s.id} className="fh-txn-split">
                <CornerDownRight size={12} className="text-icon" aria-hidden />
                <span className="flex-1">{(s.categoryId ? l.cat.get(s.categoryId)?.name : undefined) ?? "No category yet"}</span>
                <Amount value={toMoney(s.amount, acct?.currency || l.currency || undefined)} align="end" />
              </div>
            ))}
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}, sameRow);
