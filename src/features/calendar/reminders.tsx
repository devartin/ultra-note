/**
 * Reminders (SPEC §11.3 "Reminders and jobs"; 1.0). A reminder belongs to a row (an event, a task, a deadline), a page,
 * a block or a read-only calendar event. Rust fires it while the app runs: a `reminder:due` event (shown here as a
 * toast with Snooze and Open) and a native notification. This module is the whole UI:
 *   - `RemindMe`: the "Remind me" button and its menu (plain presets, or pick a day and time; change or remove it).
 *   - `ReminderList`: what's due and what's coming, with Snooze and Dismiss (the Calendar rail and Agenda).
 *   - `showReminder`: the toast for `reminder:due` (wired in app/boot.ts).
 * A reminder set relative to a row's date ("1 hour before", "On the day") is *anchored*: Rust moves it when the row's
 * date moves and its text always names the row's current title and date. Other reminders carry an absolute date in
 * their text (never "Tomorrow", which would be wrong on the day it fires). Reminders of pages or rows in Trash wait;
 * those of deleted ones go (Rust). Reminders only fire while Ultranote is open (SPEC v1); the copy says so.
 */
import { Bell, BellOff, BellRing, Check, Clock, Repeat } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { api, listen } from "@/backend";
import type { Id, Reminder, ReminderTargetKind } from "@/backend/types";
import { cn } from "@/lib/cn";
import { formatTime, isoDay } from "@/lib/dates";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { AlertDialog } from "@/ui/AlertDialog";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { dayOfStart, focusCalendar } from "./focus";

const MIN = 60_000;
const DAY = 86_400_000;
/** Reminders are looked up this far back (fired, not dismissed) and ahead. */
const BACK = DAY;
const AHEAD = 400 * DAY;

/** Sent after any reminder change, so every list refreshes. */
export const REMINDERS_CHANGED = "emp:reminders-changed";
export const remindersChanged = () => window.dispatchEvent(new Event(REMINDERS_CHANGED));

export interface RemindTarget {
  kind: ReminderTargetKind;
  id: Id;
  blockId?: string;
  /** What the reminder says ("Dentist"). */
  title: string;
  /** When the thing happens: `YYYY-MM-DD` (all day) or an ISO time. */
  start?: string;
  allDay?: boolean;
}

export interface Preset {
  key: string;
  label: string;
  at: Date;
  /** Relative to the target's start: the reminder follows the start when it moves. */
  anchored: boolean;
}

const at9 = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0, 0, 0);
const dayOf = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};

/** Plain choices for "Remind me", only those still ahead of `now`. */
export function reminderPresets(start: string | undefined, allDay: boolean | undefined, now: Date = new Date()): Preset[] {
  const out: Preset[] = [];
  if (start && !allDay && start.length > 10) {
    const s = new Date(start);
    out.push({ key: "start", label: "When it starts", at: s, anchored: true });
    out.push({ key: "10m", label: "10 minutes before", at: new Date(s.getTime() - 10 * MIN), anchored: true });
    out.push({ key: "1h", label: "1 hour before", at: new Date(s.getTime() - 60 * MIN), anchored: true });
    out.push({ key: "1d", label: "1 day before", at: new Date(s.getTime() - DAY), anchored: true });
  } else if (start) {
    const d = dayOf(start);
    out.push({ key: "day", label: `On the day at ${formatTime(at9(d))}`, at: at9(d), anchored: true });
    const before = new Date(d);
    before.setDate(before.getDate() - 1);
    out.push({ key: "eve", label: `The day before at ${formatTime(at9(before))}`, at: at9(before), anchored: true });
  }
  if (!out.some((p) => p.at > now)) {
    out.length = 0;
    out.push({ key: "1h", label: "In 1 hour", at: new Date(now.getTime() + 60 * MIN), anchored: false });
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    out.push({ key: "tom", label: `Tomorrow at ${formatTime(at9(tomorrow))}`, at: at9(tomorrow), anchored: false });
  }
  return out.filter((p) => p.at > now);
}

