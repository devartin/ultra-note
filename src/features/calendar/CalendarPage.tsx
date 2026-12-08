/**
 * Calendar (§6.4 "Today", §17.1 Calendar read, §17.3 ICS): month / week / agenda views over `calendar_events`, the
 * backend's merge of Google calendars, imported .ics calendars and dated database rows (task blocks and due dates,
 * tax deadlines, and your own Events database). Each event appears once: the page never adds rows of its own.
 * Create, edit, move (drag) and delete your events; add a task; set reminders; import / export .ics; rename or
 * remove imported calendars; choose which calendars to show; connect Google. Times follow the 12/24-hour setting.
 * Month cells ≥ 112px; today is a 22px accent circle; event chips are 20px at radius 4 (§5.11).
 */
import { CalendarPlus, Check, ChevronLeft, ChevronRight, Download, Ellipsis, Link2, MapPin, Pencil, RefreshCw, Trash2, Upload } from "lucide-react";
import { AnimatePresence, m, useMotionValue, type HTMLMotionProps, type MotionValue } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, errorMessage, hasCode, listen } from "@/backend";
import { ensureReauth, withReauth } from "@/features/settings/reauthStore";
import type { CalendarEvent, GoogleCalendarInfo, Id, LocalCalendar, Reminder, Route } from "@/backend/types";
import { cn } from "@/lib/cn";
import { formatTime, getWeekStart, monthGrid } from "@/lib/dates";
import { dayAndTime } from "./clock";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Calendar as MiniCalendar } from "@/ui/DatePicker";
import { AlertDialog } from "@/ui/AlertDialog";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/Popover";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { Textarea } from "@/ui/Textarea";
import { motionSeconds } from "@/ui/motion/register";
import { ease, spring } from "@/ui/motion/tokens";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { GoogleSetupSheet } from "@/features/integrations/GoogleSetupSheet";
import { localDay, write } from "@/features/lifeapps/cells";
import { onCalendarFocus, setCalendarSelection, takeCalendarFocus, type CalendarFocus } from "./focus";
import { RemindMe, ReminderList, remindersChanged, useReminders } from "./reminders";
import "./calendar.css";

