/**
 * Live plan preview (§6.5 right column, a recessed bay): a miniature of the hub — a raised panel that reacts to
 * answers — then "What gets created": every generated item as a small skeleton slab (the plates the S6 build stage
 * drops in), grouped by kind, with a switch on each optional one so the user can opt out (an opted-out slab sinks into
 * the bay).
 */
import { AlertTriangle, Bell, Database, Eye, FileText, LayoutDashboard, ListChecks, Repeat, Sheet as SheetIcon, Target, Wand2 } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import type { GenerationPlan, GenerationPlanItem, LifeAppManifest } from "@/backend/types";
import { cn } from "@/lib/cn";
import { formatCurrency } from "@/lib/format";
import { Skeleton } from "@/ui/Skeleton";
import { Switch } from "@/ui/Switch";
import { spring } from "@/ui/motion/tokens";
import { describeCounts, SHEET_TITLES } from "./engine/plan";
import { AppTile } from "./AppTile";
import { appVars } from "./identity";
import { humanValue } from "./steps/fields";

const KIND: Record<GenerationPlanItem["kind"], { label: string; icon: typeof FileText }> = {
  dashboard: { label: "Dashboards", icon: LayoutDashboard },
  page: { label: "Pages", icon: FileText },
  database: { label: "Databases", icon: Database },
  sheet: { label: "Spreadsheets", icon: SheetIcon },
  view: { label: "Views", icon: Eye },
  reminder: { label: "Reminders", icon: Bell },
  recurring: { label: "Recurring", icon: Repeat },
  rule: { label: "Rules", icon: Wand2 },
  goal: { label: "Goals", icon: Target },
};
const ORDER: GenerationPlanItem["kind"][] = ["dashboard", "page", "database", "sheet", "view", "goal", "rule", "recurring", "reminder"];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function PlanPreview({ manifest, plan, answers, disabled, onToggle, currency }: { manifest: LifeAppManifest; plan: GenerationPlan | null; answers: Record<string, unknown>; disabled: string[]; onToggle: (key: string, on: boolean) => void; currency: string }) {
  const groups = useMemo(() => {
    if (!plan) return [];
    return ORDER.map((k) => ({ kind: k, items: plan.items.filter((i) => i.kind === k) })).filter((g) => g.items.length);
  }, [plan]);
  const counts = plan ? describeCounts(plan.counts) : "";
  return (
    <div className="la-preview">
      <MiniHub manifest={manifest} answers={answers} currency={currency} plan={plan} />
      <div className="la-preview-head">
        <span className="text-caption text-tertiary">What gets created</span>
        <AnimatePresence mode="wait" initial={false}>
          <m.span key={counts} className="la-preview-counts" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            {counts || " "}
          </m.span>
        </AnimatePresence>
      </div>
      {!plan ? (
        <div className="flex flex-col gap-2 px-1">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} height={16} width={`${80 - i * 7}%`} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {groups.map((g) => {
            const K = KIND[g.kind];
            return (
              <section key={g.kind} aria-label={K.label}>
                <h4 className="la-preview-group">
                  <K.icon size={12} aria-hidden />
                  {K.label}
                </h4>
                <ul className="flex flex-col">
                  <AnimatePresence initial={false}>
                    {g.items.map((it) => {
                      const off = disabled.includes(it.key);
                      return (
                        <m.li key={it.key} layout="position" className={cn("la-preview-item", off && "is-off")} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0, transition: spring.settle }} exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1, ease: [0.4, 0, 1, 1] } }} transition={spring.morph}>
                          <span className="la-preview-mark" aria-hidden />
                          <span className="la-preview-title min-w-0 flex-1 truncate">{it.title}</span>
                          {it.count !== undefined && it.count > 1 ? <span className="la-count">×{it.count}</span> : null}
                          {it.optional ? <Switch size="sm" checked={!off} onCheckedChange={(on) => onToggle(it.key, on)} aria-label={`Create ${it.title}`} /> : null}
                        </m.li>
                      );
                    })}
                  </AnimatePresence>
                </ul>
              </section>
            );
          })}
          {plan.warnings.length ? (
            <ul className="flex flex-col gap-1.5 pt-1">
              {plan.warnings.map((w) => (
                <li key={w} className="flex items-start gap-2 text-caption text-secondary">
                  <AlertTriangle size={13} className="mt-px flex-none text-warning-text" aria-hidden />
                  {w}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** A miniature of the hub that reacts to answers (crossfades over 160 ms). */
function MiniHub({ manifest, answers, currency, plan }: { manifest: LifeAppManifest; answers: Record<string, unknown>; currency: string; plan: GenerationPlan | null }) {
  const content = miniContent(manifest, answers, currency, plan);
  return (
    <div className="la-mini panel" style={appVars(manifest.id)}>
      <div className="la-mini-banner" />
      <div className="la-mini-head">
        <AppTile appId={manifest.id} size="sm" />
        <span className="truncate text-body-sm font-semibold">{content.title ?? manifest.title}</span>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={content.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="la-mini-body">
          {content.node}
        </m.div>
      </AnimatePresence>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="la-mini-kpi">
      <span className="la-mini-kpi-l">{label}</span>
      <span className="la-mini-kpi-v tabular">{value}</span>
    </div>
  );
}

/** The label a step gives an option value ("work" → "Work"), so the preview never shows a raw key. */
function optionLabel(manifest: LifeAppManifest, stepId: string, value: string): string {
  return manifest.steps.find((s) => s.id === stepId)?.options?.find((o) => o.value === value)?.label ?? humanValue(value);
}

function miniContent(manifest: LifeAppManifest, a: Record<string, unknown>, currency: string, plan: GenerationPlan | null): { key: string; node: ReactNode; title?: string } {
  const appId = manifest.id;
  switch (appId) {
    case "money-hq": {
      const method = String(a.method ?? "fifty_thirty_twenty");
      const income = isObj(a.income) && Array.isArray(a.income.items) ? (a.income.items as Record<string, unknown>[]) : [];
      const pay = income.reduce((s, i) => s + (Number(i.amount) || 0), 0);
      const months = isObj(a.emergency) ? Number(a.emergency.months ?? 6) : 6;
      const label = method === "zero_based" || method === "envelopes" ? "To be assigned" : "Left to spend";
      return {
        key: `${method}-${pay}-${months}`,
        node: (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              <Kpi label={label} value={pay ? formatCurrency(pay, currency, { maximumFractionDigits: 0 }) : "—"} />
              <Kpi label="Savings rate" value="—" />
              <Kpi label="Emergency" value={`${months} mo`} />
            </div>
            <div className="la-mini-bars" aria-hidden>
              {[0.82, 0.55, 0.7, 0.38, 0.62, 0.48].map((h, i) => (
                <span key={i} style={{ ["--h" as string]: pay ? h : h * 0.35 } as CSSProperties} />
              ))}
            </div>
            <p className="la-mini-caption">{({ fifty_thirty_twenty: "50/30/20 · Needs, Wants, Savings & Debt", zero_based: "Zero-based · every dollar gets a job", pay_yourself_first: "Pay yourself first · savings move on payday", envelopes: "Envelopes · fixed amounts per category", track_only: "Track only · no targets" } as Record<string, string>)[method]}</p>
          </>
        ),
      };
    }
    case "portfolio": {
      // The targets answer is { preset, age, custom } (the preset is the card picked; age drives "110 − age").
      const targets = isObj(a.targets) ? a.targets : {};
      const t = typeof targets.preset === "string" ? targets.preset : typeof a.targets === "string" ? a.targets : "three_fund";
      const age = typeof targets.age === "number" && targets.age > 0 ? Math.round(targets.age) : 40;
      const stocks = Math.max(0, Math.min(100, 110 - age));
      const custom = (Array.isArray(targets.custom) ? targets.custom : [])
        .filter(isObj)
        .map((r): [string, number] => [humanValue(String(r.class ?? "other")), Number(r.target) || 0])
        .filter(([, v]) => v > 0);
      const mix: Record<string, [string, number][]> = { three_fund: [["US", 60], ["Intl", 30], ["Bonds", 10]], sixty_forty: [["Stocks", 60], ["Bonds", 40]], age_based: [["Stocks", stocks], ["Bonds", 100 - stocks]], all_equity: [["US", 70], ["Intl", 20], ["EM", 10]], custom };
      const rows = (mix[t] ?? []).filter(([, v]) => v > 0);
      return {
        key: `${t}-${rows.map(([k, v]) => `${k}${v}`).join()}`,
        node: (
          <>
            <div className="la-mini-alloc" aria-hidden>
              {rows.map(([, v], i) => (
                <span key={i} style={{ flexGrow: v, opacity: 1 - i * 0.22 }} />
              ))}
              {!rows.length ? <span style={{ flexGrow: 1, opacity: 0.18 }} /> : null}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-secondary">
              {rows.length ? rows.map(([k, v]) => <span key={k} className="tabular">{k} {v}%</span>) : <span>Set your own targets</span>}
            </div>
            <p className="la-mini-caption">Example starting point, not a recommendation.</p>
          </>
        ),
      };
    }
    case "tax-organizer": {
      const j = isObj(a.jurisdiction) ? a.jurisdiction : {};
      const income = Array.isArray(a.income) ? (a.income as string[]) : [];
      // As many documents as the checklist the plan creates (the same number "What gets created" shows beside it).
      const docs = plan?.items.find((i) => i.kind === "database" && i.key === "documents")?.count ?? 0;
      // Only the United States has a deadline pack; elsewhere the organizer keeps the deadlines the person adds.
      const us = typeof j.country !== "string" || !j.country || j.country.toUpperCase() === "US";
      return {
        key: `${j.year}-${us}-${income.join()}-${docs}`,
        title: `Taxes ${j.year ?? new Date().getFullYear()}`,
        node: (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <Kpi label="Documents" value={docs ? `0 of ${docs}` : "—"} />
              {us ? <Kpi label="Next deadline" value={income.includes("self_employment") ? "Jan 15" : "Apr 15"} /> : <Kpi label="Deadlines" value="You add them" />}
            </div>
            <div className="flex flex-wrap gap-1">
              {income.slice(0, 5).map((i) => (
                <span key={i} className="la-mini-chip">{humanValue(i)}</span>
              ))}
            </div>
          </>
        ),
      };
    }
    case "spreadsheet-studio": {
      const intent = String(a.intent ?? "blank");
      if (intent === "import") {
        return {
          key: intent,
          title: "Import a file",
          node: <p className="text-caption text-secondary">Once the app is set up, pick an Excel, CSV or other file to bring in. It lists under Spreadsheets.</p>,
        };
      }
      const tabs = studioTabs(intent, Array.isArray(a.structure) ? (a.structure as string[]) : null);
      return {
        key: `${intent}-${tabs.join()}`,
        title: SHEET_TITLES[intent] ?? "Spreadsheet",
        node: (
          <>
            <div className="la-mini-grid" aria-hidden>
              {Array.from({ length: 24 }, (_, i) => (
                <span key={i} className={cn(i % 6 === 0 && "is-head", (i === 7 || i === 8) && "is-input", i === 21 && "is-out")} />
              ))}
            </div>
            <div className="flex gap-1">
              {tabs.map((t, i) => (
                <span key={t} className={cn("la-mini-tab", i === 0 && "is-on")}>{t}</span>
              ))}
            </div>
          </>
        ),
      };
    }
    case "life-os": {
      const areas = Array.isArray(a.areas) ? (a.areas as string[]) : [];
      return {
        key: areas.join(),
        node: (
          <>
            <div className="flex flex-col gap-1">
              {["Plan the week", "Inbox zero", "Call about the boiler"].map((t, i) => (
                <div key={t} className="la-mini-task">
                  <span className={cn("la-mini-box", i === 0 && "is-done")} />
                  <span className={cn("truncate", i === 0 && "line-through text-tertiary")}>{t}</span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {areas.slice(0, 6).map((x) => (
                <span key={x} className="la-mini-chip">{optionLabel(manifest, "areas", x)}</span>
              ))}
              {areas.length > 6 ? <span className="la-mini-chip">+{areas.length - 6}</span> : null}
            </div>
          </>
        ),
      };
    }
    case "habits": {
      const pick = Array.isArray(a.pick) ? (a.pick as unknown[]) : [];
      const names = pick.map((p) => (typeof p === "string" ? p : isObj(p) ? String(p.name ?? "") : "")).filter(Boolean);
      return {
        key: names.join(),
        node: (
          <>
            <div className="la-mini-heat" aria-hidden>
              {Array.from({ length: 42 }, (_, i) => (
                <span key={i} style={{ opacity: [0.15, 1, 0.8, 1, 0.55, 1, 1][(i * 5) % 7] }} />
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {names.slice(0, 4).map((n) => (
                <span key={n} className="la-mini-chip">{n}</span>
              ))}
              {!names.length ? <span className="la-mini-chip">Pick a habit</span> : null}
            </div>
          </>
        ),
      };
    }
    default:
      return { key: "x", node: <ListChecks size={18} aria-hidden /> };
  }
}

/**
 * The tabs a Spreadsheet Studio template gets, as `crates/emp-store/lifeapps/spreadsheet-studio.json` builds them:
 * its own sheets, then Output / Checks / Changelog when the "structure" answer keeps them (all of them by default).
 */
function studioTabs(intent: string, structure: string[] | null): string[] {
  const own: Record<string, string[]> = {
    loan: ["Inputs", "Calculations", "Output"],
    budget: ["Inputs", "Calculations", "Output"],
    decision: ["Inputs", "Calculations", "Output"],
    project: ["Inputs", "Calculations"],
    timesheet: ["Inputs", "Log", "Calculations"],
    inventory: ["Items", "Calculations"],
    split: ["Inputs", "Expenses", "Balances"],
    compound: ["Inputs", "Calculations", "Output"],
    blank: ["Inputs", "Calculations", "Output"],
  };
  const keep = (name: string) => !structure?.length || structure.includes(name.toLowerCase());
  const base = (own[intent] ?? own.blank).filter((t) => t !== "Output" || keep("Output"));
  return [...base, ...["Checks", "Changelog"].filter(keep)];
}
