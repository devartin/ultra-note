/**
 * Taxes client data: the household profile (setup answers and the Estimator's figures, kv `ui.tax`, one per tax
 * year), the Document checklist, Deductions and Estimated payments databases (by role), figures pulled from
 * Investments, and the estimate they lead to. What they mean is worked out in `model.ts`.
 *
 * `profile:<instance>` holds the open year's figures; the other years' are kept at `profile:<instance>:<year>`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { CellValue, Id, TaxDocStatus, TaxEstimate, TaxInput, TaxPackInfo, TaxRecords } from "@/backend/types";
import { useWorkspace } from "@/stores/workspace";
import { notify } from "@/stores/toasts";
import { fmtCompact, fmtMoney, fmtWhole, num } from "../finance/shared/format";
import { baseCurrency } from "../finance/shared/currency";
import { useAsync, useDbChanged } from "../finance/shared/hooks";
import { usePortfolioBook } from "../portfolio/data";
import { taxProfileFromAnswers } from "@/features/lifeapps/taxProfile";
import { buildInput, deductionsOfYear, defaultProfile, documentsOfYear, filingDeadline, hasIncome, loggedCosts, packForYear, runEstimate, startYear, workingYear, yearToOpen, type LoggedCosts, type TaxProfile } from "./model";

export { defaultProfile, type TaxProfile } from "./model";

export interface DocRow {
  id: Id;
  name: string;
  issuer: string;
  purpose: string;
  expected: string | null;
  status: string;
  notes: string;
}
export interface DedRow {
  id: Id;
  desc: string;
  date: string | null;
  /** The row's `taxded.category` option id (a generated id on desktop, the key in the mock). */
  category: string;
  categoryName: string;
  /** The category key (`TAX_DEDUCTION_CATEGORIES`), matched by option id then name; "other" when unknown. */
  key: string;
  /** The tax engine's itemised kind (charity, medical, salt, mortgage), or null when the category is not itemisable. */
  kind: string | null;
  amount: number;
  /** Deductible share as a fraction (1 = 100%), as stored on both backends. */
  pct: number;
  /** `amount × pct`, computed exactly by the backend. */
  deductible: number;
  payee: string;
  receipt: boolean;
}

/** Itemisable engine kinds (TaxInput.deductions.itemized[].kind). */
export const ITEMIZED_KINDS = ["charity", "medical", "salt", "mortgage"] as const;

/**
 * `taxded.pct` is a fraction (1 = 100%) on both backends (number property, format "percent"). A value above 1 can
 * only be a whole percentage typed into the cell, so read it as one rather than multiplying an amount by 100.
 */
export function deductibleShare(v: number | null | undefined): number {
  if (v == null || !Number.isFinite(v) || v < 0) return 1;
  return v > 1 ? Math.min(v / 100, 1) : v;
}

/** `taxded.receipt` is a files property on desktop and a checkbox in the mock: either counts as kept. */
export function hasReceipt(v: CellValue | null | undefined): boolean {
  if (!v) return false;
  if (v.t === "check") return v.v;
  if (v.t === "files") return v.v.length > 0;
  return false;
}
export interface PayRow {
  id: Id;
  period: string;
  due: string | null;
  amount: number;
  paidOn: string | null;
}

