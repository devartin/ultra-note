/**
 * The right half of first run (LOOK.md §6, Welcome): Home as it will look, building itself as the name is typed and the uses
 * are ticked. It is drawn with Home's own parts (its date line, field, day strip, list, habits and money) on an example day,
 * and the sidebar's own rows, so it can never promise something the app does not look like. A picture only: inert, hidden from
 * assistive tech (the ticks beside it say the same), nothing is read from or written to the backend.
 */
import { BookOpen, Calendar, House, PanelLeft, Plus, Search, Settings } from "lucide-react";
import { memo, useMemo } from "react";
import { clockText } from "@/features/calendar/clock";
import { exampleExpense } from "@/features/home/captureKind";
import { DateHead } from "@/features/home/DateHead";
import type { HabitRow } from "@/features/home/data";
import { HabitsBlock, MoneyBlock } from "@/features/home/SideBlocks";
import { statusFor } from "@/features/home/status";
import { TodayList } from "@/features/home/TodayList";
import { FilledGlyph } from "@/features/shell/Sidebar/FilledGlyph";
import { lifeAppIdentity } from "@/features/shell/Sidebar/lifeAppIdentity";
import { toDate } from "@/lib/dates";
import { isMac, shortcutLabel } from "@/lib/platform";
import { DayStrip } from "@/ui/day";
import "@/features/home/home.css";
import "@/features/shell/shell.css";
import { EXAMPLE_HABITS, exampleCurrency, exampleEvents, exampleMoney, exampleNow, exampleTasks } from "./example";
import "./preview.css";
import { workspaceNameFor } from "./names";

const nothing = () => undefined;
/** The name of the page every new workspace starts with (Rust tour.rs). */
const FIRST_PAGE = "Getting Started";
const HABITS: HabitRow = { instanceId: "example", due: EXAMPLE_HABITS, total: EXAMPLE_HABITS.length, toggle: nothing };

export interface PreviewProps {
  name: string;
  /** App ids ticked so far, in the order of the list. */
  picks: readonly string[];
  day: string;
  locale: string;
}

const Preview = memo(function Preview({ name, picks, day, locale }: PreviewProps) {
  const now = exampleNow(day);
  const events = useMemo(() => exampleEvents(day), [day]);
  const spans = useMemo(() => events.map((e) => ({ id: e.id, title: e.title, start: Date.parse(e.start), end: Date.parse(e.end), color: e.color })), [events]);
  const has = (app: string) => picks.includes(app);
  const tasksOn = has("life-os");
  const tasks = useMemo(() => (tasksOn ? exampleTasks(day, clockText) : []), [tasksOn, day]);
  const money = useMemo(() => exampleMoney(day, exampleCurrency(locale)), [day, locale]);
  const who = name.trim();
  // Home's own sentence about the day, worked out from the example as it is from a real one.
  const status = useMemo(() => {
    const from = toDate(day).getTime();
    return statusFor({ now, from, to: from + 86_400_000, events: spans, due: tasks.length, late: 0, habitsLeft: 0, finished: 0 });
  }, [day, now, spans, tasks]);
  const side = has("habits") || has("money-hq");
  return (
    <div className="onb-app" inert aria-hidden data-onb-preview="">
      <div className="onb-side">
        <div className="emp-sb-head-strip">
          {isMac ? (
            <span className="onb-lights">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <span className="emp-sb-wordmark">Ultranote</span>
          )}
          <span className="emp-sb-foot-link ml-auto">
            <PanelLeft />
          </span>
        </div>
        <div className="emp-sb-find">
          <span className="emp-sb-search">
            <Search />
            <span className="label">Search</span>
            <span className="keys">{shortcutLabel("mod+k")}</span>
          </span>
          <span className="onb-key">
            <Plus /> New
          </span>
        </div>
        <div className="onb-rows">
          <Row icon={House} label="Home" on />
          <Row icon={Calendar} label="Calendar" />
          {picks.length ? <Head>Apps</Head> : null}
          {picks.map((p) => {
            const app = lifeAppIdentity(p);
            return <Row key={p} icon={app.icon} label={app.name} fresh />;
          })}
          <Head>Documents</Head>
          <Row icon={BookOpen} label={FIRST_PAGE} />
        </div>
        <div className="emp-sb-footer">
          <span className="emp-ws-button">
            <span className="emp-ws-initial">{([...who][0] ?? "P").toUpperCase()}</span>
            <span className="names">
              <span className="name">{who ? workspaceNameFor(who) : "Personal"}</span>
            </span>
          </span>
          <span className="emp-sb-foot-link">
            <Settings />
          </span>
        </div>
      </div>
      <div className="onb-sheet">
        <span className="onb-example">An example day</span>
        <div className="onb-home">
          <DateHead today={day} holiday={null} status={status} />
          <div className="hm-capture">
            <div className="hm-capture-field">
              <Plus className="hm-capture-plus" />
              <span className="onb-capture">{has("money-hq") ? `Add a task, or an expense like −${exampleExpense(locale)}` : "Add a task or a note"}</span>
              <span className="onb-add">Add</span>
            </div>
          </div>
          <div className="hm-band">
            <DayStrip day={day} now={now} events={spans} />
          </div>
          <div className="hm-cols">
            <div className="hm-main">
              <TodayList events={events} tasks={tasks} now={now} beyond={0} onHide={nothing} />
            </div>
            {side ? (
              <div className="hm-side">
                {has("habits") ? (
                  <div className="onb-block">
                    <HabitsBlock row={HABITS} onHide={nothing} />
                  </div>
                ) : null}
                {has("money-hq") ? (
                  <div className="onb-block">
                    <MoneyBlock glance={money} today={day} onHide={nothing} />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
});
export default Preview;

function Head({ children }: { children: string }) {
  return (
    <div className="emp-sb-section">
      <div className="emp-sb-head">
        <span className="onb-head">{children}</span>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, on, fresh }: { icon: typeof House; label: string; on?: boolean; fresh?: boolean }) {
  return (
    <div className="emp-sb-row" aria-current={on ? "page" : undefined} data-fresh={fresh ? "" : undefined}>
      <span className="ico">{on ? <FilledGlyph icon={Icon} /> : <Icon />}</span>
      <span className="label">{label}</span>
    </div>
  );
}
