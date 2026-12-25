/**
 * What the Taxes hub works out before and after it asks for an estimate, as plain functions: which tax year is open
 * and which rules it uses, how one year starts from the last, which records belong to a year, what goes into the
 * estimate (typed figures, Investments, and the costs logged in Deductions), and what the result means in words.
 */
import type { TaxEstimate, TaxInput, TaxPackInfo, TaxRecords } from "@/backend/types";

export interface TaxProfile {
  v: 1;
  packId: string;
  year: number;
  filingStatus: string;
  dependents: number;
  age65OrBlind: number;
  incomes: TaxInput["incomes"];
  adjustments: TaxInput["adjustments"];
  deductions: "auto" | "standard" | "itemized";
  credits: TaxInput["credits"];
  withheld: string;
  estimatedPaid: string;
  priorYearTax: string;
  priorYearAgi: string;
  method: "safe_harbor" | "current_90" | "even_split";
  pullPortfolio: boolean;
  unsure: boolean;
  /** The setup wizard's country (ISO 3166 code); outside the US the profile's pack is `generic` (r1-apps-r4#2). */
  country?: string;
  /** The self-employment figure is before costs: take the business costs logged in Deductions off it. */
  costsFromLog?: boolean;
  /** Has a retirement plan at work (absent: Investments' accounts say). It limits the traditional IRA deduction. */
  workPlan?: boolean;
  /** The year these figures were kept for; another `year` beside it means a tune-up asked for that year. */
  forYear?: number;
  /** The working year when this year was picked by hand: the pick holds until the next return is due. */
  pickedIn?: number;
  /** The year whose household and income these figures started from, until they are looked over. */
  startedFrom?: number;
}

export function defaultProfile(year: number): TaxProfile {
  return { v: 1, packId: `us-federal-${year}`, year, filingStatus: "single", dependents: 0, age65OrBlind: 0, incomes: [{ kind: "wages", amount: "0" }], adjustments: [], deductions: "auto", credits: [], withheld: "0", estimatedPaid: "0", priorYearTax: "0", priorYearAgi: "0", method: "safe_harbor", pullPortfolio: true, unsure: false };
}

const num = (s: string | null | undefined): number => Number(s) || 0;
const cents = (s: string | number | null | undefined): number => Math.round((Number(s) || 0) * 100);
/** Whole cents as a decimal string, for a request. */
const dec = (c: number): string => String(c / 100);
const sum = (list: number[]): number => list.reduce((a, x) => a + x, 0);

// ───────────────────────────────────────────────────────────────────────────── the tax year

/** The year people are working on: last year until its return is due in mid-April, then this year. */
export function workingYear(today: Date): number {
  const y = today.getFullYear();
  return today.getMonth() < 3 || (today.getMonth() === 3 && today.getDate() < 16) ? y - 1 : y;
}

/**
 * The year the hub opens on: the saved one while it is current, else the working year. An earlier year stays open only
 * when it was asked for since the last return was due: picked in the hub (`pickedIn`), in a tune-up, or in a setup
 * (`installedAt`) this season.
 */
export function yearToOpen(own: Partial<TaxProfile> | null, today: Date, installedAt?: number): number {
  const now = workingYear(today);
  if (!own?.year) return now;
  if (own.year >= now) return own.year;
  const tunedUp = own.forYear !== undefined && own.forYear !== own.year;
  const askedIn = tunedUp ? now : (own.pickedIn ?? (own.forYear === undefined && installedAt ? workingYear(new Date(installedAt)) : undefined));
  return askedIn === now ? own.year : now;
}

const FEDERAL = /^us-federal-\d{4}$/;

/** The rules for `year`: its own US pack, else the newest one before it, else the first one after it. */
export function packForYear(packs: readonly TaxPackInfo[] | undefined, year: number): TaxPackInfo | undefined {
  const us = (packs ?? []).filter((p) => FEDERAL.test(p.id)).sort((a, b) => a.year - b.year);
  return us.filter((p) => p.year <= year).at(-1) ?? us[0];
}

/** What to say when `year` borrows another year's rules, else null. */
export function borrowedRules(pack: Pick<TaxPackInfo, "year"> | undefined, year: number): string | null {
  if (!pack || pack.year === year) return null;
  return pack.year < year ? `Using ${pack.year} rules until ${year} figures are added` : `Using ${pack.year} rules: ${year} figures aren’t included`;
}

