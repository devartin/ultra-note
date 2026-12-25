/**
 * Money HQ (§16.2; PROGRAMME-v3 K4): the personal-finance hub. Five tabs — Overview · Transactions · Budget ·
 * Accounts (net worth inside) · Plan (Bills, Goals, Forecast, Debt). It always lands on Overview; the old tab
 * routes still work: `recurring`, `debt`, `forecast` and `goals` open Plan at that section, `networth` redirects to
 * Accounts with its history open. The band holds what the open tab needs (at most the month, Import and the one accent
 * key); everything else is in the More menu and in the palette (../commands.ts), which reach the tabs through
 * `moneyRequest`. The import wizard and the rules editor open as sheets.
 */
import { AppMenuFor } from "@/features/lifeapps/AppMenuFor";
import { appName } from "@/features/lifeapps/identity";
import { FileUp, ListFilter, Plus, Scale, Wallet } from "lucide-react";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ROUTE_READY_EVENT } from "@/app/routeReady";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { api } from "@/backend";
import type { FinanceOverview, FinanceTxnFilter, Id } from "@/backend/types";
import { navigate } from "@/app/router";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { MadeMenu } from "@/ui/lists/MadeMenu";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { MenuItem, MenuSub, MenuSubContent, MenuSubTrigger } from "@/ui/Menu";
import { Skeleton } from "@/ui/Skeleton";
import type { TabItem } from "@/ui/Tabs";
import { addMonths, todayIso } from "../shared/format";
import { readKey, useAsync, useDbChanged } from "../shared/hooks";
import { noteAppCurrency } from "../shared/currency";
import { MoneyFieldCurrency } from "@/ui/MoneyField";
import { Disclaimer, HubPage, Quiet } from "../shared/ui";
import { useFinanceImportRequest, type FinanceImportFile } from "../ImportWizard/request";
import { readyLazy } from "../shared/readyLazy";
import { LedgerContext, useLedger, type Txn } from "./ledger";
import { Overview, primeOverview } from "./Overview";
import { moneyRequest, type MoneyAction } from "./request";
import { MonthSwitch } from "./widgets";
import "./money.css";

const TabPending = () => <Skeleton height={420} radius={10} />;
const Transactions = readyLazy(() => import("./Transactions"), <TabPending />);
const Budget = readyLazy(() => import("./Budget"), <TabPending />);
const Accounts = readyLazy(() => import("./Accounts"), <TabPending />);
const Plan = readyLazy(() => import("./Plan"), <TabPending />);
const AddDialog = lazy(() => import("./TxnDialogs").then((m) => ({ default: m.AddDialog })));
const ImportWizard = lazy(() => import("../ImportWizard/ImportWizard"));
const RulesEditor = lazy(() => import("../Rules/RulesEditor"));

export interface MoneyHQProps {
  instanceId: Id;
  tab?: string;
}

export type MoneyTab = "overview" | "transactions" | "budget" | "accounts" | "plan";
export type PlanSection = "recurring" | "debt" | "forecast" | "goals";
/** Anything `go()` accepts: a tab, a Plan section, or the old Net worth tab (now inside Accounts). */
export type MoneyDest = MoneyTab | PlanSection | "networth";

const TABS: MoneyTab[] = ["overview", "transactions", "budget", "accounts", "plan"];
export const PLAN_SECTIONS: PlanSection[] = ["recurring", "goals", "forecast", "debt"];

/** Where a route's `tab` lands: old tabs map to their new homes. Unknown tabs land on Overview. */
export function resolveMoneyTab(tab: string | undefined): { tab: MoneyTab; section: PlanSection; redirect?: MoneyTab } {
  if (tab === "networth") return { tab: "accounts", section: "recurring", redirect: "accounts" };
  if (PLAN_SECTIONS.includes(tab as PlanSection)) return { tab: "plan", section: tab as PlanSection };
  if (tab === "plan") return { tab: "plan", section: "recurring" };
  return { tab: TABS.includes(tab as MoneyTab) ? (tab as MoneyTab) : "overview", section: "recurring" };
}