type View = "month" | "week" | "agenda";

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => localDay(d);
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const parseDay = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00`);
/** Day strings an event covers (inclusive), capped at 60. */
function daysOf(e: CalendarEvent): string[] {
  const s = e.allDay ? e.start.slice(0, 10) : dayOf(new Date(e.start));
  const en = e.allDay ? (e.end || e.start).slice(0, 10) : dayOf(new Date(new Date(e.end).getTime() - 1));
  const out: string[] = [];
  for (let d = parseDay(s); dayOf(d) <= en && out.length < 60; d = addDays(d, 1)) out.push(dayOf(d));
  return out.length ? out : [s];
}

/** "17:00 – 18:00", or just "17:00" for a point in time (a task due at 17:00 has no end). */
function timeRange(e: CalendarEvent): string {
  return Date.parse(e.end) > Date.parse(e.start) ? `${formatTime(e.start)} – ${formatTime(e.end)}` : formatTime(e.start);
}

interface CalPrefs {
  eventsDb?: Id;
  hidden?: string[];
}

function sourceKey(e: CalendarEvent): string {
  if (e.source === "google") return `google:${e.calendarId}`;
  if (e.source === "ics") return `ics:${e.calendarId}`;
  return `db:${e.calendarId}`;
}

// ───────────────────────────────────────────────────────────────────────────── data

function useCalendarData(from: Date, to: Date) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const seq = useRef(0);
  // `calendar_events` already holds your Events database (and every other dated source): adding its rows here too
  // showed each event twice (EE-07).
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const list = await api.calendar.events({ from: dayOf(from), to: dayOf(to) });
      if (n === seq.current) setEvents(list);
    } catch {
      if (n === seq.current) setEvents((e) => e ?? []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayOf(from), dayOf(to)]);
  useEffect(() => {
    void load();
    let t: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void load(), 200);
    };
    const offs = [listen("db:changed", bump), listen("sync:status", (e) => e.state !== "syncing" && bump())];
    return () => {
      offs.forEach((o) => o());
      if (t) clearTimeout(t);
    };
  }, [load]);
  /** Optimistic local edit (drag-to-reschedule); the next load reconciles. */
  const patch = useCallback((id: Id, next: Partial<CalendarEvent>) => setEvents((list) => list?.map((x) => (x.id === id ? { ...x, ...next } : x)) ?? list), []);
  return { events, reload: load, patch };
}

// ───────────────────────────────────────────────────────────────────────────── drag to reschedule (S14)

interface DragTarget {
  day: string;
  /** Week view: minutes from midnight of the dragged block's new top (15-minute steps). */
  minutes?: number;
}
interface DragState {
  e: CalendarEvent;
  key: string;
  mode: "month" | "week";
  w: number;
  h: number;
  ox: number;
  oy: number;
  from: string;
  target: DragTarget | null;
  tilt: number;
}
interface DragApi {
  canDrag: (e: CalendarEvent) => boolean;
  start: (ev: React.PointerEvent<HTMLElement>, e: CalendarEvent, key: string, mode: "month" | "week", from: string) => void;
  dragging: string | null;
  over: string | null;
  landed: string | null;
  /** True right after a drag ended: the click that follows must not open the details popover. */
  consumeClick: () => boolean;
}
const DragCtx = createContext<DragApi | null>(null);
const useDrag = () => useContext(DragCtx);

/**
 * The day (and, in week view, the time slot) under a point. Every element under the pointer is checked, top first, so
 * a floating layer that is not part of the grid (the event details popover, a toast, the drag ghost) never hides the
 * day beneath it: the drop lands where the pointer is.
 */
function dayUnder(cx: number, cy: number): HTMLElement | null {
  for (const el of document.elementsFromPoint(cx, cy)) {
    const hit = el.closest<HTMLElement>("[data-day]");
    if (hit) return hit;
  }
  return null;
}

function useEventDrag(canDrag: (e: CalendarEvent) => boolean, onDrop: (e: CalendarEvent, t: DragTarget) => void, onStart?: () => void) {
  const [st, setSt] = useState<DragState | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const suppress = useRef(false);
  const lastX = useRef(0);
  const live = useRef<DragState | null>(null);

  const start = useCallback(
    (ev: React.PointerEvent<HTMLElement>, e: CalendarEvent, key: string, mode: "month" | "week", from: string) => {
      if (ev.button !== 0 || !canDrag(e)) return;
      const el = ev.currentTarget;
      const r = el.getBoundingClientRect();
      const sx = ev.clientX;
      const sy = ev.clientY;
      let active = false;
      const pid = ev.pointerId;
      const targetAt = (cx: number, cy: number, oy: number): DragTarget | null => {
        const hit = dayUnder(cx, cy);
        if (!hit) return null;
        const day = hit.dataset.day as string;
        if (mode === "week" && hit.dataset.col !== undefined) {
          const top = cy - oy - hit.getBoundingClientRect().top;
          const minutes = Math.max(0, Math.min(24 * 60 - 15, Math.round(((top / HPX) * 60) / 15) * 15));
          return { day, minutes };
        }
        return { day };
      };
      const move = (pe: PointerEvent) => {
        if (pe.pointerId !== pid) return;
        if (!active) {
          if (Math.hypot(pe.clientX - sx, pe.clientY - sy) < 5) return;
          active = true;
          suppress.current = true;
          lastX.current = pe.clientX;
          x.set(r.left);
          y.set(r.top);
          const s0: DragState = { e, key, mode, w: r.width, h: r.height, ox: sx - r.left, oy: sy - r.top, from, target: null, tilt: 0 };
          live.current = s0;
          setSt(s0);
          document.documentElement.style.cursor = "grabbing";
          // Moving an event closes its details (they would describe the old time, and cover the grid).
          onStart?.();
        }
        const cur = live.current;
        if (!cur) return;
        x.set(pe.clientX - cur.ox);
        y.set(pe.clientY - cur.oy);
        lastX.current = pe.clientX;
        const tilt = cur.tilt; // the ghost no longer tilts with pointer velocity (brief §4)
        const t = targetAt(pe.clientX, pe.clientY, cur.oy);
        const tKey = t ? `${t.day}|${t.minutes ?? ""}` : "";
        const cKey = cur.target ? `${cur.target.day}|${cur.target.minutes ?? ""}` : "";
        if (tKey !== cKey || tilt !== cur.tilt) {
          const next = { ...cur, target: t, tilt };
          live.current = next;
          setSt(next);
        }
      };
      const up = (pe: PointerEvent) => {
        if (pe.pointerId !== pid) return;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        document.documentElement.style.cursor = "";
        const cur = live.current;
        live.current = null;
        setSt(null);
        if (!active || !cur) return;
        window.setTimeout(() => (suppress.current = false), 0);
        const t = cur.target;
        if (t && pe.type === "pointerup" && (t.day !== cur.from || (t.minutes !== undefined && cur.mode === "week"))) {
          setLanded(cur.key.split("@")[0]);
          window.setTimeout(() => setLanded(null), 520);
          onDrop(cur.e, t);
        }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
    [canDrag, onDrop, onStart, x, y],
  );

  const api: DragApi = {
    canDrag,
    start,
    dragging: st?.key ?? null,
    over: st?.target ? st.target.day : null,
    landed,
    consumeClick: () => {
      const s0 = suppress.current;
      suppress.current = false;
      return s0;
    },
  };
  return { api, state: st, x, y };
}

/** The lifted card that follows the pointer while dragging (transform-only; a portal above everything). */
function DragGhost({ st, x, y }: { st: DragState; x: MotionValue<number>; y: MotionValue<number> }) {
  const e = st.e;
  const when =
    st.target?.minutes !== undefined
      ? formatTime(new Date(2026, 0, 1, Math.floor(st.target.minutes / 60), st.target.minutes % 60))
      : st.target
        ? parseDay(st.target.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
        : null;
  return createPortal(
    <m.div className="cal-ghost" style={{ x, y, width: st.w, height: st.h, ...chipStyle(e.color) }} data-mode={st.mode} aria-hidden>
      {/* Lifted for the drag (register dragDrop): a 2% scale, no tilt (brief §4, DESIGN §7 retires tilt). */}
      <m.div className={cn("cal-ghost-card", e.allDay ? "is-allday" : "is-timed")} initial={{ scale: 1 }} animate={{ scale: 1.02 }} transition={spring.release}>
        {!e.allDay && st.mode === "month" ? <span className="cal-chip-dot" /> : null}
        <span className="truncate">{e.title}</span>
      </m.div>
      {when ? <span className="cal-ghost-when tabular">{when}</span> : null}
    </m.div>,
    document.body,
  );
}

// ───────────────────────────────────────────────────────────────────────────── event chip + details

function chipStyle(color: string): React.CSSProperties {
  return { ["--c-bg" as string]: `var(--block-${color}-bg, var(--bg-surface-2))`, ["--c-fg" as string]: `var(--block-${color}-text, var(--text-primary))` };
}

function EventDetails({ e, calName, onDelete, onEdit, onClose, reminders }: { e: CalendarEvent; calName: string; onDelete?: () => void; onEdit?: () => void; onClose: () => void; reminders: Reminder[] | null }) {
  const when = e.allDay
    ? daysOf(e).length > 1
      ? `${parseDay(e.start).toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${parseDay(e.end).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
      : parseDay(e.start).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })
    : `${new Date(e.start).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} · ${timeRange(e)}`;
  const isTask = e.source === "db" && e.color === "blue";
  const row = e.link?.t === "row" ? e.link.id : null;
  // Your rows follow their date; imported and Google events (read-only) get a reminder at a fixed time.
  const target = row
    ? ({ kind: "row", id: row, title: e.title, start: e.start, allDay: e.allDay } as const)
    : e.source !== "db"
      ? ({ kind: "event", id: e.id, title: e.title, start: e.start, allDay: e.allDay } as const)
      : null;
  return (
    <div className="cal-details flex flex-col gap-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-1.5 h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: `var(--block-${e.color}-text, var(--accent-solid))` }} />
        {/* Focus lands here when the details open, never on Delete (EE-26). */}
        <div className="min-w-0 flex-1 outline-none" tabIndex={-1} data-autofocus="">
          <div className="text-title text-primary">{e.title}</div>
          <div className="text-body-sm text-secondary tabular">{when}</div>
        </div>
      </div>
      {e.location ? (
        <div className="flex items-center gap-2 text-body-sm text-secondary">
          <MapPin size={14} className="text-tertiary" aria-hidden />
          {e.location}
        </div>
      ) : null}
      {e.description && e.description !== "Due" ? <p className="whitespace-pre-wrap text-body-sm text-secondary">{e.description}</p> : null}
      <div className="flex items-center gap-2">
        <Badge tone="outline">{calName}</Badge>
        {e.description === "Due" ? <Badge tone="neutral">Due</Badge> : null}
        {e.recurring ? <Badge tone="neutral">Repeats</Badge> : null}
        {e.source === "google" ? <span className="text-caption text-tertiary">Read-only from Google</span> : null}
        {e.source === "ics" ? <span className="text-caption text-tertiary">Imported, read-only</span> : null}
      </div>
      {target ? <RemindMe target={target} reminders={reminders} className="self-start" /> : null}
      {e.link || onDelete ? (
        <div className="flex items-center gap-2 border-t border-subtle pt-3">
          {onDelete ? (
            <Button size="sm" variant="destructive-ghost" icon={Trash2} onClick={onDelete}>
              Delete
            </Button>
          ) : null}
          <span className="flex-1" />
          {onEdit ? (
            <Button size="sm" variant="ghost" icon={Pencil} onClick={onEdit}>
              Edit
            </Button>
          ) : null}
          {e.link ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                useUi.getState().openPeek(e.link as Route);
              }}
            >
              {isTask && !onEdit ? "Open task" : "Open"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── new event

interface Draft {
  title: string;
  day: string;
  allDay: boolean;
  start: string;
  end: string;
  location: string;
  notes: string;
  target: "events" | "task";
  /** Editing this row of the Events database (else a new event). */
  rowId?: Id;
  /** Extra days of a multi-day all-day event being edited (kept when it stays all day: a new date moves it). */
  spanDays?: number;
}

function NewEventDialog({ open, onOpenChange, draft, setDraft, onSave, hasLifeOs }: { open: boolean; onOpenChange: (o: boolean) => void; draft: Draft; setDraft: (d: Draft) => void; onSave: () => Promise<void>; hasLifeOs: boolean }) {
  const [busy, setBusy] = useState(false);
  const valid = draft.title.trim() && /^\d{4}-\d{2}-\d{2}$/.test(draft.day) && (draft.allDay || draft.end > draft.start);
  const editing = !!draft.rowId;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? "Edit event" : draft.target === "task" ? "New task" : "New event"}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!valid}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave();
              } finally {
                setBusy(false);
              }
            }}
          >
            {editing ? "Save" : draft.target === "task" ? "Add task" : "Add event"}
          </Button>
        </>
      }
    >
      <form
        className="relative flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void onSave();
        }}
      >
        <Input label="Title" placeholder="Dinner with Sam" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.currentTarget.value })} autoFocus maxLength={1024} />
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Input label="Date" type="date" value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.currentTarget.value })} />
          <div className="pb-2">
            <Switch checked={draft.allDay} onCheckedChange={(v) => setDraft({ ...draft, allDay: v })} label="All day" />
          </div>
        </div>
        {/* DESIGN §1.6: the time fields mount at full size and rise in; on removal they pop out of flow while the
            fields below glide with a layout="position" FLIP. Nothing animates height. */}
        <AnimatePresence initial={false} mode="popLayout">
          {!draft.allDay ? (
            <m.div
              key="times"
              className="grid grid-cols-2 gap-3"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0, transition: { opacity: { duration: 0.16 }, y: spring.settle } }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
            >
              <Input label="Starts" type="time" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.currentTarget.value })} />
              <Input label="Ends" type="time" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.currentTarget.value })} error={draft.end <= draft.start ? "Ends before it starts" : undefined} />
            </m.div>
          ) : null}
        </AnimatePresence>
        <m.div layout="position" transition={spring.layout} className="flex flex-col gap-4">
        <Input label="Location" icon={MapPin} value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.currentTarget.value })} />
        <Textarea label="Notes" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.currentTarget.value })} minRows={2} maxRows={6} />
        {hasLifeOs && !editing ? (
          <Select<Draft["target"]>
            label="Add to"
            value={draft.target}
            onValueChange={(t) => setDraft({ ...draft, target: t })}
            options={[
              { value: "events", label: "Events", description: "Your calendar in Ultranote" },
              { value: "task", label: "Tasks", description: "A task scheduled for this time" },
            ]}
          />
        ) : null}
        </m.div>
      </form>
    </Dialog>
  );
}

