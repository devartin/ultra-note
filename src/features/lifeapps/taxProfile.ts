/**
 * The Taxes hub keeps its household profile in kv `ui.tax` / `profile:<instance>` (src/features/taxes/data.ts, which
 * fills every field it does not find from its defaults). Setup writes what the wizard was told there, so the hub
 * opens on the filing status, household, year, deduction choice and payments the newcomer gave (fix1 r4: the hub said
 * "Single" after "Married filing jointly", on both backends). A tune-up writes only the steps it changed, over what
 * the hub holds, so edits made in the Estimator since are kept.
 */
import { api } from "@/backend";
import type { Id } from "@/backend/types";

type Answers = Record<string, unknown>;

const obj = (v: unknown): Answers => (v && typeof v === "object" && !Array.isArray(v) ? (v as Answers) : {});
const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const amount = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
/** A decimal string as the profile stores money ("1200.5"), without float noise. */
const decimal = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * The profile fields the Taxes wizard answers say (only those; `only` limits it to these step ids). The wizard's
 * "Not sure" deduction choice is the hub's "auto" (compare both).
 */
export function taxProfileFromAnswers(answers: Answers, only?: ReadonlySet<string>): Answers {
  const take = (id: string) => !only || only.has(id);
  const out: Answers = {};
  if (take("jurisdiction")) {
    const j = obj(answers.jurisdiction);
    const year = count(j.year);
    const country = typeof j.country === "string" && j.country ? j.country.toUpperCase() : undefined;
    // The United States has the federal pack for that year; any other country is the Generic organizer (documents,
    // deductions and deadlines, no estimate), as the wizard says and Rust builds it (r1-apps-r4#2).
    if (country) out.country = country;
    if (country && country !== "US") out.packId = "generic";
    if (year && year > 1900) {
      out.year = year;
      if (!country || country === "US") out.packId = `us-federal-${year}`;
    }
  }
  if (take("household")) {
    const h = obj(answers.household);
    if (typeof h.filingStatus === "string" && h.filingStatus) out.filingStatus = h.filingStatus;
    const dependents = count(h.dependents);
    if (dependents !== undefined) out.dependents = dependents;
    const senior = count(h.seniorOrBlind);
    if (senior !== undefined) out.age65OrBlind = senior;
  }
  if (take("deductions")) {
    const d = answers.deductions;
    if (d === "standard" || d === "itemized") out.deductions = d;
    else if (d === "not_sure") out.deductions = "auto";
  }
  if (take("payments")) {
    const p = obj(answers.payments);
    const ytd = amount(p.withholdingYtd);
    const rest = amount(p.withholdingRemaining);
    // The hub asks for the full year's withholding: what was withheld so far plus what is still to come.
    if (ytd !== undefined || rest !== undefined) out.withheld = decimal((ytd ?? 0) + (rest ?? 0));
    const priorTax = amount(p.priorTax);
    if (priorTax !== undefined) out.priorYearTax = decimal(priorTax);
    const priorAgi = amount(p.priorAgi);
    if (priorAgi !== undefined) out.priorYearAgi = decimal(priorAgi);
  }
  return out;
}

/**
 * Writes the wizard's answers into the Taxes profile of `instanceId`, over the profile the hub already holds. With
 * `only`, just those steps (a tune-up's changes). Best effort: the hub still opens on its defaults if this fails.
 */
export async function saveTaxProfile(instanceId: Id, answers: Answers, only?: ReadonlySet<string>): Promise<void> {
  const patch = taxProfileFromAnswers(answers, only);
  if (!Object.keys(patch).length) return;
  const key = `profile:${instanceId}`;
  const current = await api.kv.get({ ns: "ui.tax", key }).catch(() => null);
  await api.kv.set({ ns: "ui.tax", key, value: { ...obj(current), ...patch } });
}

/** The steps whose answer a tune-up changed (compared with the answers stored at setup or the last tune-up). */
export function changedSteps(before: Answers | null, after: Answers): Set<string> {
  return new Set(Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before?.[k])));
}

/**
 * "CA" → "Canada" in the reader's language. Empty for anything that is not a country the platform can name: the
 * wizard's "Another country" (`OTHER`), an unknown code ("XX" names itself) or "ZZ" ("Unknown Region"), so the hub
 * never shows a raw code.
 */
export function countryName(code: string | undefined): string {
  const c = code?.trim().toUpperCase() ?? "";
  if (!/^[A-Z]{2}$/.test(c) || c === "ZZ") return "";
  try {
    const name = new Intl.DisplayNames(undefined, { type: "region" }).of(c);
    return name && name.toUpperCase() !== c ? name : "";
  } catch {
    return "";
  }
}

/** What the organizer's footer says: an organizer for that country, with no estimate outside the United States. */
export function organizerNote(country: string | undefined): string {
  const where = countryName(country);
  return `An organizer for your ${where ? `${where} ` : ""}tax return: the documents to collect, the deductions you log and the deadlines you add. Ultranote estimates tax only for the United States. Check deadlines and figures with official sources or a tax professional.`;
}