/** What a link into the Transactions tab asks it to show, once. */
export interface TxnTarget {
  filter?: FinanceTxnFilter;
  /** Only this category (its split parts too). */
  categoryId?: Id;
  /** Only this month (`YYYY-MM`). */
  month?: string;
  accountId?: Id;
  /** Open this transaction for editing. */
  edit?: Txn;
}

interface MoneyCtx {
  instanceId: Id;
  /** The month Overview and Budget show: up to this one, and on Budget the next one too, so it can be planned. */
  month: string;
  setMonth: (m: string) => void;
  overview: FinanceOverview | undefined;
  overviewLoading: boolean;
  reloadOverview: () => void;
  go: (tab: MoneyDest, txns?: TxnTarget) => void;
  openImport: () => void;
  openRules: () => void;
  /** Opens "Add a transaction" (N on every tab). */
  addTxn: () => void;
  /** What the band, the More menu or the palette asked the open tab to do; see {@link useMoneyAction}. */
  action: MoneyAction | null;
  ask: (a: MoneyAction | null) => void;
  /** Handed to the Transactions tab once. */
  txnTarget: TxnTarget | null;
  clearTxnTarget: () => void;
  /** The Plan tab's open section. */
  planSection: PlanSection;
  /** Remembers it, so the Plan tab opens there next time. */
  keepPlanSection: (s: PlanSection) => void;
}

const Ctx = createContext<MoneyCtx | null>(null);
export function useMoney(): MoneyCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("Money HQ context missing");
  return c;
}

/** Runs `take` for what the open tab is asked to do. It returns true for what it took. */
export function useMoneyAction(take: (a: MoneyAction) => boolean): void {
  const { action, ask } = useMoney();
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (action && latest.current(action)) ask(null);
  }, [action, ask]);
}