// ───────────────────────────────────────────────────────────────────────────── page

export default function CalendarPage() {
  const reduced = useReducedMotionPref();
  const ws = useWorkspace((s) => s.workspace);
  const lifeos = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "life-os" && !i.detached));
  const [view, setView] = useState<View>("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [dir, setDir] = useState(0);
  const [prefs, setPrefs] = useState<CalPrefs>({});
  // `clientMissing`: an account is still there but its sign-in client was deleted (Settings, Connections, Saved keys),
  // so Google can't be reached: not "connected" (no Sync now), and the rail says how to set it up again.
  const [google, setGoogle] = useState<{ connected: boolean; clientMissing?: boolean; email?: string; accountId?: Id; cals: GoogleCalendarInfo[] }>({ connected: false, cals: [] });
  const [setupOpen, setSetupOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({ title: "", day: localDay(), allDay: false, start: "10:00", end: "11:00", location: "", notes: "", target: "events" });
  const [open, setOpen] = useState<{ e: CalendarEvent; el: HTMLElement } | null>(null);
  const [locals, setLocals] = useState<LocalCalendar[]>([]);
  const [renaming, setRenaming] = useState<{ id: Id; name: string } | null>(null);
  const [removing, setRemoving] = useState<LocalCalendar | null>(null);
  const { list: reminders } = useReminders();
  const byId = useTree((s) => s.byId);
  const ws0 = getWeekStart();
  const today = localDay();

  const loadLocals = useCallback(() => {
    api.ics
      .calendarList()
      .then(setLocals)
      .catch(() => setLocals([]));
  }, []);
  useEffect(() => loadLocals(), [loadLocals]);

  useEffect(() => {
    api.kv
      .get({ ns: "ui.calendar", key: "prefs" })
      .then((v) => setPrefs((v as CalPrefs | null) ?? {}))
      .catch(() => undefined);
  }, []);
  const savePrefs = (p: CalPrefs) => {
    setPrefs(p);
    void api.kv.set({ ns: "ui.calendar", key: "prefs", value: p }).catch(() => undefined);
  };
  const loadGoogle = useCallback(async () => {
    try {
      const s = await api.google.status();
      const a = s.accounts.find((x) => x.status === "ok");
      if (a && !s.clientConfigured) {
        // Its calendars are still listed (the cached events stay in view, read-only) but nothing syncs.
        setGoogle({ connected: false, clientMissing: true, email: a.email, accountId: a.id, cals: await api.gcal.calendars({ accountId: a.id }).catch(() => []) });
        return;
      }
      setGoogle({ connected: !!a, email: a?.email, accountId: a?.id, cals: a ? await api.gcal.calendars({ accountId: a.id }).catch(() => []) : [] });
    } catch {
      setGoogle({ connected: false, cals: [] });
    }
  }, []);
  useEffect(() => void loadGoogle(), [loadGoogle, setupOpen]);

  // Range for the current view
  const { from, to, days } = useMemo(() => {
    if (view === "month") {
      const g = monthWeeks(monthGrid(cursor, ws0), cursor.getMonth());
      return { from: g[0], to: g[g.length - 1], days: g };
    }
    if (view === "week") {
      const start = addDays(cursor, -((cursor.getDay() - ws0 + 7) % 7));
      const d = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      return { from: d[0], to: d[6], days: d };
    }
    const d = Array.from({ length: 45 }, (_, i) => addDays(cursor, i));
    return { from: d[0], to: d[44], days: d };
  }, [view, cursor, ws0]);
  const { events, reload, patch } = useCalendarData(from, to);
  const hidden = new Set(prefs.hidden ?? []);
  const visible = (events ?? []).filter((e) => !hidden.has(sourceKey(e)));
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of visible) for (const d of daysOf(e)) map.set(d, [...(map.get(d) ?? []), e]);
    // All-day first (longer spans on top, so their bars line up), then timed ones by time.
    for (const list of map.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.id.localeCompare(b.id));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, prefs.hidden]);

  // Calendars are named after their source: the Google calendar, the imported file's calendar (EE-10), or the database.
  const calName = (e: CalendarEvent) => {
    if (e.source === "google") return google.cals.find((c) => c.id === e.calendarId)?.summary ?? "Google Calendar";
    if (e.source === "ics") return locals.find((c) => c.id === e.calendarId)?.name ?? "Imported calendar";
    if (e.calendarId === prefs.eventsDb) return "Events";
    return byId.get(e.calendarId)?.title || (e.color === "yellow" ? "Deadlines" : "Tasks");
  };

  // The palette's "Remind me about this…" acts on the event whose details were opened last (rows and imported or
  // Google events; your other database rows open their own page for that).
  useEffect(() => {
    if (!open) return;
    const e = open.e;
    const row = e.link?.t === "row" ? e.link.id : null;
    if (row || e.source !== "db") setCalendarSelection({ kind: row ? "row" : "event", id: row ?? e.id, title: e.title, start: e.start, allDay: e.allDay });
  }, [open]);
  useEffect(() => () => setCalendarSelection(null), []);

  // "Show on the calendar" from search: open that day (month view) and the event's details once it is on screen.
  const [focus, setFocus] = useState<CalendarFocus | null>(() => takeCalendarFocus());
  useEffect(
    () =>
      onCalendarFocus(() => {
        const f = takeCalendarFocus();
        if (f) setFocus(f);
      }),
    [],
  );
  useEffect(() => {
    if (!focus) return;
    const d = parseDay(focus.day);
    if (view === "week" || view === "agenda") setView("month");
    setDir(0);
    setCursor(d);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focus || !events) return;
    if (!focus.eventId) {
      setFocus(null);
      return;
    }
    const ev = events.find((x) => x.id === focus.eventId);
    if (!ev) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(ev.id)}"]`);
      if (el) {
        el.scrollIntoView({ block: "nearest" });
        setOpen({ e: ev, el });
        setFocus(null);
      } else if (view !== "agenda") {
        // A full day hides it behind "+N more": the agenda (from that day) lists everything.
        setView("agenda");
      } else setFocus(null);
    }, 260);
    return () => window.clearTimeout(t);
  }, [focus, events, view]);

  const step = (n: number) => {
    setDir(n);
    setCursor((c) => (view === "month" ? new Date(c.getFullYear(), c.getMonth() + n, 1) : addDays(c, n * (view === "week" ? 7 : 30))));
  };
  const title = view === "month" ? cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" }) : view === "week" ? `${from.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${to.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : `From ${cursor.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`;

  const startNew = (day: string, start?: string) => {
    setDraft({ title: "", day, allDay: !start, start: start ?? "10:00", end: start ? `${pad(Math.min(23, Number(start.slice(0, 2)) + 1))}:${start.slice(3)}` : "11:00", location: "", notes: "", target: "events" });
    setNewOpen(true);
  };
  const hhmm = (iso: string) => {
    const d = new Date(iso);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const startEdit = (e: CalendarEvent) => {
    if (e.link?.t !== "row") return;
    setOpen(null);
    setDraft({
      title: e.title,
      day: e.allDay ? e.start.slice(0, 10) : dayOf(new Date(e.start)),
      spanDays: e.allDay ? daysOf(e).length - 1 : 0,
      allDay: e.allDay,
      start: e.allDay ? "10:00" : hhmm(e.start),
      end: e.allDay ? "11:00" : hhmm(e.end),
      location: e.location ?? "",
      notes: e.description ?? "",
      target: "events",
      rowId: e.link.id,
    });
    setNewOpen(true);
  };

  const ensureEventsDb = async (): Promise<Id> => {
    if (prefs.eventsDb) {
      try {
        await api.db.getSchema({ id: prefs.eventsDb });
        return prefs.eventsDb;
      } catch {
        /* recreate */
      }
    }
    if (!ws) throw new Error("No workspace");
    const res = await api.db.create({ workspaceId: ws.id, parentId: null, title: "Events", inline: false, properties: [{ name: "Name", type: "title" }, { name: "When", type: "date" }, { name: "Location", type: "text" }, { name: "Notes", type: "text" }] });
    await api.db.viewCreate({ databaseId: res.page.id, name: "Calendar", layout: "calendar" }).catch(() => undefined);
    savePrefs({ ...prefs, eventsDb: res.page.id });
    return res.page.id;
  };

  const save = async () => {
    try {
      // An edited multi-day event keeps its length when it stays all day (a new first day moves the whole range).
      const lastDay = draft.spanDays ? dayOf(addDays(parseDay(draft.day), draft.spanDays)) : null;
      const dateVal = draft.allDay
        ? lastDay
          ? write.date(draft.day, lastDay)
          : write.date(draft.day)
        : write.date(new Date(`${draft.day}T${draft.start}`).toISOString(), new Date(`${draft.day}T${draft.end}`).toISOString(), true);
      if (draft.target === "task" && lifeos) {
        let schema = null;
        for (const p of useTree.getState().byId.values()) {
          if (p.kind !== "database" || p.appInstanceId !== lifeos.id || p.deletedAt) continue;
          const sc = await api.db.getSchema({ id: p.id }).catch(() => null);
          if (sc?.properties.some((x) => x.role === "task.status")) {
            schema = sc;
            break;
          }
        }
        if (!schema) throw new Error("Open Tasks once to finish setting it up, then try again");
        const tasksPage = { id: schema.database.id };
        const role = (r: string) => schema.properties.find((p) => p.id === schema.database.roles?.[r]) ?? schema.properties.find((p) => p.role === r);
        const status = role("task.status");
        const sched = role("task.scheduled");
        const values: Record<Id, ReturnType<typeof write.text>> = { [schema.database.primaryPropId]: write.text(draft.title.trim()) };
        if (sched) values[sched.id] = dateVal;
        // Option ids are the manifest keys (1.0); older names still match by name.
        const opts = (status?.config.options as { id: Id; name: string }[]) ?? [];
        const scheduledOpt = (opts.find((o) => o.id === "scheduled") ?? opts.find((o) => o.name === "Scheduled"))?.id;
        if (status && scheduledOpt) values[status.id] = status.type === "select" ? write.select(scheduledOpt) : write.status(scheduledOpt);
        const notes = role("task.notes");
        if (notes && draft.notes.trim()) values[notes.id] = write.text(draft.notes.trim());
        await api.db.rowCreate({ databaseId: tasksPage.id, values });
      } else if (draft.rowId && prefs.eventsDb) {
        const schema = await api.db.getSchema({ id: prefs.eventsDb });
        const date = schema.properties.find((p) => p.type === "date");
        const loc = schema.properties.find((p) => p.name === "Location");
        const notes = schema.properties.find((p) => p.name === "Notes");
        const values: Record<Id, ReturnType<typeof write.text> | null> = { [schema.database.primaryPropId]: write.text(draft.title.trim()) };
        if (date) values[date.id] = dateVal;
        if (loc) values[loc.id] = draft.location.trim() ? write.text(draft.location.trim()) : null;
        if (notes) values[notes.id] = draft.notes.trim() ? write.text(draft.notes.trim()) : null;
        await api.db.rowsUpdate({ updates: [{ id: draft.rowId, values }] });
      } else {
        const id = await ensureEventsDb();
        const schema = await api.db.getSchema({ id });
        const date = schema.properties.find((p) => p.type === "date");
        const loc = schema.properties.find((p) => p.name === "Location");
        const notes = schema.properties.find((p) => p.name === "Notes");
        const values: Record<Id, ReturnType<typeof write.text>> = { [schema.database.primaryPropId]: write.text(draft.title.trim()) };
        if (date) values[date.id] = dateVal;
        if (loc && draft.location) values[loc.id] = write.text(draft.location);
        if (notes && draft.notes) values[notes.id] = write.text(draft.notes);
        await api.db.rowCreate({ databaseId: id, values });
      }
      setNewOpen(false);
      const day = parseDay(draft.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
      notify.success(draft.rowId ? "Event saved" : draft.target === "task" && lifeos ? "Task added" : "Event added", { description: `${draft.title.trim()} · ${day}` });
      void reload();
      // Reminders set relative to the event follow its new date and title (Rust moves them on the next read).
      if (draft.rowId) remindersChanged();
    } catch (e) {
      notify.error(draft.rowId ? "Couldn’t save the event" : "Couldn’t add the event", { description: errorMessage(e) });
    }
  };

  const importIcs = async () => {
    try {
      const [grant] = await api.file.pick({ purpose: "import", filters: [{ name: "Calendar", extensions: ["ics"] }], multiple: false });
      if (!grant) return;
      const job = await api.import.ics({ grantId: grant.grantId, target: "calendar" });
      const res = await job.result;
      notify.success(`Imported ${res.events.toLocaleString()} ${res.events === 1 ? "event" : "events"}`, { description: grant.displayName });
      loadLocals();
      void reload();
    } catch (e) {
      notify.fromError(e, "Couldn’t import the calendar");
    }
  };
  const exportIcs = async () => {
    try {
      const id = prefs.eventsDb;
      if (!id) {
        notify.info("Nothing to export yet", { description: "Add an event first. Exports include your Events calendar." });
        return;
      }
      const schema = await api.db.getSchema({ id });
      const date = schema.properties.find((p) => p.type === "date");
      if (!date) return;
      // Encrypted workspace: the password first, then the save dialog (the .ics file isn't encrypted), as every other
      // export does; asked again if the 5 minutes run out while the save dialog is up (r3-x-icsreauth).
      const reason = "save an unencrypted copy of your events";
      if (!(await ensureReauth(reason))) return;
      const grant = await api.file.saveGrant({ purpose: "export", suggestedName: "Ultranote events.ics", filters: [{ name: "Calendar", extensions: ["ics"] }] });
      if (!grant) return;
      const res = await withReauth(reason, () => api.ics.export({ source: { databaseId: id, dateProp: date.id }, grantId: grant.grantId }));
      if (!res) return;
      notify.success(`Exported ${res.events} ${res.events === 1 ? "event" : "events"}`, { description: grant.displayName });
    } catch (e) {
      if (hasCode(e, "REAUTH_REQUIRED")) {
        notify.warning("Confirm your password to export", { description: "Exported files aren’t encrypted, so Ultranote asks for your password first. Try the export again." });
        return;
      }
      notify.fromError(e, "Couldn’t export");
    }
  };
  const syncNow = async () => {
    setSyncing(true);
    try {
      const job = await api.gcal.syncNow({});
      const r = await job.result;
      notify.success("Google Calendar synced", { description: r.added ? `${r.added} new events` : "Already up to date." });
      void reload();
    } catch (e) {
      notify.fromError(e, "Couldn’t sync");
    } finally {
      setSyncing(false);
    }
  };
  const deleteEvent = async (e: CalendarEvent) => {
    if (!e.link || e.link.t !== "row") return;
    try {
      await api.db.rowsDelete({ ids: [e.link.id] });
      setOpen(null);
      // Its reminders wait in Trash with it (they neither list nor fire) and come back with Undo.
      remindersChanged();
      notify.undo("Event deleted", async () => {
        await api.db.rowsRestore({ ids: [(e.link as { id: Id }).id] });
        void reload();
        remindersChanged();
      });
      void reload();
    } catch (err) {
      notify.fromError(err, "Couldn’t delete the event");
    }
  };

  // Drag to reschedule: your own Events calendar is editable; Google, ICS and Life OS items stay read-only here.
  const canDrag = useCallback((e: CalendarEvent) => !!prefs.eventsDb && e.calendarId === prefs.eventsDb && e.link?.t === "row", [prefs.eventsDb]);
  const moveEvent = useCallback(
    async (e: CalendarEvent, t: DragTarget) => {
      if (!prefs.eventsDb || e.link?.t !== "row") return;
      const rowId = e.link.id;
      let start: string;
      let end: string;
      let value: ReturnType<typeof write.date>;
      if (e.allDay) {
        const span = daysOf(e).length - 1;
        start = t.day;
        end = span ? dayOf(addDays(parseDay(t.day), span)) : t.day;
        value = span ? write.date(start, end) : write.date(start);
      } else {
        const s0 = new Date(e.start);
        const dur = Math.max(15 * 60_000, new Date(e.end).getTime() - s0.getTime());
        const ns = new Date(`${t.day}T00:00:00`);
        if (t.minutes !== undefined) ns.setHours(Math.floor(t.minutes / 60), t.minutes % 60, 0, 0);
        else ns.setHours(s0.getHours(), s0.getMinutes(), 0, 0);
        start = ns.toISOString();
        end = new Date(ns.getTime() + dur).toISOString();
        value = write.date(start, end, true);
      }
      if (start === e.start && end === e.end) return;
      const prev = { start: e.start, end: e.end };
      patch(e.id, { start, end });
      try {
        const schema = await api.db.getSchema({ id: prefs.eventsDb });
        const date = schema.properties.find((p) => p.type === "date");
        if (!date) throw new Error("The Events calendar has no date property");
        await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [date.id]: value } }] });
        const label = e.allDay ? parseDay(start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : dayAndTime(new Date(start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }), start);
        notify.undo(`Moved “${e.title}” to ${label}`, async () => {
          const back = e.allDay ? (daysOf(e).length > 1 ? write.date(prev.start.slice(0, 10), prev.end.slice(0, 10)) : write.date(prev.start.slice(0, 10))) : write.date(prev.start, prev.end, true);
          patch(e.id, prev);
          await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [date.id]: back } }] });
          void reload();
          remindersChanged();
        });
        void reload();
        // Its reminders move with it.
        remindersChanged();
      } catch (err) {
        patch(e.id, prev);
        notify.fromError(err, "Couldn’t move the event");
      }
    },
    [prefs.eventsDb, patch, reload],
  );
  const drag = useEventDrag(canDrag, (e, t) => void moveEvent(e, t), () => setOpen(null));

  // Source list for the rail: Google calendars, every imported calendar (even with nothing in view, so it can be
  // renamed or removed), then the databases that have events in view.
  const sources = useMemo(() => {
    const list: { key: string; label: string; color: string; local?: LocalCalendar }[] = [];
    for (const c of google.cals.filter((x) => x.selected)) list.push({ key: `google:${c.id}`, label: c.summary, color: c.color });
    for (const c of locals) list.push({ key: `ics:${c.id}`, label: c.name, color: c.color, local: c });
    const seen = new Set(list.map((l) => l.key));
    for (const e of events ?? []) {
      const k = sourceKey(e);
      if (seen.has(k)) continue;
      seen.add(k);
      list.push({ key: k, label: calName(e), color: e.color });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google.cals, events, prefs.eventsDb, locals, byId]);

  const renameLocal = async () => {
    if (!renaming) return;
    const name = renaming.name.trim();
    if (!name) return;
    try {
      await api.ics.calendarRename({ id: renaming.id, name });
      setRenaming(null);
      loadLocals();
      notify.success("Calendar renamed");
    } catch (e) {
      notify.fromError(e, "Couldn’t rename the calendar");
    }
  };
  const removeLocal = async (c: LocalCalendar) => {
    try {
      await api.ics.calendarRemove({ id: c.id });
      setRemoving(null);
      if (open?.e.calendarId === c.id) setOpen(null);
      loadLocals();
      void reload();
      // Reminders on its events went with it.
      remindersChanged();
      notify.info(`Removed “${c.name}”`, { description: "Its events are no longer on your calendar." });
    } catch (e) {
      notify.fromError(e, "Couldn’t remove the calendar");
    }
  };

  // A period step or a view switch changes the content the way a route does (brief §4, register routeChange): the new
  // grid crossfades in over 120ms, nothing slides or scales, the old one goes at once. Reduced motion: instant.
  const slide: Pick<HTMLMotionProps<"div">, "initial" | "animate" | "exit"> = {
    initial: reduced ? false : { opacity: 0 },
    animate: { opacity: 1, transition: { duration: motionSeconds("routeChange", reduced), ease: [...ease.out] as [number, number, number, number] } },
    exit: { opacity: 0, transition: { duration: 0 } },
  };
  const VIEWS: View[] = ["month", "week", "agenda"];
  const switchView = (v: View) => {
    setDir(Math.sign(VIEWS.indexOf(v) - VIEWS.indexOf(view)));
    setView(v);
  };

  return (
    <div className="cal-page">
      <header className="cal-head">
        <div className="flex min-w-0 items-center gap-3">
          <div className="cal-title-wrap">
            <AnimatePresence mode="popLayout" initial={false}>
              <m.h1
                key={title}
                className="cal-title tabular"
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1, transition: { duration: motionSeconds("routeChange", reduced), ease: [...ease.out] as [number, number, number, number] } }}
                exit={{ opacity: 0, transition: { duration: 0 } }}
              >
                {title}
              </m.h1>
            </AnimatePresence>
          </div>
          <div className="cal-nav">
            <IconButton icon={ChevronLeft} label="Previous" size="sm" onClick={() => step(-1)} />
            <Button size="sm" variant="ghost" onClick={() => { setDir(0); setCursor(new Date()); }}>Today</Button>
            <IconButton icon={ChevronRight} label="Next" size="sm" onClick={() => step(1)} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Segmented<View> size="sm" value={view} onValueChange={switchView} options={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }, { value: "agenda", label: "Agenda" }]} aria-label="View" />
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={Ellipsis} label="Calendar menu" size="sm" />
            </MenuTrigger>
            <MenuContent align="end" width={220}>
              <MenuItem icon={Upload} onSelect={() => void importIcs()}>Import .ics…</MenuItem>
              <MenuItem icon={Download} onSelect={() => void exportIcs()}>Export events (.ics)…</MenuItem>
              <MenuSeparator />
              <MenuItem icon={Link2} onSelect={() => setSetupOpen(true)}>{google.connected ? "Google settings…" : google.clientMissing ? "Set up Google again…" : "Connect Google Calendar…"}</MenuItem>
            </MenuContent>
          </Menu>
          <Button size="sm" variant="primary" icon={CalendarPlus} onClick={() => startNew(view === "month" && dayOf(cursor).slice(0, 7) !== today.slice(0, 7) ? dayOf(cursor) : today, "10:00")}>
            New event
          </Button>
        </div>
      </header>
      <div className="cal-body">
        <DragCtx.Provider value={drag.api}>
        <div className="cal-main" data-dragging={drag.state ? "" : undefined}>
          <AnimatePresence mode="popLayout" initial={false} custom={dir}>
            <m.div key={`${view}-${dayOf(from)}`} {...slide} className="h-full">
              {view === "month" ? (
                <MonthView days={days} cursor={cursor} today={today} byDay={byDay} loading={!events} onDay={(d) => startNew(d)} onOpen={(e, el) => setOpen({ e, el })} onMore={(d) => { setDir(1); setCursor(parseDay(d)); setView("week"); }} />
              ) : view === "week" ? (
                <WeekView days={days} today={today} byDay={byDay} onSlot={(d, t) => startNew(d, t)} onOpen={(e, el) => setOpen({ e, el })} />
              ) : (
                <AgendaView days={days} today={today} byDay={byDay} loading={!events} onOpen={(e, el) => setOpen({ e, el })} calName={calName} reminders={reminders} />
              )}
            </m.div>
          </AnimatePresence>
        </div>
        </DragCtx.Provider>
        {drag.state ? <DragGhost st={drag.state} x={drag.x} y={drag.y} /> : null}
        <aside className="cal-rail" aria-label="Calendars">
          <MiniCalendar value={cursor} onSelect={(d) => { setDir(d > cursor ? 1 : -1); setCursor(d); }} month={cursor} onMonthChange={(d) => setCursor(d)} />
          <div className="mt-5 flex flex-col gap-1">
            <span className="cal-rail-label">Calendars</span>
            {sources.map((s) => (
              <div key={s.key} className="cal-src-row">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!hidden.has(s.key)}
                  className="cal-src w-full text-left"
                  onClick={() => savePrefs({ ...prefs, hidden: hidden.has(s.key) ? (prefs.hidden ?? []).filter((k) => k !== s.key) : [...(prefs.hidden ?? []), s.key] })}
                >
                  <span className={cn("cal-src-box", hidden.has(s.key) && "is-off")} style={{ ["--c" as string]: `var(--block-${s.color}-text, var(--accent-solid))` }}>
                    {!hidden.has(s.key) ? <Check size={11} strokeWidth={3.2} aria-hidden /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                </button>
                {s.local ? (
                  <Menu>
                    <MenuTrigger asChild>
                      <IconButton icon={Ellipsis} label={`${s.label} options`} size="xs" className="cal-src-more" />
                    </MenuTrigger>
                    <MenuContent align="end" width={200}>
                      <MenuItem icon={Pencil} onSelect={() => setRenaming({ id: s.local!.id, name: s.local!.name })}>
                        Rename…
                      </MenuItem>
                      <MenuItem icon={Trash2} destructive onSelect={() => setRemoving(s.local!)}>
                        Remove calendar…
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                ) : null}
              </div>
            ))}
            {!sources.length ? <p className="text-caption text-tertiary">No calendars yet.</p> : null}
          </div>
          <ReminderList reminders={reminders} className="mt-5" />
          <div className="cal-google">
            {google.connected ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="ig-g" style={{ width: 22, height: 22, fontSize: 11, borderRadius: 6 }} aria-hidden>G</span>
                  <span className="min-w-0 flex-1 truncate text-caption text-secondary">{google.email}</span>
                </div>
                <Button size="xs" variant="ghost" icon={RefreshCw} loading={syncing} onClick={syncNow}>Sync now</Button>
              </>
            ) : google.clientMissing ? (
              <>
                <p className="text-caption text-secondary" data-google-client-missing="">
                  Google’s sign-in client was deleted from this device, so your Google Calendar no longer updates. Add the client again in Settings, Connections.
                </p>
                <Button size="sm" variant="secondary" onClick={() => setSetupOpen(true)}>Set up Google</Button>
              </>
            ) : (
              <>
                <p className="text-caption text-secondary">See your Google Calendar here. Read-only, cached on this device.</p>
                <Button size="sm" variant="secondary" onClick={() => setSetupOpen(true)}>Connect Google</Button>
              </>
            )}
          </div>
        </aside>
      </div>
      <Popover open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        {open ? <PopoverAnchor virtualRef={{ current: open.el }} /> : null}
        <PopoverContent
          side="right"
          align="start"
          className="w-[320px]"
          onOpenAutoFocus={(ev) => {
            ev.preventDefault();
            (ev.target as HTMLElement | null)?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
          }}
        >
          {open ? (
            <EventDetails
              e={open.e}
              calName={calName(open.e)}
              reminders={reminders}
              onClose={() => setOpen(null)}
              onDelete={open.e.calendarId === prefs.eventsDb ? () => void deleteEvent(open.e) : undefined}
              onEdit={open.e.calendarId === prefs.eventsDb && open.e.link?.t === "row" ? () => startEdit(open.e) : undefined}
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <NewEventDialog open={newOpen} onOpenChange={setNewOpen} draft={draft} setDraft={setDraft} onSave={save} hasLifeOs={!!lifeos} />
      <Dialog
        open={!!renaming}
        onOpenChange={(o) => !o && setRenaming(null)}
        title="Rename calendar"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!renaming?.name.trim()} onClick={renameLocal}>
              Rename
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void renameLocal();
          }}
        >
          <Input label="Name" value={renaming?.name ?? ""} onChange={(e) => {
              const name = e.currentTarget.value;
              setRenaming((r) => (r ? { ...r, name } : r));
            }} autoFocus maxLength={1024} />
        </form>
      </Dialog>
      <AlertDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        tone="danger"
        title={`Remove “${removing?.name ?? ""}”?`}
        description="Its events leave your calendar. The file you imported it from is not touched, so you can import it again."
        confirmLabel="Remove calendar"
        onConfirm={() => (removing ? removeLocal(removing) : undefined)}
      />
      <GoogleSetupSheet open={setupOpen} onOpenChange={setSetupOpen} feature="calendar" />
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── views

