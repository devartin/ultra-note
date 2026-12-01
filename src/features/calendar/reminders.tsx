/**
 * Reminders (SPEC §11.3 "Reminders and jobs"; 1.0). A reminder belongs to a row (an event, a task, a deadline), a page
 * or a block. Rust fires it while the app runs: a `reminder:due` event (shown here as a toast with Snooze and Open)
 * and a native notification. This module is the whole UI:
 *   - `RemindMe`: the "Remind me" button and its menu (plain presets, or pick a day and time; change or remove it).
 *   - `ReminderList`: what's due and what's coming, with Snooze and Dismiss (the Calendar rail and Agenda).
 *   - `showReminder`: the toast for `reminder:due` (wired in app/boot.ts).
 * Reminders only fire while Ultranote is open (SPEC v1); the copy says so where it matters.
 */
import { Bell, BellOff, BellRing, Check, Clock } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { api, listen } from "@/backend";
import type { Id, Reminder, ReminderTargetKind } from "@/backend/types";
import { cn } from "@/lib/cn";
import { formatTime, isoDay } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/Menu";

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
    out.push({ key: "start", label: "When it starts", at: s });
    out.push({ key: "10m", label: "10 minutes before", at: new Date(s.getTime() - 10 * MIN) });
    out.push({ key: "1h", label: "1 hour before", at: new Date(s.getTime() - 60 * MIN) });
    out.push({ key: "1d", label: "1 day before", at: new Date(s.getTime() - DAY) });
  } else if (start) {
    const d = dayOf(start);
    out.push({ key: "day", label: `On the day at ${formatTime(at9(d))}`, at: at9(d) });
    const before = new Date(d);
    before.setDate(before.getDate() - 1);
    out.push({ key: "eve", label: `The day before at ${formatTime(at9(before))}`, at: at9(before) });
  }
  if (!out.some((p) => p.at > now)) {
    out.length = 0;
    out.push({ key: "1h", label: "In 1 hour", at: new Date(now.getTime() + 60 * MIN) });
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    out.push({ key: "tom", label: `Tomorrow at ${formatTime(at9(tomorrow))}`, at: at9(tomorrow) });
  }
  return out.filter((p) => p.at > now);
}

/** "Today 13:45", "Tomorrow 9:00", "Fri, Dec 4 9:00". */
export function formatWhen(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  const day = isoDay(d);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const label =
    day === isoDay(now) ? "Today" : day === isoDay(tomorrow) ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  return `${label} ${formatTime(d)}`;
}

function reminderText(t: RemindTarget): string {
  const title = t.title.trim() || "Reminder";
  if (!t.start) return title;
  const when = t.allDay || t.start.length <= 10 ? dayOf(t.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : formatWhen(Date.parse(t.start));
  return `${title} · ${when}`.slice(0, 1024);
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
    // Labels like "in 5 min" and the due/upcoming split move with the clock.
    const t = window.setInterval(reload, 60_000);
    return () => {
      off();
      window.removeEventListener(REMINDERS_CHANGED, reload);
      window.clearInterval(t);
    };
  }, [reload]);
  return { list, reload };
}

/** Sets (or moves) the reminder of a target: one unfired reminder per target. */
export async function setReminder(t: RemindTarget, at: Date, existing?: Reminder | null): Promise<Id> {
  const res = await api.reminder.upsert({
    ...(existing ? { id: existing.id } : {}),
    fireAt: at.getTime(),
    targetKind: t.kind,
    targetId: t.id,
    ...(t.blockId ? { blockId: t.blockId } : {}),
    text: existing?.text ?? reminderText(t),
  });
  remindersChanged();
  return res.id;
}

export async function dismissReminder(id: Id): Promise<void> {
  await api.reminder.delete({ id });
  remindersChanged();
}

export async function snoozeReminder(id: Id, minutes: 5 | 15 | 60 | 1440): Promise<void> {
  await api.reminder.snooze({ id, minutes });
  remindersChanged();
}

/** Opens what a reminder is about. */
export function openReminderTarget(r: Pick<Reminder, "targetKind" | "targetId"> & { blockId?: string }): void {
  if (r.targetKind === "row") useUi.getState().openPeek({ t: "row", id: r.targetId });
  else navigate({ t: "page", id: r.targetId, ...(r.blockId ? { blockId: r.blockId } : {}) });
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
  const existing = useMemo(
    () => (reminders ?? []).filter((r) => r.targetId === target.id && !r.fired).sort((a, b) => a.fireAt - b.fireAt)[0] ?? null,
    [reminders, target.id],
  );
  const [pick, setPick] = useState(false);
  const presets = useMemo(() => reminderPresets(target.start, target.allDay), [target.start, target.allDay]);
  const set = async (at: Date) => {
    try {
      await setReminder(target, at, existing);
      notify.success("Reminder set", { description: `${formatWhen(at.getTime())} · while Ultranote is open` });
    } catch (e) {
      notify.fromError(e, "Couldn’t set the reminder");
    }
  };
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
            <MenuItem key={p.key} icon={Clock} trailing={<span className="tabular text-tertiary">{formatWhen(p.at.getTime())}</span>} onSelect={() => void set(p.at)}>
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
                onSelect={() =>
                  void dismissReminder(existing.id)
                    .then(() => notify.info("Reminder removed"))
                    .catch((e) => notify.fromError(e, "Couldn’t remove the reminder"))
                }
              >
                Remove reminder
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      <PickTimeDialog open={pick} onOpenChange={setPick} initialMs={existing ? existing.fireAt : (presets[0]?.at.getTime() ?? Date.now() + 60 * MIN)} onSave={set} />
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
  const now = Date.now();
  const due = (reminders ?? []).filter((r) => r.fired || r.fireAt <= now).sort((a, b) => b.fireAt - a.fireAt);
  const next = (reminders ?? []).filter((r) => !r.fired && r.fireAt > now).sort((a, b) => a.fireAt - b.fireAt);
  if (!reminders) return null;
  const row = (r: Reminder, isDue: boolean) => (
    <li key={r.id} className={cn("cal-rem", isDue && "is-due")}>
      <button type="button" className="cal-rem-main" onClick={() => openReminderTarget(r)} title="Open">
        <span className="cal-rem-text truncate">{r.text || "Reminder"}</span>
        <span className="cal-rem-when tabular">{isDue ? `Due ${formatWhen(r.fireAt)}` : formatWhen(r.fireAt)}</span>
      </button>
      <span className="cal-rem-actions">
        {isDue ? <SnoozeMenu r={r} /> : null}
        <IconButton
          icon={isDue ? Check : BellOff}
          label={isDue ? "Dismiss" : "Remove reminder"}
          size="xs"
          onClick={() => void dismissReminder(r.id).catch((e) => notify.fromError(e, "Couldn’t remove the reminder"))}
        />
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
