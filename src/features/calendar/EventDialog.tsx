/**
 * New event, Edit event and New task. At rest it asks what and when; a place and notes are one step away. The end
 * follows the start, so an event keeps its length; an end time earlier than the start means the next day; "Last day" is
 * there when the event needs one. Enter saves from any field.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { Textarea } from "@/ui/Textarea";
import { reminderPresets } from "./reminders";
import { EVENT_REPEATS } from "./series";
import { savedStart } from "./store";
import { draftError, setAllDay, setEnd, setStart, type Draft } from "./when";

export interface EventDialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  draft: Draft;
  setDraft: (d: Draft) => void;
  onSave: () => Promise<void>;
  /** Tasks is installed: the event can be a task instead. */
  hasTasks: boolean;
}

export function EventDialog({ open, onOpenChange, draft, setDraft, onSave, hasTasks }: EventDialogProps) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [days, setDays] = useState(false);
  /** Place and notes, opened by hand (they are open by themselves when they hold something). */
  const [more, setMore] = useState(false);
  const extra = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setDays(false);
    setAgain(false);
    setMore(!!draft.location || !!draft.notes);
    // Only as it opens: emptying a field while editing must not close it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const problem = draftError(draft);
  const valid = !!draft.title.trim() && problem === null;
  const editing = !!draft.rowId;
  const task = draft.target === "task";
  const several = days || draft.endDay !== draft.day;
  const [again, setAgain] = useState(false);
  /** One day of a series has no repeat of its own. */
  const one = !!draft.series && draft.scope === "one";
  /** The same choices as "Remind me" on an event, for the day and time in the form. */
  const choices = useMemo(() => (problem || editing || !draft.day ? [] : reminderPresets(savedStart(draft), draft.allDay)), [problem, editing, draft]);
  const remind = choices.find((c) => c.key === draft.remind) ?? (draft.remind ? choices[0] : undefined);
  const repeating = !one && (again || draft.repeat !== "never" || !!draft.series);
  // One way in for the button, Enter and ⌘Enter: a second press while it is saving adds nothing.
  const submit = async () => {
    if (!valid || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await onSave();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? "Edit event" : task ? "New task" : "New event"}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={busy} onClick={() => void submit()} kbd="↵">
            {editing ? "Save" : task ? "Add task" : "Add event"}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="cal-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {hasTasks && !editing ? (
          <Segmented<Draft["target"]>
            block
            value={draft.target}
            onValueChange={(t) => setDraft({ ...draft, target: t })}
            options={[
              { value: "events", label: "Event" },
              { value: "task", label: "Task" },
            ]}
            aria-label="What to add"
          />
        ) : null}
        {draft.series ? (
          <Segmented<Draft["scope"]>
            block
            value={draft.scope}
            onValueChange={(scope) => setDraft({ ...draft, scope })}
            options={[
              { value: "one", label: "Only this one" },
              { value: "all", label: "Every one" },
            ]}
            aria-label="What to change"
          />
        ) : null}
        <Input label="Title" placeholder={task ? "Call the bank" : "Dinner with Sam"} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.currentTarget.value })} autoFocus maxLength={1024} />
        <Input label={several ? "First day" : "Date"} type="date" value={draft.day} onChange={(e) => setDraft(setStart(draft, { day: e.currentTarget.value }))} />
        {!draft.allDay ? (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Starts" type="time" value={draft.start} onChange={(e) => setDraft(setStart(draft, { start: e.currentTarget.value }))} />
            <Input label="Ends" type="time" value={draft.end} onChange={(e) => setDraft(setEnd(draft, { end: e.currentTarget.value }))} invalid={!!problem} />
          </div>
        ) : null}
        {several ? <Input label="Last day" type="date" min={draft.day} value={draft.endDay} onChange={(e) => setDraft(setEnd(draft, { endDay: e.currentTarget.value }))} error={problem || undefined} /> : null}
        {repeating ? (
          <div className="grid grid-cols-2 gap-3">
            <Select label="Repeat" value={draft.repeat} onValueChange={(repeat) => setDraft({ ...draft, repeat })} options={draft.repeat === "other" ? [...EVENT_REPEATS, { value: "other", label: "As it was set" }] : EVENT_REPEATS} />
            {draft.repeat === "never" ? null : <Input label="Until (optional)" type="date" min={draft.day} value={draft.until} onChange={(e) => setDraft({ ...draft, until: e.currentTarget.value })} error={!several && problem ? problem : undefined} />}
          </div>
        ) : null}
        {remind ? <Select label="Reminder" value={remind.key} onValueChange={(key) => setDraft({ ...draft, remind: key === "none" ? undefined : key })} options={[...choices.map((c) => ({ value: c.key, label: c.label })), { value: "none", label: "No reminder" }]} /> : null}
        <div className="cal-form-row">
          <Switch checked={draft.allDay} onCheckedChange={(v) => setDraft(setAllDay(draft, v))} label="All day" />
          <span className="flex items-center gap-3">
            {editing || remind || !choices.length ? null : (
              <Button size="sm" variant="link" onClick={() => setDraft({ ...draft, remind: (choices.find((c) => c.key === "10m") ?? choices[0]).key })}>
                Remind me
              </Button>
            )}
            {repeating || one ? null : (
              <Button
                size="sm"
                variant="link"
                onClick={() => {
                  setAgain(true);
                  setDraft({ ...draft, repeat: "week" });
                }}
              >
                Repeat
              </Button>
            )}
            {several ? null : (
              <Button size="sm" variant="link" onClick={() => setDays(true)}>
                More than a day
              </Button>
            )}
          </span>
        </div>
        {more ? (
          <div ref={extra} className="cal-form">
            {task ? null : <Input label="Place" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.currentTarget.value })} />}
            <Textarea
              label="Notes"
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.currentTarget.value })}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
                e.preventDefault();
                void submit();
              }}
              minRows={2}
              maxRows={6}
            />
          </div>
        ) : (
          <Button
            size="sm"
            variant="link"
            className="self-start"
            onClick={() => {
              setMore(true);
              window.requestAnimationFrame(() => extra.current?.querySelector<HTMLElement>("input, textarea")?.focus());
            }}
          >
            {task ? "Add notes" : "Add a place or notes"}
          </Button>
        )}
        {/* Several fields and the button in the footer: without this, Enter does nothing. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