/** "14:00" with the 24-hour clock (EE-26), else "2p" / "9:30a" — compact enough for 96px cells. */
export function shortTime(iso: string, clock: 12 | 24): string {
  const d = new Date(iso);
  const h = d.getHours();
  const mm = d.getMinutes();
  if (clock === 24) return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  const hh = ((h + 11) % 12) + 1;
  return `${hh}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
}

function Chip({ e, onOpen, continued, bar, day, mode = "month" }: { e: CalendarEvent; onOpen: (e: CalendarEvent, el: HTMLElement) => void; continued?: boolean; bar?: boolean; day: string; mode?: "month" | "week" }) {
  const drag = useDrag();
  const clock = useSettings((st) => st.vault?.clock ?? 12);
  const key = `${e.id}@${day}`;
  const can = !!drag?.canDrag(e) && !continued;
  const time = e.allDay ? "" : shortTime(e.start, clock);
  return (
    <button
      type="button"
      className={cn("cal-chip", e.allDay ? "is-allday" : "is-timed", continued && "is-cont", bar && "is-bar")}
      style={chipStyle(e.color)}
      data-event-id={e.id}
      data-draggable={can ? "" : undefined}
      data-dragging={drag?.dragging === key ? "" : undefined}
      data-landed={drag?.landed === e.id ? "" : undefined}
      onPointerDown={can ? (ev) => drag?.start(ev, e, key, mode, day) : undefined}
      onClick={(ev) => {
        ev.stopPropagation();
        if (drag?.consumeClick()) return;
        onOpen(e, ev.currentTarget);
      }}
      title={time ? `${time} ${e.title}` : e.title}
      aria-label={bar ? `${e.title}, continued` : undefined}
    >
      {bar ? null : e.allDay ? (
        <span className="truncate">{e.title}</span>
      ) : (
        <>
          {/* The time first, always shown; the title takes the rest of the cell and truncates (fv-ee#9). Both are in the
              tooltip. */}
          <span className="cal-chip-dot" />
          <span className="cal-chip-time tabular">{time}</span>
          <span className="cal-chip-title truncate">{e.title}</span>
        </>
      )}
    </button>
  );
}

/** The weeks of a month grid that hold a day of the month (4–6), so the rows are as tall as they can be. */
function monthWeeks(grid: Date[], month: number): Date[] {
  const out: Date[] = [];
  for (let w = 0; w * 7 < grid.length; w++) {
    const week = grid.slice(w * 7, w * 7 + 7);
    if (week.some((d) => d.getMonth() === month)) out.push(...week);
  }
  return out.length ? out : grid;
}

// Month cell budget (px): padding 6 + 8, head 24 and its 2px gap; a chip is 20 + 2, a continued span's bar 4 + 2, and
// the "+N more" line 18 + 2. Cells are at least 112px tall (SPEC §5).
const CELL_CHROME = 40;
const CHIP_H = 22;
const BAR_H = 6;
const MORE_H = 20;

/** How many of a cell's items fit, given which ones draw as bars. */
function fitCount(bars: boolean[], budget: number): number {
  const cost = (b: boolean) => (b ? BAR_H : CHIP_H);
  if (bars.reduce((n, b) => n + cost(b), 0) <= budget) return bars.length;
  let used = MORE_H;
  let n = 0;
  for (const b of bars) {
    if (used + cost(b) > budget) break;
    used += cost(b);
    n++;
  }
  return n;
}

function MonthView({ days, cursor, today, byDay, loading, onDay, onOpen, onMore }: { days: Date[]; cursor: Date; today: string; byDay: Map<string, CalendarEvent[]>; loading: boolean; onDay: (d: string) => void; onOpen: (e: CalendarEvent, el: HTMLElement) => void; onMore: (d: string) => void }) {
  const month = cursor.getMonth();
  const drag = useDrag();
  // As many chips as a cell fits (rows share the height, at least 112px): the "+N more" line always shows whole. A span
  // that continues from an earlier day draws as a thin bar (its title shows on its first day and at each week's start),
  // so long spans don't push the day's own events out of sight.
  const cellsRef = useRef<HTMLDivElement>(null);
  const [cellH, setCellH] = useState(112);
  const rows = Math.max(1, Math.ceil(days.length / 7));
  useLayoutEffect(() => {
    const el = cellsRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      setCellH(Math.max(112, Math.floor(el.clientHeight / rows)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows]);
  const budget = cellH - CELL_CHROME;
  return (
    <div className="cal-month" role="grid" aria-label="Month">
      <div className="cal-dow" role="row">
        {days.slice(0, 7).map((d) => (
          <span key={d.getDay()} role="columnheader">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
        ))}
      </div>
      <div className="cal-cells" ref={cellsRef}>
        {days.map((d, i) => {
          const key = dayOf(d);
          const list = byDay.get(key) ?? [];
          const cont = list.map((e) => e.allDay && e.start.slice(0, 10) < key);
          const bars = cont.map((c) => c && i % 7 !== 0);
          const shown = fitCount(bars, budget);
          const out = d.getMonth() !== month;
          const isToday = key === today;
          return (
            <div key={key} role="gridcell" data-day={key} data-over={drag?.over === key ? "" : undefined} className={cn("cal-cell", out && "is-out", isToday && "is-today", (d.getDay() === 0 || d.getDay() === 6) && "is-weekend")} onDoubleClick={() => onDay(key)} aria-label={d.toDateString()}>
              <div className="cal-cell-head">
                <span className={cn("cal-daynum tabular", isToday && "is-today")}>{d.getDate() === 1 ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : d.getDate()}</span>
                <button type="button" className="cal-add" aria-label={`New event on ${d.toDateString()}`} onClick={() => onDay(key)}>+</button>
              </div>
              <div className="cal-cell-list">
                {loading ? null : list.slice(0, shown).map((e, j) => <Chip key={`${e.id}-${key}`} e={e} day={key} onOpen={onOpen} continued={cont[j]} bar={bars[j]} />)}
                {!loading && list.length > shown ? (
                  <button type="button" className="cal-more" onClick={() => onMore(key)}>
                    +{list.length - shown} more
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const H0 = 0;
const H1 = 24;
const HPX = 48;

function lanes(list: CalendarEvent[]): { e: CalendarEvent; lane: number; lanes: number }[] {
  const sorted = [...list].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const out: { e: CalendarEvent; lane: number; lanes: number }[] = [];
  let cluster: typeof out = [];
  let ends: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const c of cluster) c.lanes = Math.max(1, ends.length);
    out.push(...cluster);
    cluster = [];
    ends = [];
  };
  for (const e of sorted) {
    const s = Date.parse(e.start);
    const en = Math.max(Date.parse(e.end), s + 20 * 60_000);
    if (s >= clusterEnd) flush();
    let l = ends.findIndex((x) => x <= s);
    if (l < 0) {
      l = ends.length;
      ends.push(en);
    } else ends[l] = en;
    cluster.push({ e, lane: l, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, en);
  }
  flush();
  return out;
}

function WeekView({ days, today, byDay, onSlot, onOpen }: { days: Date[]; today: string; byDay: Map<string, CalendarEvent[]>; onSlot: (d: string, t: string) => void; onOpen: (e: CalendarEvent, el: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useDrag();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const h = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(h);
  }, []);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 7.5 * HPX;
  }, []);
  const minutes = (iso: string) => {
    const d = new Date(iso);
    return d.getHours() * 60 + d.getMinutes();
  };
  return (
    <div className="cal-week">
      <div className="cal-week-head">
        <span />
        {days.map((d) => {
          const k = dayOf(d);
          return (
            <div key={k} className={cn("cal-week-day", k === today && "is-today")}>
              <span className="text-caption text-tertiary">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
              <span className={cn("cal-daynum tabular", k === today && "is-today")}>{d.getDate()}</span>
            </div>
          );
        })}
      </div>
      <div className="cal-week-allday">
        <span className="text-[11px] text-tertiary">All day</span>
        {days.map((d) => {
          const k = dayOf(d);
          return (
            <div key={k} className="cal-week-allday-cell flex min-w-0 flex-col gap-0.5" data-day={k} data-over={drag?.over === k ? "" : undefined}>
              {(byDay.get(k) ?? []).filter((e) => e.allDay).slice(0, 3).map((e) => <Chip key={e.id} e={e} day={k} onOpen={onOpen} continued={e.start.slice(0, 10) < k} />)}
            </div>
          );
        })}
      </div>
      <div ref={ref} className="cal-week-scroll">
        <div className="cal-week-grid" style={{ height: (H1 - H0) * HPX }}>
          <div className="cal-hourlines" aria-hidden>
            {Array.from({ length: H1 - H0 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
          <div className="cal-hours">
            {Array.from({ length: H1 - H0 }, (_, i) => (
              <span key={i} style={{ top: i * HPX }}>{i === 0 ? "" : formatTime(new Date(2026, 0, 1, H0 + i))}</span>
            ))}
          </div>
          {days.map((d) => {
            const k = dayOf(d);
            const timed = lanes((byDay.get(k) ?? []).filter((e) => !e.allDay && dayOf(new Date(e.start)) === k));
            return (
              <div
                key={k}
                data-day={k}
                data-col=""
                data-over={drag?.over === k ? "" : undefined}
                className={cn("cal-col", k === today && "is-today")}
                onDoubleClick={(ev) => {
                  const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
                  const mins = Math.max(0, Math.min(23 * 60 + 30, Math.round(((ev.clientY - rect.top) / HPX) * 2) * 30));
                  onSlot(k, `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`);
                }}
              >
                {timed.map(({ e, lane, lanes: n }) => {
                  const top = (minutes(e.start) / 60) * HPX;
                  const h = Math.max(20, ((minutes(e.end) - minutes(e.start) || 30) / 60) * HPX - 2);
                  const dkey = `${e.id}@${k}`;
                  const can = !!drag?.canDrag(e);
                  return (
                    <button
                      type="button"
                      key={e.id}
                      className="cal-block"
                      data-event-id={e.id}
                      data-draggable={can ? "" : undefined}
                      data-dragging={drag?.dragging === dkey ? "" : undefined}
                      data-landed={drag?.landed === e.id ? "" : undefined}
                      style={{ ...chipStyle(e.color), top, height: h, left: `calc(${(lane / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` }}
                      onPointerDown={can ? (ev) => drag?.start(ev, e, dkey, "week", k) : undefined}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        if (drag?.consumeClick()) return;
                        onOpen(e, ev.currentTarget);
                      }}
                    >
                      <span className="block truncate font-semibold">{e.title}</span>
                      {h > 34 ? <span className="block truncate opacity-80 tabular">{formatTime(e.start)}{e.location ? ` · ${e.location}` : ""}</span> : null}
                    </button>
                  );
                })}
                {k === today ? <div className="cal-now" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HPX }} /> : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function AgendaView({ days, today, byDay, loading, onOpen, calName, reminders }: { days: Date[]; today: string; byDay: Map<string, CalendarEvent[]>; loading: boolean; onOpen: (e: CalendarEvent, el: HTMLElement) => void; calName: (e: CalendarEvent) => string; reminders: Reminder[] | null }) {
  const withEvents = days.filter((d) => (byDay.get(dayOf(d)) ?? []).length);
  // Below 1100px the rail (and its reminders) is hidden; the agenda shows them instead.
  const rems = <ReminderList reminders={reminders} className="cal-agenda-rems" />;
  if (loading) return <div className="cal-agenda"><p className="p-8 text-center text-body-sm text-tertiary">Loading…</p></div>;
  if (!withEvents.length) return <div className="cal-agenda">{rems}<p className="p-10 text-center text-body-sm text-tertiary">Nothing scheduled in the next six weeks.</p></div>;
  return (
    <div className="cal-agenda">
      {rems}
      {/* No staggered arrival (1.0 brief §4): the agenda arrives with the view's own transition, all at once. */}
      {withEvents.map((d) => {
        const k = dayOf(d);
        return (
          <section key={k} className="cal-agenda-day">
            <div className="cal-agenda-date">
              <span className={cn("cal-daynum tabular", k === today && "is-today")}>{d.getDate()}</span>
              <span className="text-caption text-tertiary">{d.toLocaleDateString(undefined, { weekday: "short", month: "short" })}</span>
            </div>
            <ul className="flex min-w-0 flex-1 flex-col">
              {(byDay.get(k) ?? []).map((e) => (
                <li key={`${e.id}-${k}`}>
                  <button type="button" className="cal-agenda-row" data-event-id={e.id} onClick={(ev) => onOpen(e, ev.currentTarget)}>
                    <span className="w-[120px] flex-none text-body-sm tabular text-secondary">{e.allDay ? "All day" : timeRange(e)}</span>
                    <span className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: `var(--block-${e.color}-text, var(--accent-solid))` }} />
                    <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-primary">{e.title}</span>
                    <span className="hidden truncate text-caption text-tertiary md:block">{e.location ?? calName(e)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