export interface TaxData {
  year: number;
  /** Opens another tax year; its own figures when it has any, else ones started from the open year's. */
  setYear: (year: number) => void;
  profile: TaxProfile | null;
  setProfile: (p: Partial<TaxProfile>) => void;
  /** The Taxes databases (for links and change events). */
  dbs: TaxRecords["dbs"];
  /** The open year's documents and deductions; `docs` of the year before, for a checklist that starts from them. */
  docs: DocRow[];
  docsBefore: DocRow[];
  deductions: DedRow[];
  payments: PayRow[];
  pulled: { label: string; kind: TaxInput["incomes"][number]["kind"]; amount: number; source: string }[];
  /** The year's logged costs that change the estimate, and how much of each does. */
  logged: LoggedCosts;
  /** The year's deductions summed in whole cents (exact): every row, the itemisable ones, and by category, largest first. */
  deductionTotals: { all: number; itemisable: number; byCategory: [string, { name: string; total: number; n: number }][] };
  input: TaxInput | null;
  estimate: TaxEstimate | undefined;
  /** The IRA contribution in the estimate and the part of it that lowers the tax. */
  ira: { entered: number; deductible: number };
  estimating: boolean;
  /** Why there is no estimate (the records, the rules or the estimate could not be read), and asking again. */
  problem: string | null;
  retry: () => void;
  /** Some income is typed or comes from Investments: without any there is nothing to estimate. */
  hasIncome: boolean;
  /** Has a retirement plan at work: what the profile says, else whether Investments has such an account. */
  workPlan: boolean;
  /** Works out an estimate for a what-if, by the same rules as the hub's own. */
  tryOut: (input: TaxInput) => Promise<{ estimate: TaxEstimate; ira: { entered: number; deductible: number } }>;
  /** The rules in use: the year's own, else the nearest year's (`borrowedRules` says which). */
  pack: TaxPackInfo | undefined;
  packs: TaxPackInfo[] | undefined;
  /** ISO 4217 currency for every tax figure: the estimate's, else the pack's, else the workspace base currency. */
  currency: string;
  reload: () => void;
  /** The year's records have been read. */
  loaded: boolean;
  /** The year's itemisable totals by kind, as the estimate gets them. */
  itemized: TaxRecords["itemized"];
  /** Adds last year's forms to this year's checklist, a year later and still to come. */
  startChecklist: () => Promise<void>;
  setDocStatus: (id: Id, status: string) => Promise<void>;
  addDeduction: (d: { desc: string; date: string; category: string; amount: number; payee: string; receipt: boolean }) => Promise<void>;
  /** The `taxded.receipt` property's type: a checkbox (mock) is ticked from the log dialog, files (desktop) are attached in the database. */
  receiptField: "checkbox" | "files" | null;
  /** Records an estimated payment for `period` (its `due` date files it under the plan's year). */
  recordPayment: (period: string, amount: number, date: string, due?: string) => Promise<void>;
  /** Outside the US: the Generic organizer (pack `generic`), with no estimate (r1-apps-r4#2). */
  organizer: boolean;
}

/**
 * The currency tax figures are in: the estimate's, else the pack's (both additive), else the one the organizer's
 * records are kept in (its Deductions column, fixed when it was made), else the workspace base currency.
 */
export function taxCurrency(est?: TaxEstimate | null, pack?: TaxPackInfo | null, recorded?: string | null): string {
  return est?.currency ?? pack?.currency ?? (recorded || baseCurrency());
}

/** The year's deductions added up in whole cents: every row, the itemisable ones, and by category, largest first. */
export function deductionTotals(rows: TaxRecords["deductions"]): TaxData["deductionTotals"] {
  const cents = (s: string) => Math.round(num(s) * 100);
  let all = 0;
  let itemisable = 0;
  const cats = new Map<string, { name: string; total: number; n: number }>();
  for (const d of rows) {
    const c = cents(d.deductible);
    all += c;
    if (d.kind !== null) itemisable += c;
    const e = cats.get(d.key);
    if (e) {
      e.total += c;
      e.n += 1;
    } else cats.set(d.key, { name: d.categoryName, total: c, n: 1 });
  }
  const byCategory = [...cats.entries()].sort(([, a], [, b]) => b.total - a.total).map(([k, v]): [string, typeof v] => [k, { ...v, total: v.total / 100 }]);
  return { all: all / 100, itemisable: itemisable / 100, byCategory };
}

/** Money formatters bound to a tax currency (whole units, exact, compact). */
export function taxMoney(currency: string) {
  return {
    whole: (v: string | number, o: { signed?: boolean } = {}) => fmtWhole(v, { ...o, currency }),
    money: (v: string | number, o: { noCents?: boolean; signed?: boolean } = {}) => fmtMoney(v, currency, o),
    compact: (v: number, signed = false) => fmtCompact(v, currency, signed),
  };
}


// ───────────────────────────────────────────────────────────────────────────── one profile per tax year

const NS = "ui.tax";
type Backend = Pick<typeof api, "kv" | "tax">;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const read = async (b: Backend, ns: `ui.${string}`, key: string) => obj(await b.kv.get({ ns, key }).catch(() => null));

