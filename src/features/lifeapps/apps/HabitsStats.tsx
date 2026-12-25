/** All habits › Week by week (loaded on first use): the share of each week's check-ins you made, from `habits_view`. */
import { useEffect, useRef } from "react";
import type { HabitsView } from "@/backend/types";
import { LineChart } from "@/charts/Line";
import { dayText } from "@/lib/dates";
import { Section } from "@/ui/Section";

export default function HabitWeeks({ view, land }: { view: HabitsView; /** An older link to Stats: the page opens here. */ land?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (land) ref.current?.scrollIntoView({ block: "start" });
  }, [land]);
  const checkins = view.monthCheckins === 1 ? "1 check-in this month" : `${view.monthCheckins.toLocaleString()} check-ins this month`;
  return (
    <Section ref={ref} className="hb-weeks" title="Week by week" summary={view.week === null ? checkins : <span title={checkins}>{Math.round(view.week * 100)}% this week</span>}>
      <LineChart
        data={view.weekly}
        x="week"
        series={[{ key: "pct", label: "Check-ins made" }]}
        height={180}
        format={(n) => `${n}%`}
        xFormat={(v) => dayText(`${String(v)}T12:00:00`, { month: "short", day: "numeric" })}
        curve="monotoneX"
        area
        colorBySign={false}
        startReference={false}
        yAxis="right"
        summaryLabel="Share of each week’s check-ins you made, last 12 weeks"
      />
    </Section>
  );
}
