/**
 * React overlays requested by plain-DOM node views and keymaps: callout icon (curated Lucide glyphs; the app never
 * offers emoji), code language, inline equation, date mention, link editing, paste prompts ("Paste as mention",
 * "Insert as database / spreadsheet") and a spreadsheet embed's sheet and range.
 */
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { ArrowRight, AtSign, Check, ExternalLink, FileText, Link2, Pencil, Sheet as SheetIcon, Table2, Trash2, X, Database } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { DateValue, OutlineItem, PageMeta } from '@/backend/types';
import { cn } from '@/lib/cn';
import { formatDateValue, formatTime, isoDay } from '@/lib/dates';
import { parseNatural } from '@/lib/nlp';
import { regionDayFirst } from '@/features/search/dayOrder';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { Button } from '@/ui/Button';
import { Calendar } from '@/ui/DatePicker';
import { glyphName } from '@/ui/icons/Icon';
import { IconPicker } from '@/ui/IconPicker';
import { Switch } from '@/ui/Switch';
import { editorContext } from '../lib/context';
import { pendingReminder, remindableDate, remindOfDate, remindTime } from '../lib/dateReminders';
import { renderKatex } from '../lib/katex';
import { LANGUAGES, resolveLanguage } from '../lib/languages';
import { normaliseHref, parseInternalHref } from '../lib/links';
import { usePageMeta } from '../lib/pageInfo';
import { shortcutLabel } from '@/lib/platform';
import { fuzzy } from '../lib/fuzzy';
import { openHref } from '../extensions/keymap';
import { findBlockById, currentBlock } from '../lib/blocks';
import { isBoxRange, SheetPickFields, type SheetPick } from '../nodeviews/sheetSource';
import { Floating } from './Floating';
import { TableMenu } from './TableMenu';
import { useOverlay, type OverlayRequest } from './overlay';

function useReq(editor: Editor) {
  const req = useOverlay((s) => (s.req && s.req.editorId === editor.instanceId ? s.req : null));
  const close = useOverlay((s) => s.close);
  return { req, close };
}

export function OverlayHost({ editor }: { editor: Editor }) {
  const { req, close } = useReq(editor);
  if (!req) return null;
  const done = () => {
    close();
    // Back to the page, unless another overlay opened in the meantime: a click on another block's button closes this
    // one and opens that one within the frame, and its own focus (its spreadsheet picker, say) must stay (r4#2).
    requestAnimationFrame(() => {
      if (!useOverlay.getState().req) editor.view.focus();
    });
  };
  switch (req.kind) {
    case 'calloutIcon':
      return <IconOverlay key={req.pos} editor={editor} req={req} onDone={done} />;
    case 'codeLang':
      return <LanguageOverlay key={req.pos} editor={editor} req={req} onDone={done} />;
    case 'mathInline':
      return <MathInlineOverlay key={req.pos} editor={editor} req={req} onDone={done} />;
    case 'date':
      return <DateOverlay key={req.pos} editor={editor} req={req} onDone={done} />;
    case 'link':
      return <LinkOverlay key={`${req.pos}:${req.to}`} editor={editor} req={req} onDone={done} />;
    case 'linkCard':
      return <LinkCard key={`${req.pos}:${req.to}`} editor={editor} req={req} onDone={close} />;
    case 'tableMenu':
      return <TableMenu key={`${req.pos}:${req.data?.row}:${req.data?.col}`} editor={editor} req={req} onDone={done} />;
    case 'pastePrompt':
      return <PastePrompt key={req.pos} editor={editor} req={req} onDone={close} />;
    case 'sheetRange':
      return <SheetRangeOverlay key={req.pos} editor={editor} req={req} onDone={done} />;
    default:
      return null;
  }
}

// ───────────────────────────────────────────────────────────────────────────── callout icon