/** The figures of `year`: its own when it was open before, else ones started from `from` and its estimate. */
export async function profileOfYear(b: Backend, instanceId: Id, from: TaxProfile, year: number, packs: TaxPackInfo[]): Promise<TaxProfile> {
  const stored = (await read(b, NS, `profile:${instanceId}:${year}`)) as Partial<TaxProfile> | null;
  if (stored) return { ...defaultProfile(year), ...stored, year, forYear: year };
  let prior: { totalTax: string; agi: string } | null = null;
  try {
    const pack = packForYear(packs, from.year);
    const input = buildInput(from, await b.tax.records({ instanceId, year: from.year }), pack);
    if (hasIncome(input)) prior = (await runEstimate(input, !!from.workPlan, pack, b.tax.estimate)).estimate;
  } catch {
    /* no figure to compare with: the quarterly plan asks for last year's tax */
  }
  return startYear(from, year, prior);
}

/** The profile the hub opens with: the saved one, moved on to a new tax year once the last return is due. */
export async function openProfile(b: Backend, instanceId: Id, today: Date, installedAt?: number): Promise<TaxProfile> {
  const own = (await read(b, NS, `profile:${instanceId}`)) as Partial<TaxProfile> | null;
  const shared = own ? null : ((await read(b, NS, "profile")) as Partial<TaxProfile> | null);
  // What setup was told (kv ui.lifeapps answers:<instance>) fills what the profile lacks: an app set up before
  // setup wrote profiles, and the country's pack (r1-apps-x-taxbackfill, r1-apps-r4#2).
  const answers = await read(b, "ui.lifeapps", `answers:${instanceId}`);
  const saved: Partial<TaxProfile> = { ...shared, ...(answers ? (taxProfileFromAnswers(answers) as Partial<TaxProfile>) : {}), ...own };
  // Outside the US there are no yearly rules: the organizer keeps the year setup was given.
  if (saved.packId === "generic") return { ...defaultProfile(workingYear(today)), ...saved };
  const open = yearToOpen(saved, today, installedAt);
  const keptFor = saved.forYear ?? saved.year ?? open;
  const base: TaxProfile = { ...defaultProfile(keptFor), ...saved, year: keptFor, forYear: keptFor };
  if (open === keptFor) return base;
  const packs = await b.tax.packs({}).catch(() => [] as TaxPackInfo[]);
  await b.kv.set({ ns: NS, key: `profile:${instanceId}:${keptFor}`, value: base }).catch(() => undefined);
  const next = await profileOfYear(b, instanceId, base, open, packs);
  if (open < workingYear(today)) next.pickedIn = workingYear(today);
  await b.kv.set({ ns: NS, key: `profile:${instanceId}`, value: next }).catch(() => undefined);
  return next;
}

const addYear = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;

/** Copies the forms of a year's checklist to the next year: same form and sender, expected a year later. */
export async function copyChecklist(b: Pick<typeof api, "db" | "tax">, instanceId: Id, databaseId: Id, from: readonly DocRow[]): Promise<void> {
  const { properties } = await b.db.getSchema({ id: databaseId });
  const col = (role: string) => properties.find((p) => p.role === role)?.id;
  const title = properties.find((p) => p.type === "title")?.id;
  const [issuer, purpose, expected] = [col("taxdoc.issuer"), col("taxdoc.for"), col("taxdoc.expected")];
  const text = (v: string): CellValue => ({ t: "text", v: [{ text: v }] });
  for (const d of from) {
    if (d.status === "n_a" || !title) continue;
    const row = await b.db.rowCreate({
      databaseId,
      values: {
        [title]: text(d.name),
        ...(issuer && d.issuer ? { [issuer]: text(d.issuer) } : {}),
        ...(purpose && d.purpose ? { [purpose]: text(d.purpose) } : {}),
        ...(expected && d.expected ? { [expected]: { t: "date", v: { start: addYear(d.expected), time: false } } satisfies CellValue } : {}),
      },
    });
    await b.tax.docStatus({ instanceId, id: row.id, status: "expected" });
  }
}

/** Investment account types that are a retirement plan at work. */
const WORK_PLANS = ["401k", "403b", "pension"];

