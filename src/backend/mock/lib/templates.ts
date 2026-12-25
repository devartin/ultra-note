/** Built-in page templates (template_list / template_apply) and the daily-note template. */
import type { Icon, PageKind, TipTapDoc, TipTapNode } from '../../types';
import type { MockCtx } from '../ctx';
import { vaultSettings } from './settings';
import shared from '../../../../crates/emp-store/src/doc/builtin_templates.json';
import { b, makeDoc, regenerateIds } from './doc';

export interface BuiltinTemplate {
  id: string;
  title: string;
  icon: Icon;
  category: string;
  kind: PageKind;
  /** Fresh doc on each call (new block ids). */
  doc(): TipTapDoc;
}

/**
 * The built-in templates are shared with the desktop backend: `crates/emp-store/src/doc/builtin_templates.json` is
 * read by Rust (`template_list` / `template_apply`) and here, so both offer the same gallery.
 */
let seq = 0;
const freshId = () => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = (shared as unknown as SharedTemplate[]).map((tpl) => ({
  id: tpl.id,
  title: tpl.title,
  icon: tpl.icon,
  category: tpl.category,
  kind: tpl.kind,
  doc: () => regenerateIds(tpl.doc, freshId),
}));

interface SharedTemplate {
  id: string;
  title: string;
  icon: Icon;
  category: string;
  kind: PageKind;
  doc: TipTapDoc;
}

export function findBuiltin(id: string): BuiltinTemplate | undefined {
  return BUILTIN_TEMPLATES.find((tpl) => tpl.id === id);
}

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TOKEN = /(?<![\p{L}\p{N}_@])@(today|tomorrow|yesterday|time)(?![\p{L}\p{N}_@])/u;

/** `@today`, `@tomorrow`, `@yesterday` and `@time` typed in a template become the date or the time (Rust `fill_dates`). */
export function fillDates(doc: TipTapDoc, day: string, time: string): TipTapDoc {
  const [y, m, d] = day.split('-').map(Number);
  const start = (by: number) => isoOf(new Date(y, m - 1, d + by));
  const fill = (n: TipTapNode): TipTapNode[] => {
    if (n.type !== 'text' || n.marks?.some((x) => x.type === 'code') || !TOKEN.test(n.text ?? '')) return [n];
    const out: TipTapNode[] = [];
    let text = '';
    const flush = () => {
      if (text) out.push({ ...n, text });
      text = '';
    };
    let rest = n.text ?? '';
    for (let hit = TOKEN.exec(rest); hit; hit = TOKEN.exec(rest)) {
      text += rest.slice(0, hit.index);
      if (hit[1] === 'time') text += time;
      else {
        flush();
        out.push({ type: 'mention', attrs: { kind: 'date', date: { start: start(hit[1] === 'today' ? 0 : hit[1] === 'tomorrow' ? 1 : -1), time: false } } });
      }
      rest = rest.slice(hit.index + hit[0].length);
    }
    text += rest;
    flush();
    return out;
  };
  const walk = (n: TipTapNode): TipTapNode => (n.type === 'codeBlock' || !n.content ? n : { ...n, content: n.content.flatMap(fill).map(walk) });
  return { ...doc, content: doc.content.map(walk) };
}

/** The time now as the person writes one ("3:40 PM", "15:40"; Rust `clock_text`). */
export function clockText(ctx: MockCtx): string {
  return new Date(ctx.clock.now()).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: vaultSettings(ctx).clock === 24 ? 'h23' : 'h12' }).replace(/\s/g, ' ');
}

/** A template's title and its text with new block ids and its dates filled in for `day` (Rust `template_doc`); null when it is gone. */
export function templateDoc(ctx: MockCtx, id: string, day: string): { title: string; doc: TipTapDoc } | null {
  const builtin = findBuiltin(id);
  if (builtin) return { title: builtin.title, doc: fillDates(builtin.doc(), day, clockText(ctx)) };
  const page = ctx.pages.get(id);
  const own = page && !page.deletedAt && page.flags.template ? ctx.docs.get(id) : undefined;
  return own ? { title: page!.title, doc: fillDates(regenerateIds(own.doc, () => ctx.blockId()), day, clockText(ctx)) } : null;
}

export function dailyNoteDoc(): TipTapDoc {
  return makeDoc([
    b.h3('Focus'),
    b.todo(''),
    b.todo(''),
    b.todo(''),
    b.h3('Notes'),
    b.p(''),
    b.h3('End of day'),
    b.toggle('What went well?', { collapsed: false, children: [b.p('')] }),
  ]);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'Thursday, Nov 26, 2026' */
export function dailyTitle(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${WEEKDAYS[dt.getDay()]}, ${MONTHS[m - 1]} ${d}, ${y}`;
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
