/**
 * The reminder of a date in a text ("Remind me" in its popover). The chip keeps the reminder's id; the reminder itself is
 * the app's own (`features/calendar/reminders`), so it shows in the Calendar and rings like any other. It belongs to one
 * page or row: a copy of the page keeps the date, not the reminder.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { api } from '@/backend';
import type { DateValue, Id, Reminder } from '@/backend/types';
import { isoDay } from '@/lib/dates';
import { useTree } from '@/stores/tree';
import { blockFromResolved } from './blocks';
import { editorContext } from './context';

const DAY = 86_400_000;
/** `REMINDERS_CHANGED` of features/calendar/reminders, which also holds its menus and loads when it is needed. */
const CHANGED = 'emp:reminders-changed';

/** When a date reminds: at its time, or at 9 in the morning of a day. */
export const remindTime = (d: DateValue): number => (d.time ? new Date(d.start) : new Date(`${d.start.slice(0, 10)}T09:00:00`)).getTime();

/**
 * The date to remind on: as it is while that is still to come. A day without a time whose morning has gone by gets the
 * next whole hour, or becomes tomorrow late at night. Null: it has passed.
 */
export function remindableDate(d: DateValue, now: Date = new Date()): DateValue | null {
  if (remindTime(d) > now.getTime()) return d;
  if (d.time || d.start.slice(0, 10) !== isoDay(now)) return null;
  const next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 0, 0);
  if (isoDay(next) === isoDay(now)) return { start: next.toISOString(), time: true };
  return { start: isoDay(next), time: false };
}

/** The words around the date at `pos`: "Call the plumber" of "Call the plumber @Tomorrow". The page's name without any. */
export function reminderTitle(editor: Editor, pos: number): string {
  const line = editor.state.doc.resolve(pos).parent;
  const words = line.isTextblock ? line.textBetween(0, line.content.size, ' ', () => ' ').replace(/\s+/g, ' ').trim() : '';
  const { ownerId } = editorContext(editor);
  return (words || useTree.getState().byId.get(ownerId)?.title || 'Reminder').slice(0, 200);
}

/** The reminder that still has to ring under this id, when it is this page's or row's own. */
export async function pendingReminder(editor: Editor, id: Id, around: number): Promise<Reminder | null> {
  const now = Date.now();
  const list = await api.reminder.list({ from: now, to: Math.max(now, around) + 400 * DAY });
  return list.find((r) => r.id === id && !r.fired && r.targetId === editorContext(editor).ownerId) ?? null;
}

/** Sets the reminder of the date at `pos`, or moves it. */
export async function remindOfDate(editor: Editor, pos: number, date: DateValue, id: Id | null): Promise<Id> {
  const { ownerId, ownerKind } = editorContext(editor);
  const blockId = blockFromResolved(editor.state.doc.resolve(pos))?.id;
  const { setReminder } = await import('@/features/calendar/reminders');
  return setReminder({ kind: ownerKind === 'row' ? 'row' : 'block', id: ownerId, blockId, title: reminderTitle(editor, pos) }, new Date(remindTime(date)), id ? ({ id } as Reminder) : null);
}

/** Every date with a reminder in `from..to`, with where it is. */
export function datesWithReminder(doc: PMNode, from: number, to: number, visit: (id: Id, date: DateValue, pos: number) => void): void {
  doc.nodesBetween(Math.max(0, from), Math.min(doc.content.size, to), (n, pos) => {
    if (n.type.name === 'mention' && n.attrs.reminderId && n.attrs.date) visit(n.attrs.reminderId as Id, n.attrs.date as DateValue, pos);
  });
}

/** Blocks moved to another page take their reminders along: the reminder then opens that page. */
export async function moveDateReminders(editor: Editor, copies: readonly PMNode[], pageId: Id): Promise<void> {
  const found: { id: Id; date: DateValue; blockId: string }[] = [];
  const walk = (n: PMNode, blockId: string) => {
    const own = typeof n.attrs.id === 'string' && n.type.name === 'blockContainer' ? n.attrs.id : blockId;
    if (n.type.name === 'mention' && n.attrs.reminderId && n.attrs.date) found.push({ id: n.attrs.reminderId as Id, date: n.attrs.date as DateValue, blockId: own });
    n.forEach((c) => walk(c, own));
  };
  copies.forEach((n) => walk(n, ''));
  if (!found.length) return;
  const { setReminder } = await import('@/features/calendar/reminders');
  for (const f of found) {
    const r = await pendingReminder(editor, f.id, remindTime(f.date)).catch(() => null);
    if (r) await setReminder({ kind: 'block', id: pageId, blockId: f.blockId, title: r.text }, new Date(r.fireAt), r).catch(() => undefined);
  }
}

// Which reminders will still ring, for the bell of a date: a copied page, or a reminder removed in the Calendar, shows a
// plain date again. Asked for once, and again whenever a reminder changes.
let live: Map<Id, Id> | null = null;
let asking = false;
let again = false;
const subs = new Set<() => void>();
const load = async () => {
  if (asking) {
    again = true;
    return;
  }
  asking = true;
  try {
    const now = Date.now();
    live = new Map((await api.reminder.list({ from: now, to: now + 3650 * DAY })).filter((r) => !r.fired).map((r) => [r.id, r.targetId]));
  } catch {
    live ??= new Map();
  }
  asking = false;
  subs.forEach((fn) => fn());
  if (again) {
    again = false;
    void load();
  }
};

export function rings(id: Id, ownerId: Id): boolean {
  if (!live) void load();
  return live?.get(id) === ownerId;
}

export function subscribeRings(fn: () => void): () => void {
  if (!subs.size) {
    live = null;
    window.addEventListener(CHANGED, load);
  }
  subs.add(fn);
  return () => {
    subs.delete(fn);
    if (!subs.size) window.removeEventListener(CHANGED, load);
  };
}