export function useTaxData(instanceId: Id): TaxData {
  const [profile, setProfileState] = useState<TaxProfile | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const installedAt = useWorkspace((s) => s.lifeapps.find((i) => i.id === instanceId)?.installedAt);
  const opened = useRef<Id | null>(null);
  useEffect(() => {
    // Once per app: a later change to the app's record (a ticked checklist item) must not read the profile again.
    if (opened.current === instanceId) return;
    opened.current = instanceId;
    void openProfile(api, instanceId, new Date(), installedAt).then((p) => opened.current === instanceId && setProfileState(p));
  }, [instanceId, installedAt]);
  const save = useCallback((p: TaxProfile) => api.kv.set({ ns: NS, key: `profile:${instanceId}`, value: p }).catch(() => undefined), [instanceId]);
  const setProfile = useCallback(
    (p: Partial<TaxProfile>) =>
      setProfileState((prev) => {
        const base = prev ?? defaultProfile(workingYear(new Date()));
        const next: TaxProfile = { ...base, ...p, forYear: base.year };
        // This year's withholding is the figure a new year always needs: with it in, the year is no longer a draft.
        if (p.withheld !== undefined) delete next.startedFrom;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => void save(next), 400);
        return next;
      }),
    [save],
  );

  const packs = useAsync(() => api.tax.packs({}), []);
  const setYear = useCallback(
    (to: number) => {
      const from = profile;
      if (!from || from.year === to) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      void (async () => {
        await api.kv.set({ ns: NS, key: `profile:${instanceId}:${from.year}`, value: from }).catch(() => undefined);
        const next = { ...(await profileOfYear(api, instanceId, from, to, packs.data ?? [])), pickedIn: workingYear(new Date()) };
        await save(next);
        setProfileState(next);
      })();
    },
    [profile, instanceId, packs.data, save],
  );

  const year = profile?.year ?? workingYear(new Date());
  // The documents, deductions and payments with option keys and exact sums, plus Portfolio's figures for the year
  // (`tax_records`): computed by the backend, not by pulling every row here.
  const recs = useAsync(() => api.tax.records({ instanceId, year }), [instanceId, year], { enabled: !!profile });
  const recIds = recs.data ? (Object.values(recs.data.dbs).filter(Boolean) as Id[]) : [];
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const pfId = lifeapps.find((i) => i.appId === "portfolio")?.id;
  const pfBook = usePortfolioBook(pfId);
  // Portfolio's databases change the pulled figures too.
  useDbChanged([...recIds, ...(Object.values(pfBook.dbs).filter(Boolean) as Id[])], recs.reload);

  const organizer = profile?.packId === "generic";
  const rows = useMemo(() => {
    const all = recs.data?.deductions ?? [];
    return organizer ? all : deductionsOfYear(all, year);
  }, [recs.data, organizer, year]);
  const parsed = useMemo(() => {
    const r = recs.data;
    const all: DocRow[] = (r?.docs ?? []).map((d) => ({ id: d.id, name: d.name, issuer: d.issuer, purpose: d.purpose, expected: d.expected, status: d.status, notes: d.notes }));
    const docs = organizer ? all : documentsOfYear(all, year);
    const docsBefore = organizer ? [] : documentsOfYear(all, year - 1).filter((d) => d.expected);
    const deductions: DedRow[] = rows.map((d) => ({ id: d.id, desc: d.desc, date: d.date, category: d.key, categoryName: d.categoryName, key: d.key, kind: d.kind, amount: num(d.amount), pct: d.pct, deductible: num(d.deductible), payee: d.payee, receipt: d.receipt }));
    const payments: PayRow[] = (r?.payments ?? []).map((p) => ({ id: p.id, period: p.period, due: p.due, amount: num(p.amount), paidOn: p.paidOn }));
    return { docs, docsBefore, deductions, payments, deductionTotals: deductionTotals(rows) };
  }, [recs.data, rows, organizer, year]);

  const pulled = useMemo<TaxData["pulled"]>(() => (recs.data?.pulled ?? []).map((p) => ({ label: p.label, kind: p.kind, amount: num(p.amount), source: p.source })), [recs.data]);

  const pack = organizer ? packs.data?.find((p) => p.id === "generic") : packForYear(packs.data, year);
  const ready = !!profile && !!recs.data && (!!packs.data || !!packs.error);
  const input = useMemo<TaxInput | null>(() => (ready && profile && recs.data ? buildInput(profile, recs.data, organizer ? undefined : pack) : null), [ready, profile, recs.data, organizer, pack]);
  const logged = useMemo(() => loggedCosts(profile ?? defaultProfile(year), rows), [profile, rows, year]);
  const workPlan = profile?.workPlan ?? pfBook.accountList.some((a) => WORK_PLANS.includes(a.type));
  const tryOut = useCallback<TaxData["tryOut"]>((i) => runEstimate(i, workPlan, pack, api.tax.estimate), [workPlan, pack]);

  const inputKey = JSON.stringify(input);
  const est = useAsync(() => (input && !organizer ? tryOut(input) : Promise.resolve(undefined)), [inputKey, organizer, workPlan], { enabled: !!input && !organizer });
  const currency = taxCurrency(est.data?.estimate, pack, recs.data?.currency);
  // A figure from before the failure stays on screen; the message shows when there is none.
  const problem = (!recs.data && recs.error) || (!est.data && est.error) || null;
  const retry = useCallback(() => {
    if (packs.error) packs.reload();
    recs.reload();
    est.reload();
  }, [packs, recs, est]);

  const setDocStatus = useCallback(
    async (id: Id, status: string) => {
      recs.set((prev) => prev && { ...prev, docs: prev.docs.map((d) => (d.id === id ? { ...d, status: status as TaxDocStatus } : d)) });
      try {
        await api.tax.docStatus({ instanceId, id, status: status as TaxDocStatus });
      } catch (e) {
        notify.fromError(e, "Couldn’t update the document");
        recs.reload();
      }
    },
    [instanceId, recs],
  );
  const startChecklist = useCallback(async () => {
    const db = recs.data?.dbs.documents;
    if (!db) return;
    try {
      await copyChecklist(api, instanceId, db, parsed.docsBefore);
    } catch (e) {
      notify.fromError(e, "Couldn’t start the checklist");
    }
    recs.reload();
  }, [instanceId, recs, parsed.docsBefore]);
  const addDeduction = useCallback<TaxData["addDeduction"]>(
    async (d) => {
      try {
        await api.tax.deductionAdd({ instanceId, desc: d.desc, date: d.date, category: d.category, amount: d.amount.toFixed(2), payee: d.payee, receipt: d.receipt, year });
        notify.success("Deduction logged");
        recs.reload();
      } catch (e) {
        notify.fromError(e, "Couldn’t log the deduction");
      }
    },
    [instanceId, recs, year],
  );
  const recordPayment = useCallback<TaxData["recordPayment"]>(
    async (period, amount, date, due) => {
      try {
        await api.tax.paymentRecord({ instanceId, period, amount: amount.toFixed(2), date, ...(due ? { due } : {}), year });
        notify.success(`${period} payment recorded`);
        recs.reload();
      } catch (e) {
        notify.fromError(e, "Couldn’t record the payment");
      }
    },
    [instanceId, recs, year],
  );

  return {
    year,
    setYear,
    profile,
    setProfile,
    dbs: recs.data?.dbs ?? { documents: null, deductions: null, payments: null },
    ...parsed,
    pulled,
    logged,
    input,
    estimate: est.data?.estimate,
    ira: est.data?.ira ?? { entered: 0, deductible: 0 },
    estimating: est.loading,
    problem,
    retry,
    hasIncome: hasIncome(input),
    workPlan,
    tryOut,
    pack,
    packs: packs.data,
    currency,
    reload: recs.reload,
    loaded: !!recs.data,
    itemized: recs.data?.itemized ?? [],
    startChecklist,
    setDocStatus,
    addDeduction,
    receiptField: recs.data?.receiptField ?? null,
    recordPayment,
    organizer,
  };
}