/** The years to choose from: the working year, this calendar year, the open one, and last year when it has rules. */
export function yearChoices(today: Date, open: number, packs: readonly TaxPackInfo[] | undefined): number[] {
  const first = Math.min(...(packs ?? []).filter((p) => FEDERAL.test(p.id)).map((p) => p.year), Infinity);
  const last = today.getFullYear() - 1;
  return [...new Set([workingYear(today), today.getFullYear(), open, ...(last >= first ? [last] : [])])].sort((a, b) => a - b);
}

/**
 * A new year's figures from another year's: the household, and going forward the income too (a starting point to look
 * over). What was withheld and paid starts at zero, and last year's estimate is what the safe harbor compares with.
 */
export function startYear(from: TaxProfile, year: number, prior: { totalTax: string; agi: string } | null): TaxProfile {
  const forward = year > from.year;
  const hadIncome = from.incomes.some((x) => num(x.amount) !== 0);
  return {
    ...defaultProfile(year),
    filingStatus: from.filingStatus,
    dependents: from.dependents,
    age65OrBlind: from.age65OrBlind,
    pullPortfolio: from.pullPortfolio,
    ...(from.country ? { country: from.country } : {}),
    ...(from.workPlan !== undefined ? { workPlan: from.workPlan } : {}),
    ...(forward ? { incomes: from.incomes.map(({ kind, amount }) => ({ kind, amount })), deductions: from.deductions, method: from.method, ...(from.costsFromLog ? { costsFromLog: true } : {}), ...(hadIncome ? { startedFrom: from.year } : {}) } : {}),
    ...(forward && year === from.year + 1 && prior && num(prior.totalTax) > 0 ? { priorYearTax: prior.totalTax, priorYearAgi: prior.agi } : {}),
    forYear: year,
  };
}

/** The day the federal return for `year` is due: April 15, moved past weekends and Emancipation Day (observed in DC). */
export function filingDeadline(year: number): string {
  const y = year + 1;
  const day = (d: number) => new Date(Date.UTC(y, 3, d)).getUTCDay();
  const emancipation = day(16) === 6 ? 15 : day(16) === 0 ? 17 : 16;
  let d = 15;
  while (day(d) === 0 || day(d) === 6 || d === emancipation) d++;
  return `${y}-04-${d}`;
}

// ───────────────────────────────────────────────────────────────────────────── records of a year

/** Last year's return, kept for its figures: not a form to wait for. */
export function isPriorReturn(name: string): boolean {
  return /\b(last|prior|previous)[ -]year\W?s?\b.*\breturn\b/i.test(name);
}

/**
 * Documents of `year`: its forms arrive in the year after, so a form expected in 2027 is for 2026. One without a date
 * belongs to every year (nothing says otherwise). Last year's return is expected in the tax year itself.
 */
export function documentsOfYear<T extends { name: string; expected: string | null }>(docs: readonly T[], year: number): T[] {
  return docs.filter((d) => !d.expected || Number(d.expected.slice(0, 4)) - (isPriorReturn(d.name) ? 0 : 1) === year);
}

/** The forms that count as collected or still to come: not the ones marked not needed, nor last year's return. */
export function documentCount(docs: readonly { name: string; status: string }[]): { received: number; expected: number; waiting: number } {
  const list = docs.filter((d) => d.status !== "n_a" && !isPriorReturn(d.name));
  const waiting = list.filter((d) => d.status === "expected").length;
  return { received: list.length - waiting, expected: list.length, waiting };
}

/** Deductions of `year`: by their Tax year, else their date's (as the backends pick the itemisable ones). */
export function deductionsOfYear<T extends { year: number | null; date: string | null }>(rows: readonly T[], year: number): T[] {
  return rows.filter((r) => (r.year ?? (r.date ? Number(r.date.slice(0, 4)) : year)) === year);
}

// ───────────────────────────────────────────────────────────────────────────── what goes into the estimate

type LoggedRow = Pick<TaxRecords["deductions"][number], "key" | "deductible">;

