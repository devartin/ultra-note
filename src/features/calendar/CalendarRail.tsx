/**
 * Which calendars show, then the small month (beside a week or the agenda) and the reminders: beside the grid, or
 * behind "Calendars" in a narrow window.
 */
import { Check, Ellipsis, Pencil, Trash2 } from "lucide-react";
import { navigate } from "@/app/router";
import type { Id, LocalCalendar, Reminder } from "@/backend/types";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/Button";
import { colorName } from "@/ui/ColorPicker";
import { Calendar as MiniCalendar } from "@/ui/DatePicker";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/ui/Menu";
import { chipStyle, dotStyle } from "./chip";
import { PlaceTasks, type PlaceTasksProps } from "./PlaceTasks";
import { CALENDAR_COLORS } from "./prefs";
import { ReminderList } from "./reminders";
import type { CalendarSource } from "./sources";

export interface GoogleState {
  connected: boolean;
  /**
   * An account is still there but its sign-in client was deleted (Settings, Connections, Saved keys), so Google can't
   * be reached: not "connected" (no Sync now), and the rail says how to set it up again.
   */
  clientMissing?: boolean;
  email?: string;
  accountId?: Id;
}

export interface CalendarRailProps {
  /** With the small month. */
  small: boolean;
  month: Date;
  picked: Date | null;
  onPick: (d: Date) => void;
  onMonth: (d: Date) => void;
  sources: CalendarSource[];
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onColor: (key: string, color: string) => void;
  onRename: (c: LocalCalendar) => void;
  onRemove: (c: LocalCalendar) => void;
  reminders: Reminder[] | null;
  google: GoogleState;
  syncing: boolean;
  onSync: () => void;
  onSetup: () => void;
  /** Tasks: finished ones are shown. Absent without Tasks. */
  done?: { shown: boolean; onChange: (shown: boolean) => void; databaseId: Id };
  /** Beside the week: the tasks that wait for an hour. */
  place?: PlaceTasksProps;
}

export function CalendarRail(p: CalendarRailProps) {
  const row = (s: CalendarSource) => {
    const on = !p.hidden.has(s.key);
    return (
      <div key={s.key} className="cal-src-row">
        <button type="button" role="checkbox" aria-checked={on} className="cal-src w-full text-left" onClick={() => p.onToggle(s.key)}>
          <span className={cn("cal-src-box", !on && "is-off")} style={chipStyle(s.color)}>
            {on ? <Check size={11} strokeWidth={3.2} aria-hidden /> : null}
          </span>
          <span className="min-w-0 flex-1 truncate">{s.label}</span>
        </button>
        <Menu>
          <MenuTrigger asChild>
            <IconButton icon={Ellipsis} label={`${s.label} options`} size="xs" className="cal-src-more" />
          </MenuTrigger>
          <MenuContent align="end" width={200}>
            {p.done && s.key === `db:${p.done.databaseId}` ? (
              <MenuCheckboxItem checked={!p.done.shown} onCheckedChange={(hide) => p.done?.onChange(!hide)}>
                Hide finished
              </MenuCheckboxItem>
            ) : null}
            {s.local ? (
              <MenuItem icon={Pencil} onSelect={() => p.onRename(s.local!)}>
                Rename…
              </MenuItem>
            ) : null}
            <MenuSub>
              <MenuSubTrigger icon={<span className="cal-mark" style={dotStyle(s.color)} />}>Color</MenuSubTrigger>
              <MenuSubContent>
                <MenuRadioGroup value={s.color} onValueChange={(c) => p.onColor(s.key, c)}>
                  {CALENDAR_COLORS.map((c) => (
                    <MenuRadioItem key={c} value={c} icon={<span className="cal-mark" style={dotStyle(c)} />}>
                      {colorName(c)}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubContent>
            </MenuSub>
            {s.local ? (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} destructive onSelect={() => p.onRemove(s.local!)}>
                  Remove calendar…
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      </div>
    );
  };
  const own = p.sources.filter((s) => s.group === "calendars");
  const databases = p.sources.filter((s) => s.group === "databases");
  return (
    <>
      {p.place ? <PlaceTasks {...p.place} /> : null}
      <div className="cal-srcs" role="group" aria-label="Calendars">
        <span className="cal-rail-label">Calendars</span>
        {own.map(row)}
        {!p.sources.length ? <p className="text-caption text-tertiary">Events you add appear here.</p> : null}
        {databases.length ? <span className="cal-rail-label cal-rail-sub">From your databases</span> : null}
        {databases.map(row)}
      </div>
      {p.small ? (
        <div className="cal-small">
          <MiniCalendar value={p.picked} onSelect={p.onPick} month={p.month} onMonthChange={p.onMonth} />
        </div>
      ) : null}
      <ReminderList reminders={p.reminders} limit={3} />
      <div className="cal-google">
        {p.google.connected ? (
          <>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-caption text-tertiary" title={p.google.email}>{p.google.email}</span>
            <Button size="xs" variant="ghost" loading={p.syncing} onClick={p.onSync}>Sync now</Button>
          </div>
          <button type="button" className="cal-show text-caption" onClick={() => navigate({ t: "settings", section: "connections:google-calendars" })}>
            Choose which Google calendars to download
          </button>
          </>
        ) : p.google.clientMissing ? (
          <>
            <p className="text-caption text-secondary" data-google-client-missing="">
              Google’s sign-in client was deleted from this device, so your Google Calendar no longer updates. Add the client again in Settings, Connections.
            </p>
            <Button size="sm" variant="secondary" className="self-start" onClick={p.onSetup}>Set up Google</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="secondary" className="self-start" onClick={p.onSetup}>Connect Google Calendar</Button>
            <p className="text-caption text-tertiary">Read-only. Your Google calendar is never changed.</p>
          </>
        )}
      </div>
    </>
  );
}