export const TaxCtx = createContext<TaxData | null>(null);
export function useTax(): TaxData {
  const c = useContext(TaxCtx);
  if (!c) throw new Error("Tax context missing");
  return c;
}

export const STATUS_LABEL: Record<string, string> = { single: "Single", mfj: "Married filing jointly", mfs: "Married filing separately", hoh: "Head of household", qss: "Qualifying surviving spouse" };
/** Document status keys (`taxdoc.status`, `TaxDocStatus`) in checklist order. */
export const DOC_FLOW = ["expected", "received", "reviewed", "sent_to_preparer"];
export const DOC_LABEL: Record<string, string> = { expected: "Expected", received: "Received", reviewed: "Reviewed", sent_to_preparer: "Sent to preparer", n_a: "N/A" };

/**
 * `tax.due` as a short fact for the quarterly views: "$1,224 due Apr 15" when the estimate leaves a balance due at
 * filing, else null. Used with `noPaymentNeeded` (definitions.ts) so a quarter with no payment never reads "Covered" while money
 * is still owed.
 */
export function dueAtFilingText(estimate: { balance: string } | undefined, year: number, fmt: (v: number) => string, day: (d: string) => string): { amount: number; text: string } | null {
  const bal = estimate ? Number(estimate.balance) || 0 : 0;
  if (bal <= 0.5) return null;
  return { amount: bal, text: `${fmt(bal)} due ${day(filingDeadline(year))}` };
}