export interface LoggedCosts {
  /** HSA and IRA contributions: `used` of what was `logged` counts; `typed` is the Estimator's own line of that kind. */
  hsa: { logged: number; typed: number; used: number };
  ira: { logged: number; typed: number; used: number };
  /** Business and home-office costs against the typed self-employment income (`used` when the switch is on). */
  costs: { logged: number; income: number; used: number };
}

/**
 * What the year's log in Deductions adds to the estimate, in dollars. A contribution typed in the Estimator stands for
 * the logged one of the same kind, so an amount kept in both places counts once. Business costs come off the
 * self-employment figure only when the person says it is before costs, and never below zero.
 */
export function loggedCosts(p: TaxProfile, rows: readonly LoggedRow[]): LoggedCosts {
  const logged = (...keys: string[]) => sum(rows.filter((r) => keys.includes(r.key)).map((r) => cents(r.deductible)));
  const contribution = (kind: "hsa" | "ira") => {
    const typed = sum(p.adjustments.filter((a) => a.kind === kind).map((a) => Math.max(0, cents(a.amount))));
    const l = logged(kind);
    return { logged: l / 100, typed: typed / 100, used: typed > 0 ? 0 : l / 100 };
  };
  const costs = logged("business", "home_office");
  const income = Math.max(0, sum(p.incomes.filter((x) => x.kind === "self_employment").map((x) => cents(x.amount))));
  return { hsa: contribution("hsa"), ira: contribution("ira"), costs: { logged: costs / 100, income: income / 100, used: p.costsFromLog ? Math.min(costs, income) / 100 : 0 } };
}

/** The most that can go into an IRA or an HSA for the household this year (catch-up amounts included), or null. */
export function contributionLimit(kind: string, filingStatus: string, pack: Pick<TaxPackInfo, "limits"> | undefined): number | null {
  const l = pack?.limits;
  if (!l) return null;
  const people = filingStatus === "mfj" ? 2 : 1;
  if (kind === "ira") return (num(l.ira) + num(l.iraCatchUp)) * people;
  if (kind === "hsa") return num(l.hsaFamily) + num(l.hsaCatchUp) * people;
  return null;
}

/** The adjustments with the HSA and IRA lines held to their yearly limits. */
export function withinLimits(list: TaxInput["adjustments"], filingStatus: string, pack: Pick<TaxPackInfo, "limits"> | undefined): TaxInput["adjustments"] {
  const left = new Map<string, number>();
  return list.map((a) => {
    const limit = contributionLimit(a.kind, filingStatus, pack);
    if (limit === null) return a;
    const room = left.get(a.kind) ?? cents(limit);
    const take = Math.min(room, Math.max(0, cents(a.amount)));
    left.set(a.kind, room - take);
    return take === cents(a.amount) ? a : { ...a, amount: dec(take) };
  });
}

/** The estimate's request: typed figures, Investments' (when included) and the year's logged costs. */
export function buildInput(p: TaxProfile, recs: Pick<TaxRecords, "pulled" | "itemized" | "paidEstimated" | "deductions">, pack?: TaxPackInfo): TaxInput {
  // Investments' dividends arrive as ordinary dividends (it cannot know the qualified part). A qualified amount the
  // user enters from the 1099-DIV comes out of them, so a dividend is never counted twice.
  let qualified = sum(p.incomes.filter((x) => x.kind === "qualified_dividends").map((x) => num(x.amount)));
  const pulled: TaxInput["incomes"] = p.pullPortfolio
    ? (recs.pulled ?? []).map((x) => {
        if (x.kind !== "ordinary_dividends" || qualified <= 0) return { kind: x.kind, amount: x.amount, source: x.source };
        const take = Math.min(cents(qualified), cents(x.amount));
        qualified -= take / 100;
        return { kind: x.kind, amount: dec(cents(x.amount) - take), source: `${x.source} · less the qualified part you entered` };
      })
    : [];
  const log = loggedCosts(p, deductionsOfYear(recs.deductions, p.year));
  const costs: TaxInput["incomes"] = log.costs.used > 0 ? [{ kind: "self_employment", amount: dec(-cents(log.costs.used)), source: "Costs you logged" }] : [];
  const adjustments = [
    ...p.adjustments,
    ...(log.hsa.used > 0 ? [{ kind: "hsa" as const, amount: dec(cents(log.hsa.used)) }] : []),
    ...(log.ira.used > 0 ? [{ kind: "ira" as const, amount: dec(cents(log.ira.used)) }] : []),
  ];
  return {
    packId: pack?.id ?? p.packId,
    year: p.year,
    filingStatus: p.filingStatus,
    dependents: p.dependents,
    age65OrBlind: p.age65OrBlind,
    incomes: [...p.incomes, ...pulled, ...costs],
    adjustments: withinLimits(adjustments, p.filingStatus, pack),
    // Always the entries with the choice: the bare "standard" loses the cash-gift deduction people who don't itemise
    // get, and a choice that is never sent does nothing.
    deductions: { itemized: recs.itemized.map((d) => ({ kind: d.kind, amount: d.amount })), mode: p.deductions },
    credits: p.credits,
    withheld: p.withheld,
    estimatedPaid: num(recs.paidEstimated) ? recs.paidEstimated : String(num(p.estimatedPaid)),
    // "Some of these numbers are guesses": the engine's `incomplete` flag returns a likely range (MO-31).
    ...(p.unsure ? { incomplete: true } : {}),
  };
}

