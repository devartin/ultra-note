/**
 * Keeps the reminders of dates in step with the text: a line that is deleted takes its reminder along (undo brings it
 * back), and a line that is reworded says the new words when it rings. Looks only at the lines a change touched.
 */
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import type { DateValue, Id, Reminder } from '@/backend/types';
import { datesWithReminder, pendingReminder, reminderTitle, remindOfDate, remindTime } from '../lib/dateReminders';

const SETTLE_MS = 1200;

/** Reminders taken away with their line, for an undo that brings the line back (also in another copy of the editor). */
const taken = new Map<Id, Reminder>();

/** The reminder ids in the lines a transaction touched, before and after. */
export function touchedReminders(trs: readonly Transaction[]): Map<Id, DateValue> {
  const ids = new Map<Id, DateValue>();
  for (const tr of trs) {
    if (!tr.docChanged) continue;
    tr.steps.forEach((step, i) => {
      const before = tr.docs[i];
      const after = tr.docs[i + 1] ?? tr.doc;
      step.getMap().forEach((from, to, newFrom, newTo) => {
        // The whole line of the change: its words are what the reminder says.
        const line = (doc: typeof before, a: number, b: number): [number, number] => {
          const $a = doc.resolve(Math.min(a, doc.content.size));
          const $b = doc.resolve(Math.min(b, doc.content.size));
          return [$a.parent.isTextblock ? $a.start() : a, $b.parent.isTextblock ? $b.end() : b];
        };
        datesWithReminder(before, ...line(before, from, to), (id, date) => ids.set(id, date));
        datesWithReminder(after, ...line(after, newFrom, newTo), (id, date) => ids.set(id, date));
      });
    });
  }
  return ids;
}

export const DateReminders = Extension.create({
  name: 'dateReminders',
  addProseMirrorPlugins() {
    const editor = this.editor;
    const touched = new Map<Id, DateValue>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = async () => {
      timer = undefined;
      const list = [...touched];
      touched.clear();
      const here = new Map<Id, number>();
      datesWithReminder(editor.state.doc, 0, editor.state.doc.content.size, (id, _d, pos) => here.set(id, pos));
      const { dismissReminder } = await import('@/features/calendar/reminders');
      for (const [id, date] of list) {
        try {
          const pos = here.get(id);
          const gone = taken.get(id);
          if (pos === undefined) {
            const r = await pendingReminder(editor, id, remindTime(date));
            if (!r) continue;
            taken.set(id, r);
            await dismissReminder(id);
          } else if (gone) {
            // Back by undo, or pasted into another page: the reminder follows the line.
            taken.delete(id);
            const at = editor.state.doc.nodeAt(pos)?.attrs.date as DateValue | undefined;
            if (at && remindTime(at) > Date.now()) await remindOfDate(editor, pos, at, id);
          } else {
            const r = await pendingReminder(editor, id, remindTime(date));
            const node = editor.state.doc.nodeAt(pos);
            if (r && node?.attrs.reminderId === id && r.text !== reminderTitle(editor, pos)) await remindOfDate(editor, pos, node.attrs.date as DateValue, id);
          }
        } catch {
          // The text is what counts; the reminder stays as it is and can be changed from its date or the Calendar.
        }
      }
    };
    return [
      new Plugin({
        appendTransaction(trs) {
          const ids = touchedReminders(trs);
          if (ids.size) {
            ids.forEach((d, id) => touched.set(id, d));
            clearTimeout(timer);
            timer = setTimeout(() => void settle(), SETTLE_MS);
          }
          return null;
        },
      }),
    ];
  },
});
