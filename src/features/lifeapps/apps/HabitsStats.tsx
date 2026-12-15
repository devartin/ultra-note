/** Habits › Stats (loaded on first use): weekly consistency, 30-day rates and streaks, all from `habits_view`. */
import type { HabitsView } from "@/backend/types";
import { BarChart } from "@/charts/Bar";
import { LineChart } from "@/charts/Line";
import { Sparkline } from "@/charts/Sparkline";
import { Card } from "@/ui/Card";
import { Glyph } from "../Glyph";
import { Streak } from "./habitParts";

export default function StatsTab({ view }: { view: HabitsView }) {
  const rates = view.habits.map((h) => ({ habit: h.name, rate: Math.round(h.rate30 * 1000) / 10 }));
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-5 max-[1080px]:grid-cols-1">
        <Card title="Consistency" subtitle="Weekly completion, last 12 weeks">
          <LineChart data={view.weekly} x="week" series={[{ key: "pct", label: "Completion" }]} height={220} format={(n) => `${n}%`} xFormat={(v) => new Date(`${String(v)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })} curve="monotoneX" area colorBySign={false} startReference={false} yAxis="right" summaryLabel="Weekly habit completion over the last 12 weeks" empty={view.weekly.length < 2 ? "Your trend shows after your first week" : false} />
        </Card>
        <Card title="30-day rate by habit" subtitle={view.monthCheckins === 1 ? "1 check-in this month" : `${view.monthCheckins.toLocaleString()} check-ins this month`}>
          <BarChart data={rates} x="habit" series={[{ key: "rate", label: "30-day rate" }]} height={220} format={(n) => `${n}%`} horizontal summaryLabel="Thirty-day completion rate per habit" empty={rates.length ? false : "Add a habit to see its 30-day rate"} />
        </Card>
      </div>
      <Card title="Streaks">
        <ul className="flex flex-col">
          {[...view.habits]
            .sort((a, b) => b.streak - a.streak)
            .map((h) => (
              <li key={h.id} className="flex items-center gap-3 border-b border-subtle py-2.5 last:border-0">
                <Glyph icon={h.icon} />
                <span className="flex-1 text-body text-primary">{h.name}</span>
                <span className="text-caption tabular text-tertiary">best {h.best}</span>
                <Streak n={h.streak} weekly={h.schedule === "x_per_week"} />
                <div className="w-28">
                  <Sparkline data={h.heat.slice(-28).map((c) => (c === 5 ? 1 : c === 4 ? 0.5 : 0))} height={24} endDot={false} aria-label={`${h.name} last 28 days`} />
                </div>
              </li>
            ))}
        </ul>
      </Card>
    </div>
  );
}