/**
 * "Today · 1:45 PM", "Tomorrow · 9:00 AM", "Fri, Dec 4 · 4:00 PM" (date order and clock from Settings, as
 * [`absoluteWhen`]; minutes always shown, as on Home) — relative to now, so only for labels drawn now (never stored).
 */
export function formatWhen(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  const day = isoDay(d);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const label = day === isoDay(now) ? "Today" : day === isoDay(tomorrow) ? "Tomorrow" : absoluteWhen(day, true, now);
  return `${label} · ${clockText(d)}`;
}

/** "4:00 PM" or "16:00" (Settings' clock): minutes always shown, so a time never runs into the date before it. */
function clockText(d: Date): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return (useSettings.getState().vault?.clock ?? 12) === 24 ? `${String(h).padStart(2, "0")}:${m}` : `${((h + 11) % 12) + 1}:${m} ${h < 12 ? "AM" : "PM"}`;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "Sat, Dec 5, 10:00" — an absolute date (and time) in the date order and clock of Settings, the same words Rust
 * uses for anchored reminders. Safe to store: it reads right on any day.
 */
export function absoluteWhen(start: string, allDay?: boolean, now: Date = new Date()): string {
  const v = useSettings.getState().vault;
  const order = v?.dateFormat ?? "full";
  const timed = !allDay && start.length > 10;
  const d = timed ? new Date(start) : dayOf(start);
  if (Number.isNaN(d.getTime())) return start;
  const y = d.getFullYear();
  const other = y !== now.getFullYear();
  const wd = WD[d.getDay()];
  const mon = MON[d.getMonth()];
  const date =
    order === "dmy"
      ? `${wd} ${d.getDate()} ${mon}${other ? ` ${y}` : ""}`
      : order === "ymd"
        ? `${wd} ${isoDay(d)}`
        : `${wd}, ${mon} ${d.getDate()}${other ? `, ${y}` : ""}`;
  if (!timed) return date;
  return `${date}, ${clockText(d)}`;
}

/** The stored text: the title, plus the absolute date when the reminder is not anchored (Rust adds it otherwise). */
export function reminderText(t: RemindTarget, anchored = false): string {
  const title = t.title.trim() || "Reminder";
  if (!t.start || anchored) return title.slice(0, 1024);
  return `${title} · ${absoluteWhen(t.start, t.allDay)}`.slice(0, 1024);
}

/** Every reminder from a day ago on (fired ones stay until dismissed). */
async function loadAll(): Promise<Reminder[]> {
  const now = Date.now();
  return api.reminder.list({ from: now - BACK, to: now + AHEAD });
}