/** Whether there is any income to estimate from (typed or from Investments). */
export function hasIncome(input: Pick<TaxInput, "incomes"> | null | undefined): boolean {
  return !!input?.incomes.some((x) => num(x.amount) !== 0);
}

/**
 * The part of a traditional IRA contribution that is deductible for someone with a retirement plan at work: all of it
 * below the income range, none above it, and in between the limit shrinks in proportion (rounded up to $10, and never
 * under $200 while any is left; IRS Pub 590-A worksheet 1-2).
 */
export function deductibleIra(amount: number, magi: number, filingStatus: string, pack: Pick<TaxPackInfo, "limits"> | undefined): number {
  const l = pack?.limits;
  const range = l ? (l.iraCoveredPhaseout[filingStatus] ?? l.iraCoveredPhaseout["*"]) : undefined;
  if (!l || !range) return amount;
  const [from, to] = range.map(num);
  if (magi <= from) return amount;
  if (magi >= to) return 0;
  const people = filingStatus === "mfj" ? 2 : 1;
  const limit = amount > num(l.ira) * people ? (num(l.ira) + num(l.iraCatchUp)) * people : num(l.ira) * people;
  const left = Math.max(200, Math.ceil((limit * (to - magi)) / (to - from) / 10) * 10);
  return Math.min(amount, left);
}

export interface EstimateRun {
  estimate: TaxEstimate;
  /** The IRA contribution in the request and the part of it that lowers the tax. */
  ira: { entered: number; deductible: number };
}

/** The estimate, with the IRA line cut to what is deductible at this income when there is a plan at work. */
export async function runEstimate(input: TaxInput, workPlan: boolean, pack: Pick<TaxPackInfo, "limits"> | undefined, ask: (input: TaxInput) => Promise<TaxEstimate>): Promise<EstimateRun> {
  const entered = sum(input.adjustments.filter((a) => a.kind === "ira").map((a) => Math.max(0, num(a.amount))));
  if (!entered || !workPlan || !pack?.limits) return { estimate: await ask(input), ira: { entered, deductible: entered } };
  const rest = input.adjustments.filter((a) => a.kind !== "ira");
  const without = await ask({ ...input, adjustments: rest });
  // The income the range is compared with leaves out the IRA deduction itself and student loan interest.
  const magi = num(without.agi) + sum(rest.filter((a) => a.kind === "student_loan_interest").map((a) => num(a.amount)));
  const deductible = deductibleIra(entered, magi, input.filingStatus, pack);
  if (deductible <= 0) return { estimate: without, ira: { entered, deductible: 0 } };
  return { estimate: await ask({ ...input, adjustments: [...rest, { kind: "ira", amount: dec(cents(deductible)) }] }), ira: { entered, deductible } };
}

// ───────────────────────────────────────────────────────────────────────────── what the result means

/** A sentence in parts: a number is an amount in dollars (shown as money, hidden with Hide numbers). */
export type Words = (string | number)[];

/** The likely range in words: a minus sign is a refund. */
export function rangeWords(low: number, high: number): Words {
  const tail = ", if your income ends up 10% lower or higher";
  if (low < 0 && high > 0) return ["Likely between a ", -low, " refund and ", high, ` due${tail}`];
  if (high <= 0) return ["Likely a refund of ", -high, " to ", -low, tail];
  return ["Likely between ", low, " and ", high, ` due${tail}`];
}