export default function MoneyHQ({ instanceId, tab }: MoneyHQProps) {
  const resolved = resolveMoneyTab(tab);
  const current = resolved.tab;
  const thisMonth = todayIso().slice(0, 7);
  const lastMonth = current === "budget" ? addMonths(thisMonth, 1) : thisMonth;
  const [chosen, setMonth] = useState(thisMonth);
  // Next month exists on Budget only: anywhere else there is nothing in it yet.
  const month = chosen > lastMonth ? thisMonth : chosen;
  // The first frame's reads go out while the hub renders, not from the cards' effects after the skeleton frame has
  // painted (3d M1); the hooks below and the Overview's cards join them.
  useState(() => primeOverview(instanceId, month, current === "overview"));
  const [importOpen, setImportOpen] = useState<{ file?: FinanceImportFile } | null>(null);
  const [rulesOpen, setRulesOpen] = useState<false | "rules" | "shops">(false);
  const [adding, setAdding] = useState(false);
  const [action, setAction] = useState<MoneyAction | null>(() => (tab === "networth" ? { do: "networth" } : null));
  const [txnTarget, setTxnTarget] = useState<TxnTarget | null>(null);
  const ledger = useLedger(instanceId);
  const overview = useAsync(() => api.finance.overview({ instanceId, month }), [instanceId, month], { cacheKey: readKey("finance_overview", { instanceId, month }) });
  useDbChanged(ledger.dbIds, overview.reload, 260);
  // Figures formatted on this screen default to the currency chosen in the app's setup, not the vault's (r5-apps-currency).
  const appCurrency = ledger.currency || overview.data?.netWorth.currency || "";
  noteAppCurrency(instanceId, appCurrency);

  // Old routes: the Net worth tab now lives in Accounts.
  useEffect(() => {
    if (!resolved.redirect) return;
    if (tab === "networth") setAction({ do: "networth" });
    navigate({ t: "app", instanceId, tab: resolved.redirect }, { replace: true });
  }, [resolved.redirect, tab, instanceId]);
  // Tab panels are code-split; fetch them once the first screen has settled (at idle), so switching tabs never shows
  // a placeholder and their download and compile never compete with the first frame (3d M1).
  useEffect(() => {
    let idle = 0;
    let done = false;
    const load = () => {
      if (done) return;
      done = true;
      window.removeEventListener(ROUTE_READY_EVENT, onReady);
      idle = requestIdle(() => void Promise.all([Transactions, Budget, Accounts, Plan].map((t) => t.load())).catch(() => undefined), { timeout: 1500 });
    };
    const onReady = () => load();
    window.addEventListener(ROUTE_READY_EVENT, onReady);
    const cap = window.setTimeout(load, 3000);
    return () => {
      window.removeEventListener(ROUTE_READY_EVENT, onReady);
      window.clearTimeout(cap);
      cancelIdle(idle);
    };
  }, []);
  // A finance import requested from elsewhere (shell Import, ⌘K, first run) opens the wizard here.
  const pendingImport = useFinanceImportRequest((s) => (s.pending?.instanceId === instanceId ? s.pending : null));
  useEffect(() => {
    if (!pendingImport) return;
    const req = useFinanceImportRequest.getState().take(instanceId);
    if (req) setImportOpen({ file: req.file });
  }, [pendingImport, instanceId]);

  const lastSection = useRef<PlanSection>("recurring");
  const keepPlanSection = useCallback((x: PlanSection) => void (lastSection.current = x), []);
  const go = useCallback(
    (t: MoneyDest, txns?: TxnTarget) => {
      if (txns) setTxnTarget(txns);
      const dest = t === "networth" ? "accounts" : t === "plan" ? lastSection.current : t;
      navigate({ t: "app", instanceId, tab: dest === "overview" ? undefined : dest });
    },
    [instanceId],
  );
  const ctx = useMemo<MoneyCtx>(
    () => ({
      instanceId,
      month,
      setMonth,
      overview: overview.data,
      overviewLoading: overview.loading && !overview.data,
      reloadOverview: overview.reload,
      go,
      openImport: () => setImportOpen({}),
      openRules: () => setRulesOpen("rules"),
      addTxn: () => setAdding(true),
      action,
      ask: setAction,
      txnTarget,
      clearTxnTarget: () => setTxnTarget(null),
      planSection: resolved.section,
      keepPlanSection,
    }),
    [instanceId, month, overview.data, overview.loading, overview.reload, go, action, txnTarget, resolved.section, keepPlanSection],
  );
  // The palette's Money commands and the More menu (request.ts): the sheets open here, the rest is for the tab.
  moneyRequest.useRequest(instanceId, (a) => {
    if (a.do === "addTxn") setAdding(true);
    else if (a.do === "rules" || a.do === "knownShops") setRulesOpen(a.do === "rules" ? "rules" : "shops");
    else if (a.do === "receipts") setTxnTarget({ filter: "receipt" });
    else if (a.do === "review" || a.do === "uncategorized") setTxnTarget({ filter: a.do });
    else setAction(a);
  });
  useScreenKeys({ n: () => setAdding(true) });
  const root = useWorkspace((st) => st.lifeapps.find((i) => i.id === instanceId)?.rootPageId);

  // `review.count` when the Reviewed property exists, else `uncat.count` (definitions.ts). Unknown until loaded.
  const loaded = !ledger.loading;
  const toReview = ledger.hasReviewed ? ledger.counts.toReview : null;
  const uncategorized = overview.data?.uncategorized ?? null;
  const tabCount = toReview ?? uncategorized ?? 0;
  const tabs: TabItem<MoneyTab>[] = [
    { value: "overview", label: "Overview" },
    {
      value: "transactions",
      label: (
        <>
          Transactions
          {loaded && tabCount ? <span className="sr-only">, {tabCount} to review</span> : null}
        </>
      ),
      count: loaded && tabCount ? tabCount : undefined,
    },
    { value: "budget", label: "Budget" },
    { value: "accounts", label: "Accounts" },
    { value: "plan", label: "Plan" },
  ];
  // Before the first transaction the screen itself says what to do; the band keeps still.
  const fresh = loaded && ledger.counts.txns === 0;
  const open = ledger.accounts.filter((a) => !a.closed);
  const month_ = current === "overview" || current === "budget" ? <MonthSwitch month={month} last={lastMonth} onChange={setMonth} /> : null;
  const importKey = (
    <Button variant="secondary" size="md" icon={FileUp} onClick={() => setImportOpen({})}>
      Import
    </Button>
  );
  const key = (label: string, run: () => void, hint?: string) => (
    <Button variant="primary" size="md" icon={Plus} onClick={run} kbd={hint}>
      {label}
    </Button>
  );
  const actions =
    current === "overview" ? (
      fresh ? null : (
        <>
          {month_}
          {importKey}
          {key("Add transaction", () => setAdding(true))}
        </>
      )
    ) : current === "transactions" ? (
      fresh ? null : (
        <>
          {importKey}
          {key("Add transaction", () => setAdding(true))}
        </>
      )
    ) : current === "budget" ? (
      month_
    ) : current === "accounts" ? (
      key("Add account", () => setAction({ do: "addAccount" }))
    ) : resolved.section === "recurring" ? (
      key("Add bill or income", () => setAction({ do: "addBill" }))
    ) : resolved.section === "goals" ? (
      key("New goal", () => setAction({ do: "addGoal" }))
    ) : null;
  const more = (
    <>
      <MenuItem icon={Plus} shortcut="N" onSelect={() => setAdding(true)}>
        Add transaction…
      </MenuItem>
      <MenuItem icon={FileUp} onSelect={() => setImportOpen({})}>
        Import…
      </MenuItem>
      <MenuItem icon={ListFilter} onSelect={() => setRulesOpen("rules")}>
        Rules…
      </MenuItem>
      {open.length ? (
        <MenuSub>
          <MenuSubTrigger icon={Scale}>Reconcile</MenuSubTrigger>
          <MenuSubContent>
            {open.map((a) => (
              <MenuItem
                key={a.id}
                onSelect={() => {
                  setAction({ do: "reconcile", accountId: a.id });
                  go("accounts");
                }}
              >
                {a.name}
              </MenuItem>
            ))}
          </MenuSubContent>
        </MenuSub>
      ) : null}
      <MadeMenu rootPageId={root} first={current === "transactions" ? ledger.dbs.transactions : current === "budget" ? ledger.dbs.categories : current === "accounts" ? ledger.dbs.accounts : null} />
    </>
  );

  if (ledger.error && !ledger.loading && !ledger.dbs.transactions) {
    return (
      <HubPage icon={Wallet} tone="jade" title={appName("money-hq")} menu={<AppMenuFor instanceId={instanceId} title={appName("money-hq")} />}>
        <Quiet title="This app’s databases are missing" body="Restore them from Trash, or set the app up again from the app gallery." action={<Button variant="primary" onClick={() => navigate({ t: "lifeapps", appId: "money-hq" })}>Open the app gallery</Button>} />
      </HubPage>
    );
  }

  return (
    <Ctx.Provider value={ctx}>
      <LedgerContext.Provider value={ledger}>
        <MoneyFieldCurrency.Provider value={appCurrency || null}>
        <HubPage
          icon={Wallet}
          tone="jade"
          title={appName("money-hq")}
          menu={<AppMenuFor instanceId={instanceId} title={appName("money-hq")} extra={more} />}
          actions={actions}
          tabs={tabs}
          tab={current}
          onTab={(t) => go(t)}
          footer={<Disclaimer />}
        >
          {/* Panels are preloaded above; a null fallback never paints placeholder content over real data. */}
          <Suspense fallback={null}>
            {current === "overview" ? <Overview /> : null}
            {current === "transactions" ? <Transactions.C /> : null}
            {current === "budget" ? <Budget.C /> : null}
            {current === "accounts" ? <Accounts.C /> : null}
            {current === "plan" ? <Plan.C /> : null}
          </Suspense>
        </HubPage>
        <Suspense fallback={null}>
          {importOpen ? <ImportWizard instanceId={instanceId} open onOpenChange={(o) => !o && setImportOpen(null)} initialFile={importOpen.file} /> : null}
          {adding ? (
            <AddDialog
              onClose={() => setAdding(false)}
              // A hand-entered row is reviewed already: the list shows it, not a lane it is not in.
              onAdded={() => current === "transactions" && setTxnTarget({ filter: "all" })}
            />
          ) : null}
          {rulesOpen ? <RulesEditor instanceId={instanceId} open shops={rulesOpen === "shops"} onOpenChange={(o) => !o && setRulesOpen(false)} /> : null}
        </Suspense>
        </MoneyFieldCurrency.Provider>
      </LedgerContext.Provider>
    </Ctx.Provider>
  );
}
