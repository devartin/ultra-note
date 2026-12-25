/**
 * One habit's settings: made with "More options" or changed with Edit. Only what the kind and the schedule use is
 * asked: a target and its unit for a counted habit, how many times for a weekly one.
 */
import { useEffect, useRef, useState } from "react";
import type { HabitScheduleKey, HabitTimeKey, HabitTypeKey, Id, Reminder } from "@/backend/types";
import { clockText } from "@/features/calendar/clock";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { NumberField } from "@/ui/NumberField";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import type { AppDb } from "../data";
import { habitReminder, reminderAlong, reminderClock, setHabitReminder, START_CLOCK } from "../habitReminder";
import { addRow, changeRow } from "../undoRows";
import { habitCells, newHabitCells, TIME_LABEL, TIMES, TYPE_LABEL, wantsAmount, type HabitForm } from "../habits";

const TYPES = (Object.keys(TYPE_LABEL) as HabitTypeKey[]).map((value) => ({ value, label: TYPE_LABEL[value] }));
const SCHEDULES: { value: HabitScheduleKey; label: string }[] = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "x_per_week", label: "Some days a week" },
  { value: "every_n_days", label: "Every few days" },
];
const PART_OF_DAY: { value: HabitTimeKey; label: string }[] = TIMES.map((value) => ({ value, label: TIME_LABEL[value] }));
const UNIT_HINT: Partial<Record<HabitTypeKey, string>> = { count: "steps", duration: "min", quantity: "glasses" };

export interface Editing {
  /** The habit being changed; none for a new one. */
  id?: Id;
  form: HabitForm;
  /** Opened for its reminder: the switch is on already. */
  remind?: boolean;
}

export function HabitEditor({ db, today, editing, onClose, onSaved }: { db: AppDb; today: string; editing: Editing | null; onClose: () => void; onSaved?: () => void }) {
  return (
    <Dialog open={!!editing} onOpenChange={(o) => !o && onClose()} size="sm" title={editing?.id ? "Edit habit" : "New habit"}>
      {editing ? <EditorForm key={editing.id ?? "new"} db={db} today={today} editing={editing} onClose={onClose} onSaved={onSaved} /> : null}
    </Dialog>
  );
}

function EditorForm({ db, today, editing, onClose, onSaved }: { db: AppDb; today: string; editing: Editing; onClose: () => void; onSaved?: () => void }) {
  const [f, setF] = useState<HabitForm>(editing.form);
  const [busy, setBusy] = useState(false);
  const change = (patch: Partial<HabitForm>) => setF((x) => ({ ...x, ...patch }));
  const counted = wantsAmount(f);
  // The reminder is not part of the habit's row: it is read once the form is open, and written with it.
  const [was, setWas] = useState<Reminder | null>(null);
  const [clock, setClock] = useState<string | null>(null);
  const touched = useRef(false);
  useEffect(() => {
    if (!editing.id) return;
    let live = true;
    habitReminder(editing.id)
      .then((r) => {
        if (!live) return;
        setWas(r);
        if (!touched.current) setClock(reminderClock(r) ?? (editing.remind ? START_CLOCK[editing.form.time] : null));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [editing.id]);
  const remind = (at: string | null) => {
    touched.current = true;
    setClock(at);
  };
  const ready = !!f.name.trim() && !busy;
  const save = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const at = clock && /^\d{2}:\d{2}$/.test(clock) ? clock : null;
      if (editing.id) await changeRow(editing.id, habitCells(db, f), "Edit habit", { along: reminderAlong(editing.id, f, at, was, editing.form) });
      else {
        const id = await addRow(db.id, newHabitCells(db, f, today), "Add habit", { toast: `${f.name.trim()} added${at ? `, reminds you at ${clockText(new Date(`2026-01-01T${at}`))}` : ""}` });
        // Undoing the habit puts it in the Trash, where its reminder waits with it.
        if (at) await setHabitReminder(id, f, at, null);
      }
      onSaved?.();
      onClose();
    } catch (e) {
      notify.fromError(e, editing.id ? "Couldn’t save the habit" : "Couldn’t add the habit");
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Input label="Name" value={f.name} onChange={(e) => change({ name: e.currentTarget.value })} placeholder="Read 10 pages" autoFocus />
      <div className="grid grid-cols-2 gap-3">
        <Select label="What you track" value={f.type} onValueChange={(type) => change({ type, unit: f.unit || (UNIT_HINT[type] ?? "") })} options={TYPES} />
        <Select label="Time of day" value={f.time} onValueChange={(time) => change({ time })} options={PART_OF_DAY} />
        {counted ? (
          <>
            <NumberField label="Target each time" value={f.target} onChange={(target) => change({ target })} min={0} placeholder="None" />
            <Input label="Unit" value={f.unit} onChange={(e) => change({ unit: e.currentTarget.value })} placeholder={UNIT_HINT[f.type]} />
          </>
        ) : null}
        <Select label="How often" value={f.schedule} onValueChange={(schedule) => change({ schedule })} options={SCHEDULES} />
        {f.schedule === "x_per_week" ? (
          <NumberField label="Times a week" value={f.perWeek} onChange={(n) => change({ perWeek: n ?? 1 })} min={1} max={7} steppers />
        ) : f.schedule === "every_n_days" ? (
          <NumberField label="Every how many days" value={f.everyN} onChange={(n) => change({ everyN: n ?? 2 })} min={2} max={365} steppers />
        ) : null}
      </div>
      <div className="hb-remind">
        <Switch checked={clock !== null} onCheckedChange={(on) => remind(on ? (reminderClock(was) ?? START_CLOCK[f.time]) : null)} label="Remind me" />
        {clock === null ? null : <Input type="time" aria-label="Reminder time" value={clock} onChange={(e) => remind(e.currentTarget.value)} />}
        {clock === null ? null : <p>On the days it is due, while it is still open. Ultranote has to be running.</p>}
      </div>
      <Input label="Cue (optional)" value={f.cue} onChange={(e) => change({ cue: e.currentTarget.value })} placeholder="After my morning coffee" />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={!f.name.trim()} loading={busy} kbd="↵">
          {editing.id ? "Save" : "Add habit"}
        </Button>
      </div>
    </form>
  );
}
