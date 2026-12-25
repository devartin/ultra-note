/**
 * Plan (calm plan of Money C5): what is coming, in four sections: Bills, Goals, Forecast, Debt. Each keeps its own route
 * (`…/recurring`, `…/goals`, `…/forecast`, `…/debt`), so old links land here at the right section; the Plan tab opens on
 * the section used last.
 */
import { useEffect } from "react";
import { Skeleton } from "@/ui/Skeleton";
import { readyLazy } from "../shared/readyLazy";
import type ForecastC from "../Forecast";
import { PLAN_SECTIONS, useMoney, type PlanSection } from "./MoneyHQ";

const Waiting = () => <Skeleton height={360} radius={10} />;
const Recurring = readyLazy(() => import("./Recurring"), <Waiting />);
const DebtPlanner = readyLazy(() => import("../DebtPlanner"), <Waiting />);
const Forecast = readyLazy<Parameters<typeof ForecastC>[0]>(() => import("../Forecast"), <Waiting />);
const Goals = readyLazy(() => import("./Goals"), <Waiting />);
// Fetched with the tab, so switching sections never paints a placeholder.
void Promise.all([Recurring, DebtPlanner, Forecast, Goals].map((x) => x.load())).catch(() => undefined);

const LABEL: Record<PlanSection, string> = { recurring: "Bills", debt: "Debt", forecast: "Forecast", goals: "Goals" };

export default function Plan() {
  const { planSection, go, instanceId, keepPlanSection } = useMoney();
  useEffect(() => keepPlanSection(planSection), [planSection, keepPlanSection]);
  return (
    <div className="mb">
      <nav className="mp-tabs" aria-label="Plan">
        {PLAN_SECTIONS.map((s) => (
          <button key={s} type="button" aria-current={s === planSection ? "page" : undefined} onClick={() => go(s)}>
            {LABEL[s]}
          </button>
        ))}
      </nav>
      {planSection === "recurring" ? <Recurring.C /> : null}
      {planSection === "goals" ? <Goals.C /> : null}
      {planSection === "forecast" ? <Forecast.C instanceId={instanceId} /> : null}
      {planSection === "debt" ? <DebtPlanner.C /> : null}
    </div>
  );
}
