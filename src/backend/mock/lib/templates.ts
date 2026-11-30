/** Built-in page templates (template_list / template_apply) and the daily-note template. */
import type { Icon, PageKind, TipTapDoc } from '../../types';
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
