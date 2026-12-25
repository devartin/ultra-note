/**
 * Calendar (§6.4 "Today", §17.1 Calendar read, §17.3 ICS): month / week / agenda views over `calendar_events`, the
 * backend's merge of Google calendars, imported .ics calendars and dated database rows (task blocks and due dates,
 * tax deadlines, and your own Events database). Each event appears once: the page never adds rows of its own.
 * Create, edit, move, stretch and delete your events; add and move tasks; set reminders; import / export .ics; rename
 * or remove imported calendars; choose which calendars to show and their colours; connect Google. Times follow the
 * 12/24-hour setting. Where things go is decided in layout.ts, what an edit writes in when.ts and store.ts.
 */
import { BellRing, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, Ellipsis, Link2, ListChecks, Plus, Table2, Upload } from "lucide-react";
import { AnimatePresence, m, type HTMLMotionProps } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, hasCode, listen } from "@/backend";
import { navigate } from "@/app/router";
import { isEditableTarget } from "@/app/shortcuts";
import type { CalendarEvent, GoogleCalendarInfo, Id, LocalCalendar, PageMeta } from "@/backend/types";
import { useDayClock } from "@/features/home/data";
import { statusFor } from "@/features/home/status";
import { GoogleSetupSheet } from "@/features/integrations/GoogleSetupSheet";
import { ensureReauth, withReauth } from "@/features/settings/reauthStore";
import { PageBand } from "@/features/shell/PageBand";
import { restorePages } from "@/features/shell/trashActions";
import { dayText, formatTime, getWeekStart, monthGrid } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { keepCalendarTables, useTree } from "@/stores/tree";
import { offerUndo, undoable } from "@/stores/undo";
import { useWorkspace } from "@/stores/workspace";
import { AlertDialog } from "@/ui/AlertDialog";
import { Button } from "@/ui/Button";
import { Calendar as MiniCalendar } from "@/ui/DatePicker";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Segmented } from "@/ui/Segmented";
import { motionSeconds } from "@/ui/motion/register";
import { ease } from "@/ui/motion/tokens";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { AgendaView } from "./AgendaView";
import { CalendarRail, type CalendarRailProps, type GoogleState } from "./CalendarRail";
import { LookCtx, type EventLook } from "./chip";
import { dayAndTime } from "./clock";
import { DragCtx, DragGhost, useEventDrag, type Move } from "./drag";
import { eventDate } from "./engine/props";
import { DayList, EventDetails } from "./EventDetails";
import { EventDialog } from "./EventDialog";
import { eventsInTrash } from "./eventsTable";
import { onCalendarFocus, setCalendarSelection, takeCalendarFocus, takeCalendarIntent, type CalendarFocus, type CalendarIntent } from "./focus";
import { monthWeeks, MonthView } from "./MonthView";
import { databaseOf, databaseTints, eventsDbOf, incomeOf, isHidden, isView, kindOf, sourceKey, tintOf, withEventsDb, withShown, type CalendarView, type CalPrefs, type Tints } from "./prefs";
import { reminderPresets, reminderSentence, remindersChanged, setReminder, useReminders } from "./reminders";
import { inWorkspace, listSources, useDatedDatabases } from "./sources";
import type { Scope } from "./series";
import { addEvent, addTask, deletion, editEvent, ensureEventsDb, moveRow, savedStart, type Edit } from "./store";
import { placeTask, planTask, tickTask, unplanTask } from "./taskMoves";
import { WhenDialog } from "@/features/lifeapps/apps/WhenDialog";
import { clock as clockOf, WeekView, type Slot } from "./WeekView";
import { addDays, dayOf, draftOf, isBar, newDraft, pad, parseDay, shiftDay, shiftEvent, shortDay, spanOf, type Draft } from "./when";
import "./calendar.css";

// ───────────────────────────────────────────────────────────────────────────── data