/** The reminders, kept fresh on `reminder:due` and local changes. */
export function useReminders(): { list: Reminder[] | null; reload: () => void } {
  const [list, setList] = useState<Reminder[] | null>(null);
  const reload = useCallback(() => {
    loadAll()
      .then(setList)
      .catch(() => setList((l) => l ?? []));
  }, []);
  useEffect(() => {
    reload();
    const off = listen("reminder:due", () => reload());
    window.addEventListener(REMINDERS_CHANGED, reload);
    const onVisible = () => document.visibilityState !== "hidden" && reload();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      off();
      window.removeEventListener(REMINDERS_CHANGED, reload);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);
  // Labels like "in 5 min" move with the clock: refresh at the next minute while a reminder is within the hour, at
  // the next hour while one is within the day, and not at all otherwise or while the window is hidden (3c perf M5:
  // this used to reload every minute for as long as the Calendar was open). `reminder:due` covers the due split.
  useEffect(() => {
    if (!list || document.visibilityState === "hidden") return;
    const now = Date.now();
    const next = list.reduce((m, r) => (!r.fired && r.fireAt > now ? Math.min(m, r.fireAt - now) : m), Number.POSITIVE_INFINITY);
    const wait = next <= 3_600_000 ? 60_000 - (now % 60_000) : next <= 86_400_000 ? 3_600_000 - (now % 3_600_000) : null;
    if (wait === null) return;
    const t = window.setTimeout(reload, wait + 50);
    return () => window.clearTimeout(t);
  }, [list, reload]);
  return { list, reload };
}

/**
 * Sets (or moves) the reminder of a target: one unfired reminder per target. `anchored` (row targets with a start):
 * the time is relative to the row's date, so Rust moves it with that date.
 */
export async function setReminder(t: RemindTarget, at: Date, existing?: Reminder | null, anchored = false): Promise<Id> {
  const anchor = anchored && t.kind === "row" && t.start ? t.start : undefined;
  const res = await api.reminder.upsert({
    ...(existing ? { id: existing.id } : {}),
    fireAt: at.getTime(),
    targetKind: t.kind,
    targetId: t.id,
    ...(t.blockId ? { blockId: t.blockId } : {}),
    text: reminderText(t, !!anchor),
    ...(anchor ? { anchor } : {}),
  });
  remindersChanged();
  return res.id;
}

/** Puts a removed reminder back under its id (Undo). */
async function restoreReminder(r: Reminder): Promise<void> {
  await api.reminder.upsert({
    id: r.id,
    fireAt: r.fireAt,
    targetKind: r.targetKind,
    targetId: r.targetId,
    ...(r.blockId ? { blockId: r.blockId } : {}),
    text: r.text,
    ...(r.anchor ? { anchor: r.anchor } : {}),
  });
  remindersChanged();
}

export async function dismissReminder(id: Id): Promise<void> {
  await api.reminder.delete({ id });
  remindersChanged();
}

/** Removes a reminder with an Undo toast. */
export async function removeReminder(r: Reminder, title = "Reminder removed"): Promise<void> {
  await dismissReminder(r.id);
  notify.undo(title, () => restoreReminder(r));
}

export async function snoozeReminder(id: Id, minutes: 5 | 15 | 60 | 1440): Promise<void> {
  await api.reminder.snooze({ id, minutes });
  remindersChanged();
}

/** Opens what a reminder is about: the row's peek, the page (at its block), or the event on the Calendar. */
export function openReminderTarget(r: Pick<Reminder, "targetKind" | "targetId" | "fireAt"> & { blockId?: string; anchor?: string }): void {
  if (r.targetKind === "row") useUi.getState().openPeek({ t: "row", id: r.targetId });
  else if (r.targetKind === "event") {
    focusCalendar({ day: r.anchor ? dayOfStart(r.anchor) : isoDay(r.fireAt), eventId: r.targetId });
    navigate({ t: "calendar" });
  } else navigate({ t: "page", id: r.targetId, ...(r.blockId ? { blockId: r.blockId } : {}) });
}

// ───────────────────────────────────────────────────────────────────────────── "Remind me"

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

function PickTimeDialog({ open, onOpenChange, initialMs, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; initialMs: number; onSave: (at: Date) => Promise<void> }) {
  const [day, setDay] = useState(() => isoDay(new Date(initialMs)));
  const [time, setTime] = useState(() => hhmm(new Date(initialMs)));
  const [busy, setBusy] = useState(false);
  // Start from the suggested time each time it opens (not on every render, or typing would be undone).
  const startMs = useRef(initialMs);
  startMs.current = initialMs;
  useEffect(() => {
    if (!open) return;
    setDay(isoDay(new Date(startMs.current)));
    setTime(hhmm(new Date(startMs.current)));
  }, [open]);
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{2}:\d{2}$/.test(time) ? new Date(`${day}T${time}:00`) : null;
  const past = !!at && at.getTime() <= Date.now();
  const save = async () => {
    if (!at || past) return;
    setBusy(true);
    try {
      await onSave(at);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Remind me"
      description="Ultranote reminds you with a notification while it's open."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!at || past} loading={busy} onClick={save}>
            Set reminder
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Day" type="date" value={day} onChange={(e) => setDay(e.currentTarget.value)} />
        <Input label="Time" type="time" value={time} onChange={(e) => setTime(e.currentTarget.value)} error={past ? "That time has passed" : undefined} />
      </form>
    </Dialog>
  );
}

/**
 * "Remind me" for one target. Shows "Reminder · Today 13:45" once set; the menu changes or removes it.
 * `existing` comes from `useReminders` (pass the list so several buttons share one load).
 */
export function RemindMe({ target, reminders, size = "sm", className }: { target: RemindTarget; reminders: Reminder[] | null; size?: "xs" | "sm"; className?: string }) {
  // A life app's repeating reminder on the same row is not this one: "Remind me" never edits a ritual.
  const existing = useMemo(
    () => (reminders ?? []).filter((r) => r.targetId === target.id && !r.fired && !r.recurring).sort((a, b) => a.fireAt - b.fireAt)[0] ?? null,
    [reminders, target.id],
  );
  const [pick, setPick] = useState(false);
  const presets = useMemo(() => reminderPresets(target.start, target.allDay), [target.start, target.allDay]);
  const set = async (at: Date, anchored: boolean) => {
    try {
      await setReminder(target, at, existing, anchored);
      notify.success("Reminder set", {
        description: `${formatWhen(at.getTime())} · ${anchored ? "moves with it · " : ""}while Ultranote is open`,
      });
    } catch (e) {
      notify.fromError(e, "Couldn’t set the reminder");
    }
  };
  // A picked time on something with a date of its own follows that date too.
  const pickAnchored = target.kind === "row" && !!target.start;
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button size={size} variant={existing ? "soft" : "secondary"} icon={existing ? BellRing : Bell} className={cn("tabular", className)} data-remind-me="">
            {existing ? formatWhen(existing.fireAt) : "Remind me"}
          </Button>
        </MenuTrigger>
        <MenuContent align="start" width={240}>
          <MenuLabel>{existing ? "Move the reminder" : "Remind me"}</MenuLabel>
          {presets.map((p) => (
            <MenuItem key={p.key} icon={Clock} trailing={<span className="tabular text-tertiary">{formatWhen(p.at.getTime())}</span>} onSelect={() => void set(p.at, p.anchored)}>
              {p.label}
            </MenuItem>
          ))}
          <MenuItem icon={Bell} onSelect={() => setPick(true)}>
            Pick a day and time…
          </MenuItem>
          {existing ? (
            <>
              <MenuSeparator />
              <MenuItem
                icon={BellOff}
                destructive
                onSelect={() => void removeReminder(existing).catch((e) => notify.fromError(e, "Couldn’t remove the reminder"))}
              >
                Remove reminder
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      <PickTimeDialog open={pick} onOpenChange={setPick} initialMs={existing ? existing.fireAt : (presets[0]?.at.getTime() ?? Date.now() + 60 * MIN)} onSave={(at) => set(at, pickAnchored)} />
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── list

function SnoozeMenu({ r }: { r: Reminder }) {
  const snooze = (m: 5 | 15 | 60 | 1440, label: string) =>
    void snoozeReminder(r.id, m)
      .then(() => notify.info(`Snoozed for ${label}`))
      .catch((e) => notify.fromError(e, "Couldn’t snooze"));
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="xs" variant="ghost">
          Snooze
        </Button>
      </MenuTrigger>
      <MenuContent align="end" width={180}>
        <MenuItem onSelect={() => snooze(15, "15 minutes")}>15 minutes</MenuItem>
        <MenuItem onSelect={() => snooze(60, "1 hour")}>1 hour</MenuItem>
        <MenuItem onSelect={() => snooze(1440, "a day")}>Tomorrow</MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** What's due (fired in the last day, not yet dismissed) and the next reminders. */
export function ReminderList({ reminders, limit = 6, className }: { reminders: Reminder[] | null; limit?: number; className?: string }) {
  // Removing a repeating reminder ends the series: that asks first.
  const [stopping, setStopping] = useState<Reminder | null>(null);
  const now = Date.now();
  const due = (reminders ?? []).filter((r) => r.fired || r.fireAt <= now).sort((a, b) => b.fireAt - a.fireAt);
  const next = (reminders ?? []).filter((r) => !r.fired && r.fireAt > now).sort((a, b) => a.fireAt - b.fireAt);
  if (!reminders) return null;
  const remove = (r: Reminder, isDue: boolean) =>
    void removeReminder(r, isDue ? "Reminder dismissed" : "Reminder removed").catch((e) => notify.fromError(e, "Couldn’t remove the reminder"));
  const row = (r: Reminder, isDue: boolean) => (
    <li key={r.id} className={cn("cal-rem", isDue && "is-due")}>
      <button type="button" className="cal-rem-main" onClick={() => openReminderTarget(r)} title="Open">
        <span className="cal-rem-text truncate">{r.text || "Reminder"}</span>
        <span className="cal-rem-when tabular">
          {r.recurring ? <Repeat size={11} className="mr-1 inline-block align-[-1px]" aria-label="Repeats" /> : null}
          {isDue ? `Due ${formatWhen(r.fireAt)}` : formatWhen(r.fireAt)}
        </span>
      </button>
      <span className="cal-rem-actions">
        {isDue ? <SnoozeMenu r={r} /> : null}
        {r.recurring ? (
          !isDue ? <IconButton icon={BellOff} label="Turn off this repeating reminder" size="xs" onClick={() => setStopping(r)} /> : null
        ) : (
          <IconButton icon={isDue ? Check : BellOff} label={isDue ? "Dismiss" : "Remove reminder"} size="xs" onClick={() => remove(r, isDue)} />
        )}
      </span>
    </li>
  );
  return (
    <div className={cn("cal-rems", className)}>
      <span className="cal-rail-label">Reminders</span>
      {!due.length && !next.length ? (
        <p className="text-caption text-tertiary">No reminders. Open an event or task and choose Remind me.</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {due.slice(0, limit).map((r) => row(r, true))}
          {next.slice(0, Math.max(0, limit - due.length)).map((r) => row(r, false))}
        </ul>
      )}
      {next.length + due.length > limit ? <p className="text-caption text-tertiary">{`${next.length + due.length - limit} more`}</p> : null}
      <AlertDialog
        open={!!stopping}
        onOpenChange={(o) => !o && setStopping(null)}
        tone="warning"
        title="Turn off this repeating reminder?"
        description={
          stopping
            ? `“${stopping.text || "Reminder"}” repeats. Turning it off stops every future one, not just the next. The app that set it and your data stay as they are.`
            : undefined
        }
        confirmLabel="Turn off"
        cancelLabel="Keep it"
        onConfirm={async () => {
          const r = stopping;
          if (!r) return;
          try {
            await removeReminder(r, "Repeating reminder turned off");
          } catch (e) {
            notify.fromError(e, "Couldn’t turn it off");
          }
          setStopping(null);
        }}
      />
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── toast

/** The toast for `reminder:due`: the text, Open, and Snooze (15 minutes). */
export function showReminder(e: { id: Id; text: string }): void {
  remindersChanged();
  const open = async () => {
    notify.dismiss(`reminder:${e.id}`);
    try {
      const now = Date.now();
      const list = await api.reminder.list({ from: now - 2 * DAY, to: now + DAY });
      const r = list.find((x) => x.id === e.id);
      if (r) openReminderTarget(r);
    } catch (err) {
      notify.fromError(err, "Couldn’t open it");
    }
  };
  notify.info("Reminder", {
    id: `reminder:${e.id}`,
    icon: <BellRing size={16} aria-hidden />,
    duration: 30_000,
    description: (
      <span>
        {e.text}
        {" · "}
        <button type="button" className="emp-link" onClick={() => void open()}>
          Open
        </button>
      </span>
    ),
    action: {
      label: "Snooze 15 min",
      onClick: () =>
        void snoozeReminder(e.id, 15)
          .then(() => notify.info("Snoozed for 15 minutes"))
          .catch((err) => notify.fromError(err, "Couldn’t snooze")),
    },
  });
}