function IconOverlay({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const node = req.data?.insert ? null : editor.state.doc.nodeAt(req.pos);
  const setIcon = (icon: { t: 'lucide'; v: string } | null) => {
    const n = editor.state.doc.nodeAt(req.pos);
    if (n?.type.name === 'callout') editor.view.dispatch(editor.state.tr.setNodeMarkup(req.pos, undefined, { ...n.attrs, icon }));
    onDone();
  };
  return (
    <IconPicker
      open
      value={glyphName(node?.attrs.icon)}
      onOpenChange={(o) => !o && onDone()}
      onSelect={(name) => (req.data?.insert ? onDone() : setIcon({ t: 'lucide', v: name }))}
    >
      <span aria-hidden style={{ position: 'fixed', left: req.rect.x, top: req.rect.y, width: req.rect.width, height: req.rect.height, pointerEvents: 'none' }} />
    </IconPicker>
  );
}

// ───────────────────────────────────────────────────────────────────────────── code language

function LanguageOverlay({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const node = editor.state.doc.nodeAt(req.pos);
  const current = resolveLanguage(node?.attrs.language as string).id;
  const list = useMemo(() => {
    if (!q.trim()) return LANGUAGES;
    return LANGUAGES.map((l) => ({ l, r: fuzzy(q, l.label) ?? (l.aliases.some((a) => a.startsWith(q.toLowerCase())) ? { score: 50, indices: [] } : null) }))
      .filter((x) => x.r)
      .sort((a, b) => (b.r?.score ?? 0) - (a.r?.score ?? 0))
      .map((x) => x.l);
  }, [q]);
  useEffect(() => setActive(0), [q]);
  const pick = (id: string) => {
    const n = editor.state.doc.nodeAt(req.pos);
    if (n?.type.name === 'codeBlock') editor.view.dispatch(editor.state.tr.setNodeMarkup(req.pos, undefined, { ...n.attrs, language: id }));
    onDone();
  };
  return (
    <Floating open anchor={req.rect} onClose={onDone} className="emp-picker emp-lang-picker" role="dialog" ariaLabel="Language" zIndex={45}>
      <div className="emp-picker-head">
        <input
          autoFocus
          className="emp-picker-input"
          placeholder="Search languages…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(list.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (list[active]) pick(list[active].id);
            }
          }}
        />
      </div>
      <div className="emp-picker-list">
        {list.map((l, i) => (
          <button key={l.id} type="button" className={cn('emp-picker-item', i === active && 'is-active')} onMouseEnter={() => setActive(i)} onClick={() => pick(l.id)}>
            <span className="emp-picker-title">{l.label}</span>
            {l.id === current ? <Check size={14} className="emp-picker-check" /> : null}
          </button>
        ))}
      </div>
    </Floating>
  );
}

// ───────────────────────────────────────────────────────────────────────────── inline maths