/** One line of the working behind an estimate. */
export interface WorkingRow {
  label: string;
  value: number;
}

/**
 * How the estimate adds up, from income to balance, in plain words and whole figures: the same rows on both backends
 * (their own "show math" lines differ). A step that changes nothing is left out.
 */
export function working(est: TaxEstimate): WorkingRow[] {
  const gross = num(est.gross);
  const agi = num(est.agi);
  const ordinary = num(est.ordinaryTax);
  const gains = num(est.preferentialTax);
  const se = num(est.seTax);
  const medicare = num(est.addlMedicare);
  const niit = num(est.niit);
  const total = num(est.totalTax);
  const credits = Math.max(0, ordinary + gains + se + medicare + niit - total);
  const refundable = num(est.refundableCredits);
  const withheld = num(est.withheld);
  const paid = num(est.estimatedPaid);
  const balance = num(est.balance);
  const step = (label: string, value: number): WorkingRow[] => (Math.round(value) === 0 ? [] : [{ label, value }]);
  return [
    { label: "Total income", value: gross },
    ...step("Adjustments to income", agi - gross),
    { label: "Adjusted gross income", value: agi },
    { label: est.deduction.kind === "itemized" ? "Itemised deductions" : num(est.deduction.amount) > num(est.deduction.standardWouldBe) + 0.5 ? "Standard deduction and cash gifts" : "Standard deduction", value: -num(est.deduction.amount) },
    { label: "Taxable income", value: num(est.taxable) },
    { label: "Income tax", value: ordinary },
    ...step("Tax on long-term gains and qualified dividends", gains),
    ...step("Self-employment tax", se),
    ...step("Additional Medicare tax", medicare),
    ...step("Net investment income tax", niit),
    ...step("Credits", -credits),
    { label: "Total tax", value: total },
    ...step("Credits paid out as a refund", -refundable),
    ...step("Withheld from your pay", -withheld),
    ...step("Estimated payments made", -paid),
    { label: balance >= 0 ? "Estimated balance due" : "Estimated refund", value: Math.abs(balance) },
  ];
}

/** "in the lowest bracket" / "across the 3 lowest brackets": where the income reaches. */
export function bracketsWords(reached: number): string {
  return reached <= 1 ? "in the lowest bracket" : `across the ${reached} lowest brackets`;
}

export interface ItemiseReason {
  words: Words;
  /** A deduction category worth logging next. */
  log?: string;
}

/**
 * Why the itemised total is what it is: which logged costs don't count yet, which already do, and the common one that
 * is missing. `floors`: the shares of AGI the pack asks a kind to pass first.
 */
export function itemiseReasons(est: Pick<TaxEstimate, "agi" | "deduction">, itemized: readonly { kind: string; amount: string }[], floors: Record<string, string> | undefined, wages: boolean): ItemiseReason[] {
  const logged = (kind: string) => sum(itemized.filter((x) => x.kind === kind).map((x) => num(x.amount)));
  const floor = (kind: string) => num(floors?.[kind]) * num(est.agi);
  const out: ItemiseReason[] = [];
  const medical = logged("medical");
  if (medical > 0 && medical <= floor("medical")) out.push({ words: ["Medical bills count only above ", floor("medical"), ` (${percent(num(floors?.medical))} of your income).`] });
  const gifts = est.deduction.kind === "standard" ? num(est.deduction.amount) - num(est.deduction.standardWouldBe) : 0;
  if (gifts > 0.5) out.push({ words: ["Your ", gifts, " of cash gifts already count on top of the standard deduction."] });
  if (wages && logged("salt") === 0) out.push({ words: ["State income tax you paid counts too. Add it from your pay slip."], log: "salt" });
  return out;
}

const percent = (f: number): string => `${Math.round(f * 1000) / 10}%`;

/** What the estimate leaves out, in plain words (the pack's notes say the same in tax terms). */
export const LEFT_OUT = [
  "The 20% business income deduction for self-employed people",
  "The alternative minimum tax",
  "The earned income credit and education credits",
  "The new deductions for tips, overtime, car loans and people over 65",
  "State and local income tax",
];