function useCalendarData(from: string, to: string, wanted: boolean) {
  const [got, setGot] = useState<{ range: string; list: CalendarEvent[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const range = `${from} ${to}`;
  // `calendar_events` already holds your Events database (and every other dated source): adding its rows here too
  // showed each event twice (EE-07).
  const load = useCallback(async () => {
    if (!wanted) return;
    const n = ++seq.current;
    try {
      // A day more on each side: the backend's days are in the time zone of Settings, the grid's in this computer's.
      const list = await api.calendar.events({ from: shiftDay(from, -1), to: shiftDay(to, 1), include: ["done", "repeats", "bills"] });
      if (n !== seq.current) return;
      setGot({ range: `${from} ${to}`, list });
      setFailed(false);
    } catch {
      if (n === seq.current) setFailed(true);
    }
  }, [from, to, wanted]);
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
  const patch = useCallback((id: Id, next: Partial<CalendarEvent>) => setGot((g) => (g ? { ...g, list: g.list.map((x) => (x.id === id ? { ...x, ...next } : x)) } : g)), []);
  return { events: got?.list ?? null, fresh: got?.range === range, failed, reload: load, patch };
}

/** Today's date, changing at midnight (and when the window is looked at again after a night's sleep). */
function useToday(): string {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    let t = 0;
    const check = () => {
      const now = new Date();
      setToday(dayOf(now));
      window.clearTimeout(t);
      t = window.setTimeout(check, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime() - now.getTime());
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

/** The Calendar as it was left, for coming back to it in the same session (a new day starts at today again). */
let left: { workspaceId?: Id; today: string; view: CalendarView; cursor: Date; prefs: CalPrefs } | null = null;

const PREFS = { ns: "ui.calendar", key: "prefs" } as const;

function usePrefs(first: CalPrefs | null) {
  const [prefs, setPrefs] = useState<CalPrefs>(first ?? {});
  const [ready, setReady] = useState(!!first);
  const current = useRef<CalPrefs>(first ?? {});
  const read = useRef<Promise<boolean> | null>(null);
  const load = useCallback(() => {
    read.current ??= api.kv
      .get(PREFS)
      .then((v) => {
        current.current = (v as CalPrefs | null) ?? {};
        setPrefs(current.current);
        return true;
      })
      .catch(() => {
        read.current = null; // asked again before anything is written over it
        return false;
      })
      .finally(() => setReady(true));
    return read.current;
  }, []);
  useEffect(() => void load(), [load]);
  /** Changes the stored record as it is now: a slow or failed first read never makes it forget what was there. */
  const save = useCallback(
    async (change: (p: CalPrefs) => CalPrefs) => {
      const known = await (read.current ?? load());
      current.current = change(current.current);
      setPrefs(current.current);
      if (known) await api.kv.set({ ...PREFS, value: current.current }).catch(() => undefined);
    },
    [load],
  );
  return { prefs, ready, save };
}

/** Focus goes back to what a popover was opened from, unless it has already gone somewhere else. */
function giveBack(el: HTMLElement) {
  window.setTimeout(() => {
    const at = document.activeElement;
    if (el.isConnected && (!at || at === document.body)) el.focus({ preventScroll: true });
  }, 0);
}

/** The next half hour on today, ten in the morning on any other day. */
function startTime(day: string, today: string, now = new Date()): string {
  if (day !== today) return "10:00";
  const half = Math.min(23 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30);
  return `${pad(Math.floor(half / 60))}:${pad(half % 60)}`;
}

// ───────────────────────────────────────────────────────────────────────────── page

export default function CalendarPage() {
  const reduced = useReducedMotionPref();
  const ws = useWorkspace((s) => s.workspace);
  const lifeos = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "life-os" && !i.detached));
  const byId = useTree((s) => s.byId);
  const treeLoaded = useTree((s) => s.workspaceId !== null);
  const today = useToday();
  const kept = left && left.workspaceId === ws?.id ? left : null;
  const [first] = useState(() => kept);
  const { prefs, ready, save: savePrefs } = usePrefs(first?.prefs ?? null);
  const [chosenView, setChosenView] = useState<CalendarView | null>(first?.view ?? null);
  const view = chosenView ?? (isView(prefs.view) ? prefs.view : "month");
  const [cursor, setCursor] = useState(() => (first && first.today === today ? first.cursor : new Date()));
  /** The day New event is for: picked in the grid, the week's header or the small month. */
  const [selected, setSelected] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  /** The event just added: it stays in sight until you go elsewhere. */
  const [added, setAdded] = useState<Id | null>(null);
  const [google, setGoogle] = useState<GoogleState & { cals: GoogleCalendarInfo[] }>({ connected: false, cals: [] });
  const [setupOpen, setSetupOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => newDraft(today, "10:00"));
  /** The form as it opened on an existing event: only what differs from it is written. */
  const original = useRef<Draft | null>(null);
  const [open, setOpen] = useState<{ e: CalendarEvent; el: HTMLElement } | null>(null);
  const [dayList, setDayList] = useState<{ day: string; el: HTMLElement } | null>(null);
  /** The task whose time is being asked for. */
  const [timing, setTiming] = useState<CalendarEvent | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  /** The small month under the title, to go to any day. */
  const [gotoOpen, setGotoOpen] = useState(false);
  const [locals, setLocals] = useState<LocalCalendar[]>([]);
  const [renaming, setRenaming] = useState<{ id: Id; name: string } | null>(null);
  const [removing, setRemoving] = useState<LocalCalendar | null>(null);
  const { list: reminders } = useReminders();
  const focusDay = useRef<string | null>(null);
  const ws0 = getWeekStart();
  const eventsDb = eventsDbOf(prefs, ws?.id, (id) => byId.has(id));
  /** The table your events are in was thrown away: said under the title, and asked before a second one is made. */
  const [gone, setGone] = useState<PageMeta | null>(null);
  const [askBack, setAskBack] = useState(false);
  useEffect(() => {
    if (!ready || !treeLoaded) return;
    keepCalendarTables(prefs);
    if (eventsDb || !ws) return setGone(null);
    let live = true;
    void eventsInTrash(prefs, ws.id).then((p) => live && setGone(p));
    return () => {
      live = false;
    };
  }, [ready, treeLoaded, prefs, eventsDb, ws]);

  /** The month was opened to show a search hit: coming back later opens the view you chose. */
  const visiting = useRef(false);
  useEffect(() => {
    if (ready) left = { workspaceId: ws?.id, today, view: visiting.current && isView(prefs.view) ? prefs.view : view, cursor, prefs };
  }, [ready, ws?.id, today, view, cursor, prefs]);

  const loadLocals = useCallback(() => {
    api.ics
      .calendarList()
      .then(setLocals)
      .catch(() => setLocals([]));
  }, []);
  useEffect(() => loadLocals(), [loadLocals]);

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
  const days = useMemo(() => {
    if (view === "month") return monthWeeks(monthGrid(cursor, ws0), cursor.getMonth());
    if (view === "week") {
      const start = addDays(cursor, -((cursor.getDay() - ws0 + 7) % 7));
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    }
    return Array.from({ length: 45 }, (_, i) => addDays(cursor, i));
  }, [view, cursor, ws0]);
  const from = dayOf(days[0]);
  const to = dayOf(days[days.length - 1]);
  const { events, fresh, failed, reload, patch } = useCalendarData(from, to, ready);
  const here = useMemo(() => inWorkspace(events ?? [], byId, treeLoaded), [events, byId, treeLoaded]);
  const visible = useMemo(() => here.filter((e) => !isHidden(prefs, sourceKey(e)) && !(e.done && prefs.hideDone)), [here, prefs]);
  const databases = useDatedDatabases(byId, !!events);
  const tints = useMemo<Tints>(() => ({ colors: prefs.colors, databases: databaseTints(databases.filter((d) => d.kind === "database" && d.id !== eventsDb).map((d) => d.id)) }), [prefs.colors, databases, eventsDb]);
  const look = useMemo<EventLook>(() => ({ tint: (e) => tintOf(e, tints, eventsDb), eventsDb }), [tints, eventsDb]);

  // Calendars are named after their source: the Google calendar, the imported file's calendar (EE-10), or the database.
  const calName = (e: CalendarEvent) => {
    if (e.source === "google") return google.cals.find((c) => c.id === e.calendarId)?.summary ?? "Google Calendar";
    if (e.source === "ics") return locals.find((c) => c.id === e.calendarId)?.name ?? "Imported calendar";
    if (e.calendarId === eventsDb) return byId.get(e.calendarId)?.title || "Events";
    if (kindOf(e) === "bill") return e.calendarId === incomeOf(databaseOf(e.calendarId)) ? "Income and transfers" : "Bills";
    return byId.get(e.calendarId)?.title || (kindOf(e) === "deadline" ? "Deadlines" : "Tasks");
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

  // ── moving around

  /** Going somewhere else: what was picked or just added is no longer the point. */
  const settle = () => {
    setSelected(null);
    setSlot(null);
    setAdded(null);
    setOpen(null);
    setDayList(null);
  };
  const step = (n: number) => {
    settle();
    setCursor((c) => (view === "month" ? new Date(c.getFullYear(), c.getMonth() + n, 1, 12) : addDays(c, n * (view === "week" ? 7 : 30))));
  };
  const goToday = () => {
    settle();
    setCursor(new Date());
  };
  const keepView = (v: CalendarView) => {
    visiting.current = false;
    setChosenView(v);
    void savePrefs((p) => ({ ...p, view: v }));
  };
  const switchView = (v: CalendarView) => {
    setSlot(null);
    setOpen(null);
    setDayList(null);
    // A day you picked is the one the next view opens on; else today's week from a month that has it.
    if (v !== view && view === "month" && !selected && from <= today && today <= to) setCursor(new Date());
    else if (selected) setCursor(parseDay(selected));
    keepView(v);
  };
  const select = (day: string) => {
    setSelected(day);
    setSlot(null);
  };
  /** Arrow keys in the month: the next day, in another month if need be. */
  const go = (day: string) => {
    setSelected(day);
    focusDay.current = day;
    if (day < from || day > to) setCursor(parseDay(day));
  };
  const goMonths = (n: number, day: string) => {
    const d = parseDay(day);
    const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
    const next = dayOf(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last), 12));
    setCursor(parseDay(next));
    setSelected(next);
    focusDay.current = next;
  };
  const pickDay = (d: Date) => {
    setSlot(null);
    setSelected(dayOf(d));
    setCursor(d);
  };
  const showMonth = (d: Date) => {
    setSlot(null);
    if (selected && selected.slice(0, 7) !== dayOf(d).slice(0, 7)) setSelected(null);
    setCursor(d);
  };

  // "Show on the calendar" from search: open that day (month view) and the event's details once it is on screen.
  const [focus, setFocus] = useState<CalendarFocus | null>(() => takeCalendarFocus());
  const [intent, setIntent] = useState<CalendarIntent | null>(() => takeCalendarIntent());
  useEffect(
    () =>
      onCalendarFocus(() => {
        const f = takeCalendarFocus();
        if (f) setFocus(f);
        const i = takeCalendarIntent();
        if (i) setIntent(i);
      }),
    [],
  );
  useEffect(() => {
    if (!focus) return;
    visiting.current = true;
    setChosenView("month");
    setCursor(parseDay(focus.day));
    setSelected(focus.day);
  }, [focus]);
  useEffect(() => {
    if (!focus || !events || !fresh || focus.day < from || focus.day > to) return;
    const ev = focus.eventId ? events.find((x) => x.id === focus.eventId) : undefined;
    if (!ev) {
      setFocus(null);
      return;
    }
    const t = window.setTimeout(() => {
      // Beside the event, or beside its day when the day is too full to show it.
      const el = document.querySelector<HTMLElement>(`.cal-main [data-event-id="${CSS.escape(ev.id)}"]`) ?? document.querySelector<HTMLElement>(`.cal-cell[data-day="${focus.day}"]`);
      if (el) {
        el.scrollIntoView({ block: "nearest" });
        setOpen({ e: ev, el });
      }
      setFocus(null);
    }, 260);
    return () => window.clearTimeout(t);
  }, [focus, events, fresh, from, to]);

  const long: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" };
  const thisYear = today.slice(0, 4);
  const title =
    view === "month"
      ? dayText(cursor, { month: "long", year: "numeric" })
      : view === "week"
        ? `${dayText(days[0], long)} to ${dayText(days[6], { ...(days[0].getMonth() === days[6].getMonth() ? { day: "numeric" } : long), ...(to.slice(0, 4) !== thisYear ? { year: "numeric" } : {}) })}`
        : from === today
          ? "Next six weeks"
          : `From ${dayText(cursor, { ...long, ...(from.slice(0, 4) !== thisYear ? { year: "numeric" } : {}) })}`;

  // ── new, edit, save

  const openNew = (d: Draft) => {
    original.current = null;
    setOpen(null);
    setDayList(null);
    setDraft(d);
    setNewOpen(true);
  };
  /** The day New event is for: the one you picked, else today, else the first day you are looking at. */
  const newDay = () => {
    if (selected) return selected;
    if (from <= today && today <= to) return today;
    return dayOf(days.find((d) => view !== "month" || d.getMonth() === cursor.getMonth()) ?? days[0]);
  };
  const startNew = (day = newDay(), repeat?: true) => {
    const d = slot && slot.day === day ? newDraft(day, clockOf(slot.from), clockOf(slot.to)) : newDraft(day, startTime(day, today));
    openNew(repeat ? { ...d, repeat: "week" } : d);
  };
  const startEdit = (e: CalendarEvent) => {
    if (e.link?.t !== "row") return;
    const d = draftOf(e);
    openNew(d);
    original.current = d;
  };

  /** The table goes back where it was, with its events and their reminders. */
  const bringBack = async (): Promise<Id | undefined> => {
    if (!gone) return undefined;
    try {
      await restorePages([gone.id]);
      setGone(null);
      void reload();
      remindersChanged();
      return gone.id;
    } catch (e) {
      notify.fromError(e, "Couldn’t bring your events back");
      return undefined;
    }
  };
  /** Your own events as the table they are in. */
  const openTable = () => {
    if (eventsDb) navigate({ t: "page", id: eventsDb });
    else notify.info("There is no table yet", { description: "It is made with your first event." });
  };

  /** `into`: the answer when the table your events were in is in Trash: that one, back again, or a new one. */
  const save = async (into?: Id | "new") => {
    const task = draft.target === "task" && !!lifeos;
    const before = original.current;
    try {
      let id: Id;
      let calendar: Id;
      let edit: Edit | null = null;
      if (before && draft.rowId && eventsDb) {
        edit = await editEvent(api, eventsDb, draft.rowId, before, draft);
        id = draft.rowId;
        calendar = eventsDb;
      } else if (task) {
        const databases = [...useTree.getState().byId.values()].filter((p) => p.kind === "database" && p.appInstanceId === lifeos.id && !p.deletedAt).map((p) => p.id);
        const made = await addTask(api, databases, draft);
        id = made.id;
        calendar = made.databaseId;
      } else {
        if (!ws) throw new Error("No workspace is open");
        if (gone && !eventsDb && !into) return setAskBack(true);
        calendar = await ensureEventsDb(api, ws.id, into && into !== "new" ? into : eventsDb);
        if (calendar !== eventsDb) await savePrefs((p) => withEventsDb(p, ws.id, calendar));
        id = await addEvent(api, calendar, draft);
      }
      const start = savedStart(draft);
      const remind = before || !draft.remind ? undefined : reminderPresets(start, draft.allDay).find((p) => p.key === draft.remind);
      let reminded = "";
      if (remind) {
        const every = !task && draft.repeat !== "never" && remind.anchored;
        await setReminder({ kind: "row", id, title: draft.title.trim(), start, allDay: draft.allDay }, remind.at, null, remind.anchored).then(
          () => (reminded = reminderSentence(remind.at, { every })),
          (e) => notify.fromError(e, "It is added, but its reminder couldn’t be set"),
        );
      }
      setNewOpen(false);
      setSlot(null);
      // What you just saved is in sight: its calendar is on, and its day is on screen.
      if (isHidden(prefs, `db:${calendar}`)) void savePrefs((p) => withShown(p, `db:${calendar}`, true));
      if (draft.endDay < from || draft.day > to) setCursor(parseDay(draft.day));
      setAdded(id);
      drag.land(id);
      // On the undo stack like every change you can see: ⌘Z takes back this, never something older.
      const seen = async (run: () => Promise<unknown>) => {
        await run();
        void reload();
        remindersChanged();
      };
      const said = { description: reminded || `${draft.title.trim()} · ${shortDay(draft.day)}` };
      if (!before) offerUndo({ label: task ? "Add task" : "Add event", do: () => seen(() => api.db.rowsRestore({ ids: [id] })), undo: () => seen(() => api.db.rowsDelete({ ids: [id] })) }, task ? "Task added" : "Event added", said);
      else if (edit) {
        const { undo, redo } = edit;
        offerUndo({ label: "Edit event", do: () => seen(redo), undo: () => seen(undo) }, "Event saved", said);
      }
      void reload();
      // Reminders set relative to the event follow its new date and title (Rust moves them on the next read).
      if (before) remindersChanged();
    } catch (e) {
      notify.error(before ? "Couldn’t save the event" : "Couldn’t add the event", { description: errorMessage(e) });
    }
  };

  /** One day of a repeating event, that day and the later ones, or all of them. */
  const [deleting, setDeleting] = useState<CalendarEvent | null>(null);
  const deleteEvent = async (e: CalendarEvent, scope: Scope = "all") => {
    if (e.link?.t !== "row") return;
    // Its reminders wait in Trash with it (they neither list nor fire) and come back with Undo.
    const seen = () => {
      void reload();
      remindersChanged();
    };
    try {
      const gone = await deletion(api, e, scope);
      await undoable(
        {
          label: "Delete event",
          do: async () => {
            await gone.redo();
            seen();
          },
          undo: async () => {
            await gone.undo();
            seen();
          },
        },
        { toast: scope === "one" ? `“${e.title}” on ${shortDay(spanOf(e).first)} deleted` : scope === "later" ? `“${e.title}” ends before ${shortDay(spanOf(e).first)}` : "Event deleted" },
      );
      setOpen(null);
    } catch (err) {
      notify.fromError(err, "Couldn’t delete the event");
    }
  };

  // ── drag: your own events and your tasks; Google, imported and other databases' events stay read-only here

  const canDrag = useCallback((e: CalendarEvent) => e.link?.t === "row" && (!e.recurring || !!e.series) && !e.done && ["own", "task"].includes(kindOf(e, eventsDb)), [eventsDb]);
  const canResize = useCallback((e: CalendarEvent) => canDrag(e) && !isBar(e) && Date.parse(e.end) > Date.parse(e.start), [canDrag]);
  const reschedule = async (e: CalendarEvent, to: { start: string; end: string }, said: string) => {
    // Its reminders move with it.
    const seen = () => {
      void reload();
      remindersChanged();
    };
    let back: (() => Promise<void>) | null = null;
    try {
      await undoable(
        {
          label: "Move event",
          do: async () => {
            patch(e.id, to);
            // One day of a repeating event moves on its own; the others stay where they are.
            if (e.series) {
              const from = draftOf(e);
              const moved = await editEvent(api, e.calendarId, e.link?.t === "row" ? e.link.id : "", from, { ...draftOf({ ...e, ...to }), series: from.series, scope: "one" });
              back = moved ? moved.undo : null;
            } else back = await moveRow(api, e, to);
            seen();
          },
          undo: async () => {
            patch(e.id, { start: e.start, end: e.end });
            await back?.();
            seen();
          },
        },
        { toast: e.series ? `${said}, only this one` : said },
      );
    } catch (err) {
      patch(e.id, { start: e.start, end: e.end });
      notify.fromError(err, "Couldn’t move the event");
    }
  };
  const move = (e: CalendarEvent, by: Move) => {
    const to = shiftEvent(e, by.days, by.minutes);
    const day = shortDay(e.allDay ? to.start : dayOf(new Date(to.start)));
    void reschedule(e, to, `Moved “${e.title}” to ${e.allDay ? day : dayAndTime(day, to.start)}`);
  };
  const stretch = (e: CalendarEvent, minutes: number) => {
    const end = new Date(Date.parse(e.end) + minutes * 60_000).toISOString();
    void reschedule(e, { start: e.start, end }, `“${e.title}” ends at ${formatTime(end)}`);
  };
  const failed1 = (e: unknown) => {
    void reload();
    notify.fromError(e, "Couldn’t update the task");
  };
  const tick = (e: CalendarEvent, done: boolean) => {
    setOpen(null);
    patch(e.id, { done: done || undefined });
    void tickTask(e, done).catch(failed1);
  };
  const said = (day: string, start?: Date) => (start ? dayAndTime(shortDay(day), start) : shortDay(day));
  const drag = useEventDrag({
    onPlace: (e, day, minute) => void placeTask(e.calendarId, e.id, { day, minute }, (start) => `“${e.title}” is on ${said(day, minute === undefined ? undefined : start)}`).catch(failed1),
    canUnplan: (e) => !e.allDay && kindOf(e, eventsDb) === "task",
    onUnplan: (e) => void unplanTask(e, `“${e.title}” has no time now`).catch(failed1),
    canDrag,
    canResize,
    onMove: move,
    onResize: stretch,
    onStart: () => {
      setOpen(null);
      setDayList(null);
    },
  });

  // ── files and Google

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
      if (!eventsDb) {
        notify.info("Nothing to export yet", { description: "Add an event first. Exports include your Events calendar." });
        return;
      }
      const date = eventDate(await api.db.getSchema({ id: eventsDb }));
      if (!date) {
        notify.info("Nothing to export yet", { description: "Your Events calendar has no date column." });
        return;
      }
      // Encrypted workspace: the password first, then the save dialog (the .ics file isn't encrypted), as every other
      // export does; asked again if the 5 minutes run out while the save dialog is up (r3-x-icsreauth).
      const reason = "save an unencrypted copy of your events";
      if (!(await ensureReauth(reason))) return;
      const grant = await api.file.saveGrant({ purpose: "export", suggestedName: "Ultranote events.ics", filters: [{ name: "Calendar", extensions: ["ics"] }] });
      if (!grant) return;
      const res = await withReauth(reason, () => api.ics.export({ source: { databaseId: eventsDb, dateProp: date.id }, grantId: grant.grantId }));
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
      const news = [r.added && `${r.added} new`, r.updated && `${r.updated} changed`, r.deleted && `${r.deleted} removed`].filter(Boolean).join(", ");
      notify.success("Google Calendar synced", { description: news || "Already up to date." });
      void reload();
    } catch (e) {
      notify.fromError(e, "Couldn’t sync");
    } finally {
      setSyncing(false);
    }
  };

  // ── the calendars beside the grid

  const sources = useMemo(
    () => listSources({ google: google.cals, locals, events: here, databases, eventsDb, tints, titleOf: (id) => byId.get(id)?.title || undefined }),
    [google.cals, locals, here, databases, eventsDb, tints, byId],
  );
  const hidden = useMemo(() => new Set(sources.filter((s) => isHidden(prefs, s.key)).map((s) => s.key)), [sources, prefs]);
  /** The table of the Tasks app. */
  const tasksTable = lifeos ? databases.find((d) => d.kind === "task" && byId.get(d.id)?.appInstanceId === lifeos.id)?.id : undefined;
  const renameLocal = async () => {
    const name = renaming?.name.trim();
    if (!renaming || !name) return;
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
  const rail: CalendarRailProps = {
    // In Month the small month would only repeat the grid beside it.
    small: view !== "month",
    month: cursor,
    picked: selected ? parseDay(selected) : null,
    onPick: pickDay,
    onMonth: showMonth,
    sources,
    hidden,
    onToggle: (key) => void savePrefs((p) => withShown(p, key, isHidden(p, key))),
    done: tasksTable ? { databaseId: tasksTable, shown: !prefs.hideDone, onChange: (shown) => void savePrefs((p) => ({ ...p, hideDone: !shown })) } : undefined,
    place: view === "week" && tasksTable ? { databaseId: tasksTable, from, to, today, open: !!prefs.place, onOpen: (on) => void savePrefs((p) => ({ ...p, place: on })) } : undefined,
    onColor: (key, color) => void savePrefs((p) => ({ ...p, colors: { ...p.colors, [key]: color } })),
    onRename: (c) => setRenaming({ id: c.id, name: c.name }),
    onRemove: setRemoving,
    reminders,
    google,
    syncing,
    onSync: () => void syncNow(),
    onSetup: () => setSetupOpen(true),
  };

  // ── by name and by key

  const beside = prefs.rail !== false;
  // What was never switched on is not something you hid.
  const hiddenCount = sources.filter((x) => prefs.hidden?.includes(x.key)).length;
  const narrow = () => window.matchMedia("(max-width: 1199px)").matches;
  const keepRail = (on: boolean) => void savePrefs((p) => ({ ...p, rail: on }));
  const toggleRail = () => (narrow() ? setRailOpen(!railOpen) : keepRail(!beside));
  /** Puts the focus in the calendars' panel, opening it if it is not beside the grid. */
  const goInRail = (css: string) => {
    if (narrow() || !beside) setRailOpen(true);
    window.setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>(`:is(.cal-rail, .cal-rail-pop) ${css}`)].find((x) => x.offsetParent !== null);
      el?.scrollIntoView({ block: "nearest" });
      el?.focus();
    }, 60);
  };

  useEffect(() => {
    if (!intent || !ready) return;
    setIntent(null);
    if (intent.kind === "new") {
      if (intent.day) setCursor(parseDay(intent.day));
      startNew(intent.day, intent.repeat);
    } else if (intent.kind === "view") switchView(intent.view);
    else if (intent.kind === "today") goToday();
    else if (intent.kind === "goto") setGotoOpen(true);
    else if (intent.kind === "calendars") goInRail(".cal-src");
    else if (intent.kind === "reminders") goInRail(".cal-rems button");
    else if (intent.kind === "plan") {
      switchView("week");
      void savePrefs((p) => ({ ...p, place: true }));
      goInRail(".cal-place-fold");
    } else if (intent.kind === "bills") {
      // By the app they belong to: what each table is may not be read yet.
      const money = useWorkspace.getState().lifeapps.find((i) => i.appId === "money-hq")?.id;
      void savePrefs((p) => (p.hidden ?? []).filter((k) => !!money && byId.get(k.replace(/^db:/, ""))?.appInstanceId === money).reduce((q, k) => withShown(q, k, true), p));
      goInRail(".cal-src");
    } else if (intent.kind === "table") openTable();
    else if (intent.kind === "import") void importIcs();
    else if (intent.kind === "export") void exportIcs();
    else void syncNow();
  }, [intent, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // The keys of src/app/shortcuts.ts, scope "calendar". The month's own cells handle theirs first (MonthView).
  const onKey = (ev: KeyboardEvent) => {
    if (ev.defaultPrevented || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey || isEditableTarget(ev.target)) return;
    if (railOpen && ev.key === "c") {
      ev.preventDefault();
      setRailOpen(false);
      return;
    }
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
    const at = ev.target instanceof Element ? ev.target : null;
    const arrow = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key];
    if (arrow !== undefined) {
      // The small month, the view switch, tabs and the sidebar have arrow keys of their own.
      if (at?.closest('[role="grid"], [role="radiogroup"], [role="tablist"], [role="tree"], [role="slider"], nav')) return;
      if (view === "month") go(shiftDay(newDay(), arrow));
      else if (Math.abs(arrow) === 1) step(arrow);
      else return;
    } else if (ev.key === "Escape" && slot) setSlot(null);
    else if (ev.key === " ") {
      // Space on a task ticks it, as in Tasks.
      const id = at?.closest<HTMLElement>("[data-event-id]")?.dataset.eventId;
      const e = id ? visible.find((x) => x.id === id) : undefined;
      if (!e || e.recurring || kindOf(e, eventsDb) !== "task") return;
      tick(e, !e.done);
    }
    else if (ev.key === "j") step(1);
    else if (ev.key === "k") step(-1);
    else if (ev.key === "n") startNew();
    else if (ev.key === "t") goToday();
    else if (ev.key === "m") switchView("month");
    else if (ev.key === "w") switchView("week");
    else if (ev.key === "a") switchView("agenda");
    else if (ev.key === "g") setGotoOpen(true);
    else if (ev.key === "c") toggleRail();
    else return;
    ev.preventDefault();
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    const h = (ev: KeyboardEvent) => keyRef.current(ev);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // A period step or a view switch changes the content the way a route does (brief §4, register routeChange): the new
  // grid crossfades in over 120ms, nothing slides or scales, the old one goes at once. Reduced motion: instant.
  const arrive: Pick<HTMLMotionProps<"div">, "initial" | "animate" | "exit"> = {
    initial: reduced ? false : { opacity: 0 },
    animate: { opacity: 1, transition: { duration: motionSeconds("routeChange", reduced), ease: [...ease.out] as [number, number, number, number] } },
    exit: { opacity: 0, transition: { duration: 0 } },
  };
  const loading = !events;

  // The one sentence under the title: what is on now and when you are free, as on Home, from the calendars that show.
  const inView = from <= today && today <= to;
  const [base] = useState(() => new Date());
  const midnight = parseDay(today).setHours(0, 0, 0, 0);
  const timed = useMemo(
    () => visible.filter((e) => !isBar(e) && kindOf(e, eventsDb) !== "task" && spanOf(e).first <= today && spanOf(e).last >= today).map((e) => ({ title: e.title, start: Date.parse(e.start), end: Date.parse(e.end || e.start) })),
    [visible, today, eventsDb],
  );
  const statusAt = (now: number) => statusFor({ now, from: midnight, to: midnight + 86_400_000, events: timed, due: 0, late: 0, habitsLeft: 0, finished: 0 });
  const now = useDayClock(base, (t) => statusAt(t).changesAt);
  const status = statusAt(now);
  const dueNow = (reminders ?? []).filter((r) => r.fired || r.fireAt <= now).length;
  const quiet = fresh && !visible.some((e) => spanOf(e).last >= from && spanOf(e).first <= to);
  const sentence = loading ? null : (
    <>
      {gone ? (
        <>
          Your own events are in Trash.{" "}
          <button type="button" className="emp-link" onClick={() => void bringBack().then((id) => id && notify.success("Your events are back"))}>
            Bring them back
          </button>
        </>
      ) : quiet ? (
        // The empty agenda says it itself.
        view === "agenda" ? "\u00a0" : <>Nothing planned this {view}. Double-click a day to add something.</>
      ) : inView ? (
        <>
          <span className="cal-say">{status.lead}</span> {status.then}
        </>
      ) : (
        "\u00a0"
      )}
      {dueNow ? (
        <button type="button" className="cal-say-act" onClick={() => goInRail(".cal-rems button")}>
          {dueNow === 1 ? "1 reminder due" : `${dueNow} reminders due`}
        </button>
      ) : null}
      {google.clientMissing ? (
        <button type="button" className="cal-say-act" onClick={() => setSetupOpen(true)}>
          Google needs setting up again
        </button>
      ) : null}
    </>
  );
  const openEvent = (e: CalendarEvent, el: HTMLElement) => {
    setSlot(null);
    setOpen({ e, el });
  };
  const openDay = (day: string, el: HTMLElement) => {
    setOpen(null);
    setDayList({ day, el });
  };

  return (
    <LookCtx.Provider value={look}>
    <div className="cal-page">
      <PageBand
        className="cal-band"
        title={
          <Popover open={gotoOpen} onOpenChange={setGotoOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="cal-title" aria-label={`${title}. Go to a date`} title="Go to a date (G)">
                <span className="cal-title-wrap">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <m.span key={title} className="cal-title-text" {...arrive}>
                      {title}
                    </m.span>
                  </AnimatePresence>
                </span>
                <ChevronDown size={14} aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="cal-goto">
              <MiniCalendar
                value={selected ? parseDay(selected) : cursor}
                onSelect={(d) => {
                  setGotoOpen(false);
                  pickDay(d);
                }}
              />
            </PopoverContent>
          </Popover>
        }
        badge={
          <div className="cal-nav">
            <IconButton icon={ChevronLeft} label="Previous (K)" size="sm" onClick={() => step(-1)} />
            <Button size="sm" variant={inView ? "ghost" : "secondary"} onClick={goToday}>Today</Button>
            <IconButton icon={ChevronRight} label="Next (J)" size="sm" onClick={() => step(1)} />
          </div>
        }
        tabs={<Segmented<CalendarView> value={view} onValueChange={switchView} options={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }, { value: "agenda", label: "Agenda" }]} aria-label="View" />}
        actions={
          <>
            {/* Without room beside the grid (or when it is put away) the same list opens from here. */}
            <span className="cal-rail-key" data-on={beside ? undefined : ""}>
              <Popover open={railOpen} onOpenChange={setRailOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost">{hiddenCount ? `Calendars, ${hiddenCount} hidden` : "Calendars"}</Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="cal-rail-pop">
                  <CalendarRail {...rail} />
                </PopoverContent>
              </Popover>
            </span>
            <Button variant="primary" icon={Plus} onClick={() => startNew()}>
              New event
            </Button>
          </>
        }
        menu={
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={Ellipsis} label="More for the calendar" size="sm" />
            </MenuTrigger>
            <MenuContent align="end" width={260}>
              <MenuItem icon={CalendarDays} shortcut="g" onSelect={() => window.setTimeout(() => setGotoOpen(true), 0)}>Go to a date</MenuItem>
              <MenuItem icon={ListChecks} shortcut="c" onSelect={toggleRail}>{narrow() ? "Calendars" : beside ? "Hide calendars and reminders" : "Show calendars and reminders"}</MenuItem>
              <MenuItem icon={BellRing} onSelect={() => goInRail(".cal-rems button")}>Reminders</MenuItem>
              {eventsDb ? <MenuItem icon={Table2} onSelect={openTable}>Open your events as a table</MenuItem> : null}
              <MenuSeparator />
              <MenuItem icon={Upload} onSelect={() => void importIcs()}>Import a calendar file…</MenuItem>
              <MenuItem icon={Download} onSelect={() => void exportIcs()}>Export your events…</MenuItem>
              <MenuSeparator />
              <MenuItem icon={Link2} onSelect={() => setSetupOpen(true)}>{google.connected ? "Google settings…" : google.clientMissing ? "Set up Google again…" : "Connect Google Calendar…"}</MenuItem>
            </MenuContent>
          </Menu>
        }
        sentence={sentence}
      />
      {failed ? (
        <p className="cal-failed" role="alert">
          Your calendar couldn’t be read{events ? ", so this may be out of date" : ""}.{" "}
          <button type="button" className="emp-link" onClick={() => void reload()}>Try again</button>
        </p>
      ) : null}
      <div className="cal-body" data-rail={beside ? undefined : "off"}>
        <DragCtx.Provider value={drag.api}>
        <div className="cal-main" data-dragging={drag.state ? "" : undefined}>
          {/* The view you used last is known a moment after the first paint: nothing is drawn before, so a week never
              opens as a month first. */}
          {ready ? (
          <AnimatePresence mode="popLayout" initial={false}>
            <m.div key={`${view}-${from}`} {...arrive} className="h-full">
              {view === "month" ? (
                <MonthView
                  days={days}
                  month={cursor.getMonth()}
                  today={today}
                  events={visible}
                  loading={loading}
                  pinned={added}
                  selected={selected}
                  onSelect={select}
                  onGo={go}
                  onStep={goMonths}
                  onNew={(d) => openNew(newDraft(d))}
                  onOpen={openEvent}
                  onDay={openDay}
                  now={now}
                  focusDay={focusDay}
                />
              ) : view === "week" ? (
                <WeekView
                  days={days}
                  today={today}
                  events={visible}
                  pinned={added}
                  selected={selected}
                  slot={slot}
                  onSlot={(s) => {
                    setSlot(s);
                    if (s) setSelected(s.day);
                  }}
                  onSelect={select}
                  onNew={(s) => openNew(newDraft(s.day, clockOf(s.from), clockOf(s.to)))}
                  onOpen={openEvent}
                  onDay={openDay}
                  load={!!prefs.place && !!tasksTable}
                />
              ) : (
                <AgendaView days={days} today={today} now={now} events={visible} loading={loading} onOpen={openEvent} calName={calName} onNew={() => startNew()} onImport={() => void importIcs()} onConnect={google.connected ? undefined : () => setSetupOpen(true)} />
              )}
            </m.div>
          </AnimatePresence>
          ) : null}
        </div>
        {drag.state ? <DragGhost st={drag.state} x={drag.x} y={drag.y} /> : null}
        {beside ? (
          <aside className="cal-rail" aria-label="Calendars">
            <CalendarRail {...rail} />
          </aside>
        ) : null}
        </DragCtx.Provider>
      </div>
      <Popover
        open={!!dayList}
        onOpenChange={(o) => {
          if (o || !dayList) return;
          giveBack(dayList.el);
          setDayList(null);
        }}
      >
        {dayList ? <PopoverAnchor virtualRef={{ current: dayList.el }} /> : null}
        <PopoverContent side="right" align="start" className="w-[320px]" onOpenAutoFocus={focusInside}>
          {dayList ? (
            <DayList
              day={dayList.day}
              events={visible}
              onOpen={(e) => {
                const el = dayList.el;
                setDayList(null);
                setOpen({ e, el });
              }}
              onNew={() => openNew(newDraft(dayList.day, startTime(dayList.day, today)))}
              onWeek={
                view === "week"
                  ? undefined
                  : () => {
                      setSelected(dayList.day);
                      setCursor(parseDay(dayList.day));
                      setDayList(null);
                      keepView("week");
                    }
              }
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <Popover
        open={!!open}
        onOpenChange={(o) => {
          if (o || !open) return;
          giveBack(open.el);
          setOpen(null);
        }}
      >
        {open ? <PopoverAnchor virtualRef={{ current: open.el }} /> : null}
        <PopoverContent side="right" align="start" className="w-[320px]" onOpenAutoFocus={focusInside}>
          {open ? (
            <EventDetails
              e={open.e}
              calName={calName(open.e)}
              reminders={reminders}
              onClose={() => setOpen(null)}
              onDone={kindOf(open.e, eventsDb) === "task" && !open.e.recurring ? (done) => tick(open.e, done) : undefined}
              onTime={
                kindOf(open.e, eventsDb) === "task" && !open.e.recurring && !open.e.done && open.e.allDay
                  ? () => {
                      setTiming(open.e);
                      setOpen(null);
                    }
                  : undefined
              }
              onShowCalendar={isHidden(prefs, sourceKey(open.e)) ? () => rail.onToggle(sourceKey(open.e)) : undefined}
              onDelete={
                open.e.calendarId === eventsDb
                  ? () => {
                      if (!open.e.series) return void deleteEvent(open.e);
                      setDeleting(open.e);
                      setOpen(null);
                    }
                  : undefined
              }
              onEdit={open.e.calendarId === eventsDb && open.e.link?.t === "row" ? () => startEdit(open.e) : undefined}
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} size="sm" title="Delete a repeating event" description={deleting ? `${deleting.title}, ${shortDay(spanOf(deleting).first)}` : undefined}>
        <div className="flex flex-col gap-2">
          {(
            [
              ["one", "Only this one"],
              ["later", "This and all later ones"],
              ["all", "Every one"],
            ] as const
          ).map(([scope, label]) => (
            <Button
              key={scope}
              variant="secondary"
              onClick={() => {
                if (deleting) void deleteEvent(deleting, scope);
                setDeleting(null);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </Dialog>
      <WhenDialog
        target={timing ? { title: timing.title, day: timing.start.slice(0, 10), minutes: 30 } : null}
        today={today}
        onClose={() => setTiming(null)}
        onDay={(day) => {
          if (timing?.link?.t === "row") void placeTask(timing.calendarId, timing.link.id, { day }, () => `“${timing.title}” is on ${said(day)}`).catch(failed1);
          setTiming(null);
        }}
        onPlan={(start, end) => {
          if (timing?.link?.t === "row") void planTask(timing.calendarId, timing.link.id, start, end, `“${timing.title}” is on ${said(dayOf(start), start)}`).catch(failed1);
          setTiming(null);
        }}
      />
      <EventDialog open={newOpen} onOpenChange={setNewOpen} draft={draft} setDraft={setDraft} onSave={() => save()} hasTasks={!!lifeos} />
      <Dialog
        open={askBack}
        onOpenChange={setAskBack}
        alert
        closeButton
        size="sm"
        title="Your other events are in Trash"
        description="Bring them back and add this one to them, or start again with an empty calendar."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setAskBack(false);
                return save("new");
              }}
            >
              Start again
            </Button>
            <Button
              variant="primary"
              data-autofocus=""
              onClick={async () => {
                const id = await bringBack();
                setAskBack(false);
                if (id) await save(id);
              }}
            >
              Bring them back
            </Button>
          </>
        }
      />
      <Dialog
        open={!!renaming}
        onOpenChange={(o) => !o && setRenaming(null)}
        title="Rename calendar"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!renaming?.name.trim()} onClick={renameLocal} kbd="↵">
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
    </LookCtx.Provider>
  );
}

/** Focus lands on the heading of a popover, never on its first button. */
function focusInside(ev: Event) {
  ev.preventDefault();
  (ev.target as HTMLElement | null)?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
}