export function MathEditor({ initial, display, onCommit, onCancel, onDelete, onDraft }: { initial: string; display: boolean; onCommit: (latex: string) => void; onCancel: () => void; onDelete?: () => void; onDraft?: (latex: string) => void }) {
  const [latex, setLatex] = useState(initial);
  useEffect(() => onDraft?.(latex), [latex, onDraft]);
  const [error, setError] = useState<string | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!preview.current) return;
    if (!latex.trim()) {
      preview.current.replaceChildren();
      setError(null);
      return;
    }
    let live = true;
    void renderKatex(latex, preview.current, display).then((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [latex, display]);
  return (
    <div className="emp-math-editor">
      <textarea
        autoFocus
        className="emp-math-input"
        value={latex}
        spellCheck={false}
        placeholder={display ? 'E = mc^2' : 'x^2'}
        rows={display ? 3 : 1}
        onChange={(e) => setLatex(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (!display || e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onCommit(latex);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <div className="emp-math-preview" ref={preview} aria-live="polite" />
      <div className="emp-math-foot">
        <span className={cn('emp-math-status', error && 'is-error')}>{error ? error : latex.trim() ? 'Looks good' : 'TeX syntax, rendered with KaTeX'}</span>
        {onDelete ? (
          <Button size="xs" variant="ghost" icon={Trash2} onClick={onDelete}>
            Remove
          </Button>
        ) : null}
        <Button size="xs" variant="primary" kbd={display ? 'mod+enter' : 'enter'} onClick={() => onCommit(latex)}>
          Done
        </Button>
      </div>
    </div>
  );
}

function MathInlineOverlay({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const node = editor.state.doc.nodeAt(req.pos);
  const remove = () => {
    const n = editor.state.doc.nodeAt(req.pos);
    if (n?.type.name === 'mathInline') editor.view.dispatch(editor.state.tr.delete(req.pos, req.pos + n.nodeSize));
    onDone();
  };
  return (
    <Floating open anchor={req.rect} onClose={() => {
      const n = editor.state.doc.nodeAt(req.pos);
      if (n?.type.name === 'mathInline' && !String(n.attrs.latex ?? '').trim()) remove();
      else onDone();
    }} className="emp-popover-card" role="dialog" ariaLabel="Edit equation" zIndex={45}>
      <MathEditor
        initial={String(node?.attrs.latex ?? '')}
        display={false}
        onCancel={() => {
          if (!String(node?.attrs.latex ?? '').trim()) remove();
          else onDone();
        }}
        onDelete={remove}
        onCommit={(latex) => {
          const n = editor.state.doc.nodeAt(req.pos);
          if (!latex.trim()) return remove();
          if (n?.type.name === 'mathInline') {
            const tr = editor.state.tr.setNodeMarkup(req.pos, undefined, { latex });
            tr.setSelection(TextSelection.create(tr.doc, req.pos + 1));
            editor.view.dispatch(tr);
          }
          onDone();
        }}
      />
    </Floating>
  );
}

// ───────────────────────────────────────────────────────────────────────────── date mention

function DateOverlay({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const node = editor.state.doc.nodeAt(req.pos);
  const initial = (node?.attrs.date as DateValue | null) ?? { start: isoDay(), time: false };
  const [value, setValue] = useState<DateValue>(initial);
  const [text, setText] = useState('');
  const date = new Date(value.time ? value.start : `${value.start}T12:00:00`);
  const commit = (patch: { date?: DateValue; reminderId?: string | null }) => {
    const n = editor.state.doc.nodeAt(req.pos);
    if (n?.type.name === 'mention') editor.view.dispatch(editor.state.tr.setNodeMarkup(req.pos, undefined, { ...n.attrs, ...patch }));
  };

  // "Remind me": the reminder is set, moved and taken away as the date is changed here, one step after the other.
  const [remind, setRemind] = useState(!!req.data?.remind);
  const reminder = useRef<string | null>(null);
  const steps = useRef<Promise<void>>(Promise.resolve());
  const wanted = useRef(0);
  const follow = (v: DateValue | null) => {
    const mine = ++wanted.current;
    steps.current = steps.current.then(async () => {
      if (mine !== wanted.current) return;
      try {
        if (v) {
          reminder.current = await remindOfDate(editor, req.pos, v, reminder.current);
          commit({ reminderId: reminder.current });
        } else if (reminder.current) {
          const id = reminder.current;
          reminder.current = null;
          commit({ reminderId: null });
          await api.reminder.delete({ id });
        }
      } catch (e) {
        setRemind(!!reminder.current);
        notify.fromError(e, v ? "Couldn’t set the reminder" : "Couldn’t remove the reminder");
      }
    });
  };
  const set = (v: DateValue, on = remind) => {
    const at = on ? remindableDate(v) : null;
    if (on && !at) {
      setRemind(false);
      notify.info('That time has passed', { description: 'Pick a later one to be reminded.', id: 'date-remind' });
    }
    const next = at ?? v;
    setValue(next);
    commit({ date: next });
    if (on || remind) follow(at);
  };
  useEffect(() => {
    const id = node?.attrs.reminderId as string | null | undefined;
    if (id) {
      void pendingReminder(editor, id, remindTime(initial))
        .then((r) => {
          if (!r || reminder.current) return;
          reminder.current = r.id;
          setRemind(true);
        })
        .catch(() => undefined);
    } else if (req.data?.remind) set(initial, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const timeStr = value.time ? new Date(value.start).toTimeString().slice(0, 5) : '09:00';
  return (
    <Floating open anchor={req.rect} onClose={onDone} className="emp-popover-card emp-date-pop" role="dialog" ariaLabel="Edit date" zIndex={45}>
      <input
        autoFocus
        className="emp-date-nl"
        placeholder="Type a date, e.g. next fri 3pm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const p = parseNatural(text, new Date(), { dayFirst: regionDayFirst() });
            if (p.start) {
              set(p.hasTime ? { start: p.start.toISOString(), time: true } : { start: isoDay(p.start), time: false });
              setText('');
            }
          } else if (e.key === 'Escape') onDone();
        }}
      />
      {text ? <div className="emp-date-parse">{(() => { const p = parseNatural(text, new Date(), { dayFirst: regionDayFirst() }); return p.start ? formatDateValue(p.hasTime ? { start: p.start.toISOString(), time: true } : { start: isoDay(p.start), time: false }) : 'Keep typing…'; })()}</div> : null}
      <Calendar
        value={date}
        onSelect={(d) => {
          if (value.time) {
            const [h, mm] = timeStr.split(':').map(Number);
            const nd = new Date(d);
            nd.setHours(h, mm, 0, 0);
            set({ start: nd.toISOString(), time: true });
          } else set({ start: isoDay(d), time: false });
        }}
      />
      <div className="emp-date-row">
        <Switch
          size="sm"
          checked={value.time}
          label="Include time"
          onCheckedChange={(on) => {
            if (on) {
              const d = new Date(`${value.start.slice(0, 10)}T09:00:00`);
              set({ start: d.toISOString(), time: true });
            } else set({ start: isoDay(new Date(value.start)), time: false });
          }}
        />
        {value.time ? (
          <input
            type="time"
            className="emp-date-time"
            value={timeStr}
            onChange={(e) => {
              const [h, mm] = e.target.value.split(':').map(Number);
              const d = new Date(value.start);
              d.setHours(h || 0, mm || 0, 0, 0);
              set({ start: d.toISOString(), time: true });
            }}
          />
        ) : null}
      </div>
      <div className="emp-date-row">
        <Switch
          size="sm"
          checked={remind}
          label="Remind me"
          onCheckedChange={(on) => {
            setRemind(on);
            if (on) set(value, true);
            else follow(null);
          }}
        />
        {remind && !value.time ? <span className="emp-date-value tabular-nums">{formatTime(new Date(remindTime(value)))}</span> : null}
      </div>
      <div className="emp-date-foot">
        <span className="emp-date-value">{formatDateValue(value)}</span>
        <Button
          size="xs"
          variant="ghost"
          icon={Trash2}
          onClick={() => {
            const n = editor.state.doc.nodeAt(req.pos);
            // Its reminder goes with it (extensions/dateReminders.ts), and comes back with an undo.
            if (n?.type.name === 'mention') editor.view.dispatch(editor.state.tr.delete(req.pos, req.pos + n.nodeSize));
            onDone();
          }}
        >
          Remove
        </Button>
      </div>
    </Floating>
  );
}

// ───────────────────────────────────────────────────────────────────────────── link

/** Where a pasted "Copy link" goes (ED-28): the page's name, that it is in Trash, or that it is gone. */
function linkedPageText(page: PageMeta | null | undefined): string {
  if (page === undefined) return 'Looking up the page…';
  if (!page) return 'A page that no longer exists';
  const name = `“${page.title || 'Untitled'}”`;
  return page.deletedAt ? `Links to ${name}, which is in Trash` : `Links to ${name}`;
}

function LinkOverlay({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const [value, setValue] = useState(String(req.data?.href ?? ''));
  const [invalid, setInvalid] = useState(false);
  // A pasted "Copy link" (emp://page/<id>) is named: the person sees which page the link goes to (ED-28).
  const internal = parseInternalHref(value);
  const target = usePageMeta(internal?.pageId);
  const from = req.pos;
  const to = req.to ?? req.pos;
  const apply = () => {
    const href = normaliseHref(value);
    const { state } = editor;
    if (!value.trim()) {
      if (from !== to) editor.view.dispatch(state.tr.removeMark(from, to, state.schema.marks.link));
      onDone();
      return;
    }
    if (!href) {
      setInvalid(true);
      return;
    }
    const link = state.schema.marks.link.create({ href });
    const { tr } = state;
    // Nothing selected ("/link"): the address, or the page's title, becomes the text.
    const text = from === to ? (internal ? target?.title || 'Untitled' : value.trim()) : '';
    if (text) tr.insert(from, state.schema.text(text, [link]));
    else tr.removeMark(from, to, state.schema.marks.link).addMark(from, to, link);
    tr.setSelection(TextSelection.create(tr.doc, text ? from + text.length : to));
    if (text) tr.removeStoredMark(state.schema.marks.link);
    editor.view.dispatch(tr);
    onDone();
  };
  return (
    <Floating open anchor={req.rect} onClose={onDone} placement="bottom-start" className="emp-popover-card emp-link-pop" role="dialog" ariaLabel="Edit link" zIndex={45}>
      <div className={cn('emp-link-field', invalid && 'is-invalid')}>
        <Link2 size={14} className="text-tertiary" />
        <input
          autoFocus
          value={value}
          placeholder="Paste a link"
          spellCheck={false}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onDone();
            }
          }}
        />
      </div>
      {invalid ? <div className="emp-link-error">Links must start with https://, http:// or mailto:</div> : null}
      {internal ? (
        <div className="flex min-w-0 items-center gap-1.5 text-caption text-secondary">
          <FileText size={13} aria-hidden />
          <span className="truncate">{linkedPageText(target)}</span>
        </div>
      ) : null}
      <div className="emp-link-actions">
        {req.data?.href ? (
          <>
            <Button size="xs" variant="ghost" icon={ExternalLink} onClick={() => openHref(String(req.data?.href))}>
              Open
            </Button>
            <Button
              size="xs"
              variant="ghost"
              icon={X}
              onClick={() => {
                editor.view.dispatch(editor.state.tr.removeMark(from, to, editor.state.schema.marks.link));
                onDone();
              }}
            >
              Remove
            </Button>
          </>
        ) : null}
        <span className="flex-1" />
        <Button size="xs" variant="primary" kbd="enter" onClick={apply}>
          {req.data?.href ? 'Save' : 'Link'}
        </Button>
      </div>
    </Floating>
  );
}

/**
 * Link card (ED-08): a plain click on a link shows where it goes with Open, Edit and Remove. It does not take focus, so
 * typing carries on in the page (and closes the card); ⌘/Ctrl-click still opens a link directly.
 */
function LinkCard({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const href = String(req.data?.href ?? '');
  const internal = parseInternalHref(href);
  const page = usePageMeta(internal?.pageId);
  const from = req.pos;
  const to = req.to ?? req.pos;
  useEffect(() => {
    const dom = editor.view.dom;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault();
      onDone();
    };
    const sel = () => {
      const { from: a, to: b } = editor.state.selection;
      if (a < from || b > to) onDone();
    };
    dom.addEventListener('keydown', key);
    editor.on('selectionUpdate', sel);
    return () => {
      dom.removeEventListener('keydown', key);
      editor.off('selectionUpdate', sel);
    };
  }, [editor, from, to, onDone]);
  let label = href;
  let detail = '';
  if (internal) {
    // A page in Trash keeps its name and still opens (read-only, with Restore); a deleted one cannot.
    label = page ? page.title || 'Untitled' : page === null ? 'A page that no longer exists' : 'Page';
    if (page?.deletedAt) detail = 'In Trash';
  } else if (href.startsWith('mailto:')) {
    label = href.slice(7);
  } else {
    try {
      const u = new URL(href);
      label = u.host.replace(/^www\./, '');
      detail = (u.pathname.length > 1 ? u.pathname : '') + u.search;
    } catch {
      /* show raw */
    }
  }
  const edit = () => {
    const rect = req.rect;
    onDone();
    useOverlay.getState().open({ kind: 'link', editorId: editor.instanceId, pos: from, to, rect, data: { href } });
  };
  return (
    <Floating open anchor={req.rect} onClose={onDone} placement="bottom-start" className="emp-popover-card emp-link-card" role="dialog" ariaLabel="Link" zIndex={45}>
      <div className="emp-link-card-dest" title={href}>
        {internal ? <FileText size={14} className="text-tertiary" aria-hidden /> : <Link2 size={14} className="text-tertiary" aria-hidden />}
        <span className="emp-link-card-host">{label}</span>
        {detail ? <span className="emp-link-card-path">{detail}</span> : null}
      </div>
      <div className="emp-link-actions">
        <Button size="xs" variant="ghost" icon={internal ? ArrowRight : ExternalLink} disabled={!!internal && !page} onClick={() => { onDone(); openHref(href); }} tooltip={`${shortcutLabel('mod')}+click a link to open it directly`}>
          Open
        </Button>
        {editor.isEditable ? (
          <>
            <Button size="xs" variant="ghost" icon={Pencil} onClick={edit}>
              Edit
            </Button>
            <Button
              size="xs"
              variant="ghost"
              icon={X}
              onClick={() => {
                editor.view.dispatch(editor.state.tr.removeMark(from, to, editor.state.schema.marks.link));
                onDone();
              }}
            >
              Remove
            </Button>
          </>
        ) : null}
      </div>
    </Floating>
  );
}

// ───────────────────────────────────────────────────────────────────────────── paste prompts

function PastePrompt({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const mode = req.data?.mode as 'mention' | 'grid';
  const [busy, setBusy] = useState(false);
  // A link to a heading ("Copy link to block" on one) keeps the place; to any other block it is a mention of the page.
  const [heading, setHeading] = useState<OutlineItem | null>(null);
  const [linkedPage, linkedBlock] = [req.data?.pageId as string | undefined, req.data?.blockId as string | undefined];
  useEffect(() => {
    if (!linkedPage || !linkedBlock) return;
    let live = true;
    void api.page.outline({ id: linkedPage }).then((o) => live && setHeading(o.find((h) => h.blockId === linkedBlock) ?? null)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [linkedPage, linkedBlock]);
  useEffect(() => {
    const t = setTimeout(onDone, 8000);
    const key = () => onDone();
    editor.view.dom.addEventListener('keydown', key, { once: true });
    return () => {
      clearTimeout(t);
      editor.view.dom.removeEventListener('keydown', key);
    };
  }, [editor, onDone]);

  if (mode === 'mention') {
    const pageId = String(req.data?.pageId ?? '');
    const title = useTree.getState().byId.get(pageId)?.title || 'page';
    return (
      <Floating open anchor={req.rect} onClose={onDone} className="emp-paste-chip" zIndex={45}>
        <button
          type="button"
          className="emp-paste-option"
          onClick={() => {
            const to = req.to ?? req.pos;
            const node = editor.schema.nodes.mention.create({ kind: 'page', pageId, date: null, reminderId: null, ...(heading ? { blockId: heading.blockId, heading: heading.text } : {}) });
            editor.view.dispatch(editor.state.tr.replaceWith(req.pos, to, node));
            onDone();
          }}
        >
          <AtSign size={14} /> Paste as mention of “{heading ? `${title}: ${heading.text}` : title}”
        </button>
        <button type="button" className="emp-paste-option is-muted" onClick={onDone}>
          Keep link
        </button>
      </Floating>
    );
  }

  const rows = (req.data?.rows as string[][] | undefined) ?? [];
  const findTable = () => {
    const info = currentBlock(editor.state);
    // The pasted table sits at (or just before) the caret.
    let pos = info?.pos ?? 0;
    const $p = editor.state.doc.resolve(Math.min(req.pos, editor.state.doc.content.size));
    for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === 'blockContainer') pos = $p.before(d);
    const b = editor.state.doc.nodeAt(pos);
    if (b?.firstChild?.type.name === 'table') return { pos, node: b };
    const after = info ? findBlockById(editor.state.doc, info.id) : null;
    return after ? { pos: after.pos, node: after.node } : null;
  };
  const replaceTableWith = (node: Parameters<typeof editor.schema.nodes.blockContainer.create>[1]) => {
    const t = findTable();
    if (!t || t.node.firstChild?.type.name !== 'table') return;
    const container = editor.schema.nodes.blockContainer.create(null, node);
    editor.view.dispatch(editor.state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, container));
  };
  const asDatabase = async () => {
    setBusy(true);
    const [header, ...body] = rows;
    const made = await import('../lib/tableConvert').then((m) => m.databaseFromRows(editor, 'Pasted data', header, body)).catch(() => null);
    if (!made) return setBusy(false);
    replaceTableWith(editor.schema.nodes.databaseView.create({ databaseId: made.schema.database.id, viewId: made.schema.views[0]?.id ?? null, linked: false, height: null }));
    onDone();
  };
  const asSheet = async () => {
    setBusy(true);
    const ctx = editorContext(editor);
    try {
      const res = await api.sheet.workbookCreate({ workspaceId: ctx.workspaceId, parentId: ctx.parentPageId, title: 'Pasted data' });
      const sheet = res.sheets[0];
      if (sheet) {
        const edits = rows.flatMap((r, ri) => r.map((c, ci) => ({ row: ri, col: ci, input: c || null })));
        await api.sheet.setCells({ sheetId: sheet.id, edits, visible: { r0: 0, c0: 0, r1: rows.length, c1: rows[0]?.length ?? 1 } });
      }
      useTree.getState().upsert([res.page]);
      const range = `A1:${String.fromCharCode(64 + Math.min(26, rows[0]?.length ?? 1))}${rows.length}`;
      replaceTableWith(editor.schema.nodes.sheetEmbed.create({ workbookId: res.page.id, sheetId: sheet?.id ?? null, range }));
      onDone();
    } catch (e) {
      notify.fromError(e, "Couldn’t create a spreadsheet from that data");
      setBusy(false);
    }
  };
  return (
    <Floating open anchor={req.rect} onClose={onDone} placement="top-start" className="emp-paste-chip" zIndex={45}>
      <span className="emp-paste-label">
        <Table2 size={14} /> Inserted as table
      </span>
      <button type="button" className="emp-paste-option" disabled={busy} onClick={() => void asDatabase()}>
        <Database size={14} /> Database
      </button>
      <button type="button" className="emp-paste-option" disabled={busy} onClick={() => void asSheet()}>
        <SheetIcon size={14} /> Spreadsheet
      </button>
      <button type="button" className="emp-paste-option is-muted" onClick={onDone} aria-label="Dismiss">
        <X size={14} />
      </button>
    </Floating>
  );
}

// ───────────────────────────────────────────────────────────────────────────── spreadsheet embed range

/**
 * A spreadsheet embed's spreadsheet, sheet and range (SH-31): opened when "/sheet" embeds a spreadsheet you already
 * have, and by the block menu's "Change range…". An empty range shows the whole sheet as it grows. Opened from the
 * embed's own note, focus goes where its action points (`data.focus`): the spreadsheet picker for "Change source",
 * the Sheet field for "Choose a sheet"; otherwise the range.
 */
function SheetRangeOverlay({ editor, req, onDone }: { editor: Editor; req: OverlayRequest; onDone: () => void }) {
  const node = editor.state.doc.nodeAt(req.pos);
  const attrs = node?.type.name === 'sheetEmbed' ? (node.attrs as { workbookId: string | null; sheetId: string | null; range: string | null }) : null;
  const [pick, setPick] = useState<SheetPick>(() => ({ workbookId: attrs?.workbookId ?? null, sheetId: attrs?.sheetId ?? null, range: attrs?.range ?? '', touched: !!attrs?.range }));
  const picking = useRef(false);
  // A spreadsheet in Trash or deleted is named in the form, but the embed is not pointed at it again (as a chart's
  // source form: r4#2).
  const book = usePageMeta(pick.workbookId);
  const ref = pick.range.trim();
  const badRange = !!ref && !isBoxRange(ref);
  const valid = !!pick.workbookId && !!book && !book.deletedAt && !badRange;
  const want = req.data?.focus;
  const focus: true | 'book' | 'sheet' = want === 'book' || want === 'sheet' ? want : true;
  const save = () => {
    if (!valid) return;
    const n = editor.state.doc.nodeAt(req.pos);
    if (n?.type.name === 'sheetEmbed') editor.view.dispatch(editor.state.tr.setNodeMarkup(req.pos, undefined, { ...n.attrs, workbookId: pick.workbookId, sheetId: pick.sheetId, range: ref.toUpperCase() }));
    onDone();
  };
  if (!attrs) return null;
  return (
    <Floating open anchor={req.rect} onClose={() => !picking.current && onDone()} placement="bottom-start" className="emp-popover-card emp-sheet-range" role="dialog" ariaLabel="Spreadsheet range" zIndex={45} minWidth={320}>
      <div
        className="emp-source-body"
        onKeyDown={(e) => {
          // Enter in the range field saves. Only this form's own fields: the spreadsheet picker is portalled, and its
          // keys would otherwise bubble here through React and save the choice from before the pick (r4#1).
          if (e.key !== 'Enter' || e.defaultPrevented || !(e.target instanceof HTMLInputElement) || !e.currentTarget.contains(e.target)) return;
          e.preventDefault();
          save();
        }}
      >
        <SheetPickFields value={pick} onChange={setPick} fill="whole" autoFocus={focus} onPicking={(open) => (picking.current = open)} />
      </div>
      <div className="emp-link-actions">
        <span className="flex-1" />
        <Button size="xs" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="xs" variant="primary" kbd="enter" disabled={!valid} onClick={save}>
          Save
        </Button>
      </div>
    </Floating>
  );
}
